import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const src=fs.readFileSync(new URL('../public/social.js',import.meta.url),'utf8');
const context=vm.createContext({});
vm.runInContext(src.slice(src.indexOf(' const number=(v,f,min,max)'),src.indexOf(' function player(host)',src.indexOf(' const number=(v,f,min,max)'))),context);
const point=(w,h,cw,ch,x,y)=>JSON.parse(JSON.stringify(context.contextPosition(w,h,cw,ch,x,y)));
const drag=(w,h,cw,ch,x,y)=>JSON.parse(JSON.stringify(context.contextPointer(w,h,cw,ch,x,y)));
test('slider corners reach all four screen edges with no hidden margin',()=>{
 assert.deepEqual(point(1920,1080,900,180,0,0),{left:0,top:0});
 assert.deepEqual(point(1920,1080,900,180,100,100),{left:1020,top:900});
 assert.deepEqual(point(1920,1080,450,90,50,50),{left:735,top:495});
 assert.deepEqual(point(1920,1080,900,180,-40,140),{left:0,top:900});
});
test('drag coordinates and persisted percent values agree at each size',()=>{
 assert.deepEqual(drag(960,540,450,90,225,45),{x:0,y:0});
 assert.deepEqual(drag(960,540,450,90,735,495),{x:100,y:100});
 assert.deepEqual(drag(960,540,450,90,480,270),{x:50,y:50});
 assert.deepEqual(drag(960,540,450,90,0,540),{x:0,y:100});
});

test('auto animations match all nine positions and manual choices override position',()=>{
 const expected=[['top-left','top','top-right'],['left','zoom','right'],['bottom-left','bottom','bottom-right']];
 for(const [yi,y] of [0,50,100].entries())for(const [xi,x] of [0,50,100].entries())assert.equal(context.contextMotion('auto',x,y),expected[yi][xi]);
 assert.equal(context.contextMotion('auto',10,48),'left');
 assert.equal(context.contextMotion('right',0,50),'right');
 for(const name of ['fade','zoom','original','top-right'])assert.equal(context.contextMotion(name,0,50),name);
 assert.equal(context.contextMotion('bad-css',100,50),'right');
 assert.match(src,/kbDirectionalEnter/);
 assert.match(src,/kbDirectionalExit/);
 assert.match(src,/kbZoomExit/);
 assert.match(src,/kbFadeExit/);
});
