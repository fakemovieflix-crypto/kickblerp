// Only persistent state is one setting per channel; no media, polling or worker.
export function createHijack(db,hub,mode='hijack'){
 if(!['hijack','cinematic'].includes(mode))throw Error('Unknown persistent effect');
 const pending=new Map(),key=id=>mode+':v1:'+id;
 const count=id=>mode==='cinematic'?hub.getCinematicClientCount(id):hub.getHijackClientCount(id);
 const send=(id,active)=>mode==='cinematic'?hub.cinematic(id,active):hub.hijack(id,active);
 function ordered(id,fn){
  const task=(pending.get(id)||Promise.resolve()).catch(()=>{}).then(fn);
  pending.set(id,task);
  const done=()=>{if(pending.get(id)===task)pending.delete(id)};
  task.then(done,done);
  return task;
 }
 const read=async id=>(await db.getSetting(key(id)))==='on';
 return {
  get:id=>ordered(id,async()=>({active:await read(id),sources:count(id)})),
  set:(id,active)=>ordered(id,async()=>{
   await db.setSetting(key(id),active?'on':'off');
   return {active,sources:send(id,active)};
  }),
  connect:(id,res)=>ordered(id,async()=>{
   const active=await read(id);
   if(res.destroyed)return;
   res._kbMeta[mode]=true;
   res.write('event: '+mode+'\ndata: '+JSON.stringify({active})+'\n\n');
  })
 };
}
