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
function studioHarness(db,streamer,sound,script,vm){
 const controls={}, heard=[];
 const element=id=>controls[id]??=( {
   value:'',dataset:{},style:{},textContent:'',classList:{add(){},remove(){},toggle(){},contains(){return true}},
   addEventListener(type,fn){if(type==='submit')this.submit=fn;},showModal(){this.open=true;},close(){this.open=false;},
   remove(){},setAttribute(){},querySelectorAll(){return []}
 });
 const node=()=>({connect(){},disconnect(){}});
 const ctx={state:'running',decodeAudioData:async()=>({duration:1}),
  createBufferSource(){const rate={value:1};return {...node(),playbackRate:rate,start(){heard.push([ctx.gain.value,ctx.bass.value,rate.value]);},stop(){}}},
  createGain(){return {...node(),gain:ctx.gain={}}},createBiquadFilter(){return {...node(),frequency:{},gain:ctx.bass={}}},
  createDynamicsCompressor(){return {...node(),threshold:{},attack:{},ratio:{},release:{},knee:{}}}
 };
 const sandbox={heard,controls,document:{addEventListener(){},getElementById:element,querySelectorAll:()=>[]},window:{addEventListener(){},location:{origin:'https://test.local',href:'https://test.local/'},AudioContext:function(){return ctx}},
   URL,setTimeout(){},clearTimeout(){},fetch:async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(8)}),
   async request(url,options){
    if(url==='/api/rewards')return {rewards:await db.listRewards(streamer.id)};
    if(options.method!=='PATCH')throw Error('Unexpected request');
    return {reward:await db.updateReward(url.split('/').pop(),streamer.id,JSON.parse(options.body))};
   }, sound};
 const js=script.slice(0,script.indexOf('(async function init()'));
 return vm.runInNewContext(js+'\n'+
   'api=request; renderRewards=()=>{};renderCommunity=()=>{};loadSounds=async()=>{};drawTrimWaveform=()=>{};syncFullscreenMediaUi=()=>{};state.sounds=[sound];'+
   '({heard,controls,state,openRewardModal,loadRewards,previewReward,readEffects,setEffects,saveOnlyEffects})',sandbox);
}
test('Save Reward and Save effects survive reopening and drive the preview graph',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kb-editor-'));
 const db=await createDatabase({dataDir:dir,audioDir:dir,uploadsDir:dir,tursoUrl:'',tursoAuthToken:'',vault:{open:v=>v,seal:v=>v}});
 t.after(async()=>{await db.close();fs.rmSync(dir,{recursive:true,force:true})});
 const streamer=await db.getDemoStreamer();
 const sound=await db.createSound({streamer_id:streamer.id,title:'clip',audio_url:'/test.mp3'});
 const reward=await db.createReward({streamer_id:streamer.id,sound_id:sound.id,title:'My clip'});
 const reopen=async()=>{
   const h=studioHarness(db,streamer,sound,read('app.js'),vm);
   await h.loadRewards();
   const r=h.state.rewards.find(row=>row.id===reward.id);
   await h.openRewardModal(r);
   return {h,r};
 };
 const first=await reopen();
 first.h.setEffects(2,10,-12);
 await first.h.controls.rewardForm.submit({preventDefault(){}});
 assert.equal(first.h.controls.rewardModal.open,false,first.h.controls.uploadErrorBox.textContent);
 const second=await reopen();
 assert.deepEqual({...second.h.readEffects()},{fx_volume:2,bass_db:10,pitch_st:-12});
 second.h.controls.rewardModal.close();
 await second.h.previewReward(second.r);
 assert.deepEqual(second.h.heard,[[2,10,0.5]]);
 await second.h.openRewardModal(second.r);
 second.h.setEffects(1.5,8,12);
 await second.h.saveOnlyEffects();
 const third=await reopen();
 assert.deepEqual({...third.h.readEffects()},{fx_volume:1.5,bass_db:8,pitch_st:12});
 await third.h.previewReward(third.r);
 assert.deepEqual(third.h.heard,[[1.5,8,2]]);
});

test('OBS and board URLs stay masked until independently revealed for ten seconds',()=>{
 const controls={},timers=new Map();
 const get=id=>controls[id]??={setAttribute(){},addEventListener(type,fn){this[type]=fn}};
 const app=read('app.js');
 const code=app.slice(app.indexOf('function privateUrlField('),app.indexOf('// Tabs'));
 const {obsLink,boardLink}=vm.runInNewContext(code+'\n({obsLink,boardLink})',{
   $:get,document:get('doc'),window:get('win'),
   setTimeout(fn,ms){timers.set(fn,ms);return fn},clearTimeout(fn){timers.delete(fn)}
 });
 obsLink.update('obs');boardLink.update('board');
 const values=()=>[get('overlayUrlInput').value,get('boardUrlInput').value];
 assert.deepEqual(values(),['','']);
 get('overlayUrlEye').click();
 assert.deepEqual(values(),['obs','']);
 get('boardUrlEye').click();
 assert.deepEqual([...timers.values()],[10000,10000]);
 [...timers.keys()][0]();
 assert.deepEqual(values(),['','board']);
 get('boardUrlEye').click();
 assert.deepEqual(values(),['','']);
 get('overlayUrlEye').click();
 obsLink.update('different');
 assert.deepEqual(values(),['','']);
});
