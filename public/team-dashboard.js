(()=>{
 const manage=$('teamManage'),dialog=$('teamDialog'),list=$('teamList'),form=$('teamForm'),out=$('teamStatus'),code=$('teamCode'),box=$('teamCodeBox');
 let channel='',busy=false;
 function eligible(){const s=state.me?.streamer;return !!state.me?.user&&!state.me.delegated&&!!s?.kick_user_id&&!s?.is_demo}
 function clearCode(){code.value='';box.hidden=true;}
 function controls(){for(const el of dialog.querySelectorAll('button,input'))if(!el.matches('.modal-close'))el.disabled=busy;}
 async function refresh(){
  const result=await api('/api/team');
  if(result.streamerId!==channel||state.me.streamer.id!==channel)throw Error('Channel changed. Reopen moderator settings.');
  list.replaceChildren();
  for(const item of result.moderators){
   const row=document.createElement('div');row.className='btn-group';row.style.margin='10px 0';
   const name=document.createElement('strong');name.textContent=item.name;
   const revoke=document.createElement('button');revoke.type='button';revoke.className='btn btn-danger btn-sm';revoke.textContent='Revoke';
   revoke.onclick=()=>{if(confirm('Revoke access for '+item.name+'?'))change({action:'revoke',slot:item.slot})};
   row.append(name,revoke);list.append(row);
  }
  if(!result.moderators.length)list.textContent='No moderators added yet.';
  form.hidden=result.moderators.length>=2;
  $('teamChannel').textContent=state.me.streamer.username+' · '+result.moderators.length+' / 2 moderators';
 }
 async function change(body){
  if(busy||!dialog.open||channel!==state.me?.streamer?.id)return;
  busy=true;controls();clearCode();out.textContent='Saving…';
  try{
   const result=await api('/api/team',{method:'POST',body:JSON.stringify({streamerId:channel,...body})});
   if(dialog.open&&channel===state.me.streamer.id&&result.moderator){code.value=result.moderator.code;box.hidden=false;$('teamName').value='';}
   await refresh();out.textContent=body.action==='add'?'Moderator added. Share the code securely.':'Moderator access revoked.';
  }catch(e){out.textContent=e.message}finally{busy=false;controls();}
 }
 manage.onclick=async()=>{
  if(!eligible())return;channel=state.me.streamer.id;clearCode();out.textContent='Loading…';list.replaceChildren();form.hidden=true;dialog.showModal();
  try{await refresh();out.textContent='';}catch(e){out.textContent=e.message}
 };
 form.onsubmit=e=>{e.preventDefault();change({action:'add',name:$('teamName').value.trim()})};
 $('teamCopy').onclick=async()=>{try{await navigator.clipboard.writeText('KickBlerp moderator login: '+location.origin+'/mod\nPrivate access code: '+code.value);out.textContent='Login details copied.';}catch{code.select();out.textContent='Select and copy the code manually.'}};
 dialog.addEventListener('close',clearCode);
 window.teamChannel=()=>{manage.hidden=!eligible();if(dialog.open&&channel!==state.me?.streamer?.id)dialog.close()};
 window.teamChannel();
})();
