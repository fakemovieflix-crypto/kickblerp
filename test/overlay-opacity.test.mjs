import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeContext,overlayContext,createStreamContext} from '../src/stream-context.mjs';
import {normalizeSocial,socialService} from '../src/social.mjs';
import {normalizeEngagement,engagementService} from '../src/engagement.mjs';
import {validOpacity,overlayAppearance} from '../src/reward-size.mjs';
import {createAlertHub} from '../src/queue.mjs';
import fs from 'node:fs';
test('legacy profiles migrate global position, new presets have bounded independent positions and opacity',()=>{
 const old=normalizeContext({size:75,x:0,y:100});
 assert.equal(old.profiles.rp.size,75);assert.equal(old.profiles.gang.x,0);assert.equal(old.profiles.gang.opacity,100);
 const profiles={...old.profiles};for(let i=0;i<20;i++)profiles['saved-'+i]={name:'Custom '+i,kind:'prediction',opacity:i===0?0:60,size:50,x:100,y:0};
 const c=normalizeContext({active:true,preset:'saved-0',profiles});
 assert.equal(Object.keys(c.profiles).length,12);assert.equal(c.x,100);assert.equal(c.y,0);assert.equal(c.profiles['saved-0'].kind,'prediction');assert.equal(c.profiles['saved-0'].opacity,0);assert.equal(c.profiles.rp.size,75);
 assert.deepEqual(Object.keys(overlayContext(c).profiles),['saved-0']);
});
test('custom preset persistence and rejection of stale dashboard',async()=>{
 const mem=new Map(),db={getSetting:k=>mem.get(k),setSetting:(k,v)=>mem.set(k,v)},hub={context:()=>1,getContextClientCount:()=>1},svc=createStreamContext(db,hub);
 await svc.set('a','save',{schema:3,active:true,preset:'saved-abc',profiles:{'saved-abc':{name:'Friday',opacity:50}}});
 assert.equal((await svc.get('a')).config.profiles['saved-abc'].opacity,50);assert.equal((await svc.get('b')).config.profiles['saved-abc'],undefined);
 await assert.rejects(svc.set('a',{active:false}),/Refresh/);
 await svc.set('a','save',{schema:3,active:false});assert.equal((await svc.get('a')).config.profiles['saved-abc'],undefined);
});
test('social and alert opacity defaults, bounds and individual settings',()=>{
 const cfg={minutes:10,position:'bottom-center',mode:'all',cards:{kick:{name:'K',opacity:0},youtube:{name:'Y',opacity:70}}};
 assert.equal(normalizeSocial(cfg).cards.kick.opacity,0);assert.equal(normalizeSocial(cfg).cards.discord.opacity,100);
 assert.throws(()=>normalizeSocial({...cfg,cards:{kick:{opacity:-1}}}));assert.throws(()=>normalizeEngagement({alerts:{follow:{opacity:101}}}));
 assert.equal(normalizeEngagement({alerts:{follow:{opacity:35}}}).alerts.follow.opacity,35);
 assert.equal(normalizeEngagement().alerts.kicks.opacity,100);
 for(const v of [-1,101,NaN,'50',1.2])assert.equal(validOpacity(v),false);
 assert.equal(overlayAppearance({gif_overlay_opacity:0}).gif_overlay_opacity,0);assert.equal(overlayAppearance({}).sound_overlay_opacity,100);
});
test('appearance SSE is isolated by channel and source capability',()=>{
 const hub=createAlertHub({},()=>({}));const sink=id=>{const frames=[],res={write:f=>frames.push(f),on(){}};hub.addOverlayClient(id,res);return {frames,res}};
 const a=sink('a'),b=sink('b'),legacy=sink('a');a.res._kbMeta.appearance=true;b.res._kbMeta.appearance=true;
 hub.appearance('a',overlayAppearance({hijack_overlay_opacity:20}));assert.match(a.frames.at(-1),/"hijack_overlay_opacity":20/);assert.equal(b.frames.length,1);assert.equal(legacy.frames.length,1);hub.stopBackgroundPoller();
});
test('opacity delivery uses colors only, not filter or whole card opacity',()=>{
 const social=fs.readFileSync(new URL('../public/social.js',import.meta.url),'utf8'),overlay=fs.readFileSync(new URL('../public/overlay.html',import.meta.url),'utf8');
 assert.match(social,/color-mix\(in srgb,#19171af7 var\(--kb-bg-opacity,100%\),transparent\)/);
 assert.match(overlay,/color-mix\(in srgb,#171c26 var\(--rd-bg-opacity,100%\),transparent\)/);
 assert.doesNotMatch(social,/opacity:var\(--kb-bg-opacity/);assert.doesNotMatch(overlay,/opacity:var\(--rd-bg-opacity/);
});
