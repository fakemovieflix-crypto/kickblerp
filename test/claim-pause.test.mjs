import test from 'node:test';
import assert from 'node:assert/strict';
import { createClaimPause, claimStatus, inspectClaims, claimMessages, validateClaimMessages } from '../src/claim-pause.mjs';

function fixture() {
  const s = {id:'channel', access_token:'test', claim_pause:'',claim_messages:JSON.stringify({pause:'Paused for now ⏸️',resume:'Rewards are back!'})};
  const list = ['a','b','already','disabled','unlinked'].map(id => ({
    id, is_enabled:id !== 'disabled', is_paused:id === 'already', cost:1
  }));
  const db = {
    async getStreamerById() { return {...s}; },
    async listRewards() { return list.slice(0,4).map(r => ({kick_reward_id:r.id,is_enabled:1})); },
    async swapClaimPause(id, old, next) {
      if (s.claim_pause !== old) return false;
      s.claim_pause = next;
      return true;
    }
  };
  const calls = [];
  const api = {
    async announce() {},
    async list() { return list.map(r => ({...r})); },
    async update(id, patch) {
      assert.ok(s.claim_pause);
      calls.push(id);
      Object.assign(list.find(r => r.id === id),patch);
    }
  };
  return {s,list,calls,api,service:()=>createClaimPause(db,async()=>api)};
}

test('pause and resume after restart only change previously open synced rewards', async () => {
  const {s,service,calls,list} = fixture();
  await service().change(s.id,true);
  assert.equal(claimStatus(s),'paused');
  assert.equal(calls.join(), 'a,b,already');
  assert.ok(list.slice(0,4).every(r=>!r.is_enabled));
  assert.ok(list[4].is_enabled);
  await service().change(s.id,false);
  assert.equal(claimStatus(s),'open');
  assert.equal(calls.join(), 'a,b,already,a,b,already');
  assert.equal(list[2].is_paused,true);
  assert.ok(list.slice(0,3).every(r=>r.is_enabled));
  assert.equal(list[3].is_enabled,false);
  assert.ok(list.every(r=>r.cost === 1));
});

test('partial pause and failed resume remain recoverable', async () => {
  const {s,service,api} = fixture();
  const pause = api.update;
  api.update = async (id,on) => { if (id !== 'a') await pause(id,on); };
  assert.ok(await service().change(s.id,true));
  assert.equal(claimStatus(s),'partial');
  api.update = pause;
  await service().change(s.id,true);
  assert.equal(claimStatus(s),'paused');
  api.update = async () => {throw Error('offline')};
  await service().change(s.id,false);
  assert.equal(claimStatus(s),'partial');
  api.update = pause;
  await service().change(s.id,false);
  assert.equal(claimStatus(s),'open');
});

test('chat follows verified changes once and skips failed or repeated transitions', async () => {
  const {s,service,api} = fixture();
  const sent = [];
  api.announce = async message => {
    assert.equal(claimStatus(s),message === 'Paused for now ⏸️' ? 'paused' : 'open');
    sent.push(message);
  };
  const pause = api.update;
  api.update = async () => {};
  await service().change(s.id,true);
  assert.equal(sent.length,0);
  api.update = pause;
  for (const flag of [true,true,false,false]) await service().change(s.id,flag);
  assert.deepEqual(sent,['Paused for now ⏸️','Rewards are back!']);
});

test('chat failure does not undo reward updates', async () => {
  const {s,service,api} = fixture();
  api.announce = null;
  assert.ok((await service().change(s.id,true)).warning.includes('Enable Kick chat'));
  assert.equal(claimStatus(s),'paused');
  api.announce = async () => { throw Error('offline'); };
  assert.ok((await service().change(s.id,false)).warning.includes('delivery'));
  assert.equal(claimStatus(s),'open');
});

test('Kick announcements use the bot only, even when delivery fails', async t => {
  const { announceClaims } = await import('../src/kick-api.mjs');
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.kick.com/public/v1/chat');
    bodies.push(JSON.parse(options.body));
    return Response.json({data:{is_sent:bodies.length < 3}});
  });
  await announceClaims('mock', 'Pause custom!');
  await announceClaims('mock', 'Resume custom!');
  await assert.rejects(announceClaims('mock', 'Another message'));
  await assert.rejects(announceClaims('mock', ''));
  assert.deepEqual(bodies.map(b => b.type), ['bot','bot','bot']);
  assert.deepEqual(bodies.map(b => b.content), ['Pause custom!','Resume custom!','Another message']);
  assert.ok(bodies.every(b => !('broadcaster_user_id' in b)));
});

test('legacy paused rewards can be hidden without a duplicate announcement', async () => {
  const {s,list,api,service} = fixture();
  s.claim_pause = JSON.stringify({phase:'paused',ids:['a','b']});
  list[0].is_paused = list[1].is_paused = true;
  let messages = 0;
  api.announce = async()=>{messages++;};
  await service().change(s.id,true);
  assert.equal(messages,0);
  assert.equal(list[0].is_enabled,false);
  await service().change(s.id,false);
  assert.equal(list[0].is_enabled,true);
  assert.equal(list[0].is_paused,false);
  assert.equal(list[2].is_paused,true);
});

test('Kick permission denial and missing links are visible', async () => {
  const {s,api,service,list} = fixture();
  api.update = async()=>{ throw Object.assign(Error('forbidden'),{status:403}); };
  assert.ok((await service().change(s.id,true)).warning.includes('denied'));
  assert.equal(claimStatus(s),'partial');
  assert.ok(inspectClaims([{is_enabled:1,kick_reward_id:'a'}],list).retry);
  s.claim_pause = '';
  api.list = async()=>[];
  assert.ok((await service().change(s.id,true)).warning.includes('out of date'));
  assert.equal(claimStatus(s),'open');
});

test('offline channel permission check reads active scopes without posting chat',async t=>{
  const {checkChatPermission}=await import('../src/kick-api.mjs');
  const data=[{active:true,scope:'user:read chat:write'},{active:true,scope:['chat:write']},{active:true,scope:'user:read'},{active:false},{active:true}];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://api.kick.com/public/v1/token/introspect');
    assert.equal(options.method,'POST');
    return Response.json({data:data.shift()});
  });
  for(const expected of [true,true,false,false,null]) assert.equal(await checkChatPermission('mock'),expected);
});


test('previous accounts are silent until configured; pause and resume messages can be independently disabled',async()=>{
 const {s,service,api}=fixture();delete s.claim_messages;
 const sent=[];api.announce=async message=>sent.push(message);
 assert.equal((await service().change(s.id,true)).announcement,'skipped');
 assert.equal((await service().change(s.id,false)).announcement,'skipped');
 assert.deepEqual(sent,[]);
 s.claim_messages=JSON.stringify(validateClaimMessages({pause:'  Break time!  ',resume:''}));
 assert.equal((await service().change(s.id,true)).announcement,'sent');
 assert.equal((await service().change(s.id,false)).announcement,'skipped');
 assert.deepEqual(sent,['Break time!']);
 s.claim_messages=JSON.stringify(validateClaimMessages({pause:'',resume:'!clip is available now'}));
 assert.equal((await service().change(s.id,true)).announcement,'skipped');
 assert.equal((await service().change(s.id,false)).announcement,'sent');
 assert.deepEqual(sent,['Break time!','🤖 !clip is available now']);
});

test('only bounded plain single-line messages are accepted',()=>{
 assert.deepEqual(validateClaimMessages({pause:'  ',resume:' हिन्दी ✅  '}),{pause:'',resume:'हिन्दी ✅'});
 assert.deepEqual(claimMessages({claim_messages:'invalid'}),{pause:'',resume:''});
 for(const body of [{},{pause:12,resume:''},{pause:'x'.repeat(501),resume:''},{pause:'foo\nbar',resume:''},{pause:'@viewer stop',resume:''}])
  assert.throws(()=>validateClaimMessages(body));
});

test('custom messages persist independently in the existing streamer database',async t=>{
 const {createDatabase}=await import('../src/db.mjs');
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kb-claim-chat-'));
 const db=await createDatabase({dataDir:dir,audioDir:dir,uploadsDir:dir,tursoUrl:'',tursoAuthToken:'',vault:{open:v=>v,seal:v=>v}});
 t.after(async()=>{await db.close();fs.rmSync(dir,{recursive:true,force:true})});
 for(const id of ['a','b']) await db.raw.execute({sql:'INSERT INTO streamers(id,username,slug,overlay_key,is_demo,created_at) VALUES(?,?,?,?,?,?)',args:[id,id,id,'key-'+id,1,Date.now()]});
 assert.deepEqual(claimMessages(await db.getStreamerById('a')),{pause:'',resume:''});
 await db.saveClaimMessages('a',{pause:'My pause',resume:'My resume'});
 await db.saveClaimMessages('b',{pause:'Other pause',resume:''});
 assert.deepEqual(claimMessages(await db.getStreamerById('a')),{pause:'My pause',resume:'My resume'});
 assert.deepEqual(claimMessages(await db.getStreamerById('b')),{pause:'Other pause',resume:''});
 await db.saveClaimMessages('a',{pause:'',resume:''});
 assert.deepEqual(claimMessages(await db.getStreamerById('a')),{pause:'',resume:''});
 assert.deepEqual(claimMessages(await db.getStreamerById('b')),{pause:'Other pause',resume:''});
});

test('dashboard saves announcement text without sending it and preserves unsaved edits on refresh',async()=>{
 const fs=await import('node:fs'),vm=await import('node:vm');
 const js=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const snippet=js.slice(js.indexOf('let claimEditor = null;'),js.indexOf('let claimReport = null'));
 const elements=new Map(),calls=[];
 const $=id=>{if(!elements.has(id))elements.set(id,{value:'',textContent:'',addEventListener(k,f){this[k]=f}});return elements.get(id)};
 const state={me:{streamer:{id:'a',claim_messages:{pause:'Saved pause',resume:'Saved resume'}}}};
 const context={state,$,api:async(url,options)=>{const body=JSON.parse(options.body);calls.push({url,body});return {id:body.streamerId,messages:body.messages}}};
 vm.runInNewContext(snippet,context);
 context.renderClaimMessageSettings(state.me.streamer);
 assert.equal($('claimPauseMessage').value,'Saved pause');
 $('claimPauseMessage').value='Changed pause';
 $('claimPauseMessage').input();
 context.renderClaimMessageSettings(state.me.streamer);
 assert.equal($('claimPauseMessage').value,'Changed pause');
 assert.equal(calls.length,0);
 await $('claimMessagesSave').onclick();
 assert.deepEqual(calls,[{url:'/api/streamer/claim-messages',body:{streamerId:'a',messages:{pause:'Changed pause',resume:'Saved resume'}}}]);
 assert.match($('claimMessagesStatus').textContent,/no chat message sent/);
 state.me.streamer={id:'b',claim_messages:{pause:'Channel B',resume:''}};
 context.renderClaimMessageSettings(state.me.streamer);
 assert.equal($('claimPauseMessage').value,'Channel B');
 assert.equal($('claimResumeMessage').value,'');
 const server=fs.readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
 const board=server.slice(server.indexOf('// Public Viewer Soundboard API'),server.indexOf('// Public Viewer Soundboard API')+2500);
 assert.doesNotMatch(board,/claim_messages/);
});

function noticeFixture(){
 const f=fixture();f.list.find(r=>r.id==='unlinked').is_paused=true;
 const trace=[];let creates=0;
 const db={getStreamerById:async()=>({...f.s}),listRewards:async()=>f.list.slice(0,4).map(r=>({kick_reward_id:r.id,is_enabled:1})),
  swapClaimPause:async(id,before,after)=>{if(f.s.claim_pause!==before)return false;f.s.claim_pause=after;return true},
  saveClaimNotice:async(id,value)=>{f.s.claim_notice_id=value}};
 f.api.createNotice=async r=>{assert.equal(r.is_enabled,false);assert.equal(r.should_redemptions_skip_request_queue,false);creates++;const item={...r,id:'notice',is_paused:false};f.list.push(item);trace.push(['create',false]);return {id:item.id}};
 const update=f.api.update;
 f.api.update=async(id,patch)=>{trace.push([id,{...patch}]);if(id==='notice'&&patch.is_enabled===true){assert.equal(f.list.find(r=>r.id===id).is_paused,true);assert.equal(patch.is_paused,true)}await update(id,patch)};
 return {...f,trace,db,service:()=>createClaimPause(db,async()=>f.api),creates:()=>creates,notice:()=>f.list.find(r=>r.id==='notice')};
}
test('pause creates one hidden notice, verifies pause before enabling, resumes by hiding before restoring',async()=>{
 const f=noticeFixture();
 await f.service().change(f.s.id,true);
 assert.equal(f.creates(),1);assert.equal(f.notice().title,'REWARDS ARE CURRENTLY PAUSED');
 assert.equal(f.notice().is_enabled,true);assert.equal(f.notice().is_paused,true);
 await f.service().change(f.s.id,true);assert.equal(f.creates(),1);
 f.trace.length=0;
 await f.service().change(f.s.id,false);
 assert.equal(f.notice().is_enabled,false);assert.equal(f.trace[0][0],'notice');
 assert.equal(claimStatus(f.s),'open');
 await f.service().change(f.s.id,true);assert.equal(f.creates(),1);assert.equal(f.notice().is_enabled,true);
});
test('outside claimable reward means no misleading notice; reward cap or pause rejection leaves real rewards safely paused',async()=>{
 const f=noticeFixture();f.list.find(r=>r.id==='unlinked').is_paused=false;
 const result=await f.service().change(f.s.id,true);
 assert.match(result.warning,/other rewards/);assert.equal(f.creates(),0);assert.equal(claimStatus(f.s),'paused');
 f.list.find(r=>r.id==='unlinked').is_paused=true;
 const orig=f.api.createNotice;f.api.createNotice=async()=>{throw Object.assign(Error('limit'),{status:400})};
 assert.match((await f.service().change(f.s.id,true)).warning,/notice/);assert.equal(f.s.claim_notice_id,'');
 f.api.createNotice=orig;const update=f.api.update;
 f.api.update=async(id,p)=>id==='notice'?undefined:update(id,p);
 assert.match((await f.service().change(f.s.id,true)).warning,/notice/);assert.equal(f.notice().is_enabled,false);
});
test('uncertain creation is recovered by exact marker and never duplicated',async()=>{
 const f=noticeFixture(),orig=f.api.createNotice;
 f.api.createNotice=async r=>{await orig(r);throw Error('response lost')};
 await f.service().change(f.s.id,true);assert.equal(f.s.claim_notice_id,'pending');assert.equal(f.notice().is_enabled,false);
 await f.service().change(f.s.id,true);assert.equal(f.creates(),1);assert.equal(f.s.claim_notice_id,'notice');
 assert.equal(f.notice().is_paused,true);assert.equal(f.notice().is_enabled,true);
});
test('failed notice hide blocks restoration until retry confirms notice hidden',async()=>{
 const f=noticeFixture();await f.service().change(f.s.id,true);
 const update=f.api.update;f.api.update=async(id,p)=>id==='notice'?undefined:update(id,p);
 await f.service().change(f.s.id,false);assert.equal(claimStatus(f.s),'partial');assert.equal(f.list[0].is_enabled,false);
 f.api.update=update;await f.service().change(f.s.id,false);assert.equal(claimStatus(f.s),'open');assert.equal(f.notice().is_enabled,false);
});
