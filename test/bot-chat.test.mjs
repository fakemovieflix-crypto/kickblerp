import test from 'node:test';
import assert from 'node:assert/strict';
import {createBotChatGuard,timedChatText,isBotTaunt,isSmartTaunt,prepareManualChat,chatPreference} from '../src/bot-chat.mjs';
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
test('smart mode recognizes only qualifying hostile phrases and never unrelated chat or third-party tags',()=>{
 for(const text of ['You are stupid','kya bakwas gameplay hai','this stream sucks','tu pagal','shut up'])assert.equal(isSmartTaunt(text),true,text);
 for(const text of ['hello','this stream is awesome','what a game','you are not stupid','@OtherViewer stupid','@KickBlerpRFx stupid','!clip','I heard someone say shut up'])assert.equal(isSmartTaunt(text),false,text);
});
test('manual chat validates the target, length, single-line content and prevents command loops',()=>{
 assert.deepEqual(prepareManualChat({target:'@Viewer123',message:'Great game!'}),{target:'Viewer123',content:'@Viewer123 Great game!'});
 assert.deepEqual(prepareManualChat({target:'',message:'Welcome!'}),{target:null,content:'Welcome!'});
 assert.equal(prepareManualChat({message:'!clip funny moment'}).content,'🤖 !clip funny moment');
 for(const payload of [{target:'@one @two',message:'hi'},{target:'user',message:'hello @other'},{message:''},{message:'two\nlines'},{target:'viewer',message:'x'.repeat(500)},{target:'viewer',message:'you are stupid'}])assert.throws(()=>prepareManualChat(payload));
});
test('opt-out and opt-in still protect manual tagged messages',()=>{
 for(const text of ['!botoptout','@KickBlerpRFx leave me alone','@KickBlerpRFx stop tagging me']){assert.equal(chatPreference(text),'out')}
 assert.equal(chatPreference('!botoptin'),'in');assert.equal(chatPreference('normal chat'),null);
});
