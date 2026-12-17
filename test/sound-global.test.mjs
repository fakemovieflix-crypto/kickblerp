import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createAlertHub} from '../src/queue.mjs';

test('one global cooldown covers all viewers and rewards on one channel only',async t=>{
 const hub=createAlertHub({incrementSoundPlay:async()=>{}});
 t.after(()=>hub.stopBackgroundPoller());
 const play=(id,sec,user,reward)=>hub.dispatchSoundAlert({
   streamer:{id,global_cooldown_sec:sec,global_user_cooldown_sec:100},
   sound:{id:reward,audio_url:'/a.mp3'},redeemerId:user,
   reward:{id:reward,cooldown_sec:120,user_cooldown_sec:120}
 });
 assert.equal((await play('a',30,'p','1')).triggered,true);
 assert.equal((await play('a',30,'q','2')).reason,'Global cooldown active');
 assert.equal((await play('b',30,'p','1')).triggered,true);
 assert.equal((await play('a',0,'p','1')).triggered,true);
 assert.equal((await play('a',0,'p','1')).triggered,true);
});
test('cold audio starts directly and subsequent sound does not wait for visual hold',async()=>{
 const plays=[];
 const window={location:{pathname:'/',search:''},addEventListener(){}};
 const el={querySelectorAll:()=>[],style:{setProperty(){}},appendChild(){},addEventListener(){},classList:{remove(){}}};
 const document={getElementById:()=>el,createElement:()=>el,createDocumentFragment:()=>el};
 class Audio {
   constructor(url){this.url=url;}
   addEventListener(type,fn){this[type]=fn;}
   async play(){plays.push(this);}
 }
 vm.runInNewContext(fs.readFileSync(new URL('../public/overlay.js',import.meta.url),'utf8'),
   {window,document,Audio,URLSearchParams,URL,setTimeout:()=>1,clearTimeout(){},console});
 const send=audio=>window.showRedemption({audio,alertStyle:'audio-only'});
 send('/a.mp3');
 assert.equal(plays[0].url,'/a.mp3');
 plays[0].ended();
 await new Promise(r=>setImmediate(r));
 send('/b.mp3');
 assert.equal(plays[1].url,'/b.mp3');
});