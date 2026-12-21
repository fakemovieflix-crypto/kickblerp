(()=>{
 const sound=$('soundOverlaySize'),gif=$('gifOverlaySize'),save=$('saveRewardSizes'),status=$('rewardSizeStatus'),frame=$('overlayPreviewFrame');
 let channel='',generation=0,dirty=false,busy=false;
 const opacityKeys=['sound','gif','hijack','cinematic','fun'];const opacityInputs=Object.fromEntries(opacityKeys.map(k=>[k,$(k+'OverlayOpacity')]));
 const validOpacity=v=>Number.isInteger(v)&&v>=0&&v<=100?v:100;
 const opacityValues=()=>Object.fromEntries(opacityKeys.map(k=>[k+'_overlay_opacity',Number(opacityInputs[k].value)]));
 const valid=v=>Number.isInteger(v)&&v>=30&&v<=100?v:100;
 const values=()=>({sound:Number(sound.value),gif:Number(gif.value)});
 function redraw(){
  const enabled=!!channel&&!busy;
  sound.disabled=gif.disabled=!enabled;for(const k of opacityKeys){opacityInputs[k].disabled=!enabled;$(k+'OpacityLabel').textContent=opacityInputs[k].value+'%'}
  $('previewSoundSize').disabled=$('previewGifSize').disabled=!enabled;
  save.disabled=!enabled||!dirty;
  $('soundSizeLabel').textContent=sound.value+'%';
  $('gifSizeLabel').textContent=gif.value+'%';
 }
 function preview(sample){
  if(!channel)return;
  frame.contentWindow?.postMessage({kbRewardSizes:{...values(),...opacityValues(),sample,position:$('setDefaultOverlayPos').value}},window.location.origin);
 }
 window.rewardSizeChannel=()=>{
  const st=state.me?.streamer,next=String(st?.id||'');
  if(next!==channel){channel=next;generation++;dirty=false;busy=false;status.textContent=''}
  if(st&&!dirty&&!busy){sound.value=valid(st.sound_overlay_size);gif.value=valid(st.gif_overlay_size);for(const k of opacityKeys)opacityInputs[k].value=validOpacity(st[k+'_overlay_opacity'])}
  redraw();preview();
 };
 for(const input of [sound,gif,...Object.values(opacityInputs)])input.addEventListener('input',()=>{
  dirty=true;status.textContent='Unsaved appearance. Save to apply to OBS.';redraw();preview();
 });
 $('previewSoundSize').onclick=()=>preview('sound');
 $('previewGifSize').onclick=()=>preview('gif');
 frame.addEventListener('load',()=>preview());
 save.onclick=async()=>{
  if(!channel||!dirty||busy)return;
  const token=generation,selection=channel,v=values();busy=true;redraw();
  try{
   const result=await api('/api/streamer/settings',{method:'PATCH',body:JSON.stringify({streamerId:selection,sound_overlay_size:v.sound,gif_overlay_size:v.gif,...opacityValues()})});
   if(token!==generation||String(result.streamer.id)!==channel)return;
   state.me.streamer.sound_overlay_size=result.streamer.sound_overlay_size;
   state.me.streamer.gif_overlay_size=result.streamer.gif_overlay_size;for(const k of opacityKeys)state.me.streamer[k+'_overlay_opacity']=result.streamer[k+'_overlay_opacity'];
   dirty=false;status.textContent='Saved. OBS appearance updated.';preview();
  }catch(e){if(token===generation)status.textContent=e.message}
  finally{if(token===generation){busy=false;redraw()}}
 };
 if(state.me)window.rewardSizeChannel();else redraw();
})();
