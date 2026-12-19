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
  cards[id]={name,photo,enabled:v.enabled!==false,accent,surface};
 }
 const auto=input.auto===true;
 if(auto&&!ids.some(id=>cards[id].enabled&&cards[id].name&&(!ids.includes(input.mode)||id===input.mode)))fail('Enable a platform and add its name for automatic playback.');
 return {minutes,position,size,auto,mode:input.mode,cards};
}
export function socialService(db,hub){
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
   if(body.config.size===undefined)config.size=(await get(id)).size;
   await db.setSetting(key(id),JSON.stringify(config));
   hub.social(id,{config:forOverlay(config)});
   return {ok:true};
  }
  if(body.action==='selected'){
   const config=forOverlay(await get(id));
   if(!ids.some(k=>config.cards[k].name))fail('Enable a platform and save a name first.');
   return {sent:hub.social(id,{sequence:config})};
  }
  if(body.action!=='play'||!ids.includes(body.platform))fail('Choose a platform.');
  const config=await get(id);
  if(!config.cards[body.platform].enabled)fail('Enable this platform before playing it.');
  if(!config.cards[body.platform].name)fail('Save a display name first.');
  return {sent:hub.social(id,{play:body.platform,card:config.cards[body.platform],position:config.position,size:config.size})};
 }
 return {get,manage,overlay:async id=>forOverlay(await get(id))};
}