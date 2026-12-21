"""Original eight-second loop with seeded voicing, key and tempo."""
from math import exp, sin, tau, tanh
import random, wave, array

def compose(path, seed):
    rng = random.Random(seed)
    rate = 24000
    samples = [0.0] * int(rate * 7.96)
    seconds_per_beat = 0.535 + seed % 65 / 1000
    shift = seed // 65 % 10 - 4

    def play(beat, note, duration, volume, voice='key'):
        start = round((0.015 + beat * seconds_per_beat) * rate)
        f = 440 * 2 ** ((note + shift - 69) / 12)
        last = 0
        for j in range(min(len(samples) - start, int(duration * rate))):
            t = j / rate
            phase = t * tau * f
            if voice == 'key':
                sample = (sin(phase + 0.52 * exp(-6 * t) * sin(2 * phase)) + 0.28 * sin(phase * 1.003) + 0.12 * sin(2 * phase) + 0.07 * sin(3 * phase)) * exp(-1.95 * t) * (1 - exp(-260 * t))
            elif voice == 'bass':
                sample = (sin(phase) + 0.27 * sin(2 * phase) + 0.09 * sin(3 * phase)) * exp(-1.8 * t) * (1 - exp(-90 * t))
            elif voice == 'kick':
                sample = sin(345 * t + 6 * (1 - exp(-52 * t))) * exp(-15 * t) * (1 - exp(-900 * t))
            else:
                r = rng.uniform(-1, 1)
                sample = ((r - last) * 0.45 if voice == 'hat' else 0.44 * r + 0.65 * sin(1080 * t)) * exp((-54 if voice == 'hat' else -34) * t)
                last = r
            samples[start + j] += volume * sample * min(1, (duration - t) / 0.11)
    for beat, root, ch in [(0, 41, [57, 60, 64, 67]), (2, 43, [55, 59, 62, 69]), (4, 40, [55, 59, 62, 67]), (6, 43, [53, 57, 59, 62]), (8, 36, [55, 60, 64, 71, 74]), (11, 48, [59, 64, 67, 72])]:
        play(beat, root, 1.18, 0.48, 'bass')
        for i, note in enumerate(ch):
            play(beat + i * 0.019, note, 1.48, 0.102)
        if beat < 8:
            play(beat + 1.52, root + 12, 0.27, 0.23, 'bass')
    for beat, note in [(0.52, 72), (1, 76), (1.54, 79), (2.55, 74), (3.52, 71), (4, 72), (5, 76), (5.55, 79), (6.55, 77), (7, 74), (8, 76), (9.54, 74), (11, 72)]:
        note += rng.choice([0, 0, 12, -12])
        play(beat, note, 1.45, 0.155)
        play(beat + 0.75, note, 0.77, 0.025)
    for beat in [0, 1.53, 2, 4, 5.53, 6, 8, 11]:
        play(beat, 40, 0.38, 0.45, 'kick')
    for beat in [1, 3, 5, 7, 9]:
        play(beat + 0.018, 40, 0.19, 0.155, 'tap')
    for i in range(21):
        play(i * 0.5 + 0.035 * (i % 2), 40, 0.14, rng.uniform(0.045, 0.09), 'hat')
    for i in range(len(samples)):
        samples[i] = tanh(samples[i] * 1.4) * min(1, i / 1350, (len(samples) - i) / 44000)
    gain = 24400 / max(map(abs, samples))
    with wave.open(str(path), 'wb') as w:
        w.setparams((1, 2, rate, 0, 'NONE', 'NONE'))
        w.writeframes(array.array('h', [round(sample * gain) for sample in samples]).tobytes())
