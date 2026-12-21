import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const app=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const get=(name,next)=>app.slice(app.indexOf('function '+name+'('),app.indexOf('\nfunction '+next+'(',app.indexOf('function '+name+'(')));
const model=get('trimSections','syncTrimTools');
test('a 1ms edit is recognized and output starts at nearest sample',async()=>{
 const buffer={sampleRate:44100,length:44100,numberOfChannels:1,getChannelData:()=>new Float32Array(44100).fill(.5)};
 const state={audioBuffer:buffer,start:0,end:1,duration:1};
 const ctx=vm.createContext({trimState:state,MAX_SOUND_UPLOAD_BYTES:50*1024*1024,Blob});
 vm.runInContext(model+'\n'+get('getTrimOutputFormat','probeAudioDurationSec').split('\nasync ')[0]+'\n'+get('trimIsEdited','setTrimView')+'\n'+get('encodeTrimmedWav','formatBytes'),ctx);
 assert.equal(vm.runInContext('trimIsEdited()',ctx),false);
 state.start=.001;assert.equal(vm.runInContext('trimIsEdited()',ctx),true);
 const wav=vm.runInContext('encodeTrimmedWav(trimState.audioBuffer, .001, .201)',ctx);
 const bytes=new DataView(await wav.arrayBuffer());assert.equal(bytes.getUint32(40,true),8820*2);
});
test('start and end handles cannot cross or unexpectedly move the other handle',()=>{
 const state={start:1,end:3,duration:8};const ctx=vm.createContext({trimState:state,syncTrimControls(){},stopTrimPreview(){}});
 const helpers=get('applyTrimStart','applyTrimEnd')+'\n'+app.slice(app.indexOf('function applyTrimEnd('),app.indexOf("$('trimStartRange').oninput"));
 vm.runInContext(model+'\n'+helpers,ctx);
 vm.runInContext('applyTrimStart(5)',ctx);assert.equal(state.start,2.9);assert.equal(state.end,3);
 vm.runInContext('applyTrimEnd(0)',ctx);assert.equal(state.start,2.9);assert.equal(state.end,3);
 vm.runInContext('applyTrimStart(1.234);applyTrimEnd(2.345)',ctx);assert.equal(state.start,1.234);assert.equal(state.end,2.345);
});

function editFixture(){
 const rate=10000, data=new Float32Array(rate*3);
 data.fill(.25,0,rate);data.fill(.5,rate,rate*2);data.fill(-.25,rate*2);
 const buffer={sampleRate:rate,length:data.length,duration:3,numberOfChannels:1,getChannelData:()=>data};
 const trimState={audioBuffer:buffer,start:0,end:3,duration:3,parts:[{start:0,end:3,removed:false}],cursor:1,selected:0,history:[]};
 const ctx=vm.createContext({trimState,Blob,MAX_SOUND_UPLOAD_BYTES:50*1024*1024});
 vm.runInContext(model+'\n'+get('getTrimOutputFormat','probeAudioDurationSec')+'\n'+get('trimIsEdited','setTrimView')+'\n'+get('encodeTrimmedWav','formatBytes'),ctx);
 return {trimState,ctx,run:s=>vm.runInContext(s,ctx)};
}
test('split alone preserves original upload; deleting the middle joins exact retained audio samples',async()=>{
 const {trimState:s,run}=editFixture();
 assert.equal(run("trimChangeParts(trimState,'split')"),true);
 assert.equal(run('trimIsEdited()'),false);
 s.cursor=2;assert.equal(run("trimChangeParts(trimState,'split')"),true);
 s.selected=1;assert.equal(run("trimChangeParts(trimState,'delete')"),true);
 assert.equal(run('trimIsEdited()'),true);
 assert.equal(run('trimKeptDuration()'),2);
 assert.equal(run('JSON.stringify(trimKeptRanges())'),'[{"start":0,"end":1},{"start":2,"end":3}]');
 const wav=run('encodeTrimmedWav(trimState.audioBuffer,0,3,trimKeptRanges())');
 const v=new DataView(await wav.arrayBuffer());assert.equal(v.getUint32(40,true),40000);
 assert.equal(v.getInt16(44+5000*2,true),8192);
 assert.equal(v.getInt16(44+15000*2,true),-8192);
 assert.equal(run('trimUndoParts(trimState)'),true);assert.equal(run('trimKeptDuration()'),3);assert.equal(run('trimIsEdited()'),false);
});
test('left and right trim apply to selected part and never remove all retained audio',()=>{
 const {trimState:s,run}=editFixture();
 assert.equal(run("trimChangeParts(trimState,'left')"),true);
 assert.equal(run('trimKeptDuration()'),2);
 s.cursor=2;assert.equal(run("trimChangeParts(trimState,'right')"),true);
 assert.equal(run('JSON.stringify(trimKeptRanges())'),'[{"start":1,"end":2}]');
 assert.equal(run("trimChangeParts(trimState,'delete')"),false);
 assert.equal(run('trimKeptDuration()'),1);
 assert.equal(run('trimUndoParts(trimState)'),true);
 assert.equal(run('trimKeptDuration()'),2);
});
test('external IN and OUT boundaries cannot leave only deleted audio',()=>{
 const {trimState:s,ctx,run}=editFixture();
 run("trimChangeParts(trimState,'left')");
 ctx.syncTrimControls=()=>{};ctx.stopTrimPreview=()=>{};
 vm.runInContext(get('applyTrimStart','applyTrimEnd')+'\n'+app.slice(app.indexOf('function applyTrimEnd('),app.indexOf("$('trimStartRange').oninput")),ctx);
 run('applyTrimEnd(.8)');assert.equal(s.end,3);
 run('applyTrimEnd(1.5)');assert.equal(s.end,1.5);assert.equal(run('trimKeptDuration()'),.5);
});

test('preview plays only the kept ranges in source order and stops cleanly',async()=>{
 const {trimState:s,run,ctx}=editFixture();
 run("trimChangeParts(trimState,'split')");s.cursor=2;run("trimChangeParts(trimState,'split')");s.selected=1;run("trimChangeParts(trimState,'delete')");
 s.playbackId=0;
 const sources=[],frames=new Map();let count=0;
 s.audioCtx={currentTime:0,state:'running',createBufferSource(){
  const source={playbackRate:{value:1},start(...args){this.args=args},stop(){},disconnect(){}};
  sources.push(source);return source;
 }};
 const elements={};const $=id=>elements[id]??={textContent:'',value:0,addEventListener(k,f){this[k]=f}};
 Object.assign(ctx,{$,trimGraph:null,stopPreview(){},syncTrimTools(){},drawTrimWaveform(){},pitchRate:()=>1,
  connectEffects:()=>({disconnect(){}}),requestAnimationFrame:f=>{frames.set(++count,f);return count},
  cancelAnimationFrame:id=>frames.delete(id),showNotice:msg=>assert.fail(msg)});
 const preview=app.slice(app.indexOf("$('btnTrimPreview').addEventListener('click', async () =>"),app.indexOf('async function handleRewardDropFiles'));
 vm.runInContext(get('stopTrimPreview','resetTrimBox')+'\n'+preview,ctx);
 await $('btnTrimPreview').click();
 assert.deepEqual(sources[0].args,[0,0,1]);
 sources[0].onended();assert.deepEqual(sources[1].args,[0,2,1]);
 sources[1].onended();assert.equal(s.sourceNode,null);assert.equal(frames.size,0);
});
