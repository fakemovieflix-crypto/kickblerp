const ids=['kick','youtube','discord'];
const positions=['bottom-left','bottom-center','bottom-right','top-left','top-center','top-right'];
function fail(error){throw Object.assign(new Error(error),{status:400})}
export function normalizeSocial(input){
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
  cards[id]={name,photo};
 }
 const auto=input.auto===true;
 if(auto&&!(ids.includes(input.mode)?cards[input.mode].name:ids.some(id=>cards[id].name)))fail('Add a name for automatic playback.');
 return {minutes,position,auto,mode:input.mode,cards};
}
export function socialService(db,hub){
 const key=id=>'social-cards:v1:'+id;
 async function get(id){
  const raw=await db.getSetting(key(id));
  return normalizeSocial(raw?JSON.parse(raw):{minutes:10,position:'bottom-center',mode:'rotate'});
 }
 async function manage(id,body){
  if(String(body.streamerId)!==String(id))fail('Channel changed. Reopen Social overlays.');
  if(body.action==='save'){
   const config=normalizeSocial(body.config);
   await db.setSetting(key(id),JSON.stringify(config));
   hub.social(id,{config});
   return {ok:true};
  }
  if(body.action!=='play'||!ids.includes(body.platform))fail('Choose a platform.');
  const config=await get(id);
  if(!config.cards[body.platform].name)fail('Save a display name first.');
  return {sent:hub.social(id,{play:body.platform,card:config.cards[body.platform],position:config.position})};
 }
 return {get,manage};
}