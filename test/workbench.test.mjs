import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {compare} from '../workbench/repo.mjs'

test('only compares safe, committed root pages from the approved directory', t => {
  const original = process.cwd()
  const root = mkdtempSync(join(tmpdir(), 'workbench-'))
  t.after(() => {
    process.chdir(original)
    rmSync(root, {recursive:true, force:true})
  })
  const repo = join(root, 'approved', 'demo')
  mkdirSync(repo, {recursive:true})
  mkdirSync(join(root, 'data'))
  process.chdir(join(root, 'data'))
  const git = (...args) => execFileSync('git', args, {cwd:repo, encoding:'utf8'}).trim()
  git('init','-q','-b','main')
  git('config','user.name','Fixture')
  git('config','user.email','fixture@example.invalid')
  function commit(html, file='index.html') {
    writeFileSync(join(repo,file),html)
    git('add',file)
    git('commit','-qm','fixture')
    return git('rev-parse','HEAD')
  }
  const parent = commit('<p>Old</p>')
  assert.throws(() => compare('demo'), /single parent/)
  const head = commit('<p>New</p>')
  writeFileSync(join(repo,'index.html'),'<p>Uncommitted</p>')
  const result = compare('demo')
  assert.equal(result.head,head)
  assert.equal(result.parent,parent)
  assert.deepEqual(result.pages,['<p>Old</p>','<p>New</p>'])
  assert.match(result.diff,/Old.*\n.*New/)
  assert.throws(() => compare('../demo'), /name only/)
  commit('No page change','notes.txt')
  assert.throws(() => compare('demo'), /Cannot link/)
  for(const css of ['image-set("remote" 1x)','-webkit-IMAGE-SET("remote" 2x)']){
    commit('<style>body{background:'+css+'}</style>')
    assert.throws(() => compare('demo'), /safely preview/)
    commit('<p>Reset</p>'+css.length)
  }
  commit('<script>throw Error()</script>')
  assert.throws(() => compare('demo'), /safely preview/)
})
