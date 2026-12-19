(() => {
 const {ids,platforms,player}=window.KBSocial;
 const preview=player($('socialPreview'));
 let current='',session=0,ready=false,processing=0,lock=false,dirty=false,hintTimer;
 const pictures={},names={},redraw={};
 function status(s,error=false){$('socialMessage').style.color=error?'#ffb8b8':'#b2f7c6';$('socialMessage').textContent=s}
 function refresh(){
   $('socialSave').disabled=!ready||lock||!!processing;
   for(const el of $('socialStudio').querySelectorAll('input,select,article button'))el.disabled=!ready||lock||!!processing;
 }
 function changed(){dirty=true;status('Unsaved changes. Save before playing on OBS.')}
 function card(id){return {name:names[id].value.trim(),photo:pictures[id]||''}}
 async function imageData(file){
   if(!['image/png','image/webp','image/jpeg'].includes(file.type)||file.size>8*1024*1024)throw Error('Use a PNG, JPG or WebP up to 8 MB.');
   const img=await createImageBitmap(file);
   try{
     const edge=Math.min(img.width,img.height), canvas=document.createElement('canvas');
     canvas.width=canvas.height=224;
     const ctx=canvas.getContext('2d');ctx.imageSmoothingQuality='high';
     ctx.drawImage(img,(img.width-edge)/2,(img.height-edge)/2,edge,edge,0,0,224,224);
     const data=canvas.toDataURL('image/webp',.87);
     if(data.length>90000)throw Error('Image too detailed. Try a smaller photo.');
     return data;
   }finally{img.close()}
 }
 function watch(id){
   const c=card(id);c.name=c.name||state.me?.streamer?.username||'Your name';
   clearTimeout(hintTimer);$('socialHint').hidden=true;
   preview.show(id,c,'bottom-center');
   hintTimer=setTimeout(()=>$('socialHint').hidden=false,window.KBSocial.duration+50);
 }
 async function send(action,platform){
   if(!ready||lock||processing)return;
   if(action==='play'&&dirty)return status('Save your changes before playing on OBS.',true);
   if(action==='play'&&!card(platform).name)return status('Add and save a name first.',true);
   const config={minutes:Number($('socialMinutes').value),auto:$('socialAuto').checked,mode:$('socialMode').value,position:$('socialPosition').value,cards:Object.fromEntries(ids.map(id=>[id,card(id)]))};
   const token=session;lock=true;refresh();
   try{
     const r=await api('/api/social-cards',{method:'POST',body:JSON.stringify({streamerId:current,action,platform,config:action==='save'?config:undefined})});
     if(token!==session)return;
     if(action==='save'){dirty=false;status('Saved. '+(config.auto?'Automatic playback every '+config.minutes+' min.':'Automatic playback is off.'))}
     else status(r.sent?'Sent '+platforms[platform][0]+' to '+r.sent+' connected OBS source(s).':'No updated OBS source connected. Refresh your OBS Browser Source or download a new local HTML file.',!r.sent);
   }catch(e){if(token===session)status(e.message,true)}finally{if(token===session){lock=false;refresh()}}
 }
 for(const id of ids){
   const [title,color,ink,,,path]=platforms[id];
   const row=document.createElement('article');row.style.setProperty('--color',color);row.style.setProperty('--ink',ink);
   row.innerHTML='<div class="socialRow"><button type="button" class="socialImage" aria-label="Choose '+title+' photo"></button><label>'+title+' display name<input maxlength="40" type="text" placeholder="Name or @handle" autocomplete="off"></label></div><div class="socialActions"><button type="button">Upload logo</button><button type="button">Remove</button><button type="button">Preview</button><button type="button">Play on OBS</button></div>';
   $('socialProfiles').append(row);names[id]=row.querySelector('input');
   const [pic,upload,remove,test,play]=row.querySelectorAll('button');
   const file=document.createElement('input');file.type='file';file.accept='image/png,image/jpeg,image/webp';file.style.display='none';row.append(file);
   redraw[id]=()=>{
     if(pictures[id]){const img=new Image();img.alt='';img.src=pictures[id];pic.replaceChildren(img)}
     else pic.innerHTML='<svg viewBox="0 0 24 24" fill="currentColor">'+path+'</svg>';
     remove.hidden=!pictures[id];
   };
   pic.onclick=upload.onclick=()=>file.click();
   file.onchange=async()=>{
     const f=file.files[0];file.value='';if(!f)return;
     const t=session;processing++;refresh();
     try{const photo=await imageData(f);if(t===session){pictures[id]=photo;redraw[id]();changed()}}
     catch(e){if(t===session)status(e.message,true)}
     finally{processing--;refresh()}
   };
   remove.onclick=()=>{pictures[id]='';redraw[id]();changed()};
   test.onclick=()=>watch(id);play.onclick=()=>send('play',id);
 }
 $('socialStudio').addEventListener('input',e=>{if(e.target.type!=='file')changed()});
 $('socialSave').onclick=()=>send('save');
 async function open(){
   if(!state.me?.clipSlot||!$('tab-social').classList.contains('active'))return;
   const st=String(state.me.streamer.id);
   if(st===current)return;
   const t=++session;current=st;ready=false;dirty=false;lock=false;refresh();status('Loading profiles…');
   try{
     const r=await api('/api/social-cards');
     if(t!==session)return;
     if(String(r.streamerId)!==st)throw Error('Channel changed. Reload the dashboard.');
     const c=r.config;
     for(const id of ids){names[id].value=c.cards[id].name;pictures[id]=c.cards[id].photo;redraw[id]()}
     $('socialPC').textContent='PC '+state.me.clipSlot;
     $('socialMinutes').value=c.minutes;$('socialMode').value=c.mode;$('socialPosition').value=c.position;$('socialAuto').checked=c.auto;
     ready=true;refresh();status('');
   }catch(e){if(t===session){current='';status(e.message,true)}}
 }
 window.socialChannel=()=>{
   $('socialNav').style.display=state.me?.clipSlot?'':'none';
   if(current!==String(state.me?.streamer?.id)||!state.me?.clipSlot){
    session++;current='';ready=false;preview.stop();$('socialHint').hidden=false;
    for(const id of ids){names[id].value='';pictures[id]='';redraw[id]()}
    refresh();open();
   }
 };
 $('socialNav').addEventListener('click',open);
 if(state.me)window.socialChannel();
})();