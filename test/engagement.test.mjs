import test from 'node:test';
import assert from 'node:assert/strict';
import {engagementTypes,eventCard,normalizeEngagement,engagementService} from '../src/engagement.mjs';
import {ensureEngagementEvents} from '../src/kick-api.mjs';
const user={username:'Viewer',profile_picture:'https://files.kick.com/photo.png'};
test('translates all five Kick events and preserves gift names and anonymity',()=>{
 assert.equal(eventCard('follow',{follower:user}).name,'Viewer');
 assert.equal(eventCard('subscribe',{subscriber:user}).name,'Viewer');
 assert.equal(eventCard('renew',{subscriber:user,duration:3}).count,3);
 assert.equal(eventCard('gift',{gifter:user,giftees:[{},{}]}).count,2);
 assert.deepEqual(eventCard('kicks',{sender:user,gift:{amount:500,name:'Whale'}}),{name:'Viewer',photo:user.profile_picture,count:500,giftName:'Whale'});
 assert.deepEqual(eventCard('gift',{gifter:{...user,is_anonymous:true},giftees:[{}]}),{name:'Anonymous',photo:'',count:1});
 assert.equal(eventCard('follow',{follower:{username:'X',profile_picture:'https://example.com/p.png'}}).photo,'');
 assert.equal(eventCard('follow',{}),null);
});
test('settings and forwarding are isolated by channel, deduplicated and bounded by opt-in',async()=>{
 const settings=new Map(),frames=[];let paused=false,sources=1;
 const db={getSetting:k=>settings.get(k),setSetting:(k,v)=>settings.set(k,v),canUseSound:(sound,id)=>sound==='mine'&&id==='a',getSoundById:()=>({audio_url:'/media/test.mp3'})};
 const hub={getEngagementClientCount:()=>sources,getQueueState:()=>({paused}),social:(id,data)=>(frames.push({id,...data}),1)};
 const svc=engagementService(db,hub),a={id:'a',user_id:'u',master_volume:.5},b={id:'b',user_id:'v'};
 assert.equal((await svc.get('b')).alerts.follow.enabled,false);
 assert.throws(()=>normalizeEngagement({size:101}));
 assert.throws(()=>normalizeEngagement({alerts:{follow:{accent:'bad'}}}));
 await assert.rejects(svc.save(b,{alerts:{follow:{soundId:'mine'}}}));
 await svc.save(a,{size:60,position:'top-right',alerts:{follow:{enabled:true,soundId:'mine'}},showPhoto:false});
 const send=(s,id)=>svc.handle(s,engagementTypes.follow,{follower:user},id);
 assert.equal(await send(a,'1'),1);assert.equal(await send(a,'1'),0);assert.equal(await send(b,'1'),0);
 assert.equal(frames.length,1);assert.equal(frames[0].id,'a');assert.equal(frames[0].engagement.card.photo,'');assert.equal(frames[0].engagement.size,60);assert.equal(frames[0].engagement.audioUrl,'/media/test.mp3');assert.equal(frames[0].engagement.volume,.5);
 paused=true;assert.equal(await send(a,'2'),0);paused=false;sources=0;assert.equal(await send(a,'3'),0);sources=1;
 assert.equal(await svc.test(b,'kicks'),1);assert.equal(frames.at(-1).engagement.card.giftName,'Whale');
});
test('connect registers only missing events and verifies actual subscriptions',async()=>{
 const original=globalThis.fetch,existing=new Set([engagementTypes.follow]),posts=[];
 globalThis.fetch=async(url,opts)=>{
  if(opts.method==='POST'){
   const body=JSON.parse(opts.body);assert.equal(body.broadcaster_user_id,123);assert.equal(body.method,'webhook');
   const event=body.events[0].name;posts.push(event);if(event!==engagementTypes.kicks)existing.add(event);
   return new Response('{}',{status:200});
  }
  assert.match(url,/broadcaster_user_id=123/);
  return Response.json({data:[...existing].map(event=>({event,broadcaster_user_id:123}))});
 };
 try{
  const result=await ensureEngagementEvents('test',123);
  assert.equal(posts.length,4);assert.ok(!posts.includes(engagementTypes.follow));
  assert.equal(result.filter(x=>x.ok).length,4);assert.equal(result.find(x=>x.event===engagementTypes.kicks).ok,false);
 }finally{globalThis.fetch=original}
});
