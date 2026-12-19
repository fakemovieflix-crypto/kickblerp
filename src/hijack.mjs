// Only persistent state is one setting per channel; no media, polling or worker.
export function createHijack(db,hub){
 const pending=new Map(),key=id=>'hijack:v1:'+id;
 function ordered(id,fn){
  const task=(pending.get(id)||Promise.resolve()).catch(()=>{}).then(fn);
  pending.set(id,task);
  const done=()=>{if(pending.get(id)===task)pending.delete(id)};
  task.then(done,done);
  return task;
 }
 const read=async id=>(await db.getSetting(key(id)))==='on';
 return {
  get:id=>ordered(id,async()=>({active:await read(id),sources:hub.getHijackClientCount(id)})),
  set:(id,active)=>ordered(id,async()=>{
   await db.setSetting(key(id),active?'on':'off');
   return {active,sources:hub.hijack(id,active)};
  }),
  connect:(id,res)=>ordered(id,async()=>{
   const active=await read(id);
   if(res.destroyed)return;
   res._kbMeta.hijack=true;
   res.write('event: hijack\ndata: '+JSON.stringify({active})+'\n\n');
  })
 };
}
