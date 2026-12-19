const MAX_STREAMS=4;
const KICK=/^[a-z0-9_-]{1,40}$/i,VIDEO=/^[a-zA-Z0-9_-]{11}$/;
const ytHosts=new Set(['youtube.com','www.youtube.com','m.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com']);
export function parseStream(value,platform='auto'){
 const text=typeof value==='string'?value.trim():'';
 if(!text||text.length>512)return null;
 if(platform==='youtube'&&VIDEO.test(text))return {platform:'youtube',id:text};
 if(platform!=='youtube'&&KICK.test(text.replace(/^@/,'')))return {platform:'kick',id:text.replace(/^@/,'').toLowerCase()};
 let url;
 try{url=new URL(/^https?:\/\//i.test(text)?text:'https://'+text)}catch{return null}
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.port)return null;
 const host=url.hostname.toLowerCase(),parts=url.pathname.split('/').filter(Boolean);
 if(platform!=='youtube'&&['kick.com','www.kick.com','player.kick.com'].includes(host)&&parts.length===1&&KICK.test(parts[0]))return {platform:'kick',id:parts[0].toLowerCase()};
 if(platform!=='kick'){
  let id=null;
  if(host==='youtu.be'&&parts.length===1)id=parts[0];
  if(ytHosts.has(host)){
   if(parts.length===1&&parts[0]==='watch')id=url.searchParams.get('v');
   else if(parts.length===2&&['live','embed','shorts','v'].includes(parts[0]))id=parts[1];
  }
  if(id&&VIDEO.test(id))return {platform:'youtube',id};
 }
 return null;
}
const streamKey=s=>s.platform+':'+s.id;
export function parseWatchlist(query){
 const params=new URLSearchParams(query),streams=[],seen=new Set();
 for(const entry of params.getAll('s').slice(0,MAX_STREAMS)){
  const [platform,id,...extra]=entry.split(':');
  if(extra.length||!['kick','youtube'].includes(platform)||!id)continue;
  const stream=parseStream(id,platform);
  if(!stream||stream.platform!==platform||seen.has(streamKey(stream)))continue;
  seen.add(streamKey(stream));streams.push(stream);
 }
 const layout=params.get('layout')==='focus'?'focus':'grid';
 const focus=streams.some(s=>streamKey(s)===params.get('focus'))?params.get('focus'):streams.length?streamKey(streams[0]):'';
 return {streams,layout,focus};
}
export function watchlistQuery(streams,layout,focus){
 const params=new URLSearchParams();
 for(const s of streams.slice(0,MAX_STREAMS))params.append('s',streamKey(s));
 if(layout==='focus'){params.set('layout','focus');if(focus)params.set('focus',focus)}
 const query=params.toString();return query?'?'+query:'';
}
export function embedUrl(stream){
 if(stream.platform==='kick'&&KICK.test(stream.id))return 'https://player.kick.com/'+encodeURIComponent(stream.id)+'?autoplay=false&muted=true&allowfullscreen=true';
 if(stream.platform==='youtube'&&VIDEO.test(stream.id))return 'https://www.youtube-nocookie.com/embed/'+encodeURIComponent(stream.id)+'?autoplay=0&controls=1&playsinline=1';
 throw Error('Invalid stream');
}
const externalUrl=s=>s.platform==='kick'?'https://kick.com/'+encodeURIComponent(s.id):'https://www.youtube.com/watch?v='+encodeURIComponent(s.id);
function main(){
 const $=id=>document.getElementById(id),players=$('mw-players'),initial=parseWatchlist(location.search),cards=new Map();
 let streams=initial.streams,layout=initial.layout,focus=initial.focus;
 const startedAt=Date.now();
 const status=(message,error=false)=>{$('mw-status').textContent=message;$('mw-status').dataset.error=String(error)};
 const button=(label,action)=>{const el=document.createElement('button');el.type='button';el.textContent=label;el.addEventListener('click',action);return el};
 function updateUrl(){history.replaceState(null,'',location.pathname+watchlistQuery(streams,layout,focus))}
 function draw(){
  players.dataset.layout=layout;players.dataset.single=String(streams.length===1);
  $('mw-grid').setAttribute('aria-pressed',String(layout==='grid'));$('mw-focus').setAttribute('aria-pressed',String(layout==='focus'));
  $('mw-count').textContent=streams.length+' / '+MAX_STREAMS+' streams';
  $('mw-add').disabled=streams.length>=MAX_STREAMS;$('mw-share').disabled=$('mw-clear').disabled=streams.length===0;
  $('mw-empty').hidden=streams.length>0;
  for(const [key,c] of cards){const focused=layout==='focus'&&key===focus;c.card.dataset.focused=String(focused);c.focusBtn.setAttribute('aria-pressed',String(focused))}
  updateUrl();
 }
 function remove(key){
  const c=cards.get(key);if(!c)return;
  c.card.remove();cards.delete(key);streams=streams.filter(s=>streamKey(s)!==key);if(focus===key)focus=streams.length?streamKey(streams[0]):'';
  draw();status('Stream removed.');
 }
 function addCard(stream){
  const key=streamKey(stream),card=document.createElement('article');card.className='mw-card';
  const header=document.createElement('div');header.className='mw-card-head';
  const platform=document.createElement('span');platform.className='mw-platform mw-'+stream.platform;platform.textContent=stream.platform==='kick'?'KICK':'YouTube';
  const title=document.createElement('span');title.className='mw-card-title';title.textContent=stream.platform==='kick'?stream.id:'Video '+stream.id;
  const actions=document.createElement('div');actions.className='mw-card-actions';
  const focusBtn=button('Focus',()=>{focus=key;layout='focus';draw();status('Focused stream changed.')});
  const screen=document.createElement('div');screen.className='mw-screen';
  let iframe=null;
  const toggle=button('Load player',()=>{if(iframe){iframe.remove();iframe=null;placeholder.hidden=false;toggle.textContent='Load player'}else load()});
  const placeholder=document.createElement('div');placeholder.className='mw-placeholder';
  const prompt=document.createElement('p');prompt.textContent='Official '+(stream.platform==='kick'?'Kick':'YouTube')+' player';
  const loadButton=button('Load player',()=>load());placeholder.append(prompt,loadButton);
  function load(){
   if(iframe)return;
   iframe=document.createElement('iframe');iframe.title=(stream.platform==='kick'?'Kick stream ':'YouTube video ')+stream.id;
   iframe.src=embedUrl(stream);iframe.allow='encrypted-media; picture-in-picture; fullscreen';iframe.allowFullscreen=true;
   iframe.referrerPolicy='strict-origin-when-cross-origin';iframe.setAttribute('scrolling','no');
   placeholder.hidden=true;screen.append(iframe);toggle.textContent='Unload player';status('Player loaded. Press play inside the player.');
  }
  const removeBtn=button('Remove',()=>remove(key));actions.append(focusBtn,toggle,removeBtn);header.append(platform,title,actions);screen.append(placeholder);
  const foot=document.createElement('div');foot.className='mw-card-foot';
  const caption=document.createElement('span');caption.textContent='Playback and sound controls are in the player.';
  const external=document.createElement('a');external.href=externalUrl(stream);external.target='_blank';external.rel='noopener noreferrer';external.textContent=stream.platform==='kick'?'Open on Kick ↗':'Open on YouTube ↗';
  foot.append(caption,external);card.append(header,screen,foot);players.append(card);cards.set(key,{card,focusBtn});
 }
 for(const stream of streams)addCard(stream);
 $('mw-form').addEventListener('submit',e=>{
  e.preventDefault();if(streams.length>=MAX_STREAMS)return status('Remove a stream first (maximum 4).',true);
  const stream=parseStream($('mw-input').value,$('mw-platform').value);
  if(!stream)return status('Enter a Kick username/channel link or a valid YouTube video/livestream link.',true);
  const key=streamKey(stream);if(cards.has(key))return status('That stream is already in the watchlist.',true);
  streams.push(stream);if(!focus)focus=key;addCard(stream);draw();
  $('mw-input').value='';status('Stream added. Load the player when you are ready.');
 });
 $('mw-grid').onclick=()=>{layout='grid';draw()};
 $('mw-focus').onclick=()=>{layout='focus';if(!focus&&streams.length)focus=streamKey(streams[0]);draw()};
 $('mw-clear').onclick=()=>{for(const key of [...cards.keys()])remove(key);status('Watchlist cleared.')};
 async function copy(value,success){
  try{await navigator.clipboard.writeText(value);status(success)}
  catch{window.prompt('Copy this text:',value)}
 }
 $('mw-share').onclick=()=>copy(location.href,'Watchlist link copied. Players must be started manually.');
 $('mw-mark').onclick=()=>{
  const elapsed=Math.floor((Date.now()-startedAt)/1000),stamp=[Math.floor(elapsed/3600),Math.floor(elapsed/60)%60,elapsed%60].map(n=>String(n).padStart(2,'0')).join(':');
  const el=$('mw-notes'),next=el.value+(el.value?'\n':'')+'['+stamp+'] ';
  if(next.length<=2000){el.value=next;el.focus();el.setSelectionRange(el.value.length,el.value.length)}
 };
 $('mw-copy-notes').onclick=()=>copy($('mw-notes').value,'Session notes copied.');
 draw();
}
if(typeof document!=='undefined')main();
