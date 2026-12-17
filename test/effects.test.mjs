import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createDatabase } from '../src/db.mjs';
import { createAlertHub } from '../src/queue.mjs';

const read=name=>fs.readFileSync(new URL('../public/'+name,import.meta.url),'utf8');
test('public library excludes private and built-in sounds',()=>{
 const app=read('app.js');
 const filter=vm.runInNewContext(app.slice(app.indexOf('function communitySounds('),app.indexOf('function renderCommunity('))+';communitySounds');
 const rows=filter([{title:'private',is_public:0},{title:'builtin',is_public:1,is_builtin:1},{title:'shared',is_public:1}],false,'','new');
 assert.equal(rows.length,1);
 assert.equal(rows[0].title,'shared');
 const html=read('index.html');
 for(const id of ['rwBass','rwPitch','rwVolume','tab-community','communityGrid'])assert.ok(html.includes('id="'+id+'"'));
});
test('reward effects persist independently and reach OBS events',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kb-effects-'));
 const db=await createDatabase({dataDir:dir,audioDir:dir,uploadsDir:dir,tursoUrl:'',tursoAuthToken:'',vault:{open:v=>v,seal:v=>v}});
 const hub=createAlertHub(db);
 t.after(async()=>{hub.stopBackgroundPoller();await db.close();fs.rmSync(dir,{recursive:true,force:true})});
 const streamer=await db.getDemoStreamer();
 const sound=await db.createSound({streamer_id:streamer.id,title:'test',audio_url:'/test.mp3',is_public:true});
 const item={streamer_id:streamer.id,title:'boosted',sound_id:sound.id,fx_volume:2,bass_db:6,pitch_st:-4};
 const r=await db.createReward(item);
 assert.equal(r.pitch_st,-4);
 const updated=await db.updateReward(r.id,streamer.id,{bass_db:12,pitch_st:3});
 const {alert}=await hub.dispatchSoundAlert({streamer:{...streamer,master_volume:1},reward:updated});
 assert.equal(alert.volume,2);
 assert.equal(alert.bassDb,12);
 assert.equal(alert.pitchSt,3);
 assert.equal((await db.getSoundById(sound.id)).volume,1);
});
test('preview and overlay use matching pitch and shelf gain',()=>{
 for(const name of ['app.js','overlay.js']){
   const js=read(name);
   const start=js.indexOf('function connectEffects(');
   const src=js.slice(start,js.indexOf('\n',js.indexOf('function pitchRate(',start)));
   const {connectEffects,pitchRate}=vm.runInNewContext(src+';({connectEffects,pitchRate})');
   const node={connect(){},disconnect(){}},gain={...node,gain:{}},bass={...node,frequency:{},gain:{}};
   const ctx={createGain:()=>gain,createBiquadFilter:()=>bass,createDynamicsCompressor:()=>({...node,threshold:{},knee:{},ratio:{},attack:{},release:{}})};
   connectEffects(ctx,node,3,18);
   assert.equal(gain.gain.value,3);
   assert.equal(bass.type,'lowshelf');
   assert.equal(bass.gain.value,18);
   assert.equal(pitchRate(-12),0.5);
   assert.equal(pitchRate(12),2);
 }
});