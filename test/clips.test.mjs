import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createClips} from '../src/clips.mjs';
import {confirmKickClip} from '../src/kick-api.mjs';
test('two OBS agents isolate channels, titles, chat receipts, cooldown and revocation',async t=>{
 const posts=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
   assert.equal(url,'https://api.kick.com/public/v1/chat');
   posts.push(JSON.parse(opts.body));
   if(posts.length===2) return Response.json({message:'Not Found'},{status:404});
   return Response.json({data:{is_sent:true}});
 });
 const m=new Map();
 const streamer=id=>({id,user_id:id,kick_user_id:'kick'+id,username:id,chat_commands_enabled:true,access_token:'ok'});
 const b=createClips({clipSlot:id=>({a:'01',b:'02'})[id]||null,getStreamerByIdForUser:(id,user)=>id===user?streamer(id):null,
   setSetting:(k,v)=>m.set(k,v),getSetting:k=>m.get(k)},'test',(r,status,data)=>Object.assign(r,{status,data}),
   (s,viewer,reply)=>confirmKickClip(s.access_token,viewer,reply));
 const agent=async (action,pc,key,job)=>{
   const res=new EventEmitter();
   await b.agent({headers:{authorization:'Bearer '+key,'x-clip-job':job}},res,action,pc);
   return res;
 };
 async function pair(id,pc){
   const r={}; await b.manage({},r,{id},{id,slot:pc});
   const key=r.data.code;
   assert.equal((await agent('pair',pc==='01'?'02':'01',key)).status,403);
   const t=(await agent('pair',pc,key)).data.token;
   assert.equal((await agent('pair',pc,key)).status,403);
   return t;
 }
 for (const [id,slot,ok] of [['a','01',true],['b','02',true],['a','02',false],['b','01',false],['c','01',false],[null,'02',false]]) {
   assert.equal(await b.allowed(id,slot),ok);
   if (!ok && id) {
     const denied={}; await b.manage({},denied,{id},{id,slot,action:'pair'});
     assert.equal(denied.status,403);
   }
 }
 const a=await pair('a','01'), c=await pair('b','02');
 assert.equal((await agent('listen','02',a)).status,403);
 const one=await agent('listen','01',a), two=await agent('listen','02',c);
 const now=new Date().toISOString();
 assert.equal(b.trigger(streamer('a'),'x','2001-01-01'),false);
 const reply='fa130724-37f8-494b-9416-538f80420823';
 assert.equal(b.trigger(streamer('a'),'x',now,' My First Win ','Viewer',reply),true);
 assert.equal(one.data.title,'My First Win');
 assert.equal((await agent('saved','02',c,one.data.job)).status,409);
 assert.equal(posts.length,0);
 assert.equal((await agent('saved','01',a,one.data.job)).data.chat,'sent');
 assert.equal((await agent('saved','01',a,one.data.job)).status,409);
 assert.deepEqual(posts,[{type:'bot',content:'@Viewer 🎬 Clip saved!',reply_to_message_id:reply}]);
 assert.equal(one.data.event,'clip');
 assert.equal(two.data,undefined);
 const again=await agent('listen','01',a);
 assert.equal(b.trigger(streamer('a'),'y',now),false);
 assert.equal(b.trigger(streamer('b'),'x',now),false);
 assert.equal(b.trigger(streamer('b'),'z',now),true);
 assert.equal(two.data.event,'clip');
 assert.equal(two.data.title,'');
 assert.equal((await agent('saved','02',c,two.data.job)).data.chat,'404');
 assert.equal(posts.length,2);
 assert.equal(posts[1].type,'bot');
 await b.manage({},{},{id:'a'},{id:'a',action:'disconnect'});
 assert.equal(again.data.event,'revoked');
 assert.equal((await agent('listen','01',a)).status,403);
});
import { DatabaseSync } from 'node:sqlite';
import { assignedClipSlot } from '../src/db.mjs';
test('owner and second streamer keep separate download slots across sign-ins',async()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE users(id TEXT,email TEXT,created_at INTEGER);
 CREATE TABLE streamers(user_id TEXT,is_demo INTEGER,kick_user_id TEXT,access_token TEXT,kick_reconnect INTEGER);
 CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 INSERT INTO users VALUES ('b','b@example.org',1),('a','a@example.org',2),('c','c@example.org',3);
 INSERT INTO streamers VALUES ('a',0,'1','connected',0),('b',0,'2','connected',0);`);
 const slot=id=>assignedClipSlot(q=>db.prepare(q).all(),(q,args)=>db.prepare(q).run(...args),id,'a@example.org');
 assert.equal(await slot('b'),'02');
 assert.equal(await slot('a'),'01');
 assert.equal(await slot('c'),null);
 db.exec("UPDATE streamers SET kick_reconnect=1");
 assert.equal(await slot('b'),'02');
 db.close();
});