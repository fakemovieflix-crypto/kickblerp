import test from 'node:test';
import assert from 'node:assert/strict';
import {createBotChatGuard,createBotComebacks,timedChatText,isBotTaunt,comebackLanguage,isSmartTaunt,prepareManualChat,chatPreference} from '../src/bot-chat.mjs';
const s={id:'channel1',bot_roast_enabled:1}, other={id:'channel2',bot_roast_enabled:1};
const id='98b74378-a112-4910-9aaf-5e3f12345678', id2='98b74378-a112-4910-9aaf-5e3f12345679';
const event=(content='@KickBlerpRFx useless',user_id=123,message_id=id)=>({message_id,content,sender:{user_id,username:'viewer'}});
test('timed command reminders remain readable and never start a command, even after restart',()=>{
 for(const text of ['!clip',' !CLIP epic moment ','!sound'])assert.equal(timedChatText(text).startsWith('!'),false);
 assert.equal(timedChatText('!clip funny moment'),'🤖 !clip funny moment');
 assert.equal(timedChatText('Use !clip to save a moment'),'Use !clip to save a moment');
 assert.equal([...timedChatText('!'+ 'x'.repeat(499))].length,500);
});
test('outbound message is ignored during the API race, after confirmation, and across duplicates',async()=>{
 const guard=createBotChatGuard();
 let finish;const pending=guard.send(s,'!clip reminder',()=>new Promise(r=>finish=r));
 assert.equal(guard.isOwn(s,event('!clip reminder')),true);
 assert.equal(guard.isOwn(other,event('!clip reminder')),false);
 finish(id);await pending;
 assert.equal(guard.isOwn(s,event('!clip reminder')),true);
 assert.equal(guard.isOwn(s,event('!clip reminder',123,id2)),false);
 assert.equal(guard.isOwn(s,event('!clip genuine',123,id2)),false);
});
test('expired IDs or unrelated messages are not treated as own; explicit bot flag ignored',async()=>{
 let t=1000;const guard=createBotChatGuard(()=>t);
 await guard.send(s,'hello',async()=>id);
 assert.equal(guard.isOwn(s,event('hello')),true);
 t+=300001;assert.equal(guard.isOwn(s,event('hello')),false);
 assert.equal(guard.isOwn(s,{...event('!clip'),sender:{is_bot:true}}),true);
});
test('detect only direct mild English or Hinglish taunts',()=>{
 for(const msg of ['@KickBlerpRFx idiot','@KickBlerp shut up','stupid @KickBlerpRFx','@KickBlerpRFx, you are useless','@KickBlerpRFx tu pagal','@KickBlerpRFx bakwas','@KickBlerpRFx chup kar','@KickBlerpRFx Chala ja yha se','@kickblerprfx chal nikal','@KickBlerpRFx get lost','hey @KickBlerpRFx go away'])assert.equal(isBotTaunt(msg),true,msg);
 for(const msg of ['bot stupid','bot tu pagal','@KickBlerpRFx hello','@KickBlerpRFxBot stupid','@SomeOtherBot useless','@KickBlerpRFx is not stupid','hello bot','this game is trash','my bot works','I hate that player','bot is not stupid','!clip bot idiot','botanical garden','kickblerp is awesome','bot tutorial'])assert.equal(isBotTaunt(msg),false,msg);
});
test('comebacks default off, require an identifiable viewer and valid reply ID',()=>{
 const c=createBotComebacks();
 assert.equal(c.take({...s,bot_roast_enabled:0},event()),null);
 assert.equal(c.take(s,event('@KickBlerpRFx idiot',0)),null);
 assert.equal(c.take(s,event('@KickBlerpRFx idiot',123,'invalid')),null);
 assert.equal(c.take(s,{...event(),sender:{user_id:123,is_bot:true}}),null);
 const reply=c.take(s,event());
 assert.equal(reply.reply,id);assert.match(reply.content,/Roast received/);
 assert.equal(isBotTaunt(reply.content),false);
});
test('per-channel cooldown, per-viewer cooldown, and channel isolation',()=>{
 let t=1000;const c=createBotComebacks(()=>t);
 assert.ok(c.take(s,event()));assert.equal(c.take(s,event('@KickBlerpRFx idiot',321,id2)),null);
 assert.ok(c.take(other,event()));
 t+=90001;assert.equal(c.take(s,event()),null);
 assert.ok(c.take(s,event('@KickBlerpRFx idiot',321,id2)));
 t+=600001;assert.ok(c.take(s,event()));
});

test('English taunts receive English comebacks and Hinglish taunts receive Hinglish comebacks',()=>{
 const c=createBotComebacks();
 for(const msg of ['bot useless','@KickBlerp fuck you','stupid bot'])assert.equal(comebackLanguage(msg),'english');
 for(const msg of ['bot tu pagal','bot bakwas','bot stupid yaar','bot chutiya','bot पागल','@KickBlerpRFx Chala ja yha se'])assert.equal(comebackLanguage(msg),'hinglish');
 assert.match(c.take(s,event('@KickBlerpRFx useless')).content,/Roast received/);
 assert.match(c.take(other,event('@KickBlerpRFx Chala ja yha se')).content,/mil gaya/);
});


test('smart mode recognizes only qualifying hostile phrases and never unrelated chat or third-party tags',()=>{
 for(const text of ['You are stupid','kya bakwas gameplay hai','this stream sucks','tu pagal','shut up'])assert.equal(isSmartTaunt(text),true,text);
 for(const text of ['hello','this stream is awesome','what a game','you are not stupid','@OtherViewer stupid','@KickBlerpRFx stupid','!clip','I heard someone say shut up'])assert.equal(isSmartTaunt(text),false,text);
});
test('smart mode is independent, probabilistic, tags the sender and shares per-channel and viewer cooldowns',()=>{
 let t=1_000,r=0.9;const c=createBotComebacks(()=>t,()=>r);
 const smart={...s,bot_roast_enabled:0,bot_smart_roast_enabled:1};
 assert.equal(c.take(s,event('you are stupid')),null);
 assert.equal(c.take(smart,event('you are stupid')),null);
 assert.equal(c.take(smart,event('@KickBlerpRFx stupid')),null);
 r=.1;const a=c.take(smart,event('kya bakwas gameplay hai'));
 assert.match(a.content,/^@viewer Chat ka/);assert.match(a.content,/!botoptout/);assert.equal(a.viewer,'123');
 assert.equal(c.take({...smart,bot_roast_enabled:1},event('@KickBlerpRFx stupid',987,id2)),null);
 t+=180001;assert.equal(c.take(smart,event('you are stupid')),null);
 const b=c.take(smart,event('you are stupid',987,id2));assert.match(b.content,/^@viewer Chat has entered/);
 assert.ok(c.take({...other,bot_smart_roast_enabled:1},event('you are stupid')));
});
test('manual chat validates the target, length, single-line content and prevents command loops',()=>{
 assert.deepEqual(prepareManualChat({target:'@Viewer123',message:'Great game!'}),{target:'Viewer123',content:'@Viewer123 Great game!'});
 assert.deepEqual(prepareManualChat({target:'',message:'Welcome!'}),{target:null,content:'Welcome!'});
 assert.equal(prepareManualChat({message:'!clip funny moment'}).content,'🤖 !clip funny moment');
 for(const payload of [{target:'@one @two',message:'hi'},{target:'user',message:'hello @other'},{message:''},{message:'two\nlines'},{target:'viewer',message:'x'.repeat(500)},{target:'viewer',message:'you are stupid'}])assert.throws(()=>prepareManualChat(payload));
});
test('opt-out and opt-in are explicit and stop requests are not roasted',()=>{
 const c=createBotComebacks(Date.now,()=>0);
 for(const text of ['!botoptout','@KickBlerpRFx leave me alone','@KickBlerpRFx stop tagging me']){assert.equal(chatPreference(text),'out');assert.equal(c.take({...s,bot_smart_roast_enabled:1},event(text)),null)}
 assert.equal(chatPreference('!botoptin'),'in');assert.equal(chatPreference('normal chat'),null);
});
