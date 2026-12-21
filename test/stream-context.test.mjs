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
 const result=await svc.set('a','on',{...c,schema:3});assert.equal(result.sources,1);assert.match(a.frames.at(-1),/My custom text/);
 assert.match(b.frames.at(-1),/"active":false/);assert.equal(old.frames.length,1);assert.equal(preview.frames.length,1);
 const reconnect=new Response();hub.addOverlayClient('a',reconnect);await createStreamContext(db,hub).connect('a',reconnect);
 assert.match(reconnect.frames.at(-1),/My custom text/);
 await svc.set('a','off');assert.match(reconnect.frames.at(-1),/"active":false/);
});

const logo128='data:image/webp;base64,UklGRoYAAABXRUJQVlA4WAoAAAAQAAAAfwAAPwAAQUxQSBAAAAABB1DAiAgACeH/fSWi/6k/VlA4IFAAAADQBACdASqAAEAAPpFIoUylpCMiIQgAsBIJaQDW1oAACLUSrzW19OnTp06dOnTfAAD+xO//xvN5rSj//8wT9fvnzy4QaWrgxGogkAAAAAAAAA==';
const oversized='data:image/webp;base64,UklGRpwAAABXRUJQVlA4WAoAAAAQAAAAwAAAXwAAQUxQSBAAAAABB1DAiAgAKNL//xLR/9QrVlA4IGYAAABwBwCdASrBAGAAPpFIoUylpCMiIGgAsBIJaW7hdUlwAADuh1VJsmIdVSbJiHVUmyYh1VJsmIdVSbJiHVUmyYh1VJsggAD++7n//jebzWlH//8wT9fvnzy6m2O746CQM+EAAAAAAAA=';
test('logo validation allows bounded static WebP, rejects URLs, large dimensions and excessive data',()=>{
 const c=normalizeContext({profiles:{gang:{leftLogo:logo128,rightLogo:oversized,leftEnabled:false,rightEnabled:true},rp:{leftLogo:'https://evil.test/a.png',rightLogo:'data:image/webp;base64,'+'A'.repeat(16000)}}});
 assert.equal(c.profiles.gang.leftLogo,logo128);assert.equal(c.profiles.gang.leftEnabled,false);assert.equal(c.profiles.gang.rightEnabled,true);assert.equal(c.profiles.gang.rightLogo,'');
 assert.equal(c.profiles.rp.leftLogo,'');assert.equal(c.profiles.rp.rightLogo,'');
 assert.equal(normalizeContext({}).profiles.custom.leftEnabled,true);assert.equal(normalizeContext({}).profiles.custom.rightEnabled,false);
});
test('each preset stores two independent logos and sends only enabled logos on the active preset',async()=>{
 const mem=new Map(),frames=[];
 const db={getSetting:k=>mem.get(k),setSetting:async(k,v)=>mem.set(k,v)};
 const hub={context:(id,cfg)=>{frames.push(cfg);return 1},getContextClientCount:()=>1};
 const svc=createStreamContext(db,hub);
 await svc.set('a','on',{schema:3,active:true,preset:'gang',profiles:{gang:{leftLogo:logo128,rightLogo:logo128,leftEnabled:false,rightEnabled:true},rp:{rightLogo:logo128,rightEnabled:true}}});
 const config=(await svc.get('a')).config;
 assert.equal(config.profiles.gang.leftLogo,logo128);assert.equal(config.profiles.rp.rightLogo,logo128);
 assert.deepEqual(Object.keys(frames[0].profiles),['gang']);
 assert.equal(frames[0].profiles.gang.leftLogo,'');assert.equal(frames[0].profiles.gang.rightLogo,logo128);
 await svc.set('a','off');assert.equal(frames.at(-1).profiles.gang.rightLogo,'');
});
test('manual Kick prediction preset preserves its title, logos and custom colors independently',async()=>{
 const mem=new Map(),frames=[],db={getSetting:k=>mem.get(k),setSetting:async(k,v)=>mem.set(k,v)};
 const svc=createStreamContext(db,{getContextClientCount:()=>1,context:(_id,cfg)=>{frames.push(cfg);return 1}});
 await svc.set('a','on',{schema:3,active:true,preset:'prediction',profiles:{gang:{title:'Gang war'},prediction:{title:'Will BCB win?',sub:'PREDICTION ACTIVE',leftLogo:logo128,accent:'#facade'}}});
 const c=(await svc.get('a')).config;
 assert.equal(c.preset,'prediction');assert.equal(c.profiles.gang.title,'Gang war');assert.equal(c.profiles.prediction.title,'Will BCB win?');
 assert.equal(c.profiles.prediction.leftLogo,logo128);assert.equal(c.profiles.prediction.accent,'#facade');
 assert.deepEqual(Object.keys(frames[0].profiles),['prediction']);
 await svc.set('a','off');assert.equal(frames.at(-1).active,false);
});

test('uploaded logos default to circular fill and fit mode is independently saved',()=>{
 const c=normalizeContext({profiles:{gang:{leftLogo:logo128,rightLogo:logo128,leftFit:'contain',rightFit:'bad'}}});
 assert.equal(c.profiles.gang.leftFit,'contain');assert.equal(c.profiles.gang.rightFit,'cover');
 assert.equal(normalizeContext({}).profiles.rp.leftFit,'cover');
});

test('legacy context is OFF and only explicit ON publishes; save while ON does not replace live',async t=>{
 const mem=new Map([['context:v1:a',JSON.stringify({active:true,preset:'custom',profiles:{custom:{title:'Legacy draft'}}})]]);
 const db={getSetting:k=>mem.get(k),setSetting:async(k,v)=>mem.set(k,v)},hub=createAlertHub(db,()=>({}));t.after(()=>hub.stopBackgroundPoller());
 const svc=createStreamContext(db,hub),a=new Response();hub.addOverlayClient('a',a);await svc.connect('a',a,true);
 assert.match(a.frames.at(-1),/"active":false/);
 const initial=await svc.get('a');assert.equal(initial.config.profiles.custom.title,'Legacy draft');
 const draft=title=>({schema:3,active:true,preset:'custom',profiles:{custom:{title}}});
 const count=a.frames.length;
 assert.equal((await svc.set('a','save',draft('First draft'))).config.active,false);assert.equal(a.frames.length,count);
 await svc.set('a','on',draft('Live title'));assert.match(a.frames.at(-1),/Live title/);
 const after=a.frames.length;
 assert.equal((await svc.set('a','save',draft('Second draft'))).config.active,true);assert.equal(a.frames.length,after);
 const reconnect=new Response();hub.addOverlayClient('a',reconnect);await svc.connect('a',reconnect,true);assert.match(reconnect.frames.at(-1),/Live title/);
 await assert.rejects(svc.set('a','test',draft('Test title')),/OFF/);
 await svc.set('a','off');assert.match(a.frames.at(-1),/"active":false/);assert.equal((await svc.get('a')).config.profiles.custom.title,'Second draft');
});
test('explicit OBS test is transient and isolated to upgraded non-preview sources',async t=>{
 const mem=new Map(),db={getSetting:k=>mem.get(k),setSetting:async(k,v)=>mem.set(k,v)},hub=createAlertHub(db,()=>({}));t.after(()=>hub.stopBackgroundPoller());
 const svc=createStreamContext(db,hub),a=new Response(),old=new Response(),b=new Response(),preview=new Response();
 for(const [id,res,p,cap] of [['a',a,false,true],['a',old,false,false],['b',b,false,true],['a',preview,true,true]]){hub.addOverlayClient(id,res,p);await svc.connect(id,res,cap)}
 const counts=[old,b,preview].map(r=>r.frames.length);
 const result=await svc.set('a','test',{schema:3,preset:'custom',profiles:{custom:{title:'Only test'}}});
 assert.equal(result.sources,1);assert.equal(result.config.active,false);assert.equal(mem.size,0);assert.match(a.frames.at(-1),/event: context-test/);
 assert.deepEqual([old,b,preview].map(r=>r.frames.length),counts);
 const reconnect=new Response();hub.addOverlayClient('a',reconnect);await svc.connect('a',reconnect,true);assert.match(reconnect.frames.at(-1),/"active":false/);
});

test('animation selection is bounded, per preset, and publishing is separate from saving',async()=>{
 const mem=new Map(),frames=[],db={getSetting:k=>mem.get(k),setSetting:async(k,v)=>mem.set(k,v)};
 const svc=createStreamContext(db,{getContextClientCount:()=>1,context:(id,cfg)=>{frames.push(cfg);return 1}});
 const c=normalizeContext({preset:'gang',profiles:{gang:{motion:'left',x:0,y:50},rp:{motion:'fade'},custom:{motion:'url(evil)'}}});
 assert.equal(c.profiles.gang.motion,'left');assert.equal(c.profiles.rp.motion,'fade');assert.equal(c.profiles.custom.motion,'auto');assert.equal(c.profiles.prediction.motion,'auto');
 assert.equal(normalizeContext({}).profiles.gang.motion,'auto');
 await svc.set('a','on',{...c,schema:3});assert.equal(frames[0].profiles.gang.motion,'left');
 c.profiles.gang.motion='right';await svc.set('a','save',{...c,schema:3});assert.equal(frames.length,1);
 assert.equal((await svc.get('a')).config.profiles.gang.motion,'right');
 assert.equal((await svc.get('b')).config.profiles.gang.motion,'auto');
 const res={_kbMeta:{},write:f=>frames.push(f)};await svc.connect('a',res);assert.match(frames.at(-1),/"motion":"left"/);
});
