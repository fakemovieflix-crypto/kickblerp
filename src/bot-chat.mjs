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
