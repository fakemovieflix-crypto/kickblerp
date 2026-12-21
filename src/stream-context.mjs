// Bounded, per-channel settings; compressed inline logos, no polling, timers or additional SSE connections.
const presets=['gang','rp','custom','prediction'];
const names={gang:'Gang War',rp:'RP Situation',custom:'Custom Text',prediction:'Kick Prediction'};
export const MAX_CUSTOM_CONTEXT_PRESETS=8;
const defaults={
 gang:{title:'BCB GANG vs THE LOST MC',sub:'GANG WAR',accent:'#ff5968'},
 rp:{title:'HOSTAGE NEGOTIATION',sub:'RP SITUATION',accent:'#ffc269'},
 custom:{title:'Your custom message',sub:'STREAM UPDATE',accent:'#53fc18'},
 prediction:{title:'Your prediction question',sub:'PREDICTION ACTIVE',accent:'#ad8aff'}
};
const text=(v,f,n)=>typeof v==='string'?v.trim().slice(0,n):f;
const color=(v,f)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:f;
export const CONTEXT_MOTIONS=['auto','left','right','top','bottom','top-left','top-right','bottom-left','bottom-right','zoom','fade','original'];
const num=(v,f,lo,hi)=>typeof v==='number'&&Number.isFinite(v)?Math.round(Math.max(lo,Math.min(hi,v))):f;
// Restrict to small static WebP produced by the client canvas; never fetch arbitrary URLs.
export const MAX_CONTEXT_LOGO_CHARS=16000;
function logo(v){
 if(typeof v!=='string'||v.length>MAX_CONTEXT_LOGO_CHARS||!/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(v))return '';
 const b=Buffer.from(v.slice(23),'base64');
 if(b.length<25||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WEBP'||b.readUInt32LE(4)!==b.length-8)return '';
 let w=0,h=0;
 for(let pos=12;pos+8<=b.length;){
  const type=b.toString('ascii',pos,pos+4),len=b.readUInt32LE(pos+4),off=pos+8;
  if(off+len>b.length)return '';
  if(type==='ANIM'||type==='ANMF')return '';
  if(type==='VP8X'&&len>=10){if(b[off]&2)return '';w=b.readUIntLE(off+4,3)+1;h=b.readUIntLE(off+7,3)+1}
  else if(type==='VP8L'&&len>=5&&b[off]===0x2f){const bits=b.readUInt32LE(off+1);w=(bits&0x3fff)+1;h=((bits>>>14)&0x3fff)+1}
  else if(type==='VP8 '&&len>=10&&b[off+3]===0x9d&&b[off+4]===1&&b[off+5]===0x2a){w=b.readUInt16LE(off+6)&0x3fff;h=b.readUInt16LE(off+8)&0x3fff}
  if(w>192||h>192)return '';
  pos=off+len+(len&1);
 }
 return w>0&&h>0?v:'';
}
export function normalizeContext(raw){
 const profiles={};
 const extra=Object.keys(raw?.profiles||{}).filter(k=>/^saved-[a-z0-9]{1,32}$/.test(k)).slice(0,MAX_CUSTOM_CONTEXT_PRESETS);
 for(const p of [...presets,...extra]){
  const a=raw?.profiles?.[p],kind=presets.includes(p)?p:presets.includes(a?.kind)?a.kind:'custom',d=defaults[kind];
  const accent=color(a?.accent,d.accent);
  profiles[p]={name:names[p]||text(a?.name,'Saved preset',32)||'Saved preset',kind,motion:CONTEXT_MOTIONS.includes(a?.motion)?a.motion:'auto',opacity:num(a?.opacity,100,0,100),size:num(a?.size,num(raw?.size,100,30,100),30,100),x:num(a?.x,num(raw?.x,50,0,100),0,100),y:num(a?.y,num(raw?.y,100,0,100),0,100),title:text(a?.title,d.title,70)||d.title,sub:text(a?.sub,d.sub,80),accent,titleColor:color(a?.titleColor,'#f8f8fa'),subColor:color(a?.subColor,accent),statusColor:color(a?.statusColor,accent),background:color(a?.background,'#17171b'),leftEnabled:a?.leftEnabled!==false,rightEnabled:a?.rightEnabled===true,leftLogo:logo(a?.leftLogo),rightLogo:logo(a?.rightLogo),leftFit:a?.leftFit==='contain'?'contain':'cover',rightFit:a?.rightFit==='contain'?'contain':'cover',showStatus:a?.showStatus!==false};
 }
 const preset=Object.hasOwn(profiles,raw?.preset)?raw.preset:'gang',p=profiles[preset];
 return {active:raw?.active===true,preset,size:p.size,x:p.x,y:p.y,profiles};
}
export function overlayContext(config){const p=config.profiles[config.preset];return {active:config.active,preset:config.preset,size:config.size,x:config.x,y:config.y,profiles:{[config.preset]:{...p,leftLogo:config.active&&p.leftEnabled?p.leftLogo:'',rightLogo:config.active&&p.rightEnabled?p.rightLogo:''}}}}
// Drafts and the explicitly published snapshot are independent. Legacy active flags
// are intentionally ignored: users must press ON after this migration.
export function createStreamContext(db,hub){
 const pending=new Map(),key=id=>'context:v1:'+id;
 function ordered(id,fn){const p=(pending.get(id)||Promise.resolve()).catch(()=>{}).then(fn);pending.set(id,p);const done=()=>{if(pending.get(id)===p)pending.delete(id)};p.then(done,done);return p}
 async function read(id){
  const value=await db.getSetting(key(id));let raw;try{raw=JSON.parse(value||'null')}catch{}
  const draft=normalizeContext(raw?.schema===3?raw.draft:raw);draft.active=false;
  const live=raw?.schema===3&&raw.live?.active===true?overlayContext(normalizeContext(raw.live)):null;
  return {draft,live};
 }
 const reply=(id,record,sources=hub.getContextClientCount(id))=>({config:{...record.draft,active:!!record.live},liveName:record.live?.profiles?.[record.live.preset]?.name||'',sources});
 const sendState=(id,record)=>hub.context(id,record.live||overlayContext({...record.draft,active:false}));
 const save=(id,record)=>db.setSetting(key(id),JSON.stringify({schema:3,...record}));
 return {
  get:id=>ordered(id,async()=>reply(id,await read(id))),
  set:(id,action,input)=>ordered(id,async()=>{
   if(!['save','on','off','test'].includes(action))throw Object.assign(Error('Refresh the dashboard and choose an explicit action.'),{status:409});
   const record=await read(id);
   if(action==='off'){
    record.live=null;await save(id,record);return reply(id,record,sendState(id,record));
   }
   if(!input||typeof input!=='object'||input.schema!==3)throw Object.assign(Error('Refresh the dashboard before changing saved presets.'),{status:409});
   const draft=normalizeContext(input);draft.active=false;
   if(action==='test'){
    if(record.live)throw Object.assign(Error('Turn the live context OFF before testing.'),{status:409});
    const sent=hub.contextTest(id,overlayContext({...draft,active:true}));
    return reply(id,record,sent);
   }
   record.draft=draft;
   if(action==='on')record.live=overlayContext({...draft,active:true});
   await save(id,record);
   return action==='on'?reply(id,record,sendState(id,record)):reply(id,record);
  }),
  connect:(id,res,testCapable=false)=>ordered(id,async()=>{
   const record=await read(id);if(res.destroyed)return;
   res._kbMeta.context=true;res._kbMeta.contextTest=testCapable===true;
   res.write('event: context\ndata: '+JSON.stringify(record.live||overlayContext({...record.draft,active:false}))+'\n\n');
  })
 };
}
