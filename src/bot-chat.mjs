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
export function createBotComebacks(now=Date.now){
 const channels=new Map(), viewers=new Map(), cap=256;
 const indexes={english:0,hinglish:0};
 function prune(map,t){for(const [k,v] of map)if(v<=t)map.delete(k)}
 function take(streamer,payload){
  if(!streamer.bot_roast_enabled||!isBotTaunt(payload?.content))return null;
  const sender=payload?.sender;
  if(!sender||sender.is_bot===true||!idPattern.test(String(payload?.message_id||'')))return null;
  const viewer=sender.user_id!=null&&String(sender.user_id)!=='0'?String(sender.user_id):null;
  if(!viewer)return null;
  const channel=channelKey(streamer),key=channel+':'+viewer,t=now();
  prune(channels,t);prune(viewers,t);
  if(channels.has(channel)||viewers.has(key)||channels.size>=cap||viewers.size>=cap)return null;
  // Reserve before sending, including on failure, to prevent concurrent replies.
  channels.set(channel,t+90_000);
  viewers.set(key,t+10*60_000);
  const language=comebackLanguage(payload.content),lines=language==='hinglish'?hinglishLines:englishLines;
  return {content:lines[indexes[language]++%lines.length],reply:payload.message_id};
 }
 return {take};
}
