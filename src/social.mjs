const ids=['kick','youtube','discord','instagram'];
const positions=['bottom-left','bottom-center','bottom-right','top-left','top-center','top-right'];
function fail(error){throw Object.assign(new Error(error),{status:400})}
export function normalizeSocial(input){
 const size=input?.size===undefined?100:input.size;
 if(!Number.isInteger(size)||size<30||size>100)fail('Choose an overlay size from 30% to 100%.');
 const minutes=input?.minutes,position=input?.position;
 if(!Number.isInteger(minutes)||minutes<1||minutes>1440)fail('Choose a whole number of minutes from 1 to 1440.');
 if(!positions.includes(position)||!['rotate','all',...ids].includes(input.mode))fail('Select a valid position and playback mode.');
 const cards={};
 for(const id of ids){
  const v=input.cards?.[id]||{};
  const name=typeof v.name==='string'?v.name.trim():'';
  if(name.length>40||/[\x00-\x1f\x7f]/.test(name))fail('Use up to 40 characters per name.');
  const photo=v.photo??'';
  if(photo){
   if(typeof photo!=='string'||photo.length>90000||!/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo))fail('Choose a smaller image.');
   const bytes=Buffer.from(photo.split(',')[1],'base64');
   if(bytes.length<20||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP')fail('Invalid image.');
  }else if(photo!=='')fail('Invalid image.');
  const accent=v.accent??'',surface=v.surface??'brand';
  if(typeof accent!=='string'||(accent&&!/^#[0-9a-f]{6}$/i.test(accent)))fail('Choose a valid accent color.');
  if(!['brand','midnight','charcoal','plum'].includes(surface))fail('Choose a card background.');
  const opacity=v.opacity??100;if(!Number.isInteger(opacity)||opacity<0||opacity>100)fail('Choose background opacity from 0 to 100%.');
  cards[id]={name,photo,enabled:v.enabled!==false,accent,surface,opacity};
 }
 const auto=input.auto===true;
 if(auto&&!ids.some(id=>cards[id].enabled&&cards[id].name&&(!ids.includes(input.mode)||id===input.mode)))fail('Enable a platform and add its name for automatic playback.');
 return {minutes,position,size,auto,mode:input.mode,cards};
}
export function socialService(db,hub,now=Date.now){
 const schedules=new Map();
 const connected=id=>hub.getSocialClientCount?.(id)||0;
 const paused=id=>!!hub.getQueueState?.(id)?.paused;
 function active(config){return ids.filter(id=>config.cards[id]?.name&&config.cards[id].enabled!==false&&(!ids.includes(config.mode)||id===config.mode))}
 function sync(id,config){
  if(!connected(id)||!config.auto||!active(config).length){schedules.delete(id);return}
  const previous=schedules.get(id);
  const same=previous?.config.minutes===config.minutes&&previous?.config.mode===config.mode;
  schedules.set(id,{config,nextAt:same?previous.nextAt:now()+config.minutes*60000,rotation:same?previous.rotation:0,lastSentAt:previous?.lastSentAt??null});
 }
 function timer(id,config){
  const current=schedules.get(id),sources=connected(id);
  return {serverNow:now(),sources,state:!config.auto?'off':!sources?'disconnected':paused(id)?'paused':current?'running':'waiting',
   nextAt:config.auto&&sources&&!paused(id)?current?.nextAt??null:null,lastSentAt:current?.lastSentAt??null};
 }
 function tick(){
  for(const [id,entry] of schedules){
   if(!connected(id)){schedules.delete(id);continue}
   const {config}=entry,interval=config.minutes*60000;
   if(paused(id)){entry.nextAt=now()+interval;continue}
   if(now()<entry.nextAt)continue;
   const list=active(config);
   const selected=config.mode==='rotate'?[list[entry.rotation++%list.length]]:list;
   const cards=Object.fromEntries(ids.map(k=>[k,selected.includes(k)?config.cards[k]:{name:'',enabled:false}]));
   // A single server clock broadcasts to all connected OBS sources; no browser visibility gate.
   const sent=hub.social(id,{sequence:{...config,auto:false,cards}});
   if(sent)entry.lastSentAt=now();
   entry.nextAt=now()+interval;
  }
 }
 function manualSent(id,sent){
  const entry=schedules.get(id);
  if(sent&&entry){entry.lastSentAt=now();entry.nextAt=now()+entry.config.minutes*60000}
 }
 const key=id=>'social-cards:v1:'+id;
 async function get(id){
  const raw=await db.getSetting(key(id));
  return normalizeSocial(raw?JSON.parse(raw):{minutes:10,position:'bottom-center',mode:'all'});
 }
 // Older OBS pages skip empty names. Never send disabled profiles to the browser source.
 function forOverlay(config){
  const cards={};
  for(const id of ids){
   const c=config.cards[id];
   cards[id]=c.enabled&&c.name?c:{name:'',enabled:false};
  }
  return {...config,cards};
 }
 async function manage(id,body){
  if(String(body.streamerId)!==String(id))fail('Channel changed. Reopen Social overlays.');
  if(body.action==='save'){
   // A dashboard left open before Instagram was added cannot submit that profile.
   if(!body.config?.cards?.instagram&&(await get(id)).cards.instagram.name)
    fail('Refresh the dashboard before saving to keep your Instagram profile.');
   const config=normalizeSocial(body.config);
   const previous=await get(id);if(body.config.size===undefined)config.size=previous.size;
   for(const k of ids)if(body.config.cards?.[k]?.opacity===undefined)config.cards[k].opacity=previous.cards[k].opacity;
   await db.setSetting(key(id),JSON.stringify(config));
   sync(id,forOverlay(config));
   hub.social(id,{config:{...forOverlay(config),auto:false}});
   return {ok:true};
  }
  if(body.action==='selected'){
   const config=forOverlay(await get(id));
   if(!ids.some(k=>config.cards[k].name))fail('Enable a platform and save a name first.');
   const sent=hub.social(id,{sequence:config});manualSent(id,sent);return {sent};
  }
  if(body.action!=='play'||!ids.includes(body.platform))fail('Choose a platform.');
  const config=await get(id);
  if(!config.cards[body.platform].enabled)fail('Enable this platform before playing it.');
  if(!config.cards[body.platform].name)fail('Save a display name first.');
  const sent=hub.social(id,{play:body.platform,card:config.cards[body.platform],position:config.position,size:config.size});manualSent(id,sent);return {sent};
 }
 return {get,manage,tick,timer,overlay:async id=>forOverlay(await get(id)),
  connect(id,config){sync(id,config);return {...config,auto:false}},
  disconnect(id){if(!connected(id))schedules.delete(id)}
 };
}
