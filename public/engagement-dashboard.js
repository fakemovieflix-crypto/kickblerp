(() => {
 const types={follow:['New follower','#53fc18'],subscribe:['New subscriber','#ffd254'],renew:['Resubscription','#23d7f2'],gift:['Gifted subscriptions','#ed78ff'],kicks:['Kicks gifts (including Whale)','#ff943d']};
 const eventNames={'channel.followed':'follow','channel.subscription.new':'subscribe','channel.subscription.renewal':'renew','channel.subscription.gifts':'gift','kicks.gifted':'kicks'};
 const preview=window.KBSocial.player($('engagementPreview')),rows={};
 let current='',token=0,ready=false,dirty=false,busy=false,connected=false,sources=0,hintTimer,previewType='';
 const status=(s,error=false)=>{$('engagementMessage').textContent=s;$('engagementMessage').style.color=error?'#ffb8b8':''};
 function controls(){
  $('engagementSave').disabled=!ready||busy||!dirty;
  $('engagementConnect').disabled=!ready||busy||!connected;
  for(const el of $('tab-engagement').querySelectorAll('input,select'))el.disabled=!ready||busy;
  for(const r of Object.values(rows)){r.preview.disabled=busy;r.test.disabled=!ready||busy||dirty;}
 }
 function changed(){dirty=true;controls();status('Unsaved changes. Save before testing on OBS.')}
 function config(){return {size:Number($('engagementSize').value),position:$('engagementPosition').value,showPhoto:$('engagementPhoto').checked,alerts:Object.fromEntries(Object.entries(rows).map(([k,r])=>[k,{enabled:r.enabled.checked,accent:r.color.value,logoColor:r.logo.value,soundId:r.sound.value,opacity:Number(r.opacity.value)}]))}}
 function sample(k){return {name:'Test Viewer',accent:rows[k].color.value,logoColor:rows[k].logo.value,opacity:Number(rows[k].opacity.value),count:k==='gift'?5:k==='kicks'?500:1,...(k==='kicks'?{giftName:'Whale'}:{})}}
 function show(k){previewType=k;clearTimeout(hintTimer);$('engagementHint').hidden=true;preview.show('kick',sample(k),$('engagementPosition').value,Number($('engagementSize').value),k);hintTimer=setTimeout(()=>$('engagementHint').hidden=false,window.KBSocial.duration+50)}
 function apply(data){
  sources=data.sources;connected=data.connected;
  const c=data.config;for(const [k,r] of Object.entries(rows)){
   const a=c.alerts[k];r.enabled.checked=a.enabled;r.color.value=a.accent;r.logo.value=a.logoColor||'#53fc18';r.opacity.value=a.opacity??100;r.opacityOut.textContent=r.opacity.value+'%';
   r.sound.replaceChildren(new Option('No sound',''));for(const sound of data.sounds)r.sound.add(new Option(sound.title,sound.id));r.sound.value=a.soundId;
  }
  $('engagementSize').value=c.size;$('engagementSizeValue').textContent=c.size+'%';$('engagementPosition').value=c.position;$('engagementPhoto').checked=c.showPhoto;
  $('engagementConnections').textContent=connected?sources+' updated OBS source(s) connected. Connect Kick events once per channel.':'Connect your Kick account first.';
 }
 for(const [k,[label,color]] of Object.entries(types)){
  const row=document.createElement('article');row.className='bot-timer-row';
  row.innerHTML='<label class="socialCheck"><input type="checkbox"> '+label+'</label><div class="socialPair"><label>Accent<input type="color" data-color="accent" value="'+color+'"></label><label>Kick logo color<input type="color" data-color="logo" value="#53fc18"></label></div><label>Alert sound<select><option value="">No sound</option></select></label><div class="socialActions"><button type="button">Preview</button><button type="button">Test on OBS</button></div>';
  row.insertAdjacentHTML('beforeend','<label>Background opacity <output>100%</output><input type="range" min="0" max="100" value="100"></label>');const opacity=row.querySelector('input[type=range]'),opacityOut=row.querySelector('output');opacity.oninput=()=>{opacityOut.textContent=opacity.value+'%';if(previewType===k&&$('engagementHint').hidden)preview.opacity(Number(opacity.value));else show(k)};
  const [p,t]=row.querySelectorAll('button');rows[k]={opacity,opacityOut,enabled:row.querySelector('input[type=checkbox]'),color:row.querySelector('[data-color=accent]'),logo:row.querySelector('[data-color=logo]'),sound:row.querySelector('select'),preview:p,test:t};
  p.onclick=()=>show(k);t.onclick=()=>send('test',k);$('engagementRows').append(row);
 }
 $('tab-engagement').addEventListener('input',e=>{if(e.target.id==='engagementSize'){$('engagementSizeValue').textContent=e.target.value+'%';preview.resize(Number(e.target.value))}changed()});
 async function load(){
  if(!state.me?.clipSlot||!$('tab-engagement').classList.contains('active'))return;
  const id=String(state.me.streamer.id);if(id===current&&ready)return;
  current=id;const t=++token;ready=false;dirty=false;controls();status('Loading…');
  try{const data=await api('/api/engagement-alerts');if(t!==token)return;if(String(data.streamerId)!==id)throw Error('Channel changed. Reopen Kick alerts.');apply(data);ready=true;status('')}
  catch(e){if(t===token)status(e.message,true)}finally{if(t===token)controls()}
 }
 async function send(action,type){
  if(!ready||busy)return;busy=true;controls();const t=token;
  try{
   const r=await api('/api/engagement-alerts',{method:'POST',body:JSON.stringify({streamerId:current,action,type,config:action==='save'?config():undefined})});
   if(t!==token)return;
   if(action==='save'){dirty=false;status('Settings saved. Connect Kick events if not already connected.')}
   if(action==='test')status(r.sent?'Test sent to '+r.sent+' OBS source(s).':'No updated OBS source connected. Refresh your Browser Source or download a new local HTML.',!r.sent);
   if(action==='connect'){
    const completed=r.events.filter(e=>e.ok).length;
    status('Kick confirmed '+completed+' of '+r.events.length+' event subscriptions.',completed!==r.events.length);
    $('engagementConnections').textContent=r.events.map(e=>types[eventNames[e.event]]?.[0]+': '+(e.ok?'Connected':'Not confirmed')).join(' · ');
   }
  }catch(e){if(t===token)status(e.message,true)}finally{if(t===token){busy=false;controls()}}
 }
 $('engagementSave').onclick=()=>send('save');$('engagementConnect').onclick=()=>send('connect');
 window.engagementChannel=()=>{const has=!!state.me?.clipSlot;$('engagementNav').style.display=has?'':'none';if(!has||current!==String(state.me?.streamer?.id)){token++;current='';ready=false;busy=false;dirty=false;clearTimeout(hintTimer);preview.stop();$('engagementHint').hidden=false;controls();load()}};
 $('engagementNav').addEventListener('click',load);controls();if(state.me)window.engagementChannel();
})();
