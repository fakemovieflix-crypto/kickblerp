import test from 'node:test';
import assert from 'node:assert/strict';
import {createBotChatGuard,createBotComebacks,timedChatText,isBotTaunt,comebackLanguage} from '../src/bot-chat.mjs';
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
