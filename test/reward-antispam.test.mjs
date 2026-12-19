import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createAlertHub } from '../src/queue.mjs';

function fixture(t) {
  const hub=createAlertHub({getSoundById:async()=>({id:'sound',audio_url:'/a.mp3'}),incrementSoundPlay:async()=>{}});
  t.after(()=>hub.stopBackgroundPoller());
  function connect(channel, preview=false, supported=true) {
    const res=new EventEmitter();
    res.events=[];
    res.write=frame=>res.events.push(JSON.parse(frame.split('data: ')[1]));
    hub.addOverlayClient(channel,res,preview,false,supported);
    return res;
  }
  const play=(streamer,viewer,reward={})=>hub.dispatchSoundAlert({
    streamer, redeemerId:viewer, reward:{id:'r',...reward}, sound:{id:'sound',audio_url:'/a.mp3'},source:'kick_webhook'
  });
  return {hub,connect,play};
}
test('per-viewer cooldown spans sound and GIF, isolates streamers, other viewers and zero setting',async t=>{
  const {play}=fixture(t);
  const a={id:'a',reward_viewer_cooldown_sec:15};
  assert.equal((await play(a,'one')).triggered,true);
  assert.equal((await play(a,'one',{id:'gif',image_url:'/g.gif'})).reason,'Viewer cooldown active');
  assert.equal((await play(a,'two')).triggered,true);
  assert.equal((await play({...a,id:'b'},'one')).triggered,true);
  assert.equal((await play({...a,reward_viewer_cooldown_sec:0},'one')).triggered,true);
});
test('queue limit tracks each real OBS, ignores preview, and completion opens a slot',async t=>{
  const {play,hub,connect}=fixture(t);
  const a={id:'a',reward_queue_limit:2,reward_viewer_cooldown_sec:15};
  const preview=connect('a',true);
  assert.equal((await play(a,'one')).triggered,false);
  assert.equal(preview.events[0].queueToken,undefined);
  const first=connect('a'), second=connect('a');
  const r1=await play(a,'one'),r2=await play(a,'two',{image_url:'/g.gif'});
  assert.ok(r1.triggered && r2.triggered);
  assert.equal((await play(a,'three')).reason,'Reward queue is full');
  assert.equal(hub.acknowledgeReward('a','bad',r1.alert.id),false);
  assert.equal(hub.acknowledgeReward('a',first.events[0].queueToken,r1.alert.id),true);
  assert.equal((await play(a,'three')).reason,'Reward queue is full');
  assert.equal(hub.acknowledgeReward('a',second.events[0].queueToken,r1.alert.id),true);
  assert.equal((await play(a,'three')).triggered,true);
  assert.equal((await play(a,'four')).reason,'Reward queue is full');
  first.emit('close'); second.emit('close');
  assert.equal((await play(a,'four')).triggered,false);
  const fresh=connect('a');
  assert.equal((await play(a,'four')).triggered,true);
  assert.equal(fresh.events.length,2);
  hub.sendControl('a','pause');
  assert.equal((await play(a,'five')).reason,'Queue is paused');
});
test('legacy OBS must refresh before queue protection can accept paid rewards',async t=>{
  const {play,connect}=fixture(t);
  connect('a',false,false);
  assert.equal((await play({id:'a',reward_queue_limit:5},'one')).triggered,false);
  assert.equal((await play({id:'a',reward_queue_limit:0},'one')).triggered,true);
});

test('blocked pending redemption uses official reject once, never accepts and never replays',async t=>{
  const logs=new Map(),calls=[];
  const original=globalThis.fetch;
  globalThis.fetch=async (url,options)=>{
    calls.push([url,JSON.parse(options.body)]);
    return new Response('{}',{status:200});
  };
  t.after(()=>{globalThis.fetch=original});
  const hub=createAlertHub({
    findRewardByKickId:async()=>({id:'r',title:'GIF',image_url:'/g.gif',is_enabled:1}),
    hasProcessedKickRedemption:async id=>logs.has(id),
    recordRedemption:async item=>{logs.set(item.kick_redemption_id,item);return item}
  },async()=>({}));
  t.after(()=>hub.stopBackgroundPoller());
  const streamer={id:'a',reward_queue_limit:5,auto_accept_redemptions:1,access_token:'mock',token_expires_at:Date.now()+300000};
  const event={id:'kick-redemption',status:'pending',reward:{id:'r'},redeemer:{user_id:1,username:'viewer'}};
  const result=await hub.processKickRedemptionEvent(streamer,event);
  assert.equal(result.triggered,false);
  assert.equal(result.kickRejected,true);
  assert.equal(logs.get(event.id).status,'rejected');
  assert.match(calls[0][0],/redemptions\/reject$/);
  assert.deepEqual(calls[0][1],{ids:[event.id]});
  assert.equal((await hub.processKickRedemptionEvent(streamer,event)).skipped,true);
  assert.equal(calls.length,1);
});
