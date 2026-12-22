(()=>{
 let channel='',generation=0,busy=false,markers=[],live=null,clockAt=0,clockMono=0,timer=null;
 const active=()=>$('tab-markers').classList.contains('active');
 const format=seconds=>[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
 const status=message=>{$('markerStatus').textContent=message};
 function controls(){
  $('markerAdd').disabled=busy||!channel;
  $('markerRefresh').disabled=busy||!channel;
  $('markerExport').disabled=busy||!markers.length;
  for(const b of $('markerList').querySelectorAll('button'))b.disabled=busy;
 }
 function stopClock(){clearInterval(timer);timer=null}
 function tick(){
  if(!live)return;
  $('markerClock').textContent=format(Math.max(0,Math.floor((clockAt+performance.now()-clockMono-live.startedAt)/1000)));
 }
 function setLive(data){
  stopClock();live=data.live||null;clockAt=data.serverNow||0;clockMono=performance.now();
  $('markerLive').textContent=live?'● LIVE · last verified by Kick':data.liveStatus==='offline'?'OFFLINE':'Live status unavailable';
  $('markerLive').dataset.live=String(!!live);
  $('markerStreamTitle').textContent=live?.title||'';
  $('markerClock').textContent='--:--:--';if(live&&active()){tick();timer=setInterval(tick,1000)}
 }
 function groups(){
  const result=new Map();
  for(const m of markers){if(!result.has(m.streamId))result.set(m.streamId,[]);result.get(m.streamId).push(m)}
  return result;
 }
 function groupTitle(m){return new Date(m.startedAt).toLocaleString()+(m.streamTitle?' · '+m.streamTitle:'')}
 function button(label,fn){const b=document.createElement('button');b.type='button';b.className='btn btn-ghost btn-sm';b.textContent=label;b.onclick=fn;return b}
 function render(){
  const list=$('markerList');list.replaceChildren();$('markerCount').textContent=String(markers.length)+' / 500';
  if(!markers.length){const p=document.createElement('p');p.className='muted';p.textContent='No markers saved yet.';list.append(p)}
  for(const group of groups().values()){
   const section=document.createElement('section');section.className='marker-group';const heading=document.createElement('h4');heading.textContent=groupTitle(group[0]);section.append(heading);
   for(const m of group){
    const row=document.createElement('div');row.className='marker-row';
    const time=document.createElement('time');time.textContent=format(m.seconds);
    const note=document.createElement('span');note.className='marker-note';note.textContent=m.note||'Stream highlight';
    const actions=document.createElement('div');actions.className='btn-group';
    actions.append(button('Copy',async()=>{try{await navigator.clipboard.writeText(format(m.seconds));status('Timestamp copied.')}catch{status('Clipboard unavailable.')}}),button('Edit',()=>{const next=prompt('Edit note',m.note);if(next!==null)request('edit',{id:m.id,note:next})}),button('Delete',()=>{if(confirm('Delete this marker?'))request('delete',{id:m.id})}));
    row.append(time,note,actions);section.append(row);
   }list.append(section);
  }controls();
 }
 async function request(action,extra={}){
  if(busy||!channel)return;const token=generation;busy=true;controls();status(action?'Saving…':'Checking Kick…');
  try{
   const data=await api('/api/stream-markers',action?{method:'POST',body:JSON.stringify({streamerId:channel,action,...extra})}:{});
   if(token!==generation||String(data.streamerId)!==channel)return;
   markers=data.markers||[];if(data.liveStatus)setLive(data);render();
   if(action==='add'){$('markerNote').value='';status('Saved · '+format(data.marker.seconds))}
   else status(action==='edit'?'Note updated.':action==='delete'?'Marker deleted.':data.liveStatus==='live'?'Kick verified. Ready to add a marker.':data.liveStatus==='offline'?'Channel offline. Start streaming to add markers.':'Could not verify Kick. Refresh to try again.');
  }catch(e){if(token===generation){status(e.message);if(action==='add')setLive({liveStatus:'unknown'})}}
  finally{if(token===generation){busy=false;controls()}}
 }
 window.markersChannel=()=>{
  const s=state.me?.streamer,permitted=!!state.me?.user&&!!s?.kick_user_id&&!s?.is_demo;
  $('markersNav').style.display=permitted?'':'none';
  const next=permitted?String(s.id):'';if(next===channel)return;
  generation++;channel=next;busy=false;markers=[];$('markerNote').value='';setLive({liveStatus:'unknown'});render();
  if(active()){if(channel)request();else document.querySelector('.tab[data-tab="rewards"]').click()}
 };
 $('markerRefresh').onclick=()=>request();
 $('markerAdd').onclick=()=>request('add',{note:$('markerNote').value,expectedStreamId:live?.id||''});
 $('markerExport').onclick=()=>{
  const lines=[];for(const group of groups().values()){lines.push(groupTitle(group[0]));for(const m of [...group].sort((a,b)=>a.seconds-b.seconds))lines.push(format(m.seconds)+'  '+(m.note||'Stream highlight'));lines.push('')}
  const url=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='kick-stream-markers.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{if(b.dataset.tab==='markers')request();else stopClock()}));
 window.markersChannel();
})();
