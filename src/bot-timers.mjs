import {randomUUID} from 'node:crypto';
const prefix='bot-timers:v1:', minute=60000, minMinutes=5, maxMinutes=1440;
const bad=message=>Object.assign(Error(message),{status:400});
const empty=()=>({timers:[],lastDispatchAt:0});
function read(raw){return raw?JSON.parse(raw):empty()}
function normalize(timers, previous, now){
 if(!Array.isArray(timers)||timers.length>5)throw bad('Choose up to five timed messages.');
 const seen=new Set();
 return timers.map(t=>{
  if(!t||typeof t!=='object')throw bad('Invalid timer.');
  const message=typeof t.message==='string'?t.message.trim():'';
  if(!message||[...message].length>500||/[\x00-\x1f\x7f]/.test(message))throw bad('Enter a single-line message of 1–500 characters.');
  if(!Number.isInteger(t.minutes)||t.minutes<minMinutes||t.minutes>maxMinutes)throw bad('Choose an interval of 5–1440 minutes.');
  const old=previous.find(x=>x.id===t.id);
  if(t.id&&!old)throw bad('A message changed. Reload and try again.');
  const id=old?.id||randomUUID(),enabled=t.enabled===true;
  if(seen.has(id))throw bad('Duplicate timer.');
  seen.add(id);
  const same=old&&old.message===message&&old.minutes===t.minutes&&old.enabled===enabled;
  return {id,message,minutes:t.minutes,enabled,nextAt:enabled?(same?old.nextAt:now+t.minutes*minute):null,
   lastSentAt:same?old.lastSentAt??null:null,result:same?old.result??null:null};
 });
}
export function createBotTimers(db,send,now=Date.now){
 let ticking=false;
 async function get(id){return {timers:read(await db.getSetting(prefix+id,null)).timers,serverNow:now()}}
 async function save(id,body,canSend){
  if(String(body.streamerId)!==String(id))throw bad('Channel changed. Reload the Bot section.');
  const key=prefix+id,raw=await db.getSetting(key,null),before=read(raw);
  const timers=normalize(body.timers,before.timers,now());
  if(timers.some(t=>t.enabled)&&!canSend)throw bad('Connect Kick and authorize chat messages first.');
  if(!await db.swapSetting(key,raw,JSON.stringify({...before,timers})))throw bad('Timers changed. Reload and try again.');
  return {timers,serverNow:now()};
 }
 async function tick(){
  if(ticking)return;
  ticking=true;
  try{
   for(const {key,value} of await db.listBotTimerSettings()){
    let before;
    try{before=read(value)}catch{continue}
    if(before.lastDispatchAt&&now()-before.lastDispatchAt<minute)continue;
    const due=before.timers.filter(t=>t.enabled&&t.nextAt<=now()).sort((a,b)=>a.nextAt-b.nextAt)[0];
    if(!due)continue;
    const id=key.slice(prefix.length);
    // Persist the next timestamp before sending: no duplicates after restart or failed delivery.
    due.nextAt=now()+due.minutes*minute;
    due.result='pending';
    before.lastDispatchAt=now();
    const claimed=JSON.stringify(before);
    if(!await db.swapSetting(key,value,claimed))continue;
    try{
     const streamer=await db.getStreamerById(id);
     if(!streamer||!streamer.user_id||!streamer.access_token||streamer.is_demo||streamer.kick_reconnect)throw Error('Disconnected');
     if(await db.getSetting(key,null)!==claimed)continue;
     await send(streamer,due.message);
     due.lastSentAt=now();due.result='sent';
    }catch{due.result='not_sent'}
    await db.swapSetting(key,claimed,JSON.stringify(before));
   }
  }finally{ticking=false}
 }
 return {get,save,tick};
}
