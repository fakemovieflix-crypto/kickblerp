(() => {
 const {ids,platforms,player}=window.KBSocial;
 const preview=player($('socialPreview'));
 let current='',session=0,ready=false,processing=0,lock=false,dirty=false,hintTimer;
 const pictures={},names={},redraw={},controls={};
 let previewId='',previewTimers=[],timerState=null,timerOffset=0,timerFetching=false;
 function updateTimer(t){
   if(!t)return;
   timerState=t;timerOffset=t.serverNow-Date.now();renderTimer();
 }
 function renderTimer(){
   const t=timerState,remaining=t?.nextAt?Math.max(0,Math.ceil((t.nextAt-Date.now()-timerOffset)/1000)):null;
   const fmt=n=>String(n).padStart(2,'0');
   $('socialCountdown').textContent=remaining===null?'—':(remaining>=3600?fmt(Math.floor(remaining/3600))+':':'')+fmt(Math.floor(remaining/60)%60)+':'+fmt(remaining%60);
   $('socialTimerState').textContent=({off:'Automatic playback off',disconnected:'OBS source disconnected',paused:'Playback paused',waiting:'Waiting for scheduler',running:'Automatic playback active'})[t?.state]||'Checking…';
   $('socialTimerDetail').textContent=t?t.sources+' connected social source(s)'+(t.lastSentAt?' · Last sent '+new Date(t.lastSentAt).toLocaleTimeString():''):'';
 }
 async function refreshTimer(){
   if(!ready||timerFetching||document.hidden||!$('tab-social').classList.contains('active'))return;
   const token=session;timerFetching=true;
   try{const r=await api('/api/social-timer');if(token===session&&String(r.streamerId)===current)updateTimer(r.timer)}
   catch{if(token===session){timerState=null;renderTimer();$('socialTimerState').textContent='Timer status unavailable'}}
   finally{timerFetching=false}
 }
 setInterval(renderTimer,1000);setInterval(refreshTimer,15000);
 const selected=()=>ids.filter(id=>controls[id].enabled.checked&&names[id].value.trim());
 function selection(){
   const list=selected(),busy=!ready||lock||!!processing;
   $('socialSelection').textContent=list.length?list.map(id=>platforms[id][0]).join(' → '):'Enable a profile and enter a display name.';
   $('playSelected').disabled=busy||!list.length||dirty;
   $('previewSelected').disabled=busy||!list.length;
   for(const id of ids){
     const c=controls[id];
     c.row.dataset.off=String(!c.enabled.checked);
     c.play.disabled=busy||dirty||!list.includes(id);
   }
   $('socialMode').disabled=$('socialMinutes').disabled=busy||!$('socialAuto').checked;
 }
 function status(s,error=false){$('socialMessage').style.color=error?'#ffb8b8':'#b2f7c6';$('socialMessage').textContent=s}
 function refresh(){
   $('socialSave').disabled=!ready||lock||!!processing;
   for(const el of $('socialStudio').querySelectorAll('input,select,article button'))el.disabled=!ready||lock||!!processing;
   selection();
 }
 function changed(){dirty=true;selection();status('Unsaved changes. Save before playing on OBS.')}
 function card(id){
   const {enabled,accent,surface,opacity}=controls[id];
   return {enabled:enabled.checked,accent:accent.value===platforms[id][1]?'':accent.value,surface:surface.value,opacity:Number(opacity.value),name:names[id].value.trim(),photo:pictures[id]||''}}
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
 function stopPreviewList(){
   previewTimers.forEach(clearTimeout);previewTimers=[];clearTimeout(hintTimer);
   preview.stop();$('socialHint').hidden=false;
 }
 function watchList(list){
   stopPreviewList();
   list.forEach((id,i)=>previewTimers.push(setTimeout(()=>watch(id),i*(window.KBSocial.duration+400))));
 }
 function setSize(value){
   $('socialSize').value=value;
   $('socialSizeValue').textContent=value+'%';
   $('socialSize').setAttribute('aria-valuetext',value+'%');
   preview.resize(value);
 }
 $('socialSize').addEventListener('input',()=>{
   setSize(Number($('socialSize').value));
   if(!$('socialHint').hidden)watch(selected()[0]||'kick');
 });
 function watch(id){
   previewId=id;const c=card(id);c.name=c.name||state.me?.streamer?.username||'Your name';
   clearTimeout(hintTimer);$('socialHint').hidden=true;
   preview.show(id,c,'bottom-center',Number($('socialSize').value));
   hintTimer=setTimeout(()=>$('socialHint').hidden=false,window.KBSocial.duration+50);
 }
 async function send(action,platform){
   if(!ready||lock||processing)return;
   if(action!=='save'&&dirty)return status('Save your changes before playing on OBS.',true);
   if(action==='play'&&!card(platform).name)return status('Add and save a name first.',true);
   const config={size:Number($('socialSize').value),minutes:Number($('socialMinutes').value),auto:$('socialAuto').checked,mode:$('socialMode').value,position:$('socialPosition').value,cards:Object.fromEntries(ids.map(id=>[id,card(id)]))};
   if(action==='save'&&!selected().length){config.auto=false;$('socialAuto').checked=false}
   if(config.auto&&(!Number.isInteger(config.minutes)||config.minutes<1||config.minutes>1440))return status('Choose a whole number of minutes from 1 to 1440.',true);
   if(!config.auto&&(!Number.isInteger(config.minutes)||config.minutes<1||config.minutes>1440))config.minutes=10;
   const token=session;lock=true;refresh();
   try{
     const r=await api('/api/social-cards',{method:'POST',body:JSON.stringify({streamerId:current,action,platform,config:action==='save'?config:undefined})});
     if(token!==session)return;
     updateTimer(r.timer);
     if(action==='save'){dirty=false;status('Saved. '+(config.auto?'Automatic playback every '+config.minutes+' min.':'Automatic playback is off.'))}
     else status(r.sent?'Sent '+(platform==='selected'?selected().map(id=>platforms[id][0]).join(' → '):platforms[platform][0])+' to '+r.sent+' connected OBS source(s).':'No updated OBS source connected. Refresh your OBS Browser Source or download a new local HTML file.',!r.sent);
   }catch(e){if(token===session)status(e.message,true)}finally{if(token===session){lock=false;refresh()}}
 }
 for(const id of ids){
   const [title,color,ink,,,path]=platforms[id];
   const row=document.createElement('article');row.style.setProperty('--color',color);row.style.setProperty('--ink',ink);
   row.innerHTML='<div class="socialRow"><button type="button" class="socialImage" aria-label="Choose '+title+' photo"></button><label>'+title+' display name<input maxlength="40" type="text" placeholder="Name or @handle" autocomplete="off"></label></div><div class="socialActions"><button type="button">Upload photo</button><button type="button">Remove</button><button type="button">Preview</button><button type="button">Play on OBS</button></div>';
   $('socialProfiles').append(row);names[id]=row.querySelector('input');
   const [pic,upload,remove,test,play]=row.querySelectorAll('button');
   row.insertAdjacentHTML('afterbegin','<label class="socialCheck"><input type="checkbox" checked> Enable '+title+'</label>');
   row.insertAdjacentHTML('beforeend','<div class="socialAppearance"><label>Background<select><option value="brand">Platform default</option><option value="midnight">Midnight blue</option><option value="charcoal">Charcoal</option><option value="plum">Plum</option></select></label><label>Accent<input type="color" value="'+color+'"></label><button type="button">Reset colors</button></div>');
   const enabled=row.querySelector('input[type=checkbox]'),accent=row.querySelector('input[type=color]'),surface=row.querySelector('select');
   row.insertAdjacentHTML('beforeend','<label>Background opacity <output>100%</output><input type="range" min="0" max="100" value="100"></label>');
   const opacity=row.querySelector('input[type=range]'),opacityOut=row.querySelector('output');opacity.oninput=()=>{opacityOut.textContent=opacity.value+'%';if(previewId===id&&$('socialHint').hidden)preview.opacity(Number(opacity.value));else watchList([id])};controls[id]={enabled,accent,surface,opacity,opacityOut,row,play};
   row.querySelector('.socialAppearance button').onclick=()=>{accent.value=color;surface.value='brand';changed()};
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
   test.onclick=()=>watchList([id]);play.onclick=()=>send('play',id);
 }
 $('socialStudio').addEventListener('input',e=>{if(e.target.type!=='file')changed()});
 $('openSocial').onclick=()=>$('socialNav').click();
 $('playSelected').onclick=()=>send('selected','selected');
 $('previewSelected').onclick=()=>watchList(selected());
 $('socialSave').onclick=()=>send('save');
 async function open(){
   if(!state.me?.clipSlot||!$('tab-social').classList.contains('active'))return;
   const st=String(state.me.streamer.id);
   if(st===current){refreshTimer();return;}
   const t=++session;current=st;ready=false;dirty=false;lock=false;refresh();status('Loading profiles…');
   try{
     const r=await api('/api/social-cards');
     if(t!==session)return;
     if(String(r.streamerId)!==st)throw Error('Channel changed. Reload the dashboard.');
     updateTimer(r.timer);
     const c=r.config;setSize(c.size??100);
     for(const id of ids){
       const item=c.cards[id],ui=controls[id];
       names[id].value=item.name;pictures[id]=item.photo;
       ui.enabled.checked=item.enabled!==false&&(!ids.includes(c.mode)||id===c.mode);
       ui.accent.value=item.accent||platforms[id][1];ui.surface.value=item.surface||'brand';ui.opacity.value=item.opacity??100;ui.opacityOut.textContent=ui.opacity.value+'%';
       redraw[id]();
     }
     $('socialPC').textContent=(state.me.streamer.username||'')+' · PC '+state.me.clipSlot;
     $('socialMinutes').value=c.minutes;$('socialMode').value=c.mode==='rotate'?'rotate':'all';$('socialPosition').value=c.position;$('socialAuto').checked=c.auto;
     ready=true;refresh();status('');
   }catch(e){if(t===session){current='';status(e.message,true)}}
 }
 window.socialChannel=()=>{
   $('socialShortcut').style.display=state.me?.clipSlot?'flex':'none';
   $('socialNav').style.display=state.me?.clipSlot?'':'none';
   if(current!==String(state.me?.streamer?.id)||!state.me?.clipSlot){
    session++;current='';ready=false;timerState=null;renderTimer();stopPreviewList();setSize(100);
    $('socialPC').textContent='';$('socialAuto').checked=false;$('socialMinutes').value=10;$('socialPosition').value='bottom-center';$('socialMode').value='all';
    for(const id of ids){controls[id].enabled.checked=true;controls[id].accent.value=platforms[id][1];controls[id].surface.value='brand';controls[id].opacity.value=100;controls[id].opacityOut.textContent='100%'}
    for(const id of ids){names[id].value='';pictures[id]='';redraw[id]()}
    refresh();open();
   }
 };
 $('socialNav').addEventListener('click',open);
 if(state.me)window.socialChannel();
})();
