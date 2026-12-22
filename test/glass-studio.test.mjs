import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read=p=>fs.readFileSync(new URL('../public/'+p,import.meta.url),'utf8');
test('glass theme stays in dashboard and keeps authoritative feature controls',()=>{
 const page=read('index.html'),overlay=read('overlay.html'),css=read('glass-studio.css');
 for(const id of ['quickClaim','hijackToggle','cinematicToggle','channelSwitcher','btnUserSignOut','rewardSearch','btnNewReward','ctxShow','ctxOpacity','engagementSave','socialSave','saveRewardSizes','studioMobileMore'])assert.equal((page.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
 const ids=[...page.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
 assert.match(page,/glass-studio\.css\?v=8/);assert.match(page,/glass-studio\.js\?v=1/);assert.doesNotMatch(overlay,/glass-studio/);
 assert.match(css,/@media\(max-width:1000px\)/);assert.match(css,/@media\(max-width:600px\)/);assert.match(css,/studio-drawer-open .dashboard-layout .sidebar\{display:flex/);
});
test('real reward cards display actual counts and retain all actions without exposing unsafe reward labels',()=>{
 const src=read('app.js'),render=src.slice(src.indexOf('function renderRewards()'),src.indexOf('function syncMysteryToggleUi()'));
 const elements={};const el=id=>elements[id]??={textContent:'',value:'',innerHTML:'',classList:{toggle(){}},querySelectorAll:()=>[]};
 const rewards=[{id:'one',title:'Sound <script>',sound_id:'s',is_enabled:true,cost:250},{id:'two',title:'GIF',image_url:'/media/a.gif',is_enabled:true,cost:500}];
 const ctx={state:{rewards,me:{streamer:{id:'a'}},rewardView:'grid'},claimReport:null,$:el,escapeHtml:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),effectSummary:()=> '100%'};
 vm.runInNewContext(render+'\nrenderRewards()',ctx);
 assert.equal(el('studioTotalRewards').textContent,'2');assert.equal(el('studioSoundRewards').textContent,'1');assert.equal(el('studioMediaRewards').textContent,'1');
 const html=el('rewardsGrid').innerHTML;
 assert.match(html,/reward-wave/);assert.match(html,/src="\/media\/a.gif"/);assert.match(html,/Sound &lt;script&gt;/);
 for(const key of ['test','play','edit','toggle','del'])assert.match(html,new RegExp('data-'+key+'-reward="one"'));
 el('rewardSearch').value='nothing';vm.runInNewContext(render+'\nrenderRewards()',ctx);
 assert.equal(el('studioTotalRewards').textContent,'2');assert.match(el('rewardsGrid').innerHTML,/No matching rewards/);
});
test('mobile navigation delegates to real allowed tabs, drawer access survives hidden tabs',()=>{
 class Fake{
  constructor(data={},classes=[]){this.dataset=data;this.hidden=false;this.style={};this.set=new Set(classes);this.attrs={};this.events={};this.textContent=data.tab||'';this.value='';this.classList={contains:x=>this.set.has(x),toggle:(x,v)=>{if(v??!this.set.has(x))this.set.add(x);else this.set.delete(x)}}}
  querySelector(){return null} querySelectorAll(){return []} setAttribute(k,v){this.attrs[k]=v} removeAttribute(k){delete this.attrs[k]} addEventListener(k,f){this.events[k]=f} matches(s){return s==='.tab'&&!!this.dataset.tab} focus(){} scrollIntoView(){} click(){this.selected=true;this.events.click?.()} get isConnected(){return true}
 }
 const ids=['rewards','overlay','context','engagement','community'];const tabs=ids.map((id,i)=>new Fake({tab:id},i===0?['active']:[])),btns=ids.map(id=>new Fake({mobileTab:id}));tabs[2].style.display='none';
 const nav=new Fake(),sidebar=new Fake(),mobile=new Fake(),body=new Fake(),workspace=new Fake(),map={studioSidebar:sidebar,studioRailToggle:new Fake(),studioMobileMore:new Fake(),studioDrawerBackdrop:new Fake(),studioNavSearch:new Fake(),studioMobileNav:mobile,studioBreadcrumb:new Fake(),pageHeading:new Fake()};
 sidebar.querySelector=()=>nav;nav.querySelectorAll=s=>s==='.tab'?tabs:[];mobile.querySelectorAll=()=>btns;
 let sync;const document={body,getElementById:id=>map[id],querySelector:s=>s==='.workspace'?workspace:null,addEventListener(){}},window={matchMedia:()=>({matches:true,addEventListener(){}})};
 vm.runInNewContext(read('glass-studio.js'),{window,document,MutationObserver:class{constructor(f){sync=f}observe(){}}});
 assert.equal(btns[2].hidden,true);assert.equal(btns[0].attrs['aria-current'],'page');btns[2].click();assert.equal(tabs[2].selected,undefined);
 map.studioMobileMore.onclick();assert.equal(workspace.inert,true);map.studioDrawerBackdrop.onclick();assert.equal(workspace.inert,false);
 tabs[2].style.display='';sync();assert.equal(btns[2].hidden,false);btns[2].click();assert.equal(tabs[2].selected,true);
 assert.match(read('glass-studio.js'),/new MutationObserver/);assert.doesNotMatch(read('glass-studio.js'),/setInterval|fetch\(/);
});

test('dashboard fills the viewport without desktop width cap and adapts wide reward grids',()=>{
 const css=read('glass-studio.css');
 assert.match(css,/\.dashboard-layout\{[^}]*margin:0;max-width:none;width:100%;min-height:100dvh/);
 assert.match(css,/\.sidebar\{top:0;height:100dvh/);
 assert.match(css,/@media\(min-width:1500px\).*repeat\(4,minmax\(0,1fr\)\)/);
 assert.match(css,/@media\(min-width:2200px\).*repeat\(5,minmax\(0,1fr\)\)/);
});

test('stream context editor explicitly separates local preview, save, test, on and off',()=>{
 const src=read('app.js'),page=read('index.html');
 for(const id of ['ctxPreviewBtn','ctxTest','ctxShow','ctxHide','ctxSave','ctxLiveState'])assert.equal((page.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
 assert.match(src,/if\(previewOn\)\{player \|\|= window\.KBContext\.player/);
 assert.match(src,/b\.onclick=\(\)=>\{if\(!enabled\(\)\)return;readFields\(\);cfg\.preset=k;fill\(\)\}/);
 for(const [id,action] of [['ctxSave','save'],['ctxTest','test'],['ctxShow','on'],['ctxHide','off']])assert.ok(src.includes("$('"+id+"').onclick=()=>save('"+action+"')"));
});
test('OBS test hides locally after five seconds and does not overwrite persistent ON',()=>{
 const src=read('overlay.js'),snippet=src.slice(src.indexOf('  let contextPlayer,'),src.indexOf("    if (eventName === 'cinematic')"))+'\n}';
 let next=0;const timers=new Map(),shown=[];
 const ctx={isPreview:false,targetBuild:null,window:{KBContext:{player:()=>({show:c=>shown.push(c)})}},document:{body:{}},setTimeout:(fn,ms)=>{assert.equal(ms,5000);timers.set(++next,fn);return next},clearTimeout:id=>timers.delete(id)};
 vm.runInNewContext(snippet,ctx);
 const event=(type,active)=>ctx.onSseEvent(type,JSON.stringify({active}));
 event('context',false);event('context-test',true);assert.equal(shown.at(-1).active,true);assert.equal(timers.size,1);
 const fn=timers.values().next().value;timers.clear();fn();assert.equal(shown.at(-1).active,false);
 event('context-test',true);event('context',true);assert.equal(timers.size,0);
 event('context-test',true);assert.equal(timers.size,0);assert.equal(shown.at(-1).active,true);
 event('context',false);assert.equal(shown.at(-1).active,false);
});

test('organized context editor has one motion field, nine positions and a local-only replay',()=>{
 const page=read('index.html'),src=read('app.js');
 const context=page.slice(page.indexOf('id="tab-context"'),page.indexOf('id="tab-social"'));
 for(const id of ['ctxMotion','ctxMotionResolved','ctxPositionGrid','ctxReplay','ctxPreset','ctxOpacity','ctxSize','ctxX','ctxY','ctxLeftLogo','ctxRightLogo'])
  assert.equal((context.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
 assert.equal((context.match(/data-x="(?:0|50|100)" data-y="(?:0|50|100)"/g)||[]).length,9);
 assert.match(context,/Position &amp; animation/);
 assert.match(context,/Stream controls/);
 const replay=src.slice(src.indexOf(' function replayPreview(){'),src.indexOf(' function positionLabel(){'));
 assert.match(replay,/player\?\.show\(\{active:false\}\)/);assert.doesNotMatch(replay,/api\(|save\(/);
 assert.match(src,/motion:'ctxMotion'/);
});

test('stream context HEX entry synchronizes with native color picker and rejects partial or invalid input',()=>{
 const page=read('index.html'),src=read('app.js');
 for(const id of ['ctxAccent','ctxTitleColor','ctxSubColor','ctxStatusColor','ctxBackground']){
  assert.match(page,new RegExp('id="'+id+'Hex" type="text"'));
 }
 const elements={};
 const el=id=>elements[id]??={value:'#112233',attrs:{},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]}};
 let reads=0,previews=0;
 const code=src.slice(src.indexOf(' function syncContextHex(id)'),src.indexOf(' for(const id of colorFields)bindContextHex(id)'));
 vm.runInNewContext(code+"\nbindContextHex('ctxAccent');syncContextHex('ctxAccent')",{$:el,readFields:()=>reads++,preview:()=>previews++});
 const picker=el('ctxAccent'),hex=el('ctxAccentHex');
 assert.equal(hex.value,'#112233');
 hex.value='#F5C542';hex.oninput();assert.equal(picker.value,'#f5c542');assert.equal(hex.value,'#F5C542');assert.equal(reads,1);assert.equal(previews,1);
 hex.value='#F5';hex.oninput();assert.equal(picker.value,'#f5c542');assert.equal(hex.attrs['aria-invalid'],'true');assert.equal(reads,1);
 hex.onblur();assert.equal(hex.value,'#F5C542');assert.equal(hex.attrs['aria-invalid'],undefined);
 picker.value='#aa00ff';picker.oninput();assert.equal(hex.value,'#AA00FF');assert.equal(reads,2);
 hex.value='abcdef';hex.oninput();assert.equal(picker.value,'#abcdef');assert.equal(hex.value,'#ABCDEF');
});

test('context palette actions use exact requested colors, preserve unrelated fields, and never send live updates',()=>{
 const src=read('app.js'),page=read('index.html');
 const expected={violet:['#A78BFA','#FFFFFF','#C4B5FD','#8B5CF6','#110D20',80],neon:['#53FC18','#FFFFFF','#A3FF82','#53FC18','#0B140E',75],gold:['#FFD700','#FFF8E7','#D4AF37','#F5C542','#17130D',85],crimson:['#FF4757','#FFFFFF','#FF9CA8','#DC2626','#1C0C12',80]};
 const keys=['ctxAccent','ctxTitleColor','ctxSubColor','ctxStatusColor','ctxBackground'];
 const elements={},buttons=Object.keys(expected).map(key=>({dataset:{palette:key},attrs:{},setAttribute(k,v){this.attrs[k]=v}}));
 const el=id=>elements[id]??={value:'',textContent:'',querySelectorAll:()=>buttons};
 let reads=0,previews=0,enabled=true;
 const paletteCode=src.slice(src.indexOf(' const colorFields='),src.indexOf(" let id='',generation=0"));
 const functions=src.slice(src.indexOf(' function syncColorPalette(){'),src.indexOf(" for(const b of $('ctxPalettes').querySelectorAll('button'))b.onclick="));
 const vmCtx=vm.createContext({$:el,enabled:()=>enabled,readFields:()=>reads++,preview:()=>previews++,syncContextHex:id=>{el(id+'Hex').value=el(id).value.toUpperCase()}});
 vm.runInContext(paletteCode+functions,vmCtx);
 el('ctxTitle').value='Keep this text';el('ctxSize').value='48';
 for(const [key,values] of Object.entries(expected)){
  assert.match(page,new RegExp('data-palette="'+key+'"'));
  vm.runInContext("applyColorPalette('"+key+"');syncColorPalette()",vmCtx);
  assert.deepEqual(keys.map(id=>el(id).value.toUpperCase()).concat(+el('ctxOpacity').value),values);
  for(const id of keys)assert.equal(el(id+'Hex').value,el(id).value.toUpperCase());
  assert.equal(buttons.find(b=>b.dataset.palette===key).attrs['aria-pressed'],'true');
 }
 assert.equal(el('ctxTitle').value,'Keep this text');assert.equal(el('ctxSize').value,'48');
 assert.equal(reads,4);assert.equal(previews,4);
 el('ctxOpacity').value='99';vm.runInContext('syncColorPalette()',vmCtx);assert.equal(el('ctxPaletteName').textContent,'Custom');
 enabled=false;vm.runInContext("applyColorPalette('gold')",vmCtx);assert.equal(reads,4);
 assert.doesNotMatch(functions,/api\(|save\(/);
});
