import test from 'node:test';
import assert from 'node:assert/strict';
import {createStreamFun,funEffects} from '../src/stream-fun.mjs';
import {createAlertHub} from '../src/queue.mjs';
import {EventEmitter} from 'node:events';
function fixture(){
 let t=1_000_000;const sent=[],connected=new Set(['a','b']);
 const hub={getFunClientCount:id=>connected.has(id)?1:0,fun:(id,data)=>{sent.push({id,...data});return connected.has(id)?1:0}};
 const f=createStreamFun(hub,()=>t);
 return {f,sent,connected,advance:ms=>t+=ms};
}
test('director effects are bounded, throttled, stoppable and do not replay to absent sources',()=>{
 const {f,sent,advance,connected}=fixture();
 assert.equal(f.activate('a','siren').sent,1);assert.equal(sent.at(-1).duration,funEffects.siren);
 assert.throws(()=>f.activate('a','cinematic'),/Wait/);advance(2001);f.activate('a','cinematic');
 f.activate('a','stop');assert.equal(sent.at(-1).type,'stop');assert.throws(()=>f.activate('a','bad'));
 connected.delete('b');assert.equal(f.activate('b','fake-lag').sent,0);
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

test('removed automatic engagement features have no dashboard controls, API or webhook execution',async()=>{
 const {readFile}=await import('node:fs/promises');
 const server=await readFile(new URL('../server.mjs',import.meta.url),'utf8'),html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 assert.doesNotMatch(server,/bot-comebacks|botComebacks|streamFun\.(?:activity|command)|funConfig\(/);
 assert.doesNotMatch(html,/id="(?:botRoast|botSmart|funVip|funHype|funFortune|funTrivia|funPersonality)"/);
 assert.match(html,/id="botManualSend"/);assert.match(html,/data-fun-effect="cinematic"/);
 assert.match(server,/if\(!content\.startsWith\('!'\)\)return sendJson/);
});
