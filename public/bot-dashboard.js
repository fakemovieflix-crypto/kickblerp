(() => {
 let current='',session=0,ready=false,saving=false,dirty=false,canSend=false,rows=[],offset=0,fetching=false,roastSaving=false,roastEnabled=false,smartEnabled=false,manualSending=false;
 const active=()=>$('tab-bot').classList.contains('active');
 const status=(message,error=false)=>{$('botMessage').textContent=message;$('botMessage').style.color=error?'#ffb8b8':''};
 function buttons(){
   $('botRoast').disabled=!ready||saving||roastSaving||(!canSend&&!roastEnabled);
   $('botSmart').disabled=!ready||saving||roastSaving||(!canSend&&!smartEnabled);
   const target=$('botManualTarget').value.trim().replace(/^@/,'');
   const message=$('botManualText').value.trim(),count=[...message].length+(target?target.length+2:message.startsWith('!')?2:0);
   $('botManualCount').textContent=count+' / 500';
   $('botManualSend').disabled=!ready||!canSend||manualSending||!message||count>500;
   $('botManualTarget').disabled=$('botManualText').disabled=manualSending||!ready||!canSend;
   $('botAdd').disabled=!ready||saving||rows.length>=5;
   $('botSave').disabled=!ready||saving||roastSaving||!dirty;
   for(const row of rows)for(const el of row.el.querySelectorAll('input,textarea,button'))el.disabled=saving||(!canSend&&el===row.enabled&&!row.enabled.checked);
 }
 function changed(){dirty=true;buttons();status('Unsaved changes. Save timers to apply.')}
 function connection(){
   $('botConnection').textContent=canSend?'Connected · Chat permission granted':'Connect Kick with chat permission';
   $('botConnect').hidden=canSend;
 }
 function makeRow(t={}){
   const el=document.createElement('article');el.className='bot-timer-row';
   el.innerHTML='<label>Message<textarea maxlength="500" rows="2" placeholder="Enter a recurring chat message"></textarea></label><div class="bot-row-controls"><label>Every (minutes)<input type="number" min="5" max="1440" step="1"></label><label class="socialCheck"><input type="checkbox"> Enabled</label><button class="btn btn-ghost" type="button">Remove</button></div><div class="bot-timer-status"></div>';
   const message=el.querySelector('textarea'),minutes=el.querySelector('input[type=number]'),enabled=el.querySelector('input[type=checkbox]'),info=el.querySelector('.bot-timer-status');
   message.value=t.message||'';minutes.value=t.minutes||10;enabled.checked=t.enabled===true;
   const row={el,message,minutes,enabled,info,saved:t,id:t.id||null};
   el.addEventListener('input',changed);
   el.querySelector('button').onclick=()=>{rows=rows.filter(x=>x!==row);el.remove();changed()};
   rows.push(row);$('botTimers').append(el);
 }
 function displayTimes(){
   for(const row of rows){
     const t=row.saved;
     if(!t.id||!t.enabled){row.info.textContent='Not scheduled';continue}
     if(!canSend){row.info.textContent='Reconnect Kick to resume delivery';continue}
     const seconds=Math.max(0,Math.ceil((t.nextAt-Date.now()-offset)/1000)),fmt=n=>String(n).padStart(2,'0');
     const countdown=seconds>=3600?fmt(Math.floor(seconds/3600))+':'+fmt(Math.floor(seconds/60)%60)+':'+fmt(seconds%60):fmt(Math.floor(seconds/60))+':'+fmt(seconds%60);
     row.info.textContent='Next send '+countdown+(t.lastSentAt?' · Last sent '+new Date(t.lastSentAt).toLocaleTimeString():'')+(t.result==='not_sent'?' · Last attempt not confirmed':t.result==='pending'?' · Sending / unconfirmed':'');
   }
 }
 function apply(data,replace){
   if(!roastSaving){roastEnabled=data.roastEnabled===true;smartEnabled=data.smartEnabled===true;$('botRoast').checked=roastEnabled;$('botSmart').checked=smartEnabled}
   canSend=data.canSend;offset=data.serverNow-Date.now();connection();
   if(replace){rows=[];$('botTimers').replaceChildren();data.timers.forEach(makeRow)}
   else for(const row of rows){const t=data.timers.find(t=>t.id===row.id);if(t)row.saved=t}
   displayTimes();buttons();
 }
 async function load(){
   if(!active()||!state.me?.user||fetching||saving||roastSaving)return;
   const id=String(state.me.streamer.id);
   if(current!==id){current=id;session++;ready=false;dirty=false;rows=[];$('botTimers').replaceChildren();buttons();}
   const token=session;fetching=true;
   try{
     const data=await api('/api/bot-timers');
     if(token!==session||saving||roastSaving||String(data.streamerId)!==current)return;
     apply(data,!ready||!dirty);ready=true;buttons();
   }catch(e){if(token===session)status(e.message,true)}
   finally{fetching=false}
 }
 async function toggleRoast(mode){
   if(!ready||roastSaving||saving)return;
   const smart=mode==='smart',box=$(smart?'botSmart':'botRoast'),info=$(smart?'botSmartMessage':'botRoastMessage');
   const enabled=box.checked,token=session;
   roastSaving=true;buttons();info.textContent='Saving…';
   try{
     const data=await api('/api/bot-comebacks',{method:'POST',body:JSON.stringify({streamerId:current,enabled,mode})});
     if(token!==session||String(data.streamerId)!==current)return;
     roastEnabled=data.roastEnabled===true;smartEnabled=data.smartEnabled===true;
     info.textContent=(smart?'Smart roast mode':'Tag-only roast mode')+(enabled?' enabled.':' disabled.');
   }catch(e){if(token===session)info.textContent=e.message}
   finally{if(token===session){roastSaving=false;$('botRoast').checked=roastEnabled;$('botSmart').checked=smartEnabled;buttons()}}
 }
 $('botRoast').onchange=()=>toggleRoast('tag');
 $('botSmart').onchange=()=>toggleRoast('smart');
 $('botManualTarget').oninput=$('botManualText').oninput=buttons;
 $('botManualSend').onclick=async()=>{
   if(!ready||!canSend||manualSending)return;
   const target=$('botManualTarget').value.trim(),message=$('botManualText').value.trim(),token=session,info=$('botManualStatus');
   if(!message)return;
   manualSending=true;buttons();info.textContent='Sending…';
   try{
     const data=await api('/api/bot-send',{method:'POST',body:JSON.stringify({streamerId:current,target,message,confirm:true})});
     if(token!==session||String(data.streamerId)!==current)return;
     if(data.sent){$('botManualText').value='';info.textContent='Message sent to Kick chat.'}
   }catch(e){if(token===session)info.textContent=e.message}
   finally{if(token===session){manualSending=false;buttons()}}
 };
 $('botAdd').onclick=()=>{if(ready&&rows.length<5){makeRow();changed()}};
 $('botConnect').onclick=()=>$('btnLinkKick').click();
 $('botSave').onclick=async()=>{
   if(!ready||saving)return;
   const timers=rows.map(r=>({id:r.id,message:r.message.value.trim(),minutes:Number(r.minutes.value),enabled:r.enabled.checked}));
   if(timers.some(t=>!t.message||!Number.isInteger(t.minutes)||t.minutes<5||t.minutes>1440))return status('Enter a message and a whole interval of 5–1440 minutes for each row.',true);
   if(timers.some(t=>t.enabled)&&!canSend)return status('Connect Kick with chat permission before enabling messages.',true);
   if(timers.some(t=>t.enabled)&&!window.confirm('Save and enable recurring public Kick chat messages for this channel?'))return;
   saving=true;buttons();const token=session;
   try{
     const data=await api('/api/bot-timers',{method:'POST',body:JSON.stringify({streamerId:current,timers})});
     if(token!==session)return;
     dirty=false;apply(data,true);status('Timers saved.');
   }catch(e){if(token===session)status(e.message,true)}
   finally{if(token===session){saving=false;buttons()}}
 };
 window.botChannel=()=>{
   $('botNav').style.display=state.me?.user?'':'none';
   if(current!==String(state.me?.streamer?.id)||!state.me?.user){
     session++;current='';ready=false;dirty=false;saving=false;roastSaving=false;roastEnabled=false;smartEnabled=false;manualSending=false;$('botRoast').checked=$('botSmart').checked=false;$('botRoastMessage').textContent=$('botSmartMessage').textContent=$('botManualStatus').textContent='';$('botManualTarget').value=$('botManualText').value='';rows=[];$('botTimers').replaceChildren();buttons();status('');load();
   }
 };
 $('botNav').addEventListener('click',load);
 setInterval(displayTimes,1000);
 setInterval(()=>{if(!document.hidden)load()},15000);
 if(state.me)window.botChannel();
})();
