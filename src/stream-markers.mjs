import {randomUUID} from 'node:crypto';

export const MAX_MARKERS=500;
export const MAX_PLAYBACK_DELAY=120;
const fail=(status,message)=>Object.assign(new Error(message),{status});
const noteText=note=>typeof note==='string'?note.trim().slice(0,250):'';
const categories=new Set(['Action','RP Story','Shorts','Custom','Scene','Context']);
const category=v=>categories.has(v)?v:'Custom';
const VOD_UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function parseVodLink(value,username){
 if(typeof value!=='string'||value.length>1000)throw fail(400,'Paste the full Kick VOD link.');
 if(!value.trim())return '';
 let u;try{u=new URL(value.trim())}catch{throw fail(400,'Paste the full Kick VOD link.')}
 const match=/^\/([a-z0-9_-]+)\/videos\/([0-9a-f-]{36})\/?$/i.exec(u.pathname);
 if(!['https://kick.com','https://www.kick.com'].includes(u.origin)||u.username||u.password||!match||!VOD_UUID.test(match[2]))
  throw fail(400,'Use a Kick VOD URL: https://kick.com/your-channel/videos/video-id.');
 if(match[1].toLowerCase()!==String(username||'').toLowerCase())
  throw fail(400,'Choose a VOD from this channel.');
 return match[2].toLowerCase();
}
export function parseKickLive(payload,broadcasterId,now=Date.now()){
 if(!Array.isArray(payload?.data))throw fail(502,'Kick live status unavailable.');
 if(!payload.data.length)return null;
 const stream=payload.data.find(s=>String(s?.broadcaster_user?.id)===String(broadcasterId));
 if(!stream)throw fail(502,'Kick returned an unexpected channel.');
 const start=Date.parse(stream.started_at);
 if(typeof stream.id!=='string'||!stream.id||stream.id.length>100||!Number.isFinite(start)||start<Date.UTC(2020,0,1)||start>now)
  throw fail(502,'Kick has not provided a valid stream start time. Try again.');
 return {id:stream.id,startedAt:start,title:typeof stream.title==='string'?stream.title.slice(0,150):''};
}
export async function lookupKickLive(broadcasterId,token,fetcher=fetch){
 if(!/^\d+$/.test(String(broadcasterId)))throw fail(400,'Connect your Kick channel first.');
 const url=new URL('https://api.kick.com/public/v1/users/livestreams');
 url.searchParams.set('user_id',String(broadcasterId));
 const r=await fetcher(url,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(8000),redirect:'error'});
 if(!r.ok)throw fail(502,'Kick live status unavailable. Try again.');
 return parseKickLive(await r.json(),broadcasterId);
}
export function createStreamMarkers(db,lookup,clock=Date.now){
 // Only active writes occupy memory. No retained stream state or timers.
 const pending=new Set();
 const key=s=>'stream-markers:v1:'+s.id+':'+s.kick_user_id;
 async function read(s){
  const raw=await db.getSetting(key(s),'[]');
  const list=JSON.parse(raw||'[]');
  if(!Array.isArray(list))throw fail(500,'Marker history unavailable.');
  return list.slice(0,MAX_MARKERS);
 }
 async function save(s,list){await db.setSetting(key(s),JSON.stringify(list))}
 async function get(s){
  const markers=await read(s);
  try{const live=await lookup(s);return {markers,live,serverNow:clock(),liveStatus:live?'live':'offline'}}
  catch{return {markers,live:null,serverNow:clock(),liveStatus:'unknown'}}
 }
 async function change(s,body,markedAt=clock()){
  const k=key(s);
  if(pending.has(k))throw fail(409,'Another marker is being saved. Try again.');
  pending.add(k);
  try{
   const markers=await read(s);
   if(body.action==='vod'){
    if(typeof body.streamId!=='string'||!markers.some(m=>m.streamId===body.streamId))throw fail(404,'Stream session not found.');
    const vodId=parseVodLink(body.url,s.username);
    // A bounded field on the existing session markers; no extra database reads or polling.
    for(const m of markers)if(m.streamId===body.streamId){if(vodId)m.vodId=vodId;else delete m.vodId}
    await save(s,markers);
    return {markers};
   }
   if(['add','start','end'].includes(body.action)){
    if(body.action!=='end'&&markers.length>=MAX_MARKERS)throw fail(409,'Marker limit reached. Export or delete old markers first.');
    if(typeof body.note!=='string'&&body.note!==undefined)throw fail(400,'Invalid note.');
    const delay=body.delaySeconds===undefined?0:body.delaySeconds;
    if(!Number.isSafeInteger(delay)||delay<0||delay>MAX_PLAYBACK_DELAY)throw fail(400,'Playback delay must be a whole number from 0 to 120 seconds.');
    let live;try{live=await lookup(s)}catch{throw fail(502,'Could not verify the live stream with Kick. No marker was saved.')}
    if(!live)throw fail(409,'Your channel is offline. No marker was saved.');
    if(live.startedAt>markedAt)throw fail(409,'A new stream just started. Please add the marker again.');
    if(body.expectedStreamId&&body.expectedStreamId!==live.id)throw fail(409,'The stream changed. Refresh status and add the marker again.');
    const seconds=Math.max(0,Math.floor((markedAt-live.startedAt)/1000)-delay);
    const open=markers.find(m=>m.streamId===live.id&&m.category==='Scene'&&m.endSeconds==null);
    let marker;
    if(body.action==='end'){
     if(!open||open.id!==body.id)throw fail(409,'No open scene in this stream. Refresh the timeline.');
     if(seconds<open.seconds)throw fail(409,'Scene end cannot be before its start.');
     marker={...open,endSeconds:seconds,endedAt:markedAt};markers[markers.indexOf(open)]=marker;
    }else{
     if(body.action==='start'&&open)throw fail(409,'End the current scene first.');
     const cat=body.action==='start'?'Scene':body.category==='Scene'?'Custom':category(body.category);
     marker={id:randomUUID(),streamId:live.id,startedAt:live.startedAt,streamTitle:live.title,markedAt,seconds,note:noteText(body.note)||(cat==='Scene'?'RP Scene':''),category:cat,star:cat==='Shorts'||body.star===true,...(cat==='Scene'?{endSeconds:null}:{})};
     const linked=markers.find(m=>m.streamId===live.id&&VOD_UUID.test(m.vodId||''));
     if(linked)marker.vodId=linked.vodId;
     markers.unshift(marker);
    }
    await save(s,markers);return {markers,live,serverNow:clock(),liveStatus:'live',marker};
   }
   if(!['edit','delete','star'].includes(body.action)||typeof body.id!=='string')throw fail(400,'Invalid marker action.');
   const i=markers.findIndex(m=>m.id===body.id);
   if(i<0)throw fail(404,'Marker not found.');
   if(body.action==='delete')markers.splice(i,1);
   else if(body.action==='star')markers[i]={...markers[i],star:body.star===true};
   else {if(typeof body.note!=='string')throw fail(400,'Invalid note.');markers[i]={...markers[i],note:noteText(body.note)}}
   await save(s,markers);return {markers};
  }finally{pending.delete(k)}
 }
 // Reuse previously stored reward redemptions. No extra webhook writes or background jobs.
 async function activity(s,streamId){
  const markers=await read(s);
  const known=markers.filter(m=>m.streamId===streamId);
  let live=null;try{live=await lookup(s)}catch{}
  const current=live?.id===streamId?live:null;
  if(!current&&!known.length)throw fail(404,'Stream not found.');
  const start=current?.startedAt??known[0].startedAt;
  const end=current?clock():Math.max(...known.map(m=>m.endedAt||m.markedAt));
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)return {activity:[]};
  const result=await db.raw.execute({sql:`SELECT CAST((created_at-?)/60000 AS INTEGER) AS minute,COUNT(*) AS total
   FROM redemptions WHERE streamer_id=? AND created_at>=? AND created_at<=? AND status='accepted'
   AND source IN ('kick_webhook','kick_poll') GROUP BY minute HAVING COUNT(*)>=5 ORDER BY total DESC,minute ASC LIMIT 50`,args:[start,s.id,start,Math.min(end,start+86400000)]});
  return {activity:result.rows.map(r=>({seconds:Number(r.minute)*60,count:Number(r.total)})).sort((a,b)=>a.seconds-b.seconds),partial:!current,limited:end-start>86400000};
 }
 async function recordContext(s,note,markedAt=clock()){
  if(!s?.kick_user_id||s.is_demo)return false;
  try{await change(s,{action:'add',note,category:'Context'},markedAt);return true}catch{return false}
 }
 return {get,change,activity,recordContext};
}
