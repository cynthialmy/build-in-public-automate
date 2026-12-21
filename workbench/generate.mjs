import {createHash} from 'node:crypto'
import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {record,Refusal} from './repo.mjs'
const cli=fileURLToPath(new URL('../dist/index.js',import.meta.url))
const python='python3'
const localClip = label => /^[^/\\\x00-\x1f]{1,255}\.mp4$/i.test(label)
let busy=false
function run(bin,args,cwd,compare=false) {
  return new Promise((ok,fail)=>{
    const p=spawn(bin,args,{cwd,detached:true,stdio:['ignore','pipe','ignore'],env:{...process.env,TMPDIR:cwd,BIP_COMPARE:compare?"1":"0"}})
    let out=''
    p.stdout.on('data',b=>out+=b)
    const timer=setTimeout(()=>{try{process.kill(-p.pid,'SIGKILL')}catch{}},120000)
    p.on('error',fail)
    p.on('close',code=>{clearTimeout(timer);code===0?ok(out):fail(Error())})
  })
}
export async function generate(req,send,repo=false) {
  const mode=repo?'music':req.headers['x-audio-mode'] ?? 'music'
  if(!['music','original'].includes(mode))return send(400,'Choose an audio mode.')
  if(busy)return send(409,'Studio is busy. Try again shortly.')
  const size=Number(req.headers['content-length'])
  if(!(size>0 && size<=64*1024*1024))return send(413,'Choose a nonempty MP4 up to 64 MiB.')
  if(repo && (size>48||req.headers['content-type']!=='text/plain'))return send(400,'Use a short repository name.')
  if(!repo&&req.headers['content-type']!=='video/mp4')return send(415,'Choose an MP4.')
  busy=true
  let dir, message='Cannot decode this MP4. Use a 1–60 second H.264 video up to 1920 × 1080.'
  try {
    dir=fs.mkdtempSync(resolve('.job-'))
    const raw=dir+'/upload.mp4'
    let comparison, sourceLabel
    if(repo){
      message='Recording failed. Check Chrome and FFmpeg installation.'
      let name=''
      for await(const chunk of req)name+=chunk
      comparison=await record(name,dir,run)
      sourceLabel=name
    }else{
    const label=decodeURIComponent(req.headers['x-clip-name'] || '')
    if(localClip(label))sourceLabel=label
    const f=fs.openSync(raw,'wx')
    try{for await(const chunk of req) fs.writeFileSync(f,chunk)}finally{fs.closeSync(f)}
    }
    const head=fs.readFileSync(raw).subarray(4,12).toString('latin1')
    if(!/^ftyp(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV)/.test(head))throw Error()
    const input=['-protocol_whitelist','file','-f','mov','-enable_drefs','0','-use_absolute_path','0','-i',raw]
    const probe=JSON.parse(await run('ffprobe',['-v','error','-of','json','-show_entries','stream=codec_type,start_time,codec_name,width,height,duration:format=duration',...input],dir))
    const v=probe.streams.find(s=>s.codec_type==='video')
    if(mode==='original'&&!probe.streams.some(s=>s.codec_type==='audio'))
      return send(422,'No audio track found. Choose another MP4 or turn off Keep original audio to use music.')
    if(!(v.codec_name==='h264' && v.width*v.height<=2073600 && v.width<=1920 && v.height<=1920 && probe.format.duration>=1 && probe.format.duration<=60))throw Error()
    const src=dir+'/clip.mp4'
    await run('ffmpeg',['-v','error','-xerror','-threads','2',...input,'-map','0:v:0','-an','-map_metadata','-1','-map_chapters','-1','-t','60','-vf','setpts=PTS-STARTPTS,fps=24,scale=trunc(iw/2)*2:trunc(ih/2)*2','-pix_fmt','yuv420p','-c:v','libx264','-threads','2',src],dir)
    message='Studio could not render this clip. Try again or choose another video.'
    if(repo)fs.writeFileSync(src+'.comparison',comparison.parent+' '+comparison.head)
    await run(process.execPath,[cli,'studio',src,'--out',dir,'--python',python],dir,repo)
    const id=fs.readdirSync(dir).find(x=>/^studio-[A-Za-z0-9]{6}$/.test(x))
    if(!id || fs.readdirSync('.').includes(id))throw Error()
    const root=dir+'/'+id, name=id+'/render/preview.mp4'
    const posts=root+'/posts'
    const file=posts+'/'+fs.readdirSync(posts).find(x=>/^draft-[0-9T-]+\.json$/.test(x))
    const draft=JSON.parse(fs.readFileSync(file))
    if(draft.attachments[0]!==dir+'/'+name || !['x','linkedin'].every(k=>draft.posts.some(p=>p.platform===k&&p.text)))throw Error()
    const movie=dir+'/'+name
    const inspect=async path=>JSON.parse(await run('ffprobe',['-v','error','-of','json','-show_entries','stream=codec_type,duration,start_time',path],dir)).streams
    if(mode==='original'){
      message='Cannot preserve this audio track. Try another MP4.'
      const duration=Number((await inspect(movie)).find(s=>s.codec_type==='video').duration)
      const start=Number(v.start_time ?? 0)
      if(!Number.isFinite(start)||!(duration>0&&duration<=60.1))throw Error()
      // Keep timestamps relative to the first video frame, including delayed sound.
      const out=dir+'/original.mp4'
      await run('ffmpeg',['-v','error','-xerror','-copyts','-i',movie,...input,
        '-map','0:v:0','-map','1:a:0','-map_metadata','-1','-map_chapters','-1',
        '-c:v','copy','-af',`asetpts=PTS-(${start})/TB,aresample=48000:async=1:first_pts=0,apad`,
        '-c:a','aac','-b:a','192k','-t',String(duration),'-movflags','+faststart',out],dir)
      const tracks=await inspect(out)
      if(tracks.length!==2 || !tracks.every(t=>Math.abs(t.duration-duration)<0.06 && Math.abs(t.start_time)<0.05))throw Error()
      fs.renameSync(out,movie)
      fs.unlinkSync(root+'/render/music.wav')
    }
    draft.sourceLabel=sourceLabel
    draft.comparison=comparison
    draft.audioMode=mode
    draft.hash=createHash('sha256').update(fs.readFileSync(movie)).digest('hex')
    draft.attachments=[resolve(name)]
    fs.writeFileSync(file,JSON.stringify(draft))
    const streams=await run('ffprobe',['-v','error','-show_entries','stream=codec_type',dir+'/'+name],dir)
    if(!streams.includes('audio')||!streams.includes('video')||(mode==='music'&&!fs.statSync(root+'/render/music.wav').size)||!JSON.parse(fs.readFileSync(root+'/render/cues.json')).length)throw Error()
    fs.unlinkSync(root+'/index.html')
    fs.renameSync(root,id)
    return send(201,name)
  } catch (e){return send(422,e instanceof Refusal?e.message:message)}
  finally {busy=false;if(dir)fs.rmSync(dir,{recursive:true,force:true})}
}
