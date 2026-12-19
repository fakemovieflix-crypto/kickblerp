import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {ensureRewardEvent} from '../src/kick-api.mjs';
import {createAlertHub} from '../src/queue.mjs';

test('verify existing reward webhook and add only missing subscriptions',async t=>{
 const original=globalThis.fetch; const calls=[]; let subscribed=false;
 globalThis.fetch=async(url,opts)=>{
   const method=opts.method||'GET';calls.push(method);
   if(method==='POST'){
     const body=JSON.parse(opts.body);
     assert.deepEqual(body,{broadcaster_user_id:123,events:[{name:'channel.reward.redemption.updated',version:1}],method:'webhook'});
     subscribed=true;
     return Response.json({});
   }
   return Response.json({data:subscribed?[{event:'channel.reward.redemption.updated',version:1,broadcaster_user_id:123,method:'webhook'}]:[]});
 };
 t.after(()=>{globalThis.fetch=original});
 assert.equal(await ensureRewardEvent('mock',123),true);
 assert.deepEqual(calls,['GET','POST','GET']);
 assert.equal(await ensureRewardEvent('mock',123),true);
 assert.deepEqual(calls,['GET','POST','GET','GET']);
});

test('Kick webhook uses joined sound and emits before accept or DB logging finishes',async t=>{
 let release,emitted=false,extraLookups=0;
 const save=new Promise(resolve=>{release=resolve});
 const db={
   hasProcessedKickRedemption:async()=>false,
   findRewardByKickId:async()=>({id:'r',title:'Horn',is_enabled:1,sound_id:'s',sound_title:'Sound',sound_audio_url:'/horn.mp3',sound_volume:1}),
   getSoundById:async()=>{extraLookups++;throw Error('unnecessary sound lookup')},
   incrementSoundPlay:async()=>{},
   recordRedemption:async entry=>{await save;return entry}
 };
 const hub=createAlertHub(db);t.after(()=>hub.stopBackgroundPoller());
 const res=new EventEmitter();
 res.write=frame=>{if(frame.startsWith('event: alert')){emitted=true;assert.match(frame,/horn.mp3/)}};
 hub.addOverlayClient('s',res);
 const pending=hub.processKickRedemptionEvent({id:'s'},{
   id:'event',status:'pending',reward:{id:'r'},redeemer:{user_id:5,username:'viewer'}
 });
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(emitted,true);assert.equal(extraLookups,0);
 release();
 assert.equal((await pending).triggered,true);
});
