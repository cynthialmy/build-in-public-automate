import { createServer } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'

import {generate} from './generate.mjs'
const base='data'
try{mkdirSync(base,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
if (!lstatSync(base).isDirectory()) throw Error()
process.chdir(base)
const port = Number(process.argv[3] || 48772)
let host
const digest = value => createHash('sha256').update(value).digest('hex')
function read(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (!fstatSync(fd).isFile()) throw Error()
    return readFileSync(fd)
  } finally { closeSync(fd) }
}
function directories() {
  for (const path of ['media', 'drafts']) {
    if (!lstatSync(path).isDirectory()) throw Error('Expected local directory')
  }
}
try { mkdirSync('media') } catch (err) { if (err.code !== 'EEXIST') throw err }
try { mkdirSync('drafts') } catch (err) { if (err.code !== 'EEXIST') throw err }
directories()
const state = read(new URL('./state.mjs', import.meta.url))
const html = read(new URL('./index.html', import.meta.url))
const localName = name => typeof name === 'string' && /^[^/\\\0]+\.mp4$/i.test(name)
const platforms = ['x', 'linkedin']
const file = (name, platform) => 'drafts/' + digest(name) + '-' + platform + '.json'
const runPattern = /^studio-[a-zA-Z0-9]{6}$/
const studioName = name => typeof name === 'string' &&
  runPattern.test(name.split('/')[0]) && name === name.split('/')[0] + '/render/preview.mp4'
const valid = name => studioName(name) || localName(name)
function directory(path) {
  if (!lstatSync(path).isDirectory()) throw Error('Unsafe directory')
}
function movie(name) {
  if (!studioName(name)) {
    if (!localName(name)) throw Error('Invalid name')
    return read('media/' + name)
  }
  const run = name.split('/')[0]
  directory(run)
  directory(run + '/render')
  return read(name)
}
const playable = bytes => bytes.toString('ascii',4,8) === 'ftyp' &&
  bytes.includes('moov') && bytes.includes('vide')

// Only discover immediate Studio outputs. JSON paths are compared, never opened.
function discover(names,modes) {
  const errors = new Map()
  for (const entry of readdirSync('.', {withFileTypes:true})) {
    const run = entry.name
    if (!entry.isDirectory() || !runPattern.test(run)) continue
    const name = run + '/render/preview.mp4'
    names.add(name)
    try {
      directory(run)
      directory(run + '/posts')
      const files = readdirSync(run + '/posts').filter(f => /^draft-[0-9T-]+\.json$/.test(f))
      if (files.length !== 1) throw Error()
      const source = JSON.parse(read(run + '/posts/' + files[0]))
      if (source.status !== 'draft' || !Array.isArray(source.attachments) ||
          source.attachments.length !== 1 || source.attachments[0] !== process.cwd() + '/' + name ||
          !Array.isArray(source.posts) || source.posts.length !== 2) throw Error()
      modes.set(name,{generatedAt:Date.parse(source.createdAt),sourceLabel:source.sourceLabel,audioMode:source.audioMode,comparison:source.comparison})
      const pair = platforms.map(platform => {
        const post = source.posts.find(p => p.platform === platform)
        if (typeof post?.text !== 'string') throw Error()
        return {platform,text:post.text,attachments:[name]}
      })
      let bytes
      try { bytes = movie(name) } catch { continue }
      if (!playable(bytes)) continue
      const hash = digest(bytes)
      if (source.hash !== undefined && source.hash !== hash) throw Error()
      for (const post of pair) {
        const path = file(name,post.platform)
        try {
          writeFileSync(path,JSON.stringify({...post,hash},null,2),{flag:'wx'})
        } catch (err) {
          if (err.code !== 'EEXIST') throw err
        }
      }
    } catch {
      errors.set(name,'Cannot import Studio output. Check the draft and attachment path.')
    }
  }
  return errors
}

function library() {
  const names = new Set(readdirSync('media', {withFileTypes:true})
    .filter(entry => entry.isFile() && valid(entry.name)).map(entry => entry.name))
  const modes=new Map()
  const errors = discover(names,modes)
  const posts = new Map()
  for (const filename of readdirSync('drafts')) {
    if (!/^[a-f0-9]{64}-(x|linkedin)\.json$/.test(filename)) continue
    const path = 'drafts/' + filename
    const post = JSON.parse(read(path))
    const [name] = post.attachments
    if (!Array.isArray(post.attachments) || post.attachments.length !== 1 || !valid(name) || !platforms.includes(post.platform) || path !== file(name, post.platform)
        || typeof post.text !== 'string') throw Error()
    names.add(name)
    posts.set(path, post)
  }
  return [...names].sort().map(name => {
    if (errors.has(name)) return {name, drafts:[],hash:null,error:errors.get(name)}
    let hash = null
    try {
      const bytes = movie(name)
      if (bytes.length) {
        if (!playable(bytes))
          return {name, drafts:platforms.map(p => posts.get(file(name,p))), hash:null, error:'Invalid MP4. Check the video file.'}
        hash = digest(bytes)
      }
    } catch {}
    const drafts = platforms.map(p => posts.get(file(name,p)))
    const changed = drafts.some(d => d && d.hash !== hash)
    const generatedAt = modes.get(name)?.generatedAt
    const created = Number.isSafeInteger(generatedAt) ? generatedAt : hash ?
      lstatSync(studioName(name) ? name.split('/')[0] : 'media/' + name).birthtimeMs : 0
    return {name, created, ...modes.get(name), drafts, hash: changed ? null : hash,
      error: !hash ? 'Missing or empty video. Restore the original file.' : changed ? 'Video changed. Restore the original file.' : ''}
  })
}

const server = createServer(async (req,res) => {
  const send = (code, body, type = 'text/plain; charset=utf-8', headers = {}) => {
    res.writeHead(code, {'Content-Type':type, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'",
      'Cross-Origin-Resource-Policy':'same-origin', ...headers})
    res.end(body)
  }
  try {
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
      return send(403,'Access denied')
    directories()
    const url = new URL(req.url, 'http://' + host)
    if(req.method==='POST'){
      if(req.headers.origin!=='http://'+host)return send(403,'Access denied')
      if(url.pathname==='/repo')return await generate(req,send,true)
      if(url.pathname==='/generate')return await generate(req,send)
    }
    if (req.method === 'GET') {
      if (url.pathname === '/state.mjs') return send(200,state,'text/javascript')
      if (url.pathname === '/') return send(200,html,'text/html; charset=utf-8')
      if (url.pathname === '/library') return send(200,JSON.stringify(library()),'application/json')
      const name = url.searchParams.get('name')
      if (url.pathname === '/movie' && valid(name)) {
        const bytes = movie(name)
        if (library().find(v => v.name === name)?.hash !== digest(bytes) || digest(bytes) !== url.searchParams.get('hash')) return send(409,'Video changed')
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
        const headers = {'Accept-Ranges':'bytes'}
        if (!range) return send(200,bytes,'video/mp4',headers)
        const start = Number(range[1]), end = Math.min(Number(range[2] || Infinity),bytes.length-1)
        if (start > end) return send(416,'')
        return send(206,bytes.subarray(start,end+1),'video/mp4',
          {...headers,'Content-Range':`bytes ${start}-${end}/${bytes.length}`})
      }
    }
    if (req.method !== 'POST' || url.pathname !== '/save' ||
        req.headers['content-type'] !== 'application/json') return send(404,'')
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 100000) return send(413,'Draft too long')
    }
    const {name,platform,text,hash} = JSON.parse(body)
    if (!valid(name) || !platforms.includes(platform) || typeof text !== 'string' || !text.trim())
      return send(400,'Enter text and choose a video.')
    const item = library().find(v => v.name === name)
    if (!item?.hash || item.hash !== hash) return send(409,'Video missing or changed. Restore it and refresh.')
    const path = file(name,platform)
    const tmp = path + randomUUID()
    try {
      writeFileSync(tmp,JSON.stringify({platform,text,attachments:[name],hash},null,2),{flag:'wx'})
      renameSync(tmp,path)
    } catch (err) {
      try { unlinkSync(tmp) } catch {}
      throw err
    }
    send(200,'Saved locally')
  } catch { send(500,'Cannot read or write local files. Check drafts and videos.') }
})
server.listen(port, '127.0.0.1', () => {
  host = '127.0.0.1:' + server.address().port
  console.log('http://' + host)
})
