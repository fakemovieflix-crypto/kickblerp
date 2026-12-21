import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const app=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const get=(name,next)=>app.slice(app.indexOf('function '+name+'('),app.indexOf('\nfunction '+next+'(',app.indexOf('function '+name+'(')));
test('a 1ms edit is recognized and output starts at nearest sample',async()=>{
 const buffer={sampleRate:44100,length:44100,numberOfChannels:1,getChannelData:()=>new Float32Array(44100).fill(.5)};
 const state={audioBuffer:buffer,start:0,end:1,duration:1};
 const ctx=vm.createContext({trimState:state,MAX_SOUND_UPLOAD_BYTES:50*1024*1024,Blob});
 vm.runInContext(get('getTrimOutputFormat','probeAudioDurationSec').split('\nasync ')[0]+'\n'+get('trimIsEdited','setTrimView')+'\n'+get('encodeTrimmedWav','formatBytes'),ctx);
 assert.equal(vm.runInContext('trimIsEdited()',ctx),false);
 state.start=.001;assert.equal(vm.runInContext('trimIsEdited()',ctx),true);
 const wav=vm.runInContext('encodeTrimmedWav(trimState.audioBuffer, .001, .201)',ctx);
 const bytes=new DataView(await wav.arrayBuffer());assert.equal(bytes.getUint32(40,true),8820*2);
});
test('start and end handles cannot cross or unexpectedly move the other handle',()=>{
 const state={start:1,end:3,duration:8};const ctx=vm.createContext({trimState:state,syncTrimControls(){},stopTrimPreview(){}});
 const helpers=get('applyTrimStart','applyTrimEnd')+'\n'+app.slice(app.indexOf('function applyTrimEnd('),app.indexOf("$('trimStartRange').oninput"));
 vm.runInContext(helpers,ctx);
 vm.runInContext('applyTrimStart(5)',ctx);assert.equal(state.start,2.9);assert.equal(state.end,3);
 vm.runInContext('applyTrimEnd(0)',ctx);assert.equal(state.start,2.9);assert.equal(state.end,3);
 vm.runInContext('applyTrimStart(1.234);applyTrimEnd(2.345)',ctx);assert.equal(state.start,1.234);assert.equal(state.end,2.345);
});
