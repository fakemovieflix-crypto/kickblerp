import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createClips} from '../src/clips.mjs';
test('two OBS agents isolate channels, secrets, replay, cooldown and revocation',async()=>{
 const m=new Map();
 const streamer=id=>({id,user_id:id,kick_user_id:'kick'+id,username:id,chat_commands_enabled:true,access_token:'ok'});
 const b=createClips({getStreamerByIdForUser:(id,user)=>id===user?streamer(id):null,
   setSetting:(k,v)=>m.set(k,v),getSetting:k=>m.get(k)},'test',(r,status,data)=>Object.assign(r,{status,data}));
 const agent=async (action,pc,key)=>{
   const res=new EventEmitter();
   await b.agent({headers:{authorization:'Bearer '+key}},res,action,pc);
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
 const a=await pair('a','01'), c=await pair('b','02');
 assert.equal((await agent('listen','02',a)).status,403);
 const one=await agent('listen','01',a), two=await agent('listen','02',c);
 const now=new Date().toISOString();
 assert.equal(b.trigger(streamer('a'),'x','2001-01-01'),false);
 assert.equal(b.trigger(streamer('a'),'x',now),true);
 assert.equal(one.data.event,'clip');
 assert.equal(two.data,undefined);
 const again=await agent('listen','01',a);
 assert.equal(b.trigger(streamer('a'),'y',now),false);
 assert.equal(b.trigger(streamer('b'),'x',now),false);
 assert.equal(b.trigger(streamer('b'),'z',now),true);
 assert.equal(two.data.event,'clip');
 await b.manage({},{},{id:'a'},{id:'a',action:'disconnect'});
 assert.equal(again.data.event,'revoked');
 assert.equal((await agent('listen','01',a)).status,403);
});