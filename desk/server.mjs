import { createServer } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'

const port = Number(process.argv[2] || 4173)
const host = '127.0.0.1:' + port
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
if (!lstatSync('media').isDirectory()) throw Error('Missing media directory')
try { mkdirSync('drafts') } catch (err) { if (err.code !== 'EEXIST') throw err }
directories()
const html = read(new URL('./index.html', import.meta.url))
const valid = name => typeof name === 'string' && /^[^/\0]+\.mp4$/i.test(name)
const platforms = ['x', 'linkedin']
const file = (name, platform) => 'drafts/' + digest(name) + '-' + platform + '.json'
function library() {
  const names = new Set(readdirSync('media', {withFileTypes:true})
    .filter(entry => entry.isFile() && valid(entry.name)).map(entry => entry.name))
  const posts = new Map()
  for (const filename of readdirSync('drafts')) {
    if (!/^[a-f0-9]{64}-(x|linkedin)\.json$/.test(filename)) continue
    const path = 'drafts/' + filename
    const post = JSON.parse(read(path))
    const [name] = post.attachments
    if (!valid(name) || !platforms.includes(post.platform) || path !== file(name, post.platform)
        || typeof post.text !== 'string') throw Error()
    names.add(name)
    posts.set(path, post)
  }
  return [...names].sort().map(name => {
    let hash = null
    try {
      const bytes = read('media/' + name)
      if (bytes.length) {
        if (bytes.toString('ascii',4,8) !== 'ftyp' || !bytes.includes('moov') || !bytes.includes('vide'))
          return {name, drafts:platforms.map(p => posts.get(file(name,p))), hash:null, error:'无效视频，请检查 MP4 文件'}
        hash = digest(bytes)
      }
    } catch {}
    const drafts = platforms.map(p => posts.get(file(name,p)))
    const changed = drafts.some(d => d && d.hash !== hash)
    return {name, drafts, hash: changed ? null : hash,
      error: !hash ? '附件缺失或为空，请恢复原文件' : changed ? '附件内容已变化，请恢复原文件' : ''}
  })
}

createServer(async (req,res) => {
  const send = (code, body, type = 'text/plain; charset=utf-8', headers = {}) => {
    res.writeHead(code, {'Content-Type':type, 'Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'",
      'Cross-Origin-Resource-Policy':'same-origin', ...headers})
    res.end(body)
  }
  try {
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
      return send(403,'拒绝访问')
    directories()
    const url = new URL(req.url, 'http://' + host)
    if (req.method === 'GET') {
      if (url.pathname === '/') return send(200,html,'text/html; charset=utf-8')
      if (url.pathname === '/library') return send(200,JSON.stringify(library()),'application/json')
      const name = url.searchParams.get('name')
      if (url.pathname === '/movie' && valid(name)) {
        const bytes = read('media/' + name)
        if (digest(bytes) !== url.searchParams.get('hash')) return send(409,'附件已变化')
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
      if (body.length > 100000) return send(413,'文案过长')
    }
    const {name,platform,text,hash} = JSON.parse(body)
    if (!valid(name) || !platforms.includes(platform) || typeof text !== 'string' || !text.trim())
      return send(400,'请输入文案并选择视频')
    const item = library().find(v => v.name === name)
    if (!item?.hash || item.hash !== hash) return send(409,'附件缺失或已变化，请恢复后刷新')
    const path = file(name,platform)
    const tmp = path + randomUUID()
    try {
      writeFileSync(tmp,JSON.stringify({platform,text,attachments:[name],hash},null,2),{flag:'wx'})
      renameSync(tmp,path)
    } catch (err) {
      try { unlinkSync(tmp) } catch {}
      throw err
    }
    send(200,'已保存到本机')
  } catch { send(500,'本地文件读取或写入失败，请检查附件与草稿') }
}).listen(port,'127.0.0.1',()=>console.log('http://' + host))
