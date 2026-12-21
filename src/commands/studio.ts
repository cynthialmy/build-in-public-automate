import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { saveNewDraft } from '../core/drafts.js';

interface Options { python: string; out: string; ocr?: string }

export function studio(video: string, options: Options) {
  const source = resolve(video);
  if (!statSync(source).isFile()) throw new Error('Expected a local video file');
  const parent = resolve(options.out);
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, 'studio-'));
  const runner = fileURLToPath(new URL('../shorts/run.py', import.meta.url));
  const args = ['-I', '-B', runner, source, join(dir, 'render')];
  if (options.ocr) args.push('--ocr', resolve(options.ocr));
  execFileSync(options.python, args, { stdio: 'inherit' });

  const movie = join(dir, 'render', 'preview.mp4');
  if (!statSync(movie).size) throw new Error('Empty preview');
  const cues: { text: string }[] = JSON.parse(readFileSync(join(dir, 'render', 'cues.json'), 'utf8'));
  const highlights = cues.length > 3 ? [cues[0], cues[1], cues[cues.length - 1]] : cues;
  const summary = highlights.map(cue => cue.text).join(' → ');
  // New renderers supply platform-specific copy. Keep older cue-only output usable.
  const copyPath = join(dir, 'render', 'copy.json');
  const copy = existsSync(copyPath)
    ? JSON.parse(readFileSync(copyPath, 'utf8'))
    : { x: summary, linkedin: 'A look at the latest recording. ' + summary };
  if (![copy?.x, copy?.linkedin].every(text => typeof text === 'string' && text.trim())) {
    throw new Error('Expected X and LinkedIn draft text');
  }
  const posts = join(dir, 'posts');
  mkdirSync(posts);
  const draft = saveNewDraft([
    { platform: 'x', text: copy.x },
    { platform: 'linkedin', text: copy.linkedin },
  ], [movie], posts);
  writeFileSync(join(dir, 'index.html'),
    '<!doctype html><meta charset="utf-8"><title>Local preview</title>' +
    '<video controls playsinline style="max-width:100%;max-height:94vh" src="render/preview.mp4"></video>');
  console.log(pathToFileURL(join(dir, 'index.html')).href, join(posts, draft.id + '.json'));
}
