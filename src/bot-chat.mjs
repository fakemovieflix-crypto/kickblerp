// Bounded, in-process chat protection; no timers, polling, or external AI.
const idPattern=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const channelKey=s=>String(s.id);
const messageText=v=>String(v||'').trim();

// Make command-like reminders safe even across a server restart or delayed webhook.
// Keep the actual command visible and respect Kick's 500-character limit.
export function timedChatText(message){
 const text=messageText(message);
 if(!text.startsWith('!'))return text;
 return '🤖 '+[...text].slice(0,498).join('');
}

export function createBotChatGuard(now=Date.now){
 const sent=new Map(), pending=new Set(), ttl=5*60_000, cap=256;
 const key=(s,id)=>channelKey(s)+':'+id;
 function prune(){
  for(const [k,expires] of sent)if(expires<=now())sent.delete(k);
  for(const p of pending)if(p.expires<=now())pending.delete(p);
 }
 function remember(s,id){
  if(!idPattern.test(String(id||'')))return;
  if(sent.size>=cap)sent.delete(sent.keys().next().value);
  sent.set(key(s,id),now()+ttl);
 }
 async function send(s,content,deliver){
  prune();
  const p={channel:channelKey(s),content:messageText(content),expires:now()+15_000};
  if(pending.size>=cap)pending.delete(pending.values().next().value);
  pending.add(p);
  try{
   const id=await deliver();
   remember(s,id);
   if(idPattern.test(String(id||'')))pending.delete(p);
   return id;
  }catch(error){
   // Delivery could have succeeded before a transport timeout.
   throw error;
  }
 }
 function isOwn(s,payload){
  prune();
  const id=payload?.message_id;
  if(sent.has(key(s,id)))return true;
  if(payload?.sender?.is_bot===true||/^kickblerprfx$/i.test(String(payload?.sender?.username||'')))return true;
  const content=messageText(payload?.content);
  // The webhook can arrive before the send response identifies the message.
  for(const p of pending){
   if(p.channel===channelKey(s)&&p.content===content){
    remember(s,id);
    return true;
   }
  }
  return false;
 }
 return {send,isOwn};
}

// Require an explicit tag so unrelated viewer conversation never triggers banter.
const bot='@kickblerp(?:rfx)?';
const taunt='(?:shut up|get lost|go away|leave me alone|fuck off|stupid|dumb|useless|trash|idiot|noob|sucks|fuck you|asshole|fucking useless|bakwa[as]+s|bakwas|bekaar|bekar|pagal|chup(?: kar)?|chal(?:a)? ja|chal nikal|nikal(?: ja)?|bhaag(?: ja)?|hatt(?: ja)?|hat ja|dafa ho|chutiya|chutiy[a-z]*|bhosdike|bhosdi[kw]ale|madarchod|behenchod|gandu|गां[डड़]ू|चूतिया|पागल|बकवास|बेकार|चुप)';
const addressed=new RegExp('^(?:(?:hey[\\s,:]+)?'+bot+'[\\s,:.!-]+(?:(?:you(?: are|\\x27re)?|tu|tum|is|saale|bhai)\\s+)?'+taunt+'|'+taunt+'\\s+'+bot+')(?=$|[\\s.!?,:])','i');
export function isBotTaunt(content){
 const text=messageText(content).normalize('NFKC').replace(/\s+/g,' ');
 return text.length<=500&&addressed.test(text);
}
const hinglishLines=[
 'Roast mil gaya, par comeback ke liye thoda better material lao. 🤖',
 'Bot se panga? Bhai, gameplay pe focus karo. GG! 😄',
 'Mere error log mein likha hai: drama zyada, gameplay kam.',
 'Trash talk ka software update pending hai, lagta hai. 😄',
 'Bhai, meri feelings ka module offline hai. Nice try! 🤖',
 'Nice try! Ye roast recycle bin mein chala gaya. 😎',
];
const englishLines=[
 'Roast received. Bring some better material next time. 🤖',
 'Arguing with a bot? Bold strategy. GG! 😄',
 'My error log says: too much drama, not enough gameplay.',
 'That trash-talk software needs an update. 😄',
 'Nice try! My feelings module is offline. 🤖',
 'That roast just went straight to the recycle bin. 😎',
];
export function comebackLanguage(content){
 const text=messageText(content).normalize('NFKC').toLowerCase();
 return /[\u0900-\u097f]/u.test(text)||/\b(?:tu|tum|tera|teri|tere|bhai|chala|chal|ja|nikal|bhaag|yha|yaha|yahaan|yahan|saale|dafa|hatt|yaar|hai|hain|kar|karo|kya|kyu|kyun|mat|mein|mera|bakwa[as]+s|bakwas|bekaar|bekar|pagal|chup|chutiy[a-z]*|bhosdike|bhosdi[kw]ale|madarchod|behenchod|gandu)\b/i.test(text)?'hinglish':'english';
}
// Only explicit, common hostile phrases; never infer intent from general chat.
const smartTaunts=/^(?:(?:you(?: are|'re)|ur|u r|tu|tum)\s+(?:so\s+)?(?:stupid|dumb|useless|idiot|noob|trash|pagal|bekaar|bekar|chutiya|gandu)|(?:this|your|the)\s+(?:gameplay|stream|game)\s+(?:is\s+)?(?:trash|sucks|garbage|terrible)|(?:kya|kitna|kitni)\s+(?:bakwa[as]+s|bakwas|bekaar|bekar)\s+(?:gameplay|stream|game)|(?:shut up|fuck off|fuck you|get lost|chup kar|chal nikal|chutiya|madarchod|behenchod|bhosdike|gandu|saale|idiot|stupid))(?=$|[\s.!?,:])/i;
export function isSmartTaunt(content){
 const text=messageText(content).normalize('NFKC').replace(/\s+/g,' ');
 return text.length<=500&&!text.includes('@')&&smartTaunts.test(text);
}
export function viewerName(value){
 const name=typeof value==='string'?value.trim().replace(/^@/,''):'';
 return /^[a-z0-9_-]{1,40}$/i.test(name)?name:null;
}
export function chatPreference(content){
 const raw=messageText(content);
 if(!raw.startsWith('!')&&!raw.startsWith('@'))return null;
 const text=raw.normalize('NFKC').replace(/\s+/g,' ').toLowerCase();
 if(text==='!botoptout'||/^@kickblerp(?:rfx)?[\s,:]+(?:leave me alone|stop (?:tagging|replying to|messaging) me|don't (?:tag|reply to|message) me|mujhe tag mat kar|mujhe reply mat kar)(?:[.! ]*)$/.test(text))return 'out';
 if(text==='!botoptin')return 'in';
 return null;
}
export function prepareManualChat(body){
 const raw=body?.target??'';
 const target=raw===''?null:viewerName(raw);
 if(raw!==''&&!target)throw Error('Enter one valid Kick username.');
 const message=typeof body?.message==='string'?body.message.trim():'';
 if(!message||/[\x00-\x1f\x7f]/.test(message)||message.normalize('NFKC').includes('@'))throw Error('Enter a single-line message; use the username field to tag someone.');
 if(isSmartTaunt(message)||isBotTaunt(message))throw Error('Keep bot messages friendly and non-abusive.');
 const content=target?'@'+target+' '+message:message.startsWith('!')?'🤖 '+message:message;
 if([...message].length>500||[...content].length>500||Buffer.byteLength(content,'utf8')>2048)throw Error('Message including tag must be at most 500 characters.');
 return {target,content};
}
const smartLines={
 english:['Chat has entered comedy mode. Keep it friendly! 😄','The drama meter is full. Back to the game! 🤖','GG, chat. Let’s keep the jokes light. 😎','Roast radar beeped. Friendly banter only, please!'],
 hinglish:['Chat ka drama meter full! Chalo game pe wapas. 😄','Roast radar baj gaya. Masti karo, personal mat ho. 🤖','Bhai, comedy mode ON, dushmani mode OFF. 😎','Chat mein jokes chalte hain, bas friendly rakho.'],
};
export function createBotComebacks(now=Date.now,random=Math.random){
 const channels=new Map(), viewers=new Map(), cap=256;
 const indexes={english:0,hinglish:0,smartEnglish:0,smartHinglish:0};
 function prune(map,t){for(const [k,v] of map)if(v<=t)map.delete(k)}
 function take(streamer,payload,personality){
  if(chatPreference(payload?.content))return null;
  const direct=Boolean(streamer.bot_roast_enabled)&&isBotTaunt(payload?.content);
  const smart=!direct&&Boolean(streamer.bot_smart_roast_enabled)&&isSmartTaunt(payload?.content);
  if(!direct&&!smart)return null;
  const sender=payload?.sender;
  if(!sender||sender.is_bot===true||!idPattern.test(String(payload?.message_id||'')))return null;
  const viewer=sender.user_id!=null&&String(sender.user_id)!=='0'?String(sender.user_id):null;
  const username=viewerName(sender.username);
  if(!viewer||!username||/^kickblerprfx$/i.test(username))return null;
  const channel=channelKey(streamer),key=channel+':'+viewer,t=now();
  prune(channels,t);prune(viewers,t);
  if(channels.has(channel)||viewers.has(key)||channels.size>=cap||viewers.size>=cap)return null;
  if(smart&&random()>=0.20)return null;
  // Shared limits prevent the two modes from stacking responses.
  channels.set(channel,t+(smart?180_000:90_000));
  viewers.set(key,t+10*60_000);
  const language=comebackLanguage(payload.content),lines=language==='hinglish'?hinglishLines:englishLines;
  const styles={
   friendly:{english:['Let’s keep the chat friendly. GG! 😄'],hinglish:['Chalo dosto, masti karo aur friendly raho. 😄']},
   sarcastic:{english:['Ah yes, the drama patch has arrived. Back to gaming!'],hinglish:['Accha ji, drama update aa gaya. Chalo game pe wapas.']},
   savage:{english:['Drama meter maxed out. Gameplay is the real challenge. 😎'],hinglish:['Drama meter full, ab gameplay ki baari. 😎']},
  };
  const choices=styles[personality]?.[language]||(smart?smartLines[language]:lines);
  const index=smart?(language==='hinglish'?'smartHinglish':'smartEnglish'):language;
  return {content:(smart?'@'+username+' ':'')+choices[indexes[index]++%choices.length]+' · !botoptout to stop replies',reply:payload.message_id,viewer,username};
 }
 return {take};
}
