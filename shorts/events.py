"""Summarize only observed desk actions. Untrusted screen text is never evidence."""
import hashlib
import json
import os
import stat
from pathlib import Path

LABELS = {
    'play': 'Playing the preview',
    'edit': 'Editing the {} draft',
    'saved': '{} draft saved locally',
    'rejected': '{} save rejected',
    'empty': '{} draft is empty',
    'unknown': '{} save unconfirmed',
    'click': 'Save requested for {}',
}


def load(source, digest, duration):
    path = Path(str(source) + '.events.json')
    try:
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)) as f:
            info = os.fstat(f.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size > 2_000_000:
                return []
            data = json.load(f)
        if data['sha256'] != digest:
            return []
        rows = []
        for event in data['events']:
            ms, action, platform = (event[k] for k in ('ms','action','platform'))
            if type(ms) is not int or not 0 <= ms < duration * 1000:
                return []
            if rows and ms < rows[-1][0]:
                return []
            if action not in LABELS or platform not in (('',) if action == 'play' else ('X','LinkedIn')):
                return []
            rows.append((ms, action, platform))
        return rows
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        return []


def observations(rows):
    pending = {}
    output = []
    for ms, action, platform in rows:
        if action == 'click':
            pending.setdefault(platform, ms)
            continue
        if action not in ('play', 'edit'):
            if pending.pop(platform, None) is None:
                continue
        if output and output[-1][1:] == (action, platform) and action in ('edit','play'):
            continue
        output.append((ms, action, platform))
    output.extend((ms, 'click', p) for p, ms in pending.items())
    return sorted(output, key=lambda row: row[0])


def summary(rows):
    if not rows:
        return dict(x='A screen recording without an activity log.',
                    linkedin='This clip has no verified action timeline. Review the footage before describing any changes.')
    phrases = {'saved':'saved', 'rejected':'save rejected', 'unknown':'save unconfirmed',
               'empty':'empty draft blocked', 'click':'save requested'}
    outcomes = [f'{p} {phrases[a]}' for _, a, p in rows if a in phrases]
    edited = list(dict.fromkeys(p for _, a, p in rows if a == 'edit'))
    steps = []
    if any(a == 'play' for _, a, _ in rows):
        steps.append('I played the preview.')
    if edited:
        steps.append('I edited the ' + ' and '.join(edited) + (' drafts.' if len(edited)>1 else ' draft.'))
    if outcomes:
        history = []
        rejected = set()
        for _, action, platform in rows:
            if action == 'saved':
                suffix = ' on retry' if platform in rejected else ''
                history.append(f'The {platform} draft saved locally{suffix}.')
                rejected.discard(platform)
            elif action == 'rejected':
                history.append(f'The workspace rejected the {platform} save.')
                rejected.add(platform)
            elif action in phrases:
                history.append(f'{platform} {phrases[action]}.')
        steps.extend(history[:6])
        short = 'Draft update: ' + ' → '.join(outcomes[:4]) + (' …' if len(outcomes)>4 else '.')
    else:
        short = steps[-1]
    return dict(x=short, linkedin=' '.join(steps))


def narrate(source, duration):
    with source.open('rb') as stream:
        h = hashlib.sha256()
        for block in iter(lambda: stream.read(1048576), b''):
            h.update(block)
        digest = h.hexdigest()
    rows = observations(load(source, digest, duration))
    cues = []
    for i, (ms, action, platform) in enumerate(rows):
        start = ms / 1000
        end = min(duration, start + 3, rows[i+1][0]/1000 if i+1<len(rows) else duration)
        if end-start < .12:
            continue
        cues.append(dict(start=start, end=end, text=LABELS[action].format(platform)))
    if not rows:
        cues.append(dict(start=0, end=min(duration,3), text='No verified activity log'))
    return cues, summary(rows), int(digest[:16],16)
