import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBotTimers} from '../src/bot-timers.mjs';
function fixture(){
 let time=1000000;
 const rows=new Map(),sent=[],disconnected=new Set(),failed=new Set();
 const db={
  getSetting:(key,fallback)=>rows.get(key)??fallback,
  swapSetting:(key,before,after)=>{if((rows.get(key)??null)!==before)return false;rows.set(key,after);return true},
  listBotTimerSettings:()=>[...rows].map(([key,value])=>({key,value})),
  getStreamerById:id=>({id,user_id:'owner-'+id,access_token:disconnected.has(id)?'':'fake'}),
 };
 const make=()=>createBotTimers(db,async(s,msg)=>{if(failed.has(s.id))throw Error('No delivery confirmation');sent.push([s.id,msg])},()=>time);
 return {make,advance:ms=>time+=ms,sent,disconnected,failed};
}
const timer=(message='Welcome!',minutes=5,enabled=true)=>({message,minutes,enabled});
test('validates message limits, ownership and connection before saving',async()=>{
 const {make}=fixture(),s=make();
 const save=(timers,canSend=true,id='a')=>s.save('a',{streamerId:id,timers},canSend);
 for(const invalid of [null,[null],[timer('')],[timer('x',4)],[timer('x',1441)],[timer('two\nlines')],[timer('x'.repeat(501))],Array(6).fill(timer())])
   await assert.rejects(save(invalid),e=>e.status===400);
 await assert.rejects(save([timer()],false));
 await assert.rejects(save([timer()],true,'b'));
 assert.equal((await save([timer('draft',10,false)],false)).timers[0].nextAt,null);
});
test('per-channel recurring sends, no duplicates after restart, no burst, saved edits retain cadence',async()=>{
 const f=fixture();let s=f.make();
 let {timers}=await s.save('a',{streamerId:'a',timers:[timer('First'),timer('Second')]},true);
 await s.save('b',{streamerId:'b',timers:[timer('Other')]},true);
 const next=timers[0].nextAt;
 f.advance(10000);
 assert.equal((await s.save('a',{streamerId:'a',timers},true)).timers[0].nextAt,next);
 f.advance(290000);await s.tick();
 assert.deepEqual(f.sent,[['a','First'],['b','Other']]);
 s=f.make();await s.tick();assert.equal(f.sent.length,2);
 f.advance(60000);await s.tick();assert.deepEqual(f.sent.at(-1),['a','Second']);
 assert.equal((await s.get('a')).timers[0].result,'sent');
 f.advance(3600000);await s.tick();assert.equal(f.sent.length,5,'only one per channel after downtime');
 await s.tick();assert.equal(f.sent.length,5);
});
test('failed or disconnected delivery never reports sent, disabling prevents further messages',async()=>{
 const f=fixture(),s=f.make();
 await s.save('a',{streamerId:'a',timers:[timer()]},true);
 f.disconnected.add('a');f.advance(300000);await s.tick();
 assert.equal((await s.get('a')).timers[0].result,'not_sent');
 assert.equal(f.sent.length,0);
 f.disconnected.delete('a');f.failed.add('a');f.advance(300000);await s.tick();
 assert.equal((await s.get('a')).timers[0].lastSentAt,null);
 let {timers}=await s.get('a');timers[0].enabled=false;
 await s.save('a',{streamerId:'a',timers},false);f.advance(300000);await s.tick();
 assert.equal(f.sent.length,0);assert.equal((await s.get('a')).timers[0].nextAt,null);
});
