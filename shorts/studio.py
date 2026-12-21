"""Offline visual captions and music. Never invoke a publisher or hosted model."""
import argparse
import colorsys
import hashlib
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

import struct

from .captions import ts_ass, escape_ass
from .score import compose
from .events import narrate

RATE = 4


def ffmpeg(*args, cwd):
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
                    *args], cwd=cwd, check=True)


def describe(lines, rgb):
    # The last substantive line is typically the current status or shell output.
    for raw in reversed(lines):
        line = " ".join(raw.split())
        if (len(line) >= 2 and not re.fullmatch(r"[\d. ]+%?", line)
                and "$" not in line and line.lower() != "exit"):
            return line[:42]
    if any("$" in line for line in lines):
        return "Shell prompt"
    h, s, v = colorsys.rgb_to_hsv(*(x / 255 for x in rgb))
    color = ("red", "orange", "yellow", "lime", "green", "teal", "cyan",
             "blue", "blue", "purple", "magenta", "pink")[round(h * 12) % 12]
    if v < .12:
        return "Dark frame"
    if s < .16:
        return "Bright frame" if v > .75 else "Muted tones"
    return f"{color.capitalize()} tones"


def analyze(frames, helper, duration):
    from PIL import Image
    result = []
    digest = hashlib.sha256()
    for offset in range(0, len(frames), 64):
        batch = frames[offset:offset + 64]
        rows = [[] for _ in batch]
        if helper:
            output = subprocess.check_output([helper, *batch], text=True)
            rows = [json.loads(row) for row in output.splitlines()]
        for i, (frame, lines) in enumerate(zip(batch, rows, strict=True), offset):
            with Image.open(frame) as image:
                image = image.convert("RGB")
                digest.update(image.resize((32, 18)).tobytes())
                text = describe(lines, image.resize((1, 1)).getpixel((0, 0)))
            start = i / RATE
            if start >= duration:
                break
            if result and result[-1]["text"] == text:
                continue
            if result:
                result[-1]["end"] = start
            result.append(dict(start=start, end=duration, text=text))
    if not result:
        raise ValueError("No video frames")
    # Avoid flashing single-sample OCR glitches when a stable cue exists.
    stable = [c for c in result if c["end"] - c["start"] >= 0.5]
    if stable:
        result = stable
        result[0]["start"] = 0.0
        for left, right in zip(result, result[1:]):
            left["end"] = right["start"]
        result[-1]["end"] = duration
    return result, int.from_bytes(digest.digest()[:8], "big")


def subtitles(cues, width, height, position=.88):
    size = round(width * (.048 if height > width else .034))
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Helvetica,{size},&H00FFFFFF,&H00FFFFFF,&H70000000,&H90000000,-1,0,0,0,100,100,0,0,1,2,1,2,20,20,10,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    for cue in cues:
        x, y = width // 2, round(height * position)
        motion = rf"{{\move({x},{y+10},{x},{y},0,180)\fad(80,60)\c&H00C7E86B&}}▎{{\c&H00FFFFFF&}}"
        header += (f"Dialogue: 0,{ts_ass(cue['start'])},{ts_ass(cue['end'])},Default,,0,0,0,,"
                   + motion + escape_ass(cue["text"]) + "\n")
    return header


def render(source, folder, helper):
    source = source.resolve(strict=True)
    if not source.is_file():
        raise ValueError("Expected a regular file")
    probe = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0",
        "-show_entries", "stream=duration:format=duration", "-of", "json", source]))
    duration = float(probe["streams"][0].get("duration") or probe["format"]["duration"])
    folder.mkdir()
    # Explicit OCR keeps the visual-caption workflow for unrelated footage.
    # With a sidecar, even invalid metadata must fail closed.
    sidecar = Path(str(source) + ".events.json")
    if not helper or sidecar.is_symlink() or sidecar.exists():
        cues, copy, seed = narrate(source, duration)
        evidence = Path(str(source) + ".comparison")
        if __import__("os").environ.get("BIP_COMPARE") == "1" and not evidence.is_symlink() and evidence.is_file() and evidence.stat().st_size == 81:
            parent, head = evidence.read_text().split()
            assert re.fullmatch("[a-f0-9]{40}", parent) and re.fullmatch("[a-f0-9]{40}", head)
            cues = [dict(start=0, end=3, text=f"Before  /  index.html  /  {parent[:8]}"),
                    dict(start=3, end=6, text=f"After  /  index.html  /  {head[:8]}")]
            copy = dict(x=f"Before and after: index.html in {head[:8]}. The new page appears at 0:03.",
                        linkedin=f"A six-second comparison of index.html at {parent[:8]} and {head[:8]}. The first three seconds show the parent commit. At 0:03 the same 960 × 540 viewport shows the updated page.")
        (folder / "copy.json").write_text(json.dumps(copy, indent=2))
        with TemporaryDirectory(dir=folder) as scratch:
            ffmpeg("-i", source, "-frames:v", "1", "-vf", "scale=960:-2", "frame.png", cwd=scratch)
            width, height = struct.unpack(">II", (Path(scratch) / "frame.png").read_bytes()[16:24])
    else:
        cues, seed, width, height = visual(source, folder, helper, duration)
    finish(source, folder, duration, cues, seed, width, height)


def visual(source, folder, helper, duration):
    from PIL import Image
    with TemporaryDirectory(dir=folder) as scratch:
        ffmpeg("-i", source, "-vf", f"fps={RATE}:round=up,scale=960:-2",
               "%08d.png", cwd=scratch)
        frames = sorted(Path(scratch).glob("*.png"))
        cues, seed = analyze(frames, helper, duration)
        with Image.open(frames[0]) as image:
            width, height = image.size
    return cues, seed, width, height


def finish(source, folder, duration, cues, seed, width, height):
    (folder / "cues.json").write_text(json.dumps(cues, indent=2))
    (folder / "studio.ass").write_text(subtitles(cues, width, height, .975 if (folder / "copy.json").exists() else .88))
    compose(folder / "music.wav", seed)
    ffmpeg("-i", source, "-stream_loop", "-1", "-i", "music.wav",
           "-map", "0:v:0", "-map", "1:a:0", "-t", str(duration),
           "-vf", "scale=ceil(iw/2)*2:ceil(ih/2)*2,ass=studio.ass",
           "-af", f"afade=t=out:st={max(0,duration-.35)}:d=0.35",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
           "-movflags", "+faststart", "preview.mp4", cwd=folder)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("video", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--ocr", help="Opt into visual captions for clips without an event file")
    args = parser.parse_args()
    render(args.video, args.output, args.ocr)
