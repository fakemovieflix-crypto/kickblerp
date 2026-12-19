import test from 'node:test';
import assert from 'node:assert/strict';
import {parseStream,parseWatchlist,watchlistQuery,embedUrl,chatUrl,toggleFocus} from '../public/multiwatch.js';
import {readFile} from 'node:fs/promises';
const kick={platform:'kick',id:'demostreamertwo'},yt={platform:'youtube',id:'dQw4w9WgXcQ'};
test('accept Kick usernames, Kick URLs and YouTube live/video URL formats',()=>{
 for(const name of ['DemoStreamerTwo','@DemoStreamerTwo','kick.com/DemoStreamerTwo','https://kick.com/DemoStreamerTwo'])assert.deepEqual(parseStream(name),kick);
 for(const url of ['https://youtube.com/watch?v=dQw4w9WgXcQ','https://www.youtube.com/live/dQw4w9WgXcQ?si=abc','https://youtu.be/dQw4w9WgXcQ','https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'])assert.deepEqual(parseStream(url),yt);
 assert.deepEqual(parseStream('dQw4w9WgXcQ','youtube'),yt);
});
test('reject invalid URLs, credentials, unsupported hosts and handles',()=>{
 for(const url of ['https://evil.invalid/kick.com/DemoStreamerTwo','https://kick.com@evil.invalid/demostreamertwo','https://kick.com/channels/foo','https://www.youtube.com/@channel/live','https://youtube.com/watch?v=<script>','https://youtube.com:123/live/dQw4w9WgXcQ','javascript:alert(1)','https://player.kick.com.evil.invalid/foo'])assert.equal(parseStream(url),null,url);
 assert.equal(parseStream('https://youtu.be/dQw4w9WgXcQ','kick'),null);
 assert.equal(parseStream('@DemoStreamerTwo','youtube'),null);
});
test('watchlist sharing is bounded, canonical and deduplicated',()=>{
 const q=watchlistQuery([kick,yt],'focus','youtube:'+yt.id);
 const parsed=parseWatchlist(q);assert.deepEqual(parsed.streams,[kick,yt]);assert.equal(parsed.layout,'focus');assert.equal(parsed.focus,'youtube:'+yt.id);
 assert.deepEqual(parseWatchlist('?s=kick:foo&s=kick:FOO&s=youtube:no&s=kick:bar&s=kick:baz').streams,[{platform:'kick',id:'foo'},{platform:'kick',id:'bar'}]);
 assert.equal(parseWatchlist('?s=kick:a&s=kick:b&s=kick:c&s=kick:d&s=kick:e').streams.length,4);
});
test('official embed hosts only and autoplay explicitly disabled',()=>{
 const a=new URL(embedUrl(kick)),b=new URL(embedUrl(yt));
 assert.equal(a.origin,'https://player.kick.com');assert.equal(a.searchParams.get('autoplay'),'false');assert.equal(a.searchParams.get('muted'),'false');assert.equal(new URL(embedUrl(kick,true)).searchParams.get('muted'),'true');assert.equal(a.searchParams.get('allowfullscreen'),'true');
 assert.equal(b.origin,'https://www.youtube-nocookie.com');assert.equal(b.searchParams.get('autoplay'),'0');
 assert.equal(b.searchParams.get('controls'),'1');assert.throws(()=>embedUrl({platform:'kick',id:'../evil'}));
});
test('public page is static, provider-only frame CSP and no initial iframe',async()=>{
 const html=await readFile(new URL('../public/multiwatch.html',import.meta.url),'utf8'),server=await readFile(new URL('../server.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(html,/<iframe\b/);assert.match(server,/frame-src https:\/\/player\.kick\.com https:\/\/www\.youtube-nocookie\.com/);assert.match(html,/type="module" src="\/multiwatch\.js/);
 assert.match(server,/pathname === '\/multiwatch'/);
});

test('focus toggles back to grid and switches the selected stream',()=>{
 assert.deepEqual(toggleFocus('grid','kick:a','kick:b'),{layout:'focus',focus:'kick:b'});
 assert.deepEqual(toggleFocus('focus','kick:b','kick:b'),{layout:'grid',focus:'kick:b'});
 assert.deepEqual(toggleFocus('focus','kick:b','kick:a'),{layout:'focus',focus:'kick:a'});
});
test('chat URLs use official providers and correct embedding domain',()=>{
 assert.equal(chatUrl(kick,'kickblerp.onrender.com'),'https://kick.com/popout/demostreamertwo/chat');
 const url=new URL(chatUrl(yt,'kickblerp.onrender.com'));
 assert.equal(url.origin,'https://www.youtube.com');assert.equal(url.pathname,'/live_chat');assert.equal(url.searchParams.get('v'),yt.id);assert.equal(url.searchParams.get('embed_domain'),'kickblerp.onrender.com');
 assert.throws(()=>chatUrl({platform:'kick',id:'../../../x'},'kickblerp.onrender.com'));assert.throws(()=>chatUrl(yt,'evil.com/path'));
});
