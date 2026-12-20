import { expect, it, vi } from 'vitest';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { TEST_DIR } from '../setup.js';
import { studio } from '../../src/commands/studio.js';

vi.mock('node:child_process', () => ({
  execFileSync: vi.fn((_python, args) => {
    mkdirSync(args[3]);
    writeFileSync(join(args[3], 'preview.mp4'), 'render');
    writeFileSync(join(args[3], 'cues.json'), '[{"text":"Sky"}]');
  }),
}));

it('keeps the original and attaches only the rendered preview in an isolated draft', () => {
  const video = join(TEST_DIR, 'my input.mp4');
  writeFileSync(video, 'original');
  studio(video, { python: 'python3', out: TEST_DIR });
  expect(execFileSync).toHaveBeenCalledTimes(1);
  const run = join(TEST_DIR, readdirSync(TEST_DIR).find(name => name.startsWith('studio-'))!);
  const posts = join(run, 'posts');
  const draft = JSON.parse(readFileSync(join(posts, readdirSync(posts)[0]), 'utf8'));
  expect(draft).toMatchObject({
    attachments: [join(run, 'render', 'preview.mp4')], status: 'draft', postedTo: [],
  });
  expect(draft.posts[0].text).toBe('Sky');
  expect(readFileSync(video, 'utf8')).toBe('original');
});

it('uses distinct renderer copy verbatim when available', () => {
  vi.mocked(execFileSync).mockImplementationOnce((_python, args) => {
    const render = (args as string[])[3];
    mkdirSync(render);
    writeFileSync(join(render, 'preview.mp4'), 'render');
    writeFileSync(join(render, 'cues.json'), '[]');
    writeFileSync(join(render, 'copy.json'), JSON.stringify({ x: 'Short', linkedin: 'Two\nlines' }));
    return Buffer.alloc(0);
  });
  const input = join(TEST_DIR, 'input.mp4');
  writeFileSync(input, 'source');
  studio(input, { python: 'python3', out: TEST_DIR });
  const run = readdirSync(TEST_DIR).find(name => name.startsWith('studio-'))!;
  const posts = join(TEST_DIR, run, 'posts');
  expect(JSON.parse(readFileSync(join(posts, readdirSync(posts)[0]), 'utf8')).posts).toEqual([
    { platform: 'x', text: 'Short' },
    { platform: 'linkedin', text: 'Two\nlines' },
  ]);
});
