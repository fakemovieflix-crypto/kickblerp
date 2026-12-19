(()=>{
 const sound=$('soundOverlaySize'),gif=$('gifOverlaySize'),save=$('saveRewardSizes'),status=$('rewardSizeStatus'),frame=$('overlayPreviewFrame');
 let channel='',generation=0,dirty=false,busy=false;
 const valid=v=>Number.isInteger(v)&&v>=30&&v<=100?v:100;
 const values=()=>({sound:Number(sound.value),gif:Number(gif.value)});
 function redraw(){
  const enabled=!!channel&&!busy;
  sound.disabled=gif.disabled=!enabled;
  $('previewSoundSize').disabled=$('previewGifSize').disabled=!enabled;
  save.disabled=!enabled||!dirty;
  $('soundSizeLabel').textContent=sound.value+'%';
  $('gifSizeLabel').textContent=gif.value+'%';
 }
 function preview(sample){
  if(!channel)return;
  frame.contentWindow?.postMessage({kbRewardSizes:{...values(),sample,position:$('setDefaultOverlayPos').value}},window.location.origin);
 }
 window.rewardSizeChannel=()=>{
  const st=state.me?.streamer,next=String(st?.id||'');
  if(next!==channel){channel=next;generation++;dirty=false;busy=false;status.textContent=''}
  if(st&&!dirty&&!busy){sound.value=valid(st.sound_overlay_size);gif.value=valid(st.gif_overlay_size)}
  redraw();preview();
 };
 for(const input of [sound,gif])input.addEventListener('input',()=>{
  dirty=true;status.textContent='Unsaved sizes. Save to apply to OBS.';redraw();preview();
 });
 $('previewSoundSize').onclick=()=>preview('sound');
 $('previewGifSize').onclick=()=>preview('gif');
 frame.addEventListener('load',()=>preview());
 save.onclick=async()=>{
  if(!channel||!dirty||busy)return;
  const token=generation,selection=channel,v=values();busy=true;redraw();
  try{
   const result=await api('/api/streamer/settings',{method:'PATCH',body:JSON.stringify({streamerId:selection,sound_overlay_size:v.sound,gif_overlay_size:v.gif})});
   if(token!==generation||String(result.streamer.id)!==channel)return;
   state.me.streamer.sound_overlay_size=result.streamer.sound_overlay_size;
   state.me.streamer.gif_overlay_size=result.streamer.gif_overlay_size;
   dirty=false;status.textContent='Saved. Next rewards will use the new sizes.';preview();
  }catch(e){if(token===generation)status.textContent=e.message}
  finally{if(token===generation){busy=false;redraw()}}
 };
 if(state.me)window.rewardSizeChannel();else redraw();
})();
