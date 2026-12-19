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
 const events={},shown=[],sizes=[],delays=[];
 const el={style:{setProperty(){}},appendChild(){},addEventListener(){},classList:{add(){}}};
 let tick,ms,now=0;
 const window={location:{pathname:'/overlay/key',search:''},addEventListener(){},KBSocial:{duration:10600,ids:['kick','youtube','discord','instagram'],player:()=>({show:(id,card,pos,size)=>{shown.push(id);sizes.push(size)},stop(){}})}};
 const document={body:el,getElementById:()=>el,createDocumentFragment:()=>el,createElement:()=>el,addEventListener(){}};
 vm.runInNewContext(source,{window,document,URLSearchParams,console,
  Date:{now:()=>now},setInterval:(fn,n)=>{tick=()=>{now+=n;fn()};ms=n;return 1},clearInterval:()=>{tick=null},
  setTimeout:(fn,n)=>{delays.push(n);fn()},clearTimeout(){},
  EventSource:class {constructor(url){assert.match(url,/social=1/)}addEventListener(n,cb){events[n]=x=>cb({data:JSON.stringify(x)})}}});
 events.hijack({active:true});assert.equal(el.hidden,false);events.hijack({active:false});assert.equal(el.hidden,true);
 events.social({config:normalizeSocial(config)});assert.equal(ms,600000);tick();tick();tick();
 assert.deepEqual(shown,['kick','discord','kick']);
 events.social({play:'youtube',card:{name:'YT'},size:42});assert.equal(sizes.at(-1),42);assert.equal(shown.at(-1),'youtube');
 events.social({config:normalizeSocial({...config,minutes:15,size:65,mode:'all'})});assert.equal(ms,900000);tick();
 assert.deepEqual(sizes.slice(-2),[65,65]);assert.deepEqual(delays.slice(-2),[0,11000]);events.control({action:'pause'});tick();assert.equal(shown.length,6);
 events.social({config:normalizeSocial({...config,auto:false})});assert.equal(tick,null);
 events.control({action:'resume'});
 const pair=normalizeSocial({...config,minutes:5,mode:'all',cards:{kick:{name:'K'},youtube:{name:'Y'},discord:{name:'D',enabled:false}}});
 events.social({sequence:pair});
 assert.deepEqual(shown.slice(6),['kick','youtube']);
 events.social({config:pair});assert.equal(ms,300000);tick();
 assert.deepEqual(shown.slice(8),['kick','youtube']);
 pair.cards.discord.enabled=true;
 events.social({sequence:pair});assert.deepEqual(shown.slice(10),['kick','youtube','discord']);
 pair.cards.discord.enabled=false;pair.cards.youtube.enabled=false;
 events.social({sequence:pair});assert.deepEqual(shown.slice(13),['kick']);
 pair.cards.kick.enabled=false;events.social({sequence:pair});assert.equal(shown.length,14);
 pair.cards.instagram={name:'rose',enabled:true};
 events.social({config:pair});tick();assert.deepEqual(shown.slice(14),['instagram']);
 pair.cards.kick.enabled=true;
 events.social({sequence:pair});assert.deepEqual(shown.slice(15),['kick','instagram']);
});

test('social names fit beside the check at preview and OBS sizes',()=>{
 const source=readFileSync(new URL('../public/social.js',import.meta.url),'utf8');
 let em=8,advance,resize;
 class Element{
  style={setProperty(k,v){this[k]=v}};dataset={};nodes={};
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
 for(const [id,input,output,width] of [['instagram','crystal.rose','@crystal.rose',7.5],['instagram','@rose','@rose',3],['kick','DEMOSTREAMERONE','@DEMOSTREAMERONE',8.33],['youtube','CRYSTAL ROSE','CRYSTAL ROSE',7.14],['discord','CRYSTAL ROSE','CRYSTAL ROSE',7.14],['kick','@DEMOSTREAMERONE','@DEMOSTREAMERONE',8.33],['discord','W'.repeat(40),'W'.repeat(40),39]]){
  advance=width;
  player.show(id,{name:input},'bottom-center');
  assert.equal(host.child.style['--kb-scale'],'1');
  player.resize(30);assert.equal(host.child.style['--kb-scale'],'0.3');
  const label=host.child.child.querySelector('.kb-title b');
  assert.equal(label.textContent,output);
  for(em of [6,20,40]){
   resize();
   assert.ok(label.getBoundingClientRect().width<=12.1*em);
  }
  player.stop();assert.equal(resize,null);
 }
});

test('two users retain independent profiles, photos, selection and colors',async()=>{
 const db=new Map(),frames=[];
 const s=socialService({getSetting:key=>db.get(key),setSetting:(k,v)=>db.set(k,v)},{social:(id,p)=>frames.push([id,p])});
 const photo='data:image/webp;base64,'+Buffer.from('RIFF1234WEBP12345678').toString('base64');
 const cards={kick:{name:'DEMOSTREAMERONE',accent:'#fadb10',surface:'plum'},youtube:{name:'CRYSTAL ROSE',photo},discord:{name:'Secret',enabled:false,photo}};
 const save=(streamerId,c)=>s.manage(streamerId,{action:'save',streamerId,config:c});
 await save('a',{...config,cards});await save('b',config);
 assert.equal((await s.get('b')).cards.kick.name,'Alpha');
 assert.equal((await s.get('a')).cards.discord.photo,photo);
 assert.equal((await s.overlay('a')).cards.discord.photo,undefined);
 await s.manage('a',{streamerId:'a',action:'selected'});
 const [id,{sequence}]=frames.at(-1);
 assert.equal(id,'a');assert.equal(sequence.cards.kick.accent,'#fadb10');assert.equal(sequence.cards.kick.surface,'plum');
 assert.equal(sequence.cards.youtube.photo,photo);assert.equal(sequence.cards.discord.name,'');
 await assert.rejects(s.manage('a',{streamerId:'a',action:'play',platform:'discord'}));
 for(const bad of [{accent:'red'},{surface:'url(x)'},{enabled:false}]){
  await assert.rejects(save('a',{...config,cards:{kick:{name:'K',...bad}}}));
 }
 await save('a',{...config,auto:false,cards:{kick:{name:'K',enabled:false}}});
 await assert.rejects(s.manage('a',{streamerId:'a',action:'selected'}));
});

test('Instagram can be added to an older profile and played separately',async()=>{
 let raw=JSON.stringify(config),last;
 const s=socialService({getSetting:()=>raw,setSetting:(_,v)=>raw=v},{social:(_,p)=>last=p});
 const c=await s.get('a');
 assert.equal(c.cards.instagram.name,'');
 c.cards.instagram={name:'rose',accent:'#ff44ab',surface:'plum'};
 await s.manage('a',{streamerId:'a',action:'save',config:c});
 await s.manage('a',{streamerId:'a',action:'play',platform:'instagram'});
 assert.equal(last.card.name,'rose');assert.equal(last.play,'instagram');
 await assert.rejects(s.manage('a',{streamerId:'a',action:'save',config}),/Refresh/);
 assert.equal((await s.get('a')).cards.kick.name,'Alpha');
});

test('overlay size is bounded and saved separately for each channel',async()=>{
 assert.equal(normalizeSocial(config).size,100);
 for(const size of [29,101,44.5,null,'60'])assert.throws(()=>normalizeSocial({...config,size}));
 const mem=new Map(),frames=[];
 const service=socialService({setSetting:(k,v)=>mem.set(k,v),getSetting:k=>mem.get(k)},{social:(id,p)=>frames.push(p)});
 const send=body=>service.manage('a',{streamerId:'a',...body});
 await send({action:'save',config:{...config,size:56}});
 assert.equal((await service.overlay('a')).size,56);
 assert.equal((await service.get('b')).size,100);
 await send({action:'play',platform:'kick'});assert.equal(frames.at(-1).size,56);
 await send({action:'selected'});assert.equal(frames.at(-1).sequence.size,56);
 await send({action:'save',config});assert.equal((await service.get('a')).size,56);
});

test('authoritative OBS timer broadcasts only when due, rotates, pauses and resets after disconnect',async()=>{
 const mem=new Map(),frames=[];
 let now=1000000,sourceCount=1,paused=false;
 const service=socialService({getSetting:k=>mem.get(k),setSetting:(k,v)=>mem.set(k,v)},{
   getSocialClientCount:()=>sourceCount,getQueueState:()=>({paused}),social:(id,p)=>{frames.push({id,p});return sourceCount}
 },()=>now);
 const c=normalizeSocial({...config,minutes:1});
 await service.manage('a',{streamerId:'a',action:'save',config:c});
 assert.equal(frames.at(-1).p.config.auto,false,'older clients must not schedule a duplicate');
 assert.equal(service.timer('a',c).nextAt,now+60000);
 const initial=service.timer('a',c).nextAt;
 sourceCount=2;
 assert.equal(service.connect('a',await service.overlay('a')).auto,false);
 assert.equal(service.timer('a',c).nextAt,initial,'second source must share existing clock');
 now+=59999;service.tick();assert.equal(frames.length,1);
 now++;service.tick();assert.equal(frames.length,2);
 assert.equal(frames.at(-1).p.sequence.cards.kick.name,'Alpha');
 assert.equal(frames.at(-1).p.sequence.cards.discord.name,'');
 const next=service.timer('a',c).nextAt;
 await service.manage('a',{streamerId:'a',action:'save',config:{...c,size:42}});
 assert.equal(service.timer('a',c).nextAt,next,'appearance edits preserve countdown');
 now+=60000;service.tick();assert.equal(frames.at(-1).p.sequence.cards.discord.name,'Beta');
 assert.equal(frames.at(-1).p.sequence.size,42);
 paused=true;now+=60000;service.tick();assert.equal(service.timer('a',c).state,'paused');
 assert.equal(service.timer('a',c).nextAt,null);
 paused=false;service.tick();assert.equal(service.timer('a',c).nextAt,now+60000);
 sourceCount=0;service.disconnect('a');assert.equal(service.timer('a',c).state,'disconnected');
 assert.equal(service.timer('a',c).nextAt,null);
 sourceCount=1;service.connect('a',await service.overlay('a'));
 assert.equal(service.timer('a',c).nextAt,now+60000);
 now+=5000;await service.manage('a',{streamerId:'a',action:'play',platform:'kick'});
 assert.equal(service.timer('a',c).nextAt,now+60000,'manual play restarts the interval');
});
