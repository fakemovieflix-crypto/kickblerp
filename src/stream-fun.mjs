import crypto from 'node:crypto';
import {viewerName,comebackLanguage} from './bot-chat.mjs';

export const personalities=['friendly','funny','sarcastic','savage'];
export const funEffects={siren:8000,cinematic:20000,'fake-lag':6000};
export const defaultFunConfig=()=>({vipEnabled:false,vips:[],hypeEnabled:false,fortuneEnabled:false,triviaEnabled:false,personality:'funny'});
export function normalizeFunConfig(value){
 const cfg=defaultFunConfig();
 if(!value||typeof value!=='object'||Array.isArray(value))return cfg;
 for(const key of ['vipEnabled','hypeEnabled','fortuneEnabled','triviaEnabled'])cfg[key]=value[key]===true;
 if(personalities.includes(value.personality))cfg.personality=value.personality;
 if(Array.isArray(value.vips))cfg.vips=[...new Set(value.vips.slice(0,20).map(viewerName).filter(Boolean).map(n=>n.toLowerCase()))];
 return cfg;
}
export function funConfig(streamer){
 if(!streamer?.stream_fun_config)return defaultFunConfig();
 try{return normalizeFunConfig(JSON.parse(streamer.stream_fun_config))}catch{return defaultFunConfig()}
}
const fortuneLines=[
 ['A clutch moment is headed your way.','Aaj clutch moment aane wala hai.'],
 ['Your next lucky moment is one good decision away.','Agla lucky moment bas ek sahi decision door hai.'],
 ['Today favors teamwork and good vibes.','Aaj teamwork aur good vibes ka din hai.'],
 ['A surprising GG is in your future.','Aaj ek unexpected GG mil sakta hai.'],
 ['Your loot luck may be legendary today.','Aaj loot luck legendary ho sakti hai.'],
 ['Take a breath: your next round could be the one.','Ek break lo, agla round tumhara ho sakta hai.'],
 ['A friendly teammate could make your day.','Ek friendly teammate tumhara din bana sakta hai.'],
 ['The next plot twist is going to be fun.','Agla plot twist mazedaar ho sakta hai.'],
];
const questions=[
 ['What does FPS mean in gaming?',['Frames per second','Fast player skills','Final power score'],0],
 ['Which item typically restores health?',['Shield','Medkit','Map'],1],
 ['What does AFK stand for?',['All fights known','Aim for kills','Away from keyboard'],2],
 ['What does GG usually mean?',['Good game','Go ground','Gold gear'],0],
 ['What is a minimap used for?',['Changing graphics','Navigation','Saving audio'],1],
 ['Which genre often has a last-player-standing mode?',['Racing','Puzzle','Battle royale'],2],
 ['What does NPC mean?',['Non-player character','New power control','Network play count'],0],
 ['What is a checkpoint used for?',['Changing chat','Saving progress','Muting audio'],1],
 ['What does co-op mean?',['Competing alone','Custom options','Cooperative play'],2],
];
const moods={
 friendly:['Hey! ','Dost, '],funny:['',''],sarcastic:['Well, well. ','Accha ji. '],savage:['No excuses, gamer: ','Chalo gamer, no excuses: '],
};
const dayIndia=now=>new Date(now+330*60000).toISOString().slice(0,10);
const digestIndex=(str,max)=>crypto.createHash('sha256').update(str).digest().readUInt32BE(0)%max;
const viewerID=p=>p?.sender?.user_id!=null&&String(p.sender.user_id)!=='0'?String(p.sender.user_id):null;
export function createStreamFun(hub,now=Date.now,random=Math.random){
 const states=new Map(),cap=64;
 function state(id){
  const t=now(),key=String(id);
  for(const [k,s] of states)if(t-s.touched>24*60*60_000)states.delete(k);
  let s=states.get(key);
  if(!s){
   if(states.size>=cap)states.delete(states.keys().next().value);
   s={touched:t,hype:0,hypeAt:t,lastHype:null,vip:new Map(),fortune:new Map(),nextFortune:0,nextTrivia:0,quiz:null,lastQuestion:-1,nextEffect:0,nextVip:0};states.set(key,s);
  }
  s.touched=t;return s;
 }
 function clear(id){states.delete(String(id));hub.fun(id,{type:'stop-all'})}
 function activate(id,effect){
  if(effect==='stop'){hub.fun(id,{type:'stop'});return {sent:hub.getFunClientCount(id),effect}}
  if(!Object.hasOwn(funEffects,effect))throw Object.assign(Error('Choose a valid effect.'),{status:400});
  if(!hub.getFunClientCount(id))return {sent:0,effect};
  const s=state(id),t=now();
  if(s.nextEffect>t)throw Object.assign(Error('Wait two seconds before playing another effect.'),{status:429});
  s.nextEffect=t+2000;
  return {sent:hub.fun(id,{type:effect,duration:funEffects[effect]}),effect};
 }
 // The only work on ordinary chat is simple counting, when an enabled OBS source exists.
 function activity(streamer,cfg,payload){
  if(!(cfg.vipEnabled||cfg.hypeEnabled)||!hub.getFunClientCount(streamer.id))return null;
  const viewer=viewerID(payload),username=viewerName(payload?.sender?.username);
  if(!viewer||!username||payload?.sender?.is_bot===true)return null;
  const vipMatch=cfg.vipEnabled&&cfg.vips.includes(username.toLowerCase());
  if(!cfg.hypeEnabled&&!vipMatch)return null;
  const s=state(streamer.id),t=now();
  if(cfg.hypeEnabled){
   s.hype=Math.min(100,Math.max(0,s.hype-(t-s.hypeAt)/1000*2)+5);s.hypeAt=t;
   if(s.lastHype===null||t-s.lastHype>=5000){
    s.lastHype=t;hub.fun(streamer.id,{type:'hype',value:Math.round(s.hype),duration:15000});
   }
  }
  if(vipMatch){
   for(const [key,expires] of s.vip)if(expires<=t)s.vip.delete(key);
   if(s.vip.has(viewer)||s.vip.size>=20||s.nextVip>t)return null;
   s.nextVip=t+5500;
   s.vip.set(viewer,t+30*60_000);
   return {viewer,username};
  }
  return null;
 }
 function showVip(id,username){return hub.fun(id,{type:'vip',name:username,duration:5500})}
 function command(streamer,cfg,payload){
  const content=String(payload?.content||'').trim(),lower=content.toLowerCase();
  const cmd=lower==='!fortune'&&cfg.fortuneEnabled?'fortune':lower==='!trivia'&&cfg.triviaEnabled?'trivia':/^!answer(?:\s|$)/i.test(content)&&cfg.triviaEnabled?'answer':null;
  if(!cmd)return null;
  const viewer=viewerID(payload),username=viewerName(payload?.sender?.username);
  if(!viewer||!username||payload?.sender?.is_bot===true)return {handled:true};
  const s=state(streamer.id),t=now(),mood=moods[cfg.personality]||moods.funny;
  const reply=(message)=>({handled:true,viewer,username,content:message,reply:/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(payload.message_id||'')?payload.message_id:undefined});
  // One fortune per channel per 30 seconds; same viewer answer is deterministic for the day.
  if(cmd==='fortune'){
   for(const [k,expires] of s.fortune)if(expires<=t)s.fortune.delete(k);
   if(s.nextFortune>t||s.fortune.has(viewer)||s.fortune.size>=128)return {handled:true};
   s.nextFortune=t+30_000;s.fortune.set(viewer,t+5*60_000);
   const i=digestIndex(streamer.id+':'+viewer+':'+dayIndia(t),fortuneLines.length),lang=comebackLanguage(content) === 'hinglish'?1:0;
   // Commands have no conversational words, so give a short bilingual fortune.
   return reply('🔮 '+mood[lang]+fortuneLines[i][0]+' / '+fortuneLines[i][1]+' (just for fun)');
  }
  if(s.quiz&&s.quiz.expires<=t)s.quiz=null;
  if(cmd==='trivia'){
   if(s.quiz||s.nextTrivia>t)return {handled:true};
   let index=Math.floor(random()*questions.length);
   if(index===s.lastQuestion)index=(index+1)%questions.length;
   s.lastQuestion=index;s.quiz={index,expires:t+45000};s.nextTrivia=t+60000;
   const [q,choices]=questions[index];
   return reply('🎮 '+mood[0]+q+' '+choices.map((a,i)=>'ABC'[i]+') '+a).join(' | ')+' · !answer A/B/C (45 sec)');
  }
  const answer=/^!answer\s+([abc])$/i.exec(content);
  if(!s.quiz||!answer)return {handled:true};
  const [,,correct]=questions[s.quiz.index];
  if(answer[1].toUpperCase()!=='ABC'[correct])return {handled:true};
  s.quiz=null;
  return reply('🏆 '+mood[0]+'Correct! GG, '+username+'!');
 }
 return {activity,showVip,activate,clear,command};
}
