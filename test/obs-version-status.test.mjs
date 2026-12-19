import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createAlertHub} from '../src/queue.mjs';
import {createDatabase} from '../src/db.mjs';

const latest='a'.repeat(20), old='b'.repeat(20);
test('OBS version status counts only live non-preview connections and isolates channels',t=>{
 const hub=createAlertHub({},()=>({}),latest);
 t.after(()=>hub.stopBackgroundPoller());
 function connect(id,build,preview=false){
   const res=new EventEmitter();res.write=()=>{};
   hub.addOverlayClient(id,res,preview,false,true,build);
   return res;
 }
 const state=id=>hub.getOverlayVersionStatus(id);
 assert.equal(state('a').status,'disconnected');
 connect('a',latest,true);
 assert.equal(state('a').status,'disconnected');
 const first=connect('a',latest), second=connect('a',old), legacy=connect('a','');
 const malformed=connect('a','not-a-build');
 connect('b',latest);
 assert.deepEqual(state('a'),{status:'pending',connected:4,current:1,outdated:1,unknown:2,latest});
 assert.equal(state('b').status,'current');
 second.emit('close');legacy.emit('close');malformed.destroyed=true;
 assert.equal(state('a').status,'current');assert.equal(state('a').connected,1);
 first.emit('close');
 assert.equal(state('a').status,'disconnected');assert.equal(state('b').status,'current');
});
test('owner paired-channel projection includes only assigned real channels, without credentials',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kb-obs-version-'));
 const db=await createDatabase({dataDir:dir,audioDir:dir,uploadsDir:dir,tursoUrl:'',tursoAuthToken:'',vault:{open:v=>v,seal:v=>v}});
 t.after(async()=>{await db.close();fs.rmSync(dir,{recursive:true,force:true})});
 await db.setSetting('clipPC01','u1');await db.setSetting('clipPC02','u2');
 for(const [id,user,kick,demo] of [['s1','u1','11',0],['s2','u2','22',0],['s3','other','33',0],['demo2','u2',null,1]]){
   await db.raw.execute({sql:'INSERT INTO streamers(id,user_id,kick_user_id,username,slug,overlay_key,is_demo,created_at,access_token) VALUES(?,?,?,?,?,?,?,?,?)',args:[id,user,kick,id,id,'key-'+id,demo,Date.now(),'test-secret']});
 }
 assert.deepEqual(await db.listPairedObsChannels(),[{id:'s1',username:'s1',slot:'01'},{id:'s2',username:'s2',slot:'02'}]);
});
