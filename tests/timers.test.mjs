import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {createApp} from '../server.mjs';
import {listenTestServer} from './listen.mjs';

test('authenticated timer APIs persist channel settings and report live OBS connectivity',async t=>{
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'kickblerp-timers-'));
 const emails=[];
 // All providers disabled or mocked: this must never contact production storage or Kick.
 const app=await createApp({dataDir,enablePoller:false,tursoUrl:'',tursoAuthToken:'',
  r2Config:{accountId:'',accessKeyId:'',secretAccessKey:'',bucket:'',publicBaseUrl:''},
  accountConfig:{mailer:async m=>emails.push(m),google:null,audit:()=>{}}});
 assert.equal(app.r2.enabled,false);assert.equal(app.db.isCloud,false);
 await listenTestServer(app.server);
 const base='http://127.0.0.1:'+app.server.address().port;
 const abort=new AbortController();
 t.after(async()=>{abort.abort();await app.close();fs.rmSync(dataDir,{recursive:true,force:true})});
 const request=(route,body,session)=>fetch(base+route,{method:body===undefined?'GET':'POST',headers:{...(session?{Cookie:session}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const cookie=(res,name)=>res.headers.getSetCookie().find(s=>s.startsWith(name+'='))?.split(';')[0];
 const signup=await request('/api/auth/register',{email:'timer-test@example.net',password:randomBytes(24).toString('hex')+'!Aa2'});
 assert.equal(signup.status,202);
 const verify=await request('/api/auth/email/verify',{code:emails.at(-1).code},cookie(signup,'kb_verify'));
 assert.equal(verify.status,200);
 const session=cookie(verify,'kb_user');
 const me=await (await request('/api/me',undefined,session)).json();
 assert.ok(me.user);assert.ok(me.streamer.id);
 const id=me.streamer.id;
 await app.db.setSetting('clipPC01',me.user.id);
 assert.equal((await request('/api/bot-timers')).status,401);
 const first=await (await request('/api/bot-timers',undefined,session)).json();
 assert.equal(first.canSend,false);assert.deepEqual(first.timers,[]);
 assert.equal((await request('/api/bot-timers',{streamerId:'wrong',timers:[]},session)).status,400);
 const draft={message:'Welcome!',minutes:5,enabled:false};
 const saved=await (await request('/api/bot-timers',{streamerId:id,timers:[draft]},session)).json();
 assert.equal(saved.timers[0].message,'Welcome!');
 assert.equal((await request('/api/bot-timers',{streamerId:id,timers:[{...draft,enabled:true}]},session)).status,400);
 const c={auto:true,minutes:1,mode:'all',position:'bottom-center',cards:{kick:{name:'Test'}}};
 const social=await request('/api/social-cards',{streamerId:id,action:'save',config:c},session);
 assert.equal(social.status,200);assert.equal((await social.json()).timer.state,'disconnected');
 const stream=await fetch(base+'/api/overlay/'+me.streamer.overlay_key+'/events?social=1&engagement=1&hijack=1',{signal:abort.signal});
 const reader=stream.body.getReader();let buffer='';
 while(!buffer.includes('event: social')){const {value,done}=await reader.read();assert.equal(done,false);buffer+=new TextDecoder().decode(value)}
 assert.match(buffer,/"auto":false/);
 const status=await (await request('/api/social-timer',undefined,session)).json();
 assert.equal(status.timer.state,'running');assert.equal(status.timer.sources,1);
 assert.ok(status.timer.nextAt-status.timer.serverNow>55000);
 assert.equal(status.config,undefined);
 const engagement=await request('/api/engagement-alerts',undefined,session);
 assert.equal(engagement.status,200);
 const alerts=await engagement.json();
 assert.equal(alerts.streamerId,id);assert.equal(alerts.sources,1);
 assert.equal(alerts.config.alerts.follow.enabled,false);
 assert.equal((await request('/api/engagement-alerts',{streamerId:id,action:'save',config:{...alerts.config,size:65}},session)).status,200);
 const tested=await request('/api/engagement-alerts',{streamerId:id,action:'test',type:'kicks'},session);
 assert.equal(tested.status,200);assert.equal((await tested.json()).sent,1);
 while(!buffer.includes('"engagement"')){const {value,done}=await reader.read();assert.equal(done,false);buffer+=new TextDecoder().decode(value)}
 assert.match(buffer,/"giftName":"Whale"/);assert.match(buffer,/"size":65/);
 assert.match(buffer,/event: hijack\ndata: {"active":false}/);
 const mode=await (await request('/api/stream-hijack',undefined,session)).json();
 assert.equal(mode.active,false);assert.equal(mode.sources,1);
 assert.equal((await request('/api/stream-hijack',{streamerId:'wrong',active:true},session)).status,400);
 assert.equal((await request('/api/stream-hijack',{streamerId:id,active:'true'},session)).status,400);
 assert.ok([401,403].includes((await request('/api/stream-hijack',{streamerId:id,active:true})).status));
 const on=await (await request('/api/stream-hijack',{streamerId:id,active:true},session)).json();
 assert.equal(on.active,true);assert.equal(on.sources,1);
 while(!buffer.includes('event: hijack\ndata: {"active":true}')){const {value,done}=await reader.read();assert.equal(done,false);buffer+=new TextDecoder().decode(value)}
 const off=await (await request('/api/stream-hijack',{streamerId:id,active:false},session)).json();
 assert.equal(off.active,false);assert.equal(off.sources,1);
 assert.equal(me.streamer.sound_overlay_size,100);
 assert.equal(me.streamer.gif_overlay_size,100);
 const patch=body=>fetch(base+'/api/streamer/settings',{method:'PATCH',headers:{Cookie:session,'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await patch({streamerId:'wrong',sound_overlay_size:60})).status,409);
 assert.equal((await patch({streamerId:id,sound_overlay_size:29})).status,400);
 assert.equal((await patch({streamerId:id,gif_overlay_size:'60'})).status,400);
 const sizes=await patch({streamerId:id,sound_overlay_size:60,gif_overlay_size:45});
 assert.equal(sizes.status,200);
 const savedSizes=(await sizes.json()).streamer;
 assert.equal(savedSizes.sound_overlay_size,60);assert.equal(savedSizes.gif_overlay_size,45);
 const fresh=await (await request('/api/me',undefined,session)).json();
 assert.equal(fresh.streamer.sound_overlay_size,60);assert.equal(fresh.streamer.gif_overlay_size,45);
 const demo=await app.db.getDemoStreamer();if(demo&&demo.id!==id){assert.equal(demo.sound_overlay_size,100);assert.equal(demo.gif_overlay_size,100)}
 abort.abort();
});
