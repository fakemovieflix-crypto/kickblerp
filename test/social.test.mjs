import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createAlertHub} from '../src/queue.mjs';
import {normalizeSocial,socialService} from '../src/social.mjs';
const config={auto:true,minutes:10,mode:'rotate',position:'bottom-center',cards:{kick:{name:'Alpha'},discord:{name:'Beta'}}};
test('names, optional profiles and timing validation',()=>{
 assert.equal(normalizeSocial(config).cards.youtube.name,'');
 for(const prop of [{minutes:0},{minutes:1441},{minutes:1.1},{mode:'youtube'},{cards:{kick:{name:'x',photo:'https://example.org/x'}}}])assert.throws(()=>normalizeSocial({...config,...prop}));
});
test('isolated profiles, live sources only and no cross-channel writes',async()=>{
 const mem=new Map(),db={setSetting:(k,v)=>mem.set(k,v),getSetting:k=>mem.get(k)};
 const hub=createAlertHub(db,()=>({})),s=socialService(db,hub);
 function sink(id,preview=false,modern=true){
  const frames=[];hub.addOverlayClient(id,{write:x=>frames.push(x),on(){}},preview,modern);frames.length=0;return frames;
 }
 const one=sink('a'),two=sink('b'),preview=sink('a',true),legacy=sink('a',false,false);
 await s.manage('a',{action:'save',streamerId:'a',config});
 assert.equal((await s.get('b')).auto,false);
 assert.equal((await s.get('a')).cards.kick.name,'Alpha');
 await assert.rejects(s.manage('a',{action:'save',streamerId:'b',config}));
 assert.equal((await s.manage('a',{action:'play',platform:'kick',streamerId:'a'})).sent,1);
 assert.equal(one.length,2);assert.match(one[1],/Alpha/);
 assert.equal(two.length+preview.length+legacy.length,0);
 await assert.rejects(s.manage('a',{action:'play',streamerId:'a',platform:'youtube'}));
 hub.stopBackgroundPoller();
});
test('OBS manual trigger, rotation, 15-minute sequence, pause and disable',()=>{
 const source=readFileSync(new URL('../public/overlay.js',import.meta.url),'utf8');
 const events={},shown=[],delays=[];
 const el={style:{setProperty(){}},appendChild(){},addEventListener(){},classList:{add(){}}};
 let tick,ms;
 const window={location:{pathname:'/overlay/key',search:''},addEventListener(){},KBSocial:{duration:10600,ids:['kick','youtube','discord'],player:()=>({show:id=>shown.push(id),stop(){}})}};
 const document={body:el,getElementById:()=>el,createDocumentFragment:()=>el,createElement:()=>el,addEventListener(){}};
 vm.runInNewContext(source,{window,document,URLSearchParams,console,
  setInterval:(fn,n)=>{tick=fn;ms=n;return 1},clearInterval:()=>{tick=null},
  setTimeout:(fn,n)=>{delays.push(n);fn()},clearTimeout(){},
  EventSource:class {constructor(url){assert.match(url,/social=1/)}addEventListener(n,cb){events[n]=x=>cb({data:JSON.stringify(x)})}}});
 events.social({config:normalizeSocial(config)});assert.equal(ms,600000);tick();tick();tick();
 assert.deepEqual(shown,['kick','discord','kick']);
 events.social({play:'youtube',card:{name:'YT'}});assert.equal(shown.at(-1),'youtube');
 events.social({config:normalizeSocial({...config,minutes:15,mode:'all'})});assert.equal(ms,900000);tick();
 assert.deepEqual(delays.slice(-2),[0,11000]);events.control({action:'pause'});tick();assert.equal(shown.length,6);
 events.social({config:normalizeSocial({...config,auto:false})});assert.equal(tick,null);
});

test('social names fit beside the check at preview and OBS sizes',()=>{
 const source=readFileSync(new URL('../public/social.js',import.meta.url),'utf8');
 let em=8,advance,resize;
 class Element{
  style={setProperty(){}};dataset={};nodes={};
  append(n){this.child=n}
  replaceChildren(n){this.child=n}
  querySelector(s){return this.nodes[s]??=new Element()}
  animate(){}
  getBoundingClientRect(){return {width:em*(this.style.fontSize?parseFloat(this.style.fontSize)*advance:14.36)}}
 }
 const window={},host=new Element();
 vm.runInNewContext(source,{window,document:{head:new Element(),createElement:()=>new Element()},
  getComputedStyle:()=>({fontSize:em+'px'}),setTimeout(){},clearTimeout(){},
  ResizeObserver:class{constructor(fn){resize=fn}observe(){}disconnect(){resize=null}}});
 const player=window.KBSocial.player(host);
 for(const [id,input,output,width] of [['kick','DEMOSTREAMERONE','@DEMOSTREAMERONE',8.33],['youtube','CRYSTAL ROSE','CRYSTAL ROSE',7.14],['discord','CRYSTAL ROSE','CRYSTAL ROSE',7.14],['kick','@DEMOSTREAMERONE','@DEMOSTREAMERONE',8.33],['discord','W'.repeat(40),'W'.repeat(40),39]]){
  advance=width;
  player.show(id,{name:input},'bottom-center');
  const label=host.child.child.querySelector('.kb-title b');
  assert.equal(label.textContent,output);
  for(em of [6,20,40]){
   resize();
   assert.ok(label.getBoundingClientRect().width<=12.1*em);
  }
  player.stop();assert.equal(resize,null);
 }
});
