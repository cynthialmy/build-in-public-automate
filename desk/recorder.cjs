// Start after navigation, before interaction. Capture the tab only.
const fs=require('node:fs'), {execFileSync}=require('node:child_process')
const {createHash}=require('node:crypto')
module.exports=async function record(page,dir){
 const frames=[], events=[]
 const actions=new Set(['edit','click','saved','rejected','empty','unknown'])
 fs.mkdirSync(dir+'/frames')
 await page.exposeFunction('recordAction',(action,platform,time)=>{
   if(!Number.isSafeInteger(time))return
   if(action==='play'?platform!=='':!actions.has(action)||!['X','LinkedIn'].includes(platform))return
   events.push({time,action,platform})
 })
 let running=true
 async function capture(){
   const time=Date.now()
   const data=await page.screenshot({type:'jpeg',quality:92})
   const file='frames/'+frames.length+'.jpg'
   fs.writeFileSync(dir+'/'+file,data)
   frames.push({time,file})
 }
 await capture()
 const origin=frames[0].time
 const loop=(async()=>{while(running){await capture();await new Promise(r=>setTimeout(r,36))}})()
 return async()=>{
   running=false
   await loop
   const end=Date.now()
   // Quantize absolute frame positions rather than rounding each interval.
   const timeline=new Map()
   for(const frame of frames)timeline.set(Math.round((frame.time-origin)/40),frame.file)
   const lines=[...timeline].map(([tick,file],i,list)=>
      "file '"+file+"'\nduration "+Math.max(1,(list[i+1]?.[0]??Math.ceil((end-origin)/40))-tick)*.04)
   lines.push("file '"+frames.at(-1).file+"'")
   fs.writeFileSync(dir+'/frames.txt',lines.join('\n')+'\n')
   fs.writeFileSync(dir+'/clock.json',JSON.stringify({origin,end,frames},null,2))
   execFileSync('ffmpeg',['-v','error','-f','concat','-safe','0','-i','frames.txt','-vf','fps=25','-pix_fmt','yuv420p','-c:v','libx264','-crf','16','raw.mp4'],{cwd:dir})
   const sha256=createHash('sha256').update(fs.readFileSync(dir+'/raw.mp4')).digest('hex')
   const list=events.map(({time,action,platform})=>({ms:time-origin,action,platform}))
   fs.writeFileSync(dir+'/raw.mp4.events.json',JSON.stringify({sha256,events:list},null,2),{flag:'wx'})
 }
}
