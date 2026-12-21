import fs from 'node:fs'
import {inflateSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'
import {resolve} from 'node:path'

export class Refusal extends Error {}
function check(ok,reason='Cannot verify this repository. Use a local, unpacked SHA-1 repository with one parent.'){
  if(!ok)throw new Refusal(reason)
}
function read(parts,limit=131072){
  let path=resolve('..')
  for(const part of parts.slice(0,-1)){
    path+='/'+part
    check(fs.lstatSync(path).isDirectory())
  }
  const fd=fs.openSync(path+'/'+parts.at(-1),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
  try{
    const s=fs.fstatSync(fd)
    check(s.isFile()&&s.nlink===1&&s.size<=limit)
    return fs.readFileSync(fd)
  }finally{fs.closeSync(fd)}
}
export function compare(name){
  check(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(name),'Use an approved repository name only.')
  const git=(...parts)=>read(['approved',name,'.git',...parts])
  const ref=git('HEAD').toString().trim()
  check(/^ref: refs\/heads\/[\w-]+$/.test(ref),'Use a simple local branch with a loose ref.')
  const head=git(...ref.slice(5).split('/')).toString().trim()
  function obj(hash,type){
    check(/^[0-9a-f]{40}$/.test(hash))
    const raw=inflateSync(git('objects',hash.slice(0,2),hash.slice(2)),{maxOutputLength:131072})
    check(createHash('sha1').update(raw).digest('hex')===hash)
    const i=raw.indexOf(0)
    check(raw.subarray(0,i).toString()===type+' '+(raw.length-i-1))
    return raw.subarray(i+1)
  }
  function commit(hash){
    const headers=obj(hash,'commit').toString().split('\n\n')[0].split('\n')
    return {tree:headers[0].slice(5),parents:headers.filter(x=>x.startsWith('parent ')).map(x=>x.slice(7))}
  }
  function tree(hash){
    const entries=new Map()
    let b=obj(hash,'tree')
    while(b.length){
      const i=b.indexOf(0)
      check(i>0&&i+21<=b.length)
      const [mode,path]=b.subarray(0,i).toString().split(' ')
      check(mode==='100644'&&/^[a-zA-Z0-9_.-]+$/.test(path)&&mode+' '+path===b.subarray(0,i).toString()&&!entries.has(path),'Only flat static repositories with regular files are supported.')
      entries.set(path,b.subarray(i+1,i+21).toString('hex'))
      b=b.subarray(i+21)
    }
    return entries
  }
  const current=commit(head)
  check(current.parents.length===1,'A single parent is required for comparison.')
  const parent=current.parents[0],before=tree(commit(parent).tree),after=tree(current.tree)
  const changed=[...new Set([...before.keys(),...after.keys()])].filter(k=>before.get(k)!==after.get(k))
  check(changed.length===1&&changed[0]==='index.html'&&before.has('index.html')&&after.has('index.html'),head+' · Cannot link this change to a page. Only an edit to index.html alone is supported.')
  const pages=[before,after].map(t=>new TextDecoder('utf-8',{fatal:true}).decode(obj(t.get('index.html'),'blob')))
  for(const page of pages){
    check(page.length<32768&&!/<(?!\/?(?:html|head|title|style|body|header|footer|main|section|article|aside|div|span|h[1-6]|p|strong|em|b|ul|ol|li|br|hr|small|button|nav|a)\b|!doctype html>)/i.test(page)&&!/(?:\bon\w+\s*=|href|src|image-set|url\s*\(|@|\\|animation|transition|javascript:|password|private.key|token|secret|api.key)/i.test(page),head+' · Cannot safely preview this page. Use plain HTML with inline static CSS only.')
  }
  const [a,b]=pages.map(p=>p.split('\n'))
  check(a.length*b.length<300000,'Too many lines for an inline comparison.')
  const lcs=Array.from({length:a.length+1},()=>new Uint16Array(b.length+1))
  for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)
    lcs[i][j]=a[i]===b[j]?1+lcs[i+1][j+1]:Math.max(lcs[i+1][j],lcs[i][j+1])
  const lines=[]
  for(let i=0,j=0;i<a.length||j<b.length;){
    if(a[i]===b[j]){i++;j++;continue}
    if(j===b.length||(i<a.length&&lcs[i+1][j]>=lcs[i][j+1]))lines.push('- '+(i+1)+'  '+a[i++])
    else lines.push('+ '+(j+1)+'  '+b[j++])
  }
  const diff=lines.join('\n')
  check(diff.length<=1800,'Change too large for a safe inline review.')
  return {head,parent,pages,diff}
}

export async function record(name,dir,run){
  let data
  try{data=compare(name)}catch(e){if(e instanceof Refusal)throw e;throw new Refusal('Cannot read approved repository. Check its name, loose objects and permissions.')}
  const {head,parent,pages,diff}=data
  const browser=await chromium.launch({chromiumSandbox:process.env.BIP_OS_SANDBOX!=='1',channel:process.env.BIP_BROWSER||'chrome',timeout:15000,
    args:['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND']})
  try{
    const context=await browser.newContext({viewport:{width:960,height:540},javaScriptEnabled:false,offline:true,serviceWorkers:'block'})
    await context.route('**/*',r=>r.abort())
    let previous
    for(let j=0;j<2;j++){
      const p=await context.newPage()
      p.setDefaultTimeout(5000)
      await p.setContent('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;">'+pages[j].replace(/^<!doctype html>/i,''))
      const first=await p.screenshot()
      if(j)check(!first.equals(previous),head+' · No visible change in the 960 × 540 viewport. No video created.')
      previous=first
      for(let k=0;k<12;k++){
        const frame=await p.screenshot({timeout:3000})
        check(frame.equals(first),'Preview changed between frames. Cannot verify a stable page.')
        fs.writeFileSync(dir+'/frame'+(12*j+k)+'.png',frame)
        await new Promise(done=>setTimeout(done,200))
      }
      await p.close()
    }
  }finally{await browser.close()}
  await run('ffmpeg',['-v','error','-framerate','4','-i','frame%d.png','-c:v','libx264','-pix_fmt','yuv420p','upload.mp4'],dir)
  return {head,parent,diff}
}
