import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../public/overlay.html',import.meta.url),'utf8');
const source=fs.readFileSync(new URL('../public/overlay.js',import.meta.url),'utf8');

function harness(){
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
 const document={getElementById:k=>{if(!elements.has(k))elements.set(k,new Element());return elements.get(k)},createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element(),addEventListener(){}};
 const window={location:{pathname:'/',search:''},addEventListener(){}};
 vm.runInNewContext(source,{window,document,Audio,Image,URLSearchParams,URL,setTimeout:(fn,n)=>{timers.push({fn,n});return timers.length},clearTimeout(){},console});
 return {show:window.showRedemption,el:document.getElementById,plays,timers};
}
test('both standard rewards reuse a pill; media fits within viewport without cropping',()=>{
 assert.equal((html.match(/class="rd-pill"/g)||[]).length,2);
 assert.match(html,/\.rd-card\.rd-in \.rd-pill\{animation:rdPillEnter/);
 assert.match(html,/\.rd-card\.rd-out \.rd-pill\{animation:rdPillExit/);
 assert.match(html,/\.rd-media \.rd-media-fg\{[\s\S]*?object-fit:contain/);
 assert.match(html,/--rd-media-max:min\(38vh,380px\)/);
 for(const [w,h] of [[100,800],[1920,1080],[500,500],[1920,400]]){
  const env=harness();
  env.show({user:'Viewer',title:'Reaction',gif:'/test.gif',cost:1000});
  const media=env.el('rd-media'),img=media.children[0];
  img.naturalWidth=w;img.naturalHeight=h;img.onload();
  assert.equal(media.style.aspectRatio,w+' / '+h);
  assert.equal(media.style.maxWidth,'min(100%, calc(var(--rd-media-max) * '+(w/h).toFixed(6)+'))');
  assert.ok(media.classList.contains('rd-media-loaded'));
  assert.equal(env.el('rd-g-who').textContent,'@Viewer');
  assert.equal(env.el('rd-g-tag').textContent,'GIF');
  assert.ok(env.el('rd-gif').classList.contains('rd-in'));
 }
});
test('short sound plays immediately alongside the new animation; audio-only stays hidden',()=>{
 const env=harness();env.show({user:'Viewer',sound:'Airhorn',audio:'/a.mp3',cost:500});
 assert.equal(env.plays[0].url,'/a.mp3');
 assert.equal(env.el('rd-s-name').textContent,'Airhorn');
 assert.equal(env.el('rd-s-who').textContent,'@Viewer');
 assert.ok(env.el('rd-sound').classList.contains('rd-in'));
 const silent=harness();silent.show({sound:'Airhorn',audio:'/a.mp3',alertStyle:'audio-only'});
 assert.equal(silent.plays[0].url,'/a.mp3');
 assert.equal(silent.el('rd-sound').classList.contains('rd-show'),false);
});
