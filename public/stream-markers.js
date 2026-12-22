(()=>{
 let channel='',generation=0,busy=false,markers=[],live=null,clockAt=0,clockMono=0,timer=null,filter='All',session='',limit=30,delaySeconds=0,delayKey='';
 const active=()=>$('tab-markers').classList.contains('active');
 const format=seconds=>[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
 const status=message=>{$('markerStatus').textContent=message};
 const category=m=>m.category||'Custom';
 const openScene=()=>live&&markers.find(m=>m.streamId===live.id&&category(m)==='Scene'&&m.endSeconds==null);
 const selected=()=>markers.filter(m=>!session||m.streamId===session);
 const visible=()=>selected().filter(m=>(filter==='All'||(filter==='Shortlist'?m.star:category(m)===filter))&&(m.note||'').toLowerCase().includes($('markerSearch').value.trim().toLowerCase()));
 const quickButtons=()=>[...$('markerQuick').querySelectorAll('button'),...$('markerMore').querySelectorAll('button')];
 function controls(){
  $('markerDelay').disabled=busy||!channel;
  $('markerCalcRaw').disabled=$('markerCalcKick').disabled=busy||!channel;
  renderDelayCalculator();
  $('markerAdd').disabled=busy||!channel;$('markerRefresh').disabled=busy||!channel;
  for(const b of quickButtons())b.disabled=busy||!channel;
  $('markerScene').disabled=busy||!channel;$('markerScene').textContent=openScene()?'■ End scene · '+format(openScene().seconds):'▶ Start scene';
  $('markerExport').disabled=$('markerCsv').disabled=busy||!visible().length;
  $('markerChapters').disabled=busy||!session||!selected().length;
  $('markerActivity').disabled=busy||!(session||live?.id);
  for(const b of $('markerList').querySelectorAll('button'))b.disabled=busy;
 }
 function stopClock(){clearInterval(timer);timer=null}
 const normalizeDelay=value=>{const n=Number(value);return Number.isFinite(n)?Math.min(120,Math.max(0,Math.trunc(n))):0};
 function parseElapsed(value){
  const text=String(value).trim();
  if(!/^\d{1,4}:\d{2}(?::\d{2})?$/.test(text))return null;
  const parts=text.split(':').map(Number);
  if(parts.at(-1)>=60||(parts.length===3&&parts[1]>=60))return null;
  return parts.reduce((total,part)=>total*60+part,0);
 }
 function calculateDelay(raw,kick){
  const a=parseElapsed(raw),b=parseElapsed(kick);
  return a===null||b===null?null:a-b;
 }
 function renderDelayCalculator(){
  const raw=$('markerCalcRaw').value,kick=$('markerCalcKick').value;
  const result=$('markerCalcResult'),apply=$('markerCalcApply');
  const difference=calculateDelay(raw,kick);
  apply.disabled=busy||!channel||difference===null||difference<0||difference>120;
  apply.textContent=apply.disabled?'Apply delay':'Apply '+difference+'s delay';
  if(!raw.trim()||!kick.trim())result.textContent='Enter both timestamps (HH:MM:SS or MM:SS).';
  else if(difference===null)result.textContent='Invalid timestamp. Use HH:MM:SS or MM:SS.';
  else if(difference<0)result.textContent='Kick player is '+Math.abs(difference)+'s ahead. Check that both timestamps were captured together.';
  else if(difference>120)result.textContent='Calculated delay: '+difference+'s (exceeds the 120s compensation limit).';
  else result.textContent='Calculated delay: '+difference+' seconds';
 }
 $('markerCalcRaw').oninput=$('markerCalcKick').oninput=renderDelayCalculator;
 $('markerCalcApply').onclick=()=>{
  const difference=calculateDelay($('markerCalcRaw').value,$('markerCalcKick').value);
  if(busy||!channel||difference===null||difference<0||difference>120)return;
  $('markerDelay').value=String(difference);updateDelay();
  status('Applied '+difference+'s playback delay to new manual markers.');
 };
 function tick(){
  const raw=$('markerRawTime');raw.hidden=!live||!delaySeconds;
  if(!live)return;
  const elapsed=Math.max(0,Math.floor((clockAt+performance.now()-clockMono-live.startedAt)/1000));
  $('markerClock').textContent=format(Math.max(0,elapsed-delaySeconds));
  raw.textContent='Raw stream time '+format(elapsed)+' · −'+delaySeconds+'s compensation';
 }
 function loadDelay(nextKey){
  if(nextKey===delayKey)return;
  delayKey=nextKey;delaySeconds=0;
  $('markerCalcRaw').value=$('markerCalcKick').value='';renderDelayCalculator();
  try{if(delayKey)delaySeconds=normalizeDelay(localStorage.getItem(delayKey))}catch{}
  $('markerDelay').value=String(delaySeconds);tick();
 }
 function updateDelay(){
  delaySeconds=normalizeDelay($('markerDelay').value);
  try{if(delayKey)localStorage.setItem(delayKey,String(delaySeconds))}catch{}
  tick();
 }
 $('markerDelay').oninput=updateDelay;
 $('markerDelay').onchange=()=>{updateDelay();$('markerDelay').value=String(delaySeconds)};
 function setLive(data){
  stopClock();live=data.live||null;clockAt=data.serverNow||0;clockMono=performance.now();
  $('markerLive').textContent=live?'● LIVE · last verified by Kick':data.liveStatus==='offline'?'OFFLINE':'Live status unavailable';
  $('markerLive').dataset.live=String(!!live);$('markerStreamTitle').textContent=live?.title||'';
  $('markerClock').textContent='--:--:--';tick();if(live&&active())timer=setInterval(tick,1000)
 }
 function groups(list=markers){const result=new Map();for(const m of list){if(!result.has(m.streamId))result.set(m.streamId,[]);result.get(m.streamId).push(m)}return result}
 function groupTitle(m){return new Date(m.startedAt).toLocaleString()+(m.streamTitle?' · '+m.streamTitle:'')}
 function button(label,fn){const b=document.createElement('button');b.type='button';b.className='btn btn-ghost btn-sm';b.textContent=label;b.onclick=fn;return b}
 async function copy(text){try{await navigator.clipboard.writeText(text);status('Copied.')}catch{status('Clipboard unavailable.')}}
 // Only construct links to Kick's own VOD route; no external URLs from notes.
 const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
 const channelSlug=()=>{const name=String(state.me?.streamer?.username||'').toLowerCase();return /^[a-z0-9_-]+$/.test(name)?name:''};
 function vodFor(streamId){
  const linked=markers.find(m=>m.streamId===streamId&&uuid.test(m.vodId||''));
  const id=linked?.vodId||(uuid.test(streamId)?streamId:'');
  return {id,manual:!!linked,base:id&&channelSlug()?'https://kick.com/'+channelSlug()+'/videos/'+id:''};
 }
 function attachVod(streamId){
  const vod=vodFor(streamId);
  const url=prompt('Paste the matching Kick VOD link for this stream. Leave blank to remove the attached link (automatic link will be used if available).',vod.base);
  if(url!==null)request('vod',{streamId,url});
 }
 function timestamp(streamId,seconds){
  const vod=vodFor(streamId),label=format(seconds);
  if(vod.base&&Number.isSafeInteger(seconds)&&seconds>=0){
   const a=document.createElement('a');a.className='marker-vod-link';a.textContent=label;
   a.href=vod.base+'?t='+seconds;a.target='_blank';a.rel='noopener noreferrer';
   a.title='Open Kick VOD at '+label+(vod.manual?'':' (automatic link; attach matching VOD if unavailable)');
   a.setAttribute('aria-label','Open Kick VOD at '+label+' in a new tab');return a;
  }
  const b=button(label,()=>attachVod(streamId));b.className='marker-vod-link marker-vod-unlinked';b.title='Attach Kick VOD to open this timestamp';return b;
 }
 function render(){
  const list=$('markerList');list.replaceChildren();$('markerCount').textContent=String(markers.length)+' / 500';
  const sessions=[...groups().entries()];const picker=$('markerSession');
  picker.replaceChildren(new Option('All streams',''),...sessions.map(([id,group])=>new Option(groupTitle(group[0]),id)));
  if(live&&!sessions.some(([id])=>id===live.id))picker.add(new Option('Current live stream',live.id));
  if(session&&![...picker.options].some(o=>o.value===session))session='';picker.value=session;
  const scope=selected(),matches=visible();$('markerTotal').textContent=scope.length;$('markerStarCount').textContent=scope.filter(m=>m.star).length;$('markerSceneCount').textContent=scope.filter(m=>category(m)==='Scene').length;
  if(!matches.length){const p=document.createElement('p');p.className='muted';p.textContent='No matching moments yet.';list.append(p)}
  for(const group of groups(matches.slice(0,limit)).values()){
   const section=document.createElement('section');section.className='marker-group';const header=document.createElement('div');header.className='marker-session-header';
   const heading=document.createElement('h4');heading.textContent=groupTitle(group[0]);
   const vod=vodFor(group[0].streamId);const attach=button(vod.manual?'Change VOD':vod.base?'Attach/correct VOD':'Attach VOD',()=>attachVod(group[0].streamId));
   attach.title=vod.manual?'A VOD is attached to this session':vod.base?'Automatic link is best effort; attach the matching VOD if it fails':'Paste the matching stream replay URL once';
   header.append(heading,attach);section.append(header);
   for(const m of group){
    const row=document.createElement('div');row.className='marker-row';
    const time=document.createElement('time');time.append(timestamp(m.streamId,m.seconds));
    if(m.endSeconds!=null)time.append(document.createTextNode(' – '),timestamp(m.streamId,m.endSeconds));
    const note=document.createElement('span');note.className='marker-note';const title=document.createElement('strong');title.textContent=m.note||'Stream highlight';
    const meta=document.createElement('small');meta.textContent=category(m)+(category(m)==='Scene'&&m.endSeconds==null?' · Not ended':'')+(m.star?' · Shortlisted':'');note.append(title,meta);
    const actions=document.createElement('div');actions.className='btn-group';
    const star=button(m.star?'★':'☆',()=>request('star',{id:m.id,star:!m.star}));star.title=m.star?'Remove from shortlist':'Shortlist';star.setAttribute('aria-label',star.title);
    actions.append(star,button('Copy',()=>copy(time.textContent)),button('Edit',()=>{const next=prompt('Edit note',m.note);if(next!==null)request('edit',{id:m.id,note:next})}),button('Delete',()=>{if(confirm('Delete this marker?'))request('delete',{id:m.id})}));
    if(m.star)actions.append(button('Clip range',()=>copy(format(Math.max(0,m.seconds-30))+' – '+format(m.endSeconds??m.seconds+30))));
    row.append(time,note,actions);section.append(row);
   }list.append(section);
  }
  $('markerMoreRows').hidden=matches.length<=limit;controls();
 }
 async function request(action,extra={}){
  if(busy||!channel)return;const token=generation;busy=true;controls();status(action==='activity'?'Reading recorded reward activity…':action?'Saving…':'Checking Kick…');
  try{
   const data=await api('/api/stream-markers',action?{method:'POST',body:JSON.stringify({streamerId:channel,action,...extra})}:{});
   if(token!==generation||String(data.streamerId)!==channel)return;
   if(action==='activity'){const box=$('markerSuggestions');box.replaceChildren();box.hidden=false;const h=document.createElement('strong');h.textContent='Potential highlights · reward spikes';box.append(h);const p=document.createElement('p');p.className='muted';p.textContent=(data.partial?'Past session: activity checked only until last saved moment. ':'')+(data.limited?'First 24 hours only. ':'')+'Activity signals, not video analysis.';box.append(p);for(const m of data.activity||[]){const row=document.createElement('p');row.textContent=format(m.seconds)+' · '+m.count+' reward alerts in this minute';row.append(' ',button('Copy range',()=>copy(format(Math.max(0,m.seconds-30))+' – '+format(m.seconds+90))));box.append(row)}if(!data.activity?.length)box.append(document.createTextNode(' No minutes with 5+ accepted redemptions.'));status('Activity scan complete.');return}
   markers=data.markers||[];if(data.liveStatus)setLive(data);render();
   if(['add','start','end'].includes(action)){$('markerNote').value='';status(action==='start'?'Scene started · '+format(data.marker.seconds):action==='end'?'Scene ended · '+format(data.marker.endSeconds):'Saved · '+format(data.marker.seconds))}
   else status(action==='vod'?'VOD link updated for this stream.':action==='star'?'Shortlist updated.':action==='edit'?'Note updated.':action==='delete'?'Marker deleted.':data.liveStatus==='live'?'Kick verified. Ready to capture.':data.liveStatus==='offline'?'Channel offline. History is available.':'Could not verify Kick. Refresh to try again.');
  }catch(e){if(token===generation){status(e.message);if(['add','start','end'].includes(action))setLive({liveStatus:'unknown'})}}
  finally{if(token===generation){busy=false;controls()}}
 }
 window.markersChannel=()=>{
  const s=state.me?.streamer,permitted=!!state.me?.user&&!!s?.kick_user_id&&!s?.is_demo;
  $('markersNav').style.display=permitted?'':'none';
  const next=permitted?String(s.id):'';
  const viewer=state.me?.delegated?'mod:'+String(state.me.user.displayName):'owner:'+String(state.me?.user?.id);
  loadDelay(next?'kb.markerDelay:'+JSON.stringify([viewer,next]):'');if(next===channel)return;
  generation++;channel=next;busy=false;markers=[];session='';filter='All';limit=30;$('markerNote').value='';$('markerSearch').value='';$('markerSuggestions').hidden=true;
  for(const b of $('markerFilters').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.filter==='All'));
  setLive({liveStatus:'unknown'});render();
  if(active()){if(channel)request();else document.querySelector('.tab[data-tab="rewards"]').click()}
 };
 const stamp=(action,note,cat)=>request(action,{note,category:cat,expectedStreamId:live?.id||'',delaySeconds});
 $('markerRefresh').onclick=()=>request();
 $('markerAdd').onclick=()=>stamp('add',$('markerNote').value,'Custom');
 for(const b of quickButtons())b.onclick=()=>stamp('add',b.dataset.label,b.dataset.category);
 $('markerScene').onclick=()=>{const s=openScene();if(s)request('end',{id:s.id,expectedStreamId:s.streamId,delaySeconds});else stamp('start',$('markerNote').value,'Scene')};
 $('markerSession').onchange=()=>{session=$('markerSession').value;limit=30;$('markerSuggestions').hidden=true;render()};
 $('markerSearch').oninput=()=>{limit=30;render()};$('markerMoreRows').onclick=()=>{limit+=30;render()};
 for(const b of $('markerFilters').querySelectorAll('button'))b.onclick=()=>{filter=b.dataset.filter;limit=30;for(const x of $('markerFilters').querySelectorAll('button'))x.setAttribute('aria-pressed',String(x===b));render()};
 $('markerActivity').onclick=()=>request('activity',{streamId:session||live?.id});
 function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 const ascending=group=>[...group].sort((a,b)=>a.seconds-b.seconds);
 $('markerExport').onclick=()=>{const lines=[];for(const group of groups(visible()).values()){lines.push(groupTitle(group[0]));for(const m of ascending(group))lines.push(format(m.seconds)+(m.endSeconds!=null?' – '+format(m.endSeconds):'')+'  ['+category(m)+'] '+(m.note||'Highlight'));lines.push('')}download('kick-content-timeline.txt',lines.join('\n'),'text/plain;charset=utf-8')};
 function csv(v){let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
 $('markerCsv').onclick=()=>{const lines=['Stream,Start,End,Category,Shortlisted,Note'];for(const m of visible())lines.push([groupTitle(m),format(m.seconds),m.endSeconds==null?'':format(m.endSeconds),category(m),m.star?'Yes':'No',m.note].map(csv).join(','));download('kick-content-timeline.csv',lines.join('\r\n'),'text/csv;charset=utf-8')};
 $('markerChapters').onclick=()=>{if(!session)return;const lines=['00:00 Stream begins'];let last=0;for(const m of ascending(selected())){if(m.seconds-last<10)continue;lines.push(format(m.seconds).replace(/^00:/,'')+' '+(m.note||'Highlight').replace(/[\r\n]+/g,' '));last=m.seconds}copy(lines.join('\n'));if(lines.length<3)status('Copied draft. Add more chapters before publishing.')};
 document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{if(b.dataset.tab==='markers')request();else stopClock()}));
 window.markersChannel();
})();
