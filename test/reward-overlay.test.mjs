import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../public/overlay.html',import.meta.url),'utf8');
const source=fs.readFileSync(new URL('../public/overlay.js',import.meta.url),'utf8');

function harness(preview=false){
 const elements=new Map(),plays=[],timers=[];
 class Element{
  constructor(tag='div'){this.tag=tag;this.children=[];this.style={setProperty(k,v){this[k]=v}};this.attrs={};const values=new Set();this.classList={add:(...s)=>s.forEach(x=>values.add(x)),remove:(...s)=>s.forEach(x=>values.delete(x)),contains:x=>values.has(x),toggle:(x,on)=>on?values.add(x):values.delete(x)};}
  appendChild(e){e.parentNode=this;this.children.push(e)}
  insertBefore(e){e.parentNode=this;this.children.unshift(e)}
  remove(){if(this.parentNode){this.parentNode.children=this.parentNode.children.filter(e=>e!==this);this.parentNode=null}}
  querySelectorAll(tag){return this.children.filter(x=>x.tag===tag)}
  setAttribute(k,v){this.attrs[k]=v}
  addEventListener(k,fn){this[k]=fn}
 }
 class Image extends Element {constructor(){super('img')}}
 class Audio {
  constructor(url){this.url=url}
  addEventListener(k,fn){this[k]=fn}
  play(){plays.push(this);return Promise.resolve()}
  pause(){} removeAttribute(){} load(){}
 }
 const document={getElementById:k=>{if(!elements.has(k))elements.set(k,new Element());return elements.get(k)},createElement:tag=>{const el=new Element(tag);if(tag==='canvas'){el.getContext=()=>({fillRect(){},beginPath(){},arc(){},fill(){},fillText(){}});el.toDataURL=()=> 'data:image/png;base64,demo'}return el},createDocumentFragment:()=>new Element(),addEventListener(){}};
 const window={location:{pathname:'/',search:preview?'?preview=1':'',origin:'https://local.test'},parent:{},addEventListener(k,fn){this[k]=fn}};
 vm.runInNewContext(source,{window,document,Audio,Image,URLSearchParams,URL,setTimeout:(fn,n)=>{timers.push({fn,n});return timers.length},clearTimeout(){},console});
 return {show:window.showRedemption,el:document.getElementById,plays,timers,message:(data,origin='https://local.test')=>window.message({data,origin,source:window.parent})};
}
test('GIF uses one integrated rounded card and fixed contain-fit media well for all aspect ratios',()=>{
 assert.equal((html.match(/class="rd-pill"/g)||[]).length,2);
 assert.match(html,/\.rd-card\.rd-in \.rd-pill\{animation:rdPillEnter/);
 assert.match(html,/\.rd-card\.rd-out \.rd-pill\{animation:rdPillExit/);
 assert.match(html,/\.rd-media \.rd-media-fg\{[\s\S]*?object-fit:contain/);
 assert.match(html,/--rd-media-max:min\(calc\(38vh \* var\(--rd-scale\)\),calc\(380px \* var\(--rd-scale\)\)\)/);
 assert.match(html,/<div class="rd-card rd-gif"[^>]*>\s*<div class="rd-pill">\s*<div class="rd-media" id="rd-media">/);
 assert.match(html,/\.rd-gif \.rd-pill\{[\s\S]*?grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
 assert.match(html,/\.rd-gif \.rd-media\{[\s\S]*?max-height:var\(--rd-media-max\);\s*aspect-ratio:16\/10/);
 assert.match(html,/\.rd-gif \.rd-media \.rd-media-fg\{object-fit:contain;object-position:center\}/);
 assert.match(html,/rdGifEnter/);assert.match(html,/rdGifExit/);
 for(const [w,h] of [[100,800],[1920,1080],[500,500],[1920,400]]){
  const env=harness();
  env.show({user:'Viewer',title:'Reaction',gif:'/test.gif',cost:1000,overlaySize:45});
  const media=env.el('rd-media'),img=media.children[0];
  img.naturalWidth=w;img.naturalHeight=h;img.onload();
  // Media dimensions never change the layout or push the text outside of the card.
  assert.equal(media.style.aspectRatio,undefined);
  assert.equal(media.style.maxWidth,undefined);
  assert.ok(media.classList.contains('rd-media-loaded'));
  assert.equal(env.el('rd-g-who').textContent,'@Viewer');
  assert.equal(env.el('rd-g-tag').textContent,'GIF');
  assert.ok(env.el('rd-gif').classList.contains('rd-in'));
  assert.equal(env.el('rd-gif').style['--rd-scale'],'0.45');
 }
});
test('short sound plays immediately alongside the new animation; audio-only stays hidden',()=>{
 const env=harness();env.show({user:'Viewer',sound:'Airhorn',audio:'/a.mp3',cost:500,overlaySize:68});
 assert.equal(env.plays[0].url,'/a.mp3');
 assert.equal(env.el('rd-s-name').textContent,'Airhorn');
 assert.equal(env.el('rd-s-who').textContent,'@Viewer');
 assert.ok(env.el('rd-sound').classList.contains('rd-in'));
 assert.equal(env.el('rd-sound').style['--rd-scale'],'0.68');
 const silent=harness();silent.show({sound:'Airhorn',audio:'/a.mp3',alertStyle:'audio-only'});
 assert.equal(silent.plays[0].url,'/a.mp3');
 assert.equal(silent.el('rd-sound').classList.contains('rd-show'),false);
});

test('missing or out-of-range size defaults to 100%',()=>{
 for(const size of [undefined,0,101,30.5,'45']){
  const env=harness();env.show({sound:'Airhorn',audio:'/a.mp3',overlaySize:size});
  assert.equal(env.el('rd-sound').style['--rd-scale'],'1');
 }
});

test('dashboard-only size preview changes cards silently; normal OBS ignores the preview message',()=>{
 const preview=harness(true);
 preview.message({kbRewardSizes:{sound:50,gif:40,sample:'sound'}});
 assert.ok(preview.el('rd-sound').classList.contains('rd-show'));
 assert.equal(preview.el('rd-sound').style['--rd-scale'],'0.5');
 assert.equal(preview.plays.length,0);
 preview.message({kbRewardSizes:{sound:33,gif:44,sample:'gif'}});
 assert.ok(preview.el('rd-gif').classList.contains('rd-show'));
 assert.equal(preview.el('rd-gif').style['--rd-scale'],'0.44');
 assert.equal(preview.el('rd-g-tag').textContent,'GIF');
 preview.message({kbRewardSizes:{sound:100,gif:100}},'https://untrusted.test');
 assert.equal(preview.el('rd-gif').style['--rd-scale'],'0.44');
 const obs=harness();obs.message({kbRewardSizes:{sound:40,gif:40,sample:'sound'}});
 assert.equal(obs.el('rd-sound').classList.contains('rd-show'),false);
});

test('GIF-only duration and fullscreen rendering remain independent from the integrated card',()=>{
 const env=harness();
 env.show({user:'Viewer',title:'Portrait',gif:'/portrait.gif',seconds:8});
 assert.equal(env.el('rd-gif').style['--dur'],'8.00s');
 assert.equal(env.el('rd-gif').classList.contains('rd-in'),true);
 const full=harness();
 // Fullscreen is selected by the native alert position; the external adapter
 // does not expose it, so assert the existing fullscreen path is preserved.
 assert.match(source,/alert\.overlayPosition === 'fullscreen'/);
 assert.match(html,/\.rd-fs img,\s*\.rd-fs video\s*\{[\s\S]*?object-fit: contain/);
 assert.equal(full.el('rd-fs').classList.contains('rd-show'),false);
});
