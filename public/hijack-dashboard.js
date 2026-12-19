(()=>{
 const wrap=$('hijackControl'),button=$('hijackToggle'),status=$('hijackStatus');
 let id='',generation=0,active=false,ready=false,busy=false;
 function draw(message){
  button.disabled=!ready||busy;
  button.setAttribute('aria-pressed',String(active));
  button.textContent=active?'END HIJACK':'HIJACK STREAM';
  status.textContent=message||(active?'ON · full-screen effect':'OFF');
 }
 async function load(channel){
  const token=++generation;id=channel;active=false;ready=false;busy=true;draw('Loading…');
  try{const data=await api('/api/stream-hijack');if(token!==generation)return;
   if(String(data.streamerId)!==id)throw Error('Channel changed. Refresh dashboard.');
   active=data.active===true;ready=true;draw();
  }catch(e){if(token===generation)draw(e.message)}
  finally{if(token===generation){busy=false;button.disabled=!ready}}
 }
 window.hijackChannel=()=>{
  const permitted=!!state.me?.clipSlot&&!!state.me?.streamer?.id;
  wrap.hidden=!permitted;
  if(!permitted){generation++;id='';ready=false;busy=false;active=false;draw();return}
  const channel=String(state.me.streamer.id);
  if(id!==channel||(!ready&&!busy))load(channel);
 };
 button.onclick=async()=>{
  if(!ready||busy)return;
  const requested=!active,token=generation;busy=true;draw(requested?'Activating…':'Stopping…');
  try{
   const result=await api('/api/stream-hijack',{method:'POST',body:JSON.stringify({streamerId:id,active:requested})});
   if(token!==generation)return;
   if(String(result.streamerId)!==id)throw Error('Channel changed. Refresh dashboard.');
   active=result.active===true;
   draw(result.sources?undefined:(active?'ON · no updated OBS source connected':'OFF · no updated OBS source connected'));
  }catch(e){if(token===generation)draw(e.message)}
  finally{if(token===generation){busy=false;button.disabled=!ready}}
 };
 if(state.me)window.hijackChannel();
})();
