(()=>{
 const effects=[...document.querySelectorAll('[data-fun-effect]')];
 const fields=['funVip','funVipList','funHype','funFortune','funTrivia','funPersonality'].map($);
 let channel='',generation=0,ready=false,busy=false,dirty=false;
 const active=()=>$('tab-fun').classList.contains('active');
 function render(){
  for(const el of fields)el.disabled=!ready||busy;
  for(const el of effects)el.disabled=!ready||busy;
  $('funStop').disabled=!ready||busy;$('funSave').disabled=!ready||busy||!dirty;
 }
 function sources(n){
  $('funSources').textContent=n? n+' updated OBS source'+(n===1?'':'s')+' connected':'No updated OBS source connected yet.';
 }
 function apply(data){
  const c=data.config;
  $('funVip').checked=c.vipEnabled;$('funVipList').value=c.vips.join('\n');
  $('funHype').checked=c.hypeEnabled;$('funFortune').checked=c.fortuneEnabled;$('funTrivia').checked=c.triviaEnabled;$('funPersonality').value=c.personality;
  dirty=false;sources(data.sources);
 }
 async function load(){
  if(!active()||!channel||busy)return;
  const token=generation;busy=true;render();
  try{
   const data=await api('/api/stream-fun');
   if(token!==generation||String(data.streamerId)!==channel)return;
   apply(data);ready=true;$('funSaveStatus').textContent='';
  }catch(e){if(token===generation)$('funSaveStatus').textContent=e.message}
  finally{if(token===generation){busy=false;render()}}
 }
 window.funChannel=()=>{
  const id=state.me?.user?String(state.me?.streamer?.id||''):'';
  $('funNav').style.display=id?'':'none';
  if(id!==channel){
   channel=id;generation++;ready=false;dirty=false;busy=false;
   $('funEffectStatus').textContent=$('funSaveStatus').textContent='';$('funSources').textContent='Checking OBS connection…';
   $('funVipList').value='';for(const el of fields)if(el.type==='checkbox')el.checked=false;$('funPersonality').value='funny';
   render();load();
  }
 };
 for(const el of fields)el.addEventListener('input',()=>{dirty=true;render();$('funSaveStatus').textContent='Unsaved changes.'});
 $('funSave').onclick=async()=>{
  if(!ready||busy)return;
  const vips=$('funVipList').value.split(/[\s,]+/).filter(Boolean).map(n=>n.replace(/^@/,''));
  if(vips.length>20||vips.some(n=>!/^[a-z0-9_-]{1,40}$/i.test(n))){$('funSaveStatus').textContent='Enter up to 20 valid Kick usernames.';return}
  const token=generation,config={vipEnabled:$('funVip').checked,vips,hypeEnabled:$('funHype').checked,fortuneEnabled:$('funFortune').checked,triviaEnabled:$('funTrivia').checked,personality:$('funPersonality').value};
  busy=true;render();$('funSaveStatus').textContent='Saving…';
  try{
   const data=await api('/api/stream-fun',{method:'POST',body:JSON.stringify({streamerId:channel,action:'save',config})});
   if(token!==generation||String(data.streamerId)!==channel)return;
   apply(data);$('funSaveStatus').textContent='Settings saved.';
  }catch(e){if(token===generation)$('funSaveStatus').textContent=e.message}
  finally{if(token===generation){busy=false;render()}}
 };
 async function effect(name){
  if(!ready||busy)return;
  const token=generation;busy=true;render();$('funEffectStatus').textContent='Sending…';
  try{
   const data=await api('/api/stream-fun',{method:'POST',body:JSON.stringify({streamerId:channel,action:'effect',effect:name})});
   if(token!==generation||String(data.streamerId)!==channel)return;
   sources(data.sent);$('funEffectStatus').textContent=data.sent?(name==='stop'?'Effect stopped.':'Effect sent to OBS.'):'No updated OBS source connected. Try after OBS reloads.';
  }catch(e){if(token===generation)$('funEffectStatus').textContent=e.message}
  finally{if(token===generation){busy=false;render()}}
 }
 for(const el of effects)el.onclick=()=>effect(el.dataset.funEffect);
 $('funStop').onclick=()=>effect('stop');
 $('funNav').addEventListener('click',()=>{if(!ready||!dirty)load()});
 render();if(state.me)window.funChannel();
})();
