import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {normalizeContext,createStreamContext} from '../src/stream-context.mjs';
import {createAlertHub} from '../src/queue.mjs';
class Response extends EventEmitter{frames=[];write(f){this.frames.push(f);return true}}
test('normalizes bounded colors, text, size, position and only supported presets',()=>{
 const c=normalizeContext({active:true,preset:'now-playing',size:999,x:-5,y:NaN,profiles:{gang:{title:'x'.repeat(200),accent:'url(evil)',statusColor:'#abcdef'}}});
 assert.equal(c.active,true);assert.equal(c.preset,'gang');assert.equal(c.size,100);assert.equal(c.x,0);assert.equal(c.y,100);assert.equal(c.profiles.gang.title.length,70);assert.equal(c.profiles.gang.accent,'#ff5968');assert.equal(c.profiles.gang.statusColor,'#abcdef');
});
test('context persists per channel, reconnects, and broadcasts only to capable live OBS clients',async t=>{
 const mem=new Map(),db={getSetting:k=>mem.get(k),setSetting:async(k,v)=>mem.set(k,v)};
 const hub=createAlertHub(db,()=>({}));t.after(()=>hub.stopBackgroundPoller());
 const svc=createStreamContext(db,hub),a=new Response(),b=new Response(),old=new Response(),preview=new Response();
 hub.addOverlayClient('a',a);hub.addOverlayClient('b',b);hub.addOverlayClient('a',old);hub.addOverlayClient('a',preview,true);
 await svc.connect('a',a);await svc.connect('b',b);
 const c=normalizeContext({active:true,preset:'custom',profiles:{custom:{title:'My custom text'}}});
 const result=await svc.set('a',c);assert.equal(result.sources,1);assert.match(a.frames.at(-1),/My custom text/);
 assert.match(b.frames.at(-1),/"active":false/);assert.equal(old.frames.length,1);assert.equal(preview.frames.length,1);
 const reconnect=new Response();hub.addOverlayClient('a',reconnect);await createStreamContext(db,hub).connect('a',reconnect);
 assert.match(reconnect.frames.at(-1),/My custom text/);
 await svc.set('a',{...c,active:false});assert.match(reconnect.frames.at(-1),/"active":false/);
});
