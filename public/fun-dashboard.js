(()=>{
 const effects=[...document.querySelectorAll('[data-fun-effect]')];
 let channel='',generation=0,ready=false,busy=false;
 const active=()=>$('tab-fun').classList.contains('active');
 function render(){
  for(const el of effects)el.disabled=!ready||busy;
  $('funStop').disabled=!ready||busy;
 }
 function sources(n){$('funSources').textContent=n?n+' updated OBS source'+(n===1?'':'s')+' connected':'No updated OBS source connected yet.'}
 async function load(){
  if(!active()||!channel||busy)return;
  const token=generation;busy=true;render();
  try{
   const data=await api('/api/stream-fun');
   if(token!==generation||String(data.streamerId)!==channel)return;
   sources(data.sources);ready=true;$('funEffectStatus').textContent='';
  }catch(e){if(token===generation)$('funEffectStatus').textContent=e.message}
  finally{if(token===generation){busy=false;render()}}
 }
 window.funChannel=()=>{
  const id=state.me?.user?String(state.me?.streamer?.id||''):'';
  $('funNav').style.display=id?'':'none';
  if(id!==channel){
   channel=id;generation++;ready=false;busy=false;
   $('funEffectStatus').textContent='';$('funSources').textContent='Checking OBS connection…';
   render();load();
  }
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
 $('funNav').addEventListener('click',load);
 render();if(state.me)window.funChannel();
})();
