import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {buildOverlayVersion} from '../src/overlay-version.mjs';
import {createAlertHub} from '../src/queue.mjs';

const publicDir=new URL('../public/',import.meta.url);
const source=fs.readFileSync(new URL('overlay.js',publicDir),'utf8');
const a='a'.repeat(20), b='b'.repeat(20);

test('build fingerprint is stable across restarts, changes with overlay assets, and busts both script caches',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kb-overlay-version-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 for(const file of ['overlay.html','overlay.js','social.js'])fs.copyFileSync(new URL(file,publicDir),path.join(dir,file));
 const first=buildOverlayVersion(dir);
 assert.match(first.version,/^[a-f0-9]{20}$/);
 assert.equal(buildOverlayVersion(dir).version,first.version);
 assert.ok(first.html.includes('data-kb-overlay-build="'+first.version+'"'));
 assert.ok(first.html.includes('/overlay.js?v='+first.version));
 assert.ok(first.html.includes('/social.js?v='+first.version));
 assert.ok(first.template.includes('src="/overlay.js"'));
 assert.ok(!first.html.includes('__KB_OVERLAY_BUILD__'));
 fs.appendFileSync(path.join(dir,'social.js'),'\n// changed');
 assert.notEqual(buildOverlayVersion(dir).version,first.version);
});
test('existing SSE hello includes build without additional connection or polling',t=>{
 const hub=createAlertHub({},()=>({}),b);
 t.after(()=>hub.stopBackgroundPoller());
 const res=new EventEmitter(),frames=[];
 res.write=f=>frames.push(f);
 hub.addOverlayClient('channel',res,false,false,true);
 assert.equal(frames.length,1);
 const data=JSON.parse(frames[0].split('data: ')[1]);
 assert.equal(data.overlayVersion,b);
 assert.ok(data.queueToken);
});

function harness({preview=false,lastReload=0}={}){
 let now=1000000,seq=0;const timers=new Map(),els=new Map(),events={},replaced=[],plays=[];
 class El{
  constructor(){const names=new Set();this.classList={add:(...x)=>x.forEach(n=>names.add(n)),remove:(...x)=>x.forEach(n=>names.delete(n)),contains:n=>names.has(n),toggle:(n,on)=>on?names.add(n):names.delete(n)};this.style={setProperty(){}};this.hidden=true;}
  appendChild(){} querySelectorAll(){return []} addEventListener(){} setAttribute(){}
 }
 const el=id=>{if(!els.has(id))els.set(id,new El());return els.get(id)};
 const document={documentElement:{getAttribute:()=>a},getElementById:el,createElement:()=>new El(),createDocumentFragment:()=>new El(),addEventListener(){}};
 const location=new URL('https://example.test/overlay/opaque-key?pos=bottom-center'+(preview?'&preview=1':'')+'#obs');
 location.replace=url=>replaced.push(url);
 const window={location,addEventListener(){},sessionStorage:{getItem:()=>String(lastReload),setItem(_k,v){lastReload=Number(v)}}};
 class EventSource{addEventListener(event,fn){events[event]=fn;}}
 class Audio{
   constructor(url){this.url=url}
   addEventListener(k,fn){this[k]=fn}
   play(){plays.push(this);return Promise.resolve()}
   pause(){} removeAttribute(){} load(){}
 }
 vm.runInNewContext(source,{window,document,URL,URLSearchParams,EventSource,Audio,console,Date:{now:()=>now},
  setTimeout(fn,ms){const id=++seq;timers.set(id,{fn,at:now+Number(ms||0)});return id},
  clearTimeout(id){timers.delete(id)}});
 function advance(ms){
  const end=now+ms;
  for(let i=0;i<1000;i++){
   const entry=[...timers].filter(([,v])=>v.at<=end).sort((x,y)=>x[1].at-y[1].at)[0];
   if(!entry){now=end;return;}
   timers.delete(entry[0]);now=entry[1].at;entry[1].fn();
  }
  throw Error('timer loop');
 }
 return {window,el,replaced,advance,plays,fun:data=>events.fun({data:JSON.stringify(data)}),cinematic:active=>events.cinematic({data:JSON.stringify({active})}),hello:version=>events.hello({data:JSON.stringify({overlayVersion:version,paused:false})})};
}
test('version mismatch refreshes once after a quiet window, preserving overlay settings',()=>{
 const e=harness();e.hello(a);e.advance(1000);assert.equal(e.replaced.length,0);
 e.hello('invalid');e.advance(1000);assert.equal(e.replaced.length,0);
 e.hello(b);e.advance(749);assert.equal(e.replaced.length,0);
 e.advance(1);assert.equal(e.replaced.length,1);
 const next=new URL(e.replaced[0]);
 assert.equal(next.pathname,'/overlay/opaque-key');assert.equal(next.searchParams.get('pos'),'bottom-center');
 assert.equal(next.searchParams.get('kbv'),b);assert.equal(next.hash,'#obs');
 e.advance(10000);assert.equal(e.replaced.length,1);
});
test('new build waits for active sound, pending queue, and visual to finish',async()=>{
 const e=harness();
 e.window.showRedemption({audio:'/a.mp3',alertStyle:'audio-only',seconds:15});
 e.window.showRedemption({audio:'/b.mp3',alertStyle:'audio-only',seconds:15});
 assert.equal(e.plays.length,1);
 e.hello(b);e.advance(2000);assert.equal(e.replaced.length,0);
 e.plays[0].ended();await new Promise(r=>setImmediate(r));
 assert.equal(e.plays.length,2);
 e.advance(1000);assert.equal(e.replaced.length,0);
 e.plays[1].ended();await new Promise(r=>setImmediate(r));
 e.el('rd-gif').classList.add('rd-show');e.advance(1000);assert.equal(e.replaced.length,0);
 e.el('rd-gif').classList.remove('rd-show');e.advance(1750);assert.equal(e.replaced.length,1);
});
test('hijack defers update; dashboard previews do not reload',()=>{
 const e=harness();e.el('kb-hijack').hidden=false;e.hello(b);e.advance(5000);assert.equal(e.replaced.length,0);
 e.el('kb-hijack').hidden=true;e.advance(1500);assert.equal(e.replaced.length,1);
 const preview=harness({preview:true});preview.hello(b);preview.advance(20000);assert.equal(preview.replaced.length,0);
});
test('session guard prevents rapid reload loop on stale cache',()=>{
 const e=harness({lastReload:1000000});e.hello(b);e.advance(14999);assert.equal(e.replaced.length,0);
 e.advance(1);assert.equal(e.replaced.length,1);
});

test('fun effects are dormant, time-limited, stoppable and ignore preview sources',()=>{
 const e=harness(),preview=harness({preview:true});
 assert.equal(e.el('kb-fun-director').hidden,true);
 e.fun({type:'siren',duration:8000});assert.equal(e.el('kb-fun-director').hidden,false);
 e.advance(7999);assert.equal(e.el('kb-fun-director').hidden,false);e.advance(1);assert.equal(e.el('kb-fun-director').hidden,true);
 e.fun({type:'cinematic',duration:20000});e.fun({type:'stop'});assert.equal(e.el('kb-fun-director').hidden,true);
 e.fun({type:'vip',name:'Viewer123',duration:5500});assert.equal(e.el('kb-fun-vip').hidden,false);e.advance(5500);assert.equal(e.el('kb-fun-vip').hidden,true);
 e.fun({type:'hype',value:55,duration:15000});assert.equal(e.el('kb-fun-hype').hidden,false);e.advance(15000);assert.equal(e.el('kb-fun-hype').hidden,true);
 preview.fun({type:'siren',duration:8000});assert.equal(preview.el('kb-fun-director').hidden,true);
});

test('persistent cinematic stays enabled after timed effects and stops only on toggle',()=>{
 const e=harness(),preview=harness({preview:true});
 e.cinematic(true);assert.equal(e.el('kb-cinematic').hidden,false);
 e.fun({type:'cinematic',duration:20000});e.advance(20000);assert.equal(e.el('kb-fun-director').hidden,true);assert.equal(e.el('kb-cinematic').hidden,false);
 e.fun({type:'stop-all'});e.advance(120000);assert.equal(e.el('kb-cinematic').hidden,false);
 e.cinematic(false);assert.equal(e.el('kb-cinematic').hidden,true);
 preview.cinematic(true);assert.equal(preview.el('kb-cinematic').hidden,true);
});
