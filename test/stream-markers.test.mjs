import test from 'node:test';
import assert from 'node:assert/strict';
import {createStreamMarkers,parseKickLive,lookupKickLive,MAX_MARKERS} from '../src/stream-markers.mjs';
import fs from 'node:fs';
const started=Date.parse('2026-12-22T10:00:00Z'),at=started+5023999;
const payload={data:[{id:'session-a',broadcaster_user:{id:123},started_at:new Date(started).toISOString(),title:'RP'}]};
const s={id:'studio-a',kick_user_id:'123'},other={id:'studio-b',kick_user_id:'456'};
function store(){const map=new Map();return {map,getSetting:async(k,f)=>map.get(k)??f,setSetting:async(k,v)=>map.set(k,v)}}
test('Kick official user livestream endpoint matches broadcaster, stream id and start timestamp',async()=>{
 const live=await lookupKickLive('123','fake-token',async(url,opts)=>{
  assert.equal(url.href,'https://api.kick.com/public/v1/users/livestreams?user_id=123');assert.equal(opts.headers.Authorization,'Bearer fake-token');
  return {ok:true,json:async()=>payload};
 });
 assert.deepEqual(live,{id:'session-a',startedAt:started,title:'RP'});
 assert.equal(parseKickLive({data:[]},123,at),null);
 assert.throws(()=>parseKickLive(payload,456,at),/unexpected channel/);
 assert.throws(()=>parseKickLive({data:[{...payload.data[0],started_at:'0001-01-01T00:00:00Z'}]},123,at),/valid stream start/);
});
test('marker uses receipt time rather than API completion, persisted text and distinct stream sessions',async()=>{
 const db=store();let live=parseKickLive(payload,123,at);
 const svc=createStreamMarkers(db,async()=>live,()=>at+9000);
 const a=await svc.change(s,{action:'add',note:'  funny RP  '},at);
 assert.equal(a.marker.seconds,5023);assert.equal(a.marker.markedAt,at);assert.equal(a.marker.note,'funny RP');
 assert.equal((await svc.get(other)).markers.length,0);
 live={...live,id:'session-b',startedAt:at+10000};
 await assert.rejects(svc.change(s,{action:'add',expectedStreamId:'session-a'},at+20000),/stream changed/);
 const b=await svc.change(s,{action:'add'},at+20000);
 assert.equal(b.marker.seconds,10);assert.equal(b.markers.length,2);
 const persisted=createStreamMarkers(db,async()=>null);
 assert.equal((await persisted.get(s)).markers.length,2);
 await persisted.change(s,{action:'edit',id:a.marker.id,note:'fixed'});
 const d=await persisted.change(s,{action:'delete',id:b.marker.id});
 assert.equal(d.markers[0].note,'fixed');assert.equal(d.markers.length,1);
});
test('offline, invalid or changed stream never creates a false timestamp; API failure preserves history',async()=>{
 const db=store();let live=null;
 const svc=createStreamMarkers(db,async()=>{if(live==='error')throw Error('network');return live},()=>at);
 await assert.rejects(svc.change(s,{action:'add'}),/offline/);
 live={id:'new',startedAt:at+1,title:''};await assert.rejects(svc.change(s,{action:'add'}),/new stream/);
 live='error';await assert.rejects(svc.change(s,{action:'add'}),/No marker was saved/);
 assert.equal((await svc.get(s)).liveStatus,'unknown');assert.equal(db.map.size,0);
});
test('limit and simultaneous mutations bounded; never evict existing markers silently',async()=>{
 const db=store();let resolve;const svc=createStreamMarkers(db,()=>new Promise(r=>resolve=r),()=>at);
 const first=svc.change(s,{action:'add'});await Promise.resolve();await Promise.resolve();
 await assert.rejects(svc.change(s,{action:'add'}),/Another marker/);resolve(parseKickLive(payload,123,at));await first;
 db.map.set('stream-markers:v1:studio-a:123',JSON.stringify(Array.from({length:MAX_MARKERS},(_,i)=>({id:String(i)}))));
 await assert.rejects(svc.change(s,{action:'add'}),/limit reached/);
 assert.equal(JSON.parse(db.map.get('stream-markers:v1:studio-a:123')).length,MAX_MARKERS);
});
test('dashboard only loads markers on demand, server binds to authenticated owner, no background polling',()=>{
 const server=fs.readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
 const route=server.slice(server.indexOf("if(pathname==='/api/stream-markers'"),server.indexOf("if(pathname==='/api/stream-context'"));
 assert.match(route,/String\(s.user_id\)!==String\(reqUser.id\)/);assert.match(route,/String\(body\?\.streamerId\)!==String\(s.id\)/);
 assert.match(route,/accounts.rate/);
 const js=fs.readFileSync(new URL('../public/stream-markers.js',import.meta.url),'utf8');
 assert.match(js,/setInterval\(tick,1000\)/);assert.doesNotMatch(js,/setInterval\(request/);assert.match(js,/title.textContent=m.note/);
});
test('Content Studio keeps existing markers and persists categorized highlights, stars and scene ranges',async()=>{
 const db=store();let live=parseKickLive(payload,123,at);const svc=createStreamMarkers(db,async()=>live,()=>at+60000);
 const old={id:'old',streamId:live.id,startedAt:started,streamTitle:'RP',markedAt:at-1000,seconds:5022,note:'Old note'};
 db.map.set('stream-markers:v1:studio-a:123',JSON.stringify([old]));
 const short=await svc.change(s,{action:'add',category:'Shorts',note:'Funny'},at);
 assert.equal(short.marker.category,'Shorts');assert.equal(short.marker.star,true);
 const scene=await svc.change(s,{action:'start',note:'Gang scene'},at+1000);
 assert.equal(scene.marker.endSeconds,null);assert.equal(scene.marker.category,'Scene');
 await assert.rejects(svc.change(s,{action:'start'},at+1500),/End the current scene/);
 const end=await svc.change(s,{action:'end',id:scene.marker.id,expectedStreamId:live.id},at+61000);
 assert.equal(end.marker.endSeconds-scene.marker.seconds,60);
 assert.equal((await svc.change(s,{action:'star',id:short.marker.id,star:false})).markers.find(m=>m.id===short.marker.id).star,false);
 assert.deepEqual((await svc.get(s)).markers.find(m=>m.id==='old'),old);
 const open=await svc.change(s,{action:'start'},at+62000);
 live={id:'new-stream',startedAt:at+63000,title:'New'};
 await assert.rejects(svc.change(s,{action:'end',id:open.marker.id,expectedStreamId:'session-a'},at+64000),/stream changed/);
 const next=await svc.change(s,{action:'start'},at+64000);assert.equal(next.marker.streamId,'new-stream');
});
test('automatic context history records verified stream only, never writes on offline or lookup failure',async()=>{
 const db=store();let live=parseKickLive(payload,123,at);const svc=createStreamMarkers(db,async()=>live,()=>at);
 assert.equal(await svc.recordContext(s,'Context: Gang war',at),true);
 assert.equal((await svc.get(s)).markers[0].category,'Context');live=null;
 assert.equal(await svc.recordContext(s,'Context: offline',at),false);assert.equal((await svc.get(s)).markers.length,1);
});
test('activity scan is read-only, scoped to owner and known stream range, and limited',async()=>{
 const db=store();let live=parseKickLive(payload,123,at),query;
 db.raw={execute:async q=>{query=q;return {rows:[{minute:5,total:7},{minute:1,total:5}]}}};
 const svc=createStreamMarkers(db,async()=>live,()=>at);
 const result=await svc.activity(s,live.id);
 assert.deepEqual(result.activity,[{seconds:60,count:5},{seconds:300,count:7}]);
 assert.deepEqual(query.args,[started,s.id,started,at]);assert.match(query.sql,/LIMIT 50/);
 await svc.change(s,{action:'add',note:'last verified'},at);
 live=null;
 const past=await svc.activity(s,'session-a');assert.equal(past.partial,true);assert.equal(query.args[3],at);
 await assert.rejects(svc.activity(other,'session-a'),/Stream not found/);
});
