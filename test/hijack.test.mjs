import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createHijack} from '../src/hijack.mjs';
import {createAlertHub} from '../src/queue.mjs';
class Response extends EventEmitter {
 frames=[];
 write(frame){this.frames.push(frame);return true}
}
test('hijack state persists, reconnects, isolates channels and ignores previews',async t=>{
 const mem=new Map(),db={getSetting:k=>mem.get(k),setSetting:async(k,v)=>{mem.set(k,v)}};
 const hub=createAlertHub(db,()=>({}));t.after(()=>hub.stopBackgroundPoller());
 const svc=createHijack(db,hub),a=new Response(),b=new Response(),preview=new Response(),old=new Response();
 hub.addOverlayClient('a',a);hub.addOverlayClient('b',b);hub.addOverlayClient('a',preview,true);hub.addOverlayClient('a',old);
 await svc.connect('a',a);await svc.connect('b',b);
 assert.deepEqual(await svc.get('a'),{active:false,sources:1});
 assert.deepEqual(await svc.set('a',true),{active:true,sources:1});
 assert.match(a.frames.at(-1),/"active":true/);assert.match(b.frames.at(-1),/"active":false/);
 assert.equal(preview.frames.length,1);assert.equal(old.frames.length,1);
 a.emit('close');
 const after=createHijack(db,hub),reconnect=new Response();
 hub.addOverlayClient('a',reconnect);await after.connect('a',reconnect);
 assert.match(reconnect.frames.at(-1),/"active":true/);
 assert.deepEqual(await after.set('a',false),{active:false,sources:1});
 assert.match(reconnect.frames.at(-1),/"active":false/);
 assert.deepEqual(await after.get('b'),{active:false,sources:1});
});
test('toggle and connect operations are ordered even during async storage',async()=>{
 const mem=new Map(),writes=[];
 const db={getSetting:async k=>mem.get(k),setSetting:async(k,v)=>{await new Promise(r=>setImmediate(r));mem.set(k,v)}};
 const res=new Response();res._kbMeta={};
 const svc=createHijack(db,{getHijackClientCount:()=>0,hijack:(_id,active)=>{writes.push(active);return 0}});
 await Promise.all([svc.set('x',true),svc.connect('x',res),svc.set('x',false)]);
 assert.match(res.frames[0],/"active":true/);
 assert.deepEqual(writes,[true,false]);assert.equal((await svc.get('x')).active,false);
});
test('cinematic is persistent and independent of hijack, sends only capable live sources',async t=>{
 const mem=new Map(),db={getSetting:k=>mem.get(k),setSetting:async(k,v)=>mem.set(k,v)};
 const hub=createAlertHub(db,()=>({}));t.after(()=>hub.stopBackgroundPoller());
 const hijack=createHijack(db,hub),cinematic=createHijack(db,hub,'cinematic'), a=new Response(),b=new Response(),old=new Response();
 hub.addOverlayClient('a',a);hub.addOverlayClient('b',b);hub.addOverlayClient('a',old);
 await hijack.connect('a',a);await cinematic.connect('a',a);await cinematic.connect('b',b);
 assert.deepEqual(await cinematic.set('a',true),{active:true,sources:1});
 assert.match(a.frames.at(-1),/event: cinematic\ndata: \{"active":true\}/);
 assert.equal(old.frames.length,1);assert.match(b.frames.at(-1),/"active":false/);
 assert.equal((await hijack.get('a')).active,false);
 await hijack.set('a',true);assert.equal((await cinematic.get('a')).active,true);
 const after=createHijack(db,hub,'cinematic'),reconnect=new Response();hub.addOverlayClient('a',reconnect);await after.connect('a',reconnect);
 assert.match(reconnect.frames.at(-1),/"active":true/);
 await after.set('a',false);assert.match(reconnect.frames.at(-1),/"active":false/);
 assert.equal((await hijack.get('a')).active,true);
});
