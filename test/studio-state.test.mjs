import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirty, versions, saveDraft } from '../workbench/state.mjs'

const clip = {
  name: 'studio-123456/render/preview.mp4',
  hash: 'abc',
  created: 10,
  sourceLabel: 'demo.mp4',
  audioMode: 'original',
  drafts: [{ text: 'X' }, { text: 'LinkedIn' }],
}

test('successful previews use creation order and their own source', () => {
  const [latest, earlier, invalid] = versions([
    { ...clip, name: 'bad', hash: null, created: 30 },
    { ...clip, created: 20, name: 'repo', sourceLabel: 'garden', comparison: { head: '123456789' }, audioMode: 'music' },
    clip,
  ])
  assert.equal(invalid, undefined)
  assert.equal(latest.src, 'Repo · garden · 12345678 · Studio music')
  assert.equal(earlier.src, 'MP4 · demo.mp4 · Original audio')
  latest.drafts[0] = 'edited'
  assert.ok(dirty(latest))
  assert.equal(dirty(earlier), false)
})

test('saving one snapshot keeps subsequent and sibling edits dirty', async () => {
  const [h] = versions([clip])
  h.drafts = ['first', 'other']
  const calls = []
  const saving = saveDraft(h, 0, async body => calls.push(body))
  h.drafts[0] = 'second'
  await saving
  assert.deepEqual(calls, [{ name: clip.name, hash: clip.hash, platform: 'x', text: 'first' }])
  assert.deepEqual(h.saved, ['first', 'LinkedIn'])
  assert.ok(dirty(h))
})

test('failed saves can retry without losing edits', async () => {
  const [h] = versions([clip])
  h.drafts[1] = 'edit'
  await saveDraft(h, 1, async () => { throw Error('offline') })
  assert.ok(dirty(h))
  assert.match(h.status[1], /offline/)
  await saveDraft(h, 1, async () => {})
  assert.equal(dirty(h), false)
})
