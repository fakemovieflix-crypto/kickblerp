export const engagementTypes={
 follow:'channel.followed',subscribe:'channel.subscription.new',renew:'channel.subscription.renewal',gift:'channel.subscription.gifts',kicks:'kicks.gifted'
};
const keys=Object.keys(engagementTypes);
const colors={follow:'#53fc18',subscribe:'#ffd254',renew:'#23d7f2',gift:'#ed78ff',kicks:'#ff943d'};
const positions=['bottom-left','bottom-center','bottom-right','top-left','top-center','top-right'];
const fail=message=>Object.assign(Error(message),{status:400});
const cleanName=value=>typeof value==='string'?[...value.replace(/[\x00-\x1f\x7f]/g,'').trim()].slice(0,40).join(''):'';
function photo(value){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&(u.hostname==='kick.com'||u.hostname.endsWith('.kick.com'))&&u.href.length<=500?u.href:''}catch{return ''}
}
export function eventCard(type,payload){
 if(!keys.includes(type))return null;
 const person=type==='follow'?payload?.follower:type==='gift'?payload?.gifter:type==='kicks'?payload?.sender:payload?.subscriber;
 if(!person)return null;
 const name=person.is_anonymous?'Anonymous':cleanName(person.username)||'Anonymous';
 const raw=type==='gift'?payload?.giftees?.length:type==='kicks'?payload?.gift?.amount:type==='renew'?payload?.duration:1;
 const count=Number.isSafeInteger(raw)&&raw>0?Math.min(raw,99999999):1;
 return {name,photo:person.is_anonymous?'':photo(person.profile_picture),count,...(type==='kicks'?{giftName:cleanName(payload?.gift?.name)}:{})};
}
export function normalizeEngagement(input={}){
 if(!positions.includes(input.position??'bottom-center'))throw fail('Choose a position.');
 const size=input.size??100;if(!Number.isInteger(size)||size<30||size>100)throw fail('Choose 30–100% size.');
 const alerts={};
 for(const id of keys){
  const v=input.alerts?.[id]||{},accent=v.accent??colors[id],soundId=v.soundId??'',logoColor=v.logoColor??'#53fc18';
  if(typeof accent!=='string'||!/^#[0-9a-f]{6}$/i.test(accent))throw fail('Choose an alert color.');
  if(typeof logoColor!=='string'||!/^#[0-9a-f]{6}$/i.test(logoColor))throw fail('Choose a Kick logo color.');
  if(typeof soundId!=='string'||soundId.length>100)throw fail('Choose a sound from your library.');
  const opacity=v.opacity??100;if(!Number.isInteger(opacity)||opacity<0||opacity>100)throw fail('Choose background opacity from 0 to 100%.');
  alerts[id]={enabled:v.enabled===true,accent,logoColor,soundId,opacity};
 }
 return {size,position:input.position??'bottom-center',showPhoto:input.showPhoto!==false,alerts};
}
export function engagementService(db,hub,now=Date.now){
 const seen=new Map(),key=id=>'engagement:v1:'+id;
 async function get(id){const raw=await db.getSetting(key(id));return normalizeEngagement(raw?JSON.parse(raw):{});}
 async function save(s,input){
  const config=normalizeEngagement(input);const old=await get(s.id);for(const k of keys)if(input.alerts?.[k]?.opacity===undefined)config.alerts[k].opacity=old.alerts[k].opacity;
  for(const v of Object.values(config.alerts))if(v.soundId&&!await db.canUseSound(v.soundId,s.id,s.user_id))throw fail('A sound is not available to this channel.');
  await db.setSetting(key(s.id),JSON.stringify(config));return config;
 }
 async function send(s,type,card,config){
  if(!hub.getEngagementClientCount(s.id))return 0;
  const pref=config.alerts[type];let audioUrl='';
  if(pref.soundId&&await db.canUseSound(pref.soundId,s.id,s.user_id)){
   const sound=await db.getSoundById(pref.soundId);audioUrl=sound?.audio_url||'';
  }
  return hub.social(s.id,{engagement:{type,card:{...card,photo:config.showPhoto?card.photo:'',accent:pref.accent,logoColor:pref.logoColor,opacity:pref.opacity},position:config.position,size:config.size,audioUrl,volume:Math.max(0,Math.min(1,Number(s.master_volume??1)))}});
 }
 async function handle(s,event,payload,messageId){
  const type=keys.find(k=>engagementTypes[k]===event);
  if(!type||!messageId||!hub.getEngagementClientCount(s.id))return 0;
  const card=eventCard(type,payload);if(!card)return 0;
  const dedup=s.id+':'+messageId;
  for(const [k,v] of seen){if(v<now())seen.delete(k);else break;}
  if(seen.has(dedup))return 0;
  seen.set(dedup,now()+300000);
  while(seen.size>1024)seen.delete(seen.keys().next().value);
  const config=await get(s.id);if(!config.alerts[type].enabled)return 0;
  if(hub.getQueueState(s.id).paused)return 0;
  return send(s,type,card,config);
 }
 async function test(s,type){
  if(!keys.includes(type))throw fail('Choose an alert.');
  return send(s,type,{name:'Test Viewer',photo:'',count:type==='kicks'?500:type==='gift'?5:1,...(type==='kicks'?{giftName:'Whale'}:{})},await get(s.id));
 }
 return {get,save,handle,test};
}
