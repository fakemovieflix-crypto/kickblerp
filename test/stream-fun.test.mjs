import test from 'node:test';
import assert from 'node:assert/strict';
import {createStreamFun,normalizeFunConfig,funConfig,defaultFunConfig,funEffects} from '../src/stream-fun.mjs';
import {createBotComebacks} from '../src/bot-chat.mjs';
import {createAlertHub} from '../src/queue.mjs';
import {EventEmitter} from 'node:events';
const s={id:'a'}, other={id:'b'};
const event=(content='hi',username='viewer',id=42)=>({content,sender:{user_id:id,username},message_id:'98b74378-a112-4910-9aaf-5e3f12345678'});
function fixture(){
 let t=1_000_000;const sent=[],connected=new Set(['a','b']);
 const hub={getFunClientCount:id=>connected.has(id)?1:0,fun:(id,data)=>{sent.push({id,...data});return connected.has(id)?1:0}};
 const f=createStreamFun(hub,()=>t,()=>0);
 return {f,sent,connected,advance:ms=>t+=ms};
}
test('normalized settings default off, limit VIPs and stay per channel',()=>{
 const cfg=normalizeFunConfig({vipEnabled:true,vips:['@A','a','bad name',...Array.from({length:30},(_,i)=>'v'+i)],hypeEnabled:'on',personality:'savage'});
 assert.deepEqual(cfg.vips.slice(0,2),['a','v0']);assert.ok(cfg.vips.length<=20);
 assert.equal(cfg.hypeEnabled,false);assert.equal(cfg.personality,'savage');
 assert.deepEqual(funConfig({stream_fun_config:'invalid'}),defaultFunConfig());assert.deepEqual(funConfig({stream_fun_config:JSON.stringify(cfg)}),cfg);
});
test('VIP and hype use one connection, cooldowns and activity-only broadcast',()=>{
 const {f,sent,advance,connected}=fixture(),cfg=normalizeFunConfig({vipEnabled:true,vips:['viewer'],hypeEnabled:true});
 assert.equal(f.activity(s,cfg,event()).username,'viewer');
 f.showVip(s.id,'viewer');
 for(let i=0;i<100;i++)assert.equal(f.activity(s,cfg,event()),null);
 assert.deepEqual(sent.map(x=>x.type),['hype','vip']);
 advance(5000);f.activity(s,cfg,event('hi','somebody',78));assert.equal(sent.at(-1).type,'hype');assert.ok(sent.at(-1).value<=100);
 advance(30*60000);assert.ok(f.activity(s,cfg,event()));
 assert.ok(f.activity(other,cfg,event()));
 connected.delete('b');const count=sent.length;assert.equal(f.activity(other,cfg,event()),null);assert.equal(sent.length,count);
});
test('director effects are bounded, throttled, stoppable and do not replay to absent sources',()=>{
 const {f,sent,advance,connected}=fixture();
 assert.equal(f.activate('a','siren').sent,1);assert.equal(sent.at(-1).duration,funEffects.siren);
 assert.throws(()=>f.activate('a','cinematic'),/Wait/);advance(2001);f.activate('a','cinematic');
 f.activate('a','stop');assert.equal(sent.at(-1).type,'stop');assert.throws(()=>f.activate('a','bad'));
 connected.delete('b');assert.equal(f.activate('b','fake-lag').sent,0);
});
test('fortune is deterministic for the day, per viewer/channel rate limited and independently enabled',()=>{
 const {f,advance}=fixture();const cfg=normalizeFunConfig({fortuneEnabled:true,personality:'friendly'});
 assert.equal(f.command(s,defaultFunConfig(),event('!fortune')),null);
 const first=f.command(s,cfg,event('!fortune'));assert.match(first.content,/🔮 Hey!/);
 assert.equal(f.command(s,cfg,event('!fortune')).content,undefined);
 assert.equal(f.command(s,cfg,event('!fortune','other',77)).content,undefined);
 advance(5*60000+1);assert.equal(f.command(s,cfg,event('!fortune')).content,first.content);
 assert.ok(f.command(other,cfg,event('!fortune')).content);
});
test('trivia has one active round per channel, one winning reply, and a lazy timeout',()=>{
 const {f,advance}=fixture(),cfg=normalizeFunConfig({triviaEnabled:true});
 assert.match(f.command(s,cfg,event('!trivia')).content,/FPS/);
 assert.equal(f.command(s,cfg,event('!trivia')).content,undefined);
 assert.equal(f.command(s,cfg,event('!answer B')).content,undefined);
 assert.match(f.command(s,cfg,event('!answer A')).content,/Correct/);
 assert.equal(f.command(s,cfg,event('!answer A')).content,undefined);
 assert.match(f.command(other,cfg,event('!trivia')).content,/FPS/);
 advance(46_000);assert.equal(f.command(other,cfg,event('!answer A')).content,undefined);
 advance(15_000);assert.ok(f.command(s,cfg,event('!trivia')).content);
});
test('custom personality changes safe comeback tone',()=>{
 const c=createBotComebacks(Date.now,()=>0);
 assert.match(c.take({...s,bot_roast_enabled:1},event('@KickBlerpRFx useless'),'savage').content,/Gameplay is the real challenge/);
});
test('fun SSE is isolated by channel, source capability and preview state',t=>{
 const hub=createAlertHub({},()=>({}),'a'.repeat(20));t.after(()=>hub.stopBackgroundPoller());
 const client=(channel,preview,enabled)=>{const res=new EventEmitter(),frames=[];res.write=f=>frames.push(f);hub.addOverlayClient(channel,res,preview);res._kbMeta.fun=enabled;return {res,frames}};
 const a=client('a',false,true),preview=client('a',true,true),old=client('a',false,false),b=client('b',false,true);
 assert.equal(hub.fun('a',{type:'siren',duration:8000}),1);assert.match(a.frames.at(-1),/event: fun/);
 assert.equal(preview.frames.length,1);assert.equal(old.frames.length,1);assert.equal(b.frames.length,1);
});

test('stream connection registers the requested fun capability in the server',async()=>{
 const {readFile}=await import('node:fs/promises');
 const server=await readFile(new URL('../server.mjs',import.meta.url),'utf8');
 assert.match(server,/res\._kbMeta\.fun=!isPreviewClient&&url\.searchParams\.get\('fun'\)==='1'/);
});
