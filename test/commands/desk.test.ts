import { expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TEST_DIR } from '../setup.js';

it('imports a local preview once and pins edits to its content', async () => {
  const run = 'studio-ABC123';
  const name = run + '/render/preview.mp4';
  const movie = join(TEST_DIR, name);
  const posts = join(TEST_DIR, run, 'posts');
  mkdirSync(posts, { recursive: true });
  mkdirSync(join(TEST_DIR, run, 'render'));
  writeFileSync(movie, '0000ftypmoovvide');
  writeFileSync(join(posts, 'draft-2026.json'), JSON.stringify({
    status: 'draft', attachments: [movie],
    posts: [{ platform: 'linkedin', text: 'Long' }, { platform: 'x', text: 'Short' }],
  }));
  const child = spawn(process.execPath, [resolve('desk/server.mjs'), '0'], { cwd: TEST_DIR });
  try {
    const [data] = await once(child.stdout, 'data');
    const url = data.toString().trim();
    const library = async () => (await (await fetch(url + '/library')).json())[0];
    const item = await library();
    expect(item.drafts.map((d: {text: string}) => d.text)).toEqual(['Short', 'Long']);
    const save = () => fetch(url + '/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, platform: 'x', hash: item.hash, text: 'New\n✅' }),
    });
    expect((await save()).ok).toBe(true);
    expect((await library()).drafts.map((d: {text: string}) => d.text)).toEqual(['New\n✅', 'Long']);
    renameSync(movie, movie + '.old');
    expect((await library()).error).toContain('Missing');
    writeFileSync(movie, '0000ftypmoovvidechanged');
    expect((await save()).status).toBe(409);
  } finally {
    child.kill();
  }
});
