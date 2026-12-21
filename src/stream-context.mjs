// Bounded, per-channel settings; no polling, timers, media or additional SSE connections.
const presets=['gang','rp','custom'];
const defaults={
 gang:{title:'BCB GANG vs THE LOST MC',sub:'GANG WAR',accent:'#ff5968'},
 rp:{title:'HOSTAGE NEGOTIATION',sub:'RP SITUATION',accent:'#ffc269'},
 custom:{title:'Your custom message',sub:'STREAM UPDATE',accent:'#53fc18'}
};
const text=(v,f,n)=>typeof v==='string'?v.trim().slice(0,n):f;
const color=(v,f)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:f;
const num=(v,f,lo,hi)=>typeof v==='number'&&Number.isFinite(v)?Math.round(Math.max(lo,Math.min(hi,v))):f;
export function normalizeContext(raw){
 const profiles={};
 for(const p of presets){
  const a=raw?.profiles?.[p],d=defaults[p];
  const accent=color(a?.accent,d.accent);
  profiles[p]={title:text(a?.title,d.title,70)||d.title,sub:text(a?.sub,d.sub,80),accent,titleColor:color(a?.titleColor,'#f8f8fa'),subColor:color(a?.subColor,accent),statusColor:color(a?.statusColor,accent),background:color(a?.background,'#17171b')};
 }
 return {active:raw?.active===true,preset:presets.includes(raw?.preset)?raw.preset:'gang',size:num(raw?.size,100,30,100),x:num(raw?.x,50,0,100),y:num(raw?.y,100,0,100),profiles};
}
export function createStreamContext(db,hub){
 const pending=new Map(),key=id=>'context:v1:'+id;
 function ordered(id,fn){const p=(pending.get(id)||Promise.resolve()).catch(()=>{}).then(fn);pending.set(id,p);const done=()=>{if(pending.get(id)===p)pending.delete(id)};p.then(done,done);return p}
 async function read(id){const value=await db.getSetting(key(id));let raw;try{raw=JSON.parse(value||'null')}catch{}return normalizeContext(raw)}
 return {
  get:id=>ordered(id,async()=>({config:await read(id),sources:hub.getContextClientCount(id)})),
  set:(id,input)=>ordered(id,async()=>{const config=normalizeContext(input);await db.setSetting(key(id),JSON.stringify(config));return {config,sources:hub.context(id,config)}}),
  connect:(id,res)=>ordered(id,async()=>{const cfg=await read(id);if(res.destroyed)return;res._kbMeta.context=true;res.write('event: context\ndata: '+JSON.stringify(cfg)+'\n\n')})
 };
}
