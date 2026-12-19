import test from 'node:test';
import assert from 'node:assert/strict';
import {createAlertHub} from '../src/queue.mjs';
import {rewardSize,validRewardSize} from '../src/reward-size.mjs';
test('only selected media type size is forwarded; channels and old payloads stay independent',async t=>{
 const hub=createAlertHub({incrementSoundPlay:async()=>{}});
 t.after(()=>hub.stopBackgroundPoller());
 const a={id:'a',sound_overlay_size:65,gif_overlay_size:35},b={id:'b',sound_overlay_size:40,gif_overlay_size:90};
 const play=async(streamer,image_url)=>(await hub.dispatchSoundAlert({streamer,reward:{id:'test',image_url},sound:{id:'s',audio_url:'/a.mp3'},bypassCooldown:true})).alert.overlaySize;
 assert.equal(await play(a,''),65);
 assert.equal(await play(a,'/test.gif'),35);
 assert.equal(await play(b,''),40);
 assert.equal(await play(b,'/test.gif'),90);
 assert.equal(await play({id:'old'},''),100);
 for(const bad of [29,101,30.5,'50',null,undefined]){assert.equal(validRewardSize(bad),false);assert.equal(rewardSize(bad),100)}
 assert.equal(validRewardSize(30),true);assert.equal(validRewardSize(100),true);
});
