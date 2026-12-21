(() => {
 const platforms = {
  kick: ['Kick','#53fc18','#081007','Follow','Following','<path d="M2 2h7v5h3V4h3V2h7v7h-3v2h-3v2h3v2h3v7h-7v-2h-3v-3H9v5H2z"/>'],
  youtube: ['YouTube','#ff0033','#fff','Subscribe','Subscribed','<rect x="0" y="4" width="24" height="16" rx="5"/><path fill="#ff0033" d="M10 8v8l7-4z"/>'],
  discord: ['Discord','#5865f2','#fff','Join','Joined','<path d="M5 4l4-1 1 2h4l1-2 4 1q4 6 4 14l-6 3-1.5-2.5 2-1.5q-5.5 2-11 0l2 1.5L7 21l-6-3q0-8 4-14"/><g fill="#5865f2"><ellipse cx="8.2" cy="12.5" rx="1.65" ry="2.1"/><ellipse cx="15.8" cy="12.5" rx="1.65" ry="2.1"/></g>'],
  instagram: ['Instagram','#d62976','#fff','Follow','Following','<g fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="20" rx="6"/><circle cx="12" cy="12" r="4.7"/></g><circle cx="18" cy="6" r="1.35"/>']
 };
 const ids=Object.keys(platforms);
 const eventLabels={follow:['New follower','Follow','Following'],subscribe:['New subscriber','Subscribe','Subscribed'],renew:['Resubscribed','Renew','Renewed'],gift:['Gifted subs','Gift','Gifted'],kicks:['Kicks gift','Gift','Gifted']};
 function eventCopy(type,count,giftName){
  const [label,act,done]=eventLabels[type]||eventLabels.follow;
  return {label:type==='gift'?'Gifted '+count+' sub'+(count===1?'':'s'):type==='kicks'?(giftName?giftName.slice(0,20)+' · ':'')+count+' Kicks':type==='renew'?'Resubscribed · '+count+' mo':label,act,done};
 }
 const style=document.createElement('style');
 style.textContent=`
 .kb-stage{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:100;container-type:inline-size}
 .kb-dock{position:absolute;display:flex;justify-content:center;align-items:center;left:0;right:0;bottom:11%;padding-inline:4%;font:700 min(1.1vw,2vh)/1.1 "Segoe UI",Arial,sans-serif;font-size:calc(1.045cqw * var(--kb-scale,1));color:white}
 .kb-dock[data-pos^="top"]{top:11%;bottom:auto}
 .kb-dock[data-pos$="left"]{justify-content:flex-start}
 .kb-dock[data-pos$="right"]{justify-content:flex-end}
 .kb-dock *{box-sizing:border-box}
 .kb-unit{position:relative;width:34em;height:7.6em;filter:drop-shadow(0 .45em .85em #0005);font-family:"Segoe UI",Arial,sans-serif;text-transform:uppercase}
 .kb-pill{position:absolute;inset:0;overflow:hidden;border-radius:5em;background:linear-gradient(115deg,#19171af7,#0f0e10f5 65%);background:linear-gradient(115deg,color-mix(in srgb,#19171af7 var(--kb-bg-opacity,100%),transparent),color-mix(in srgb,#0f0e10f5 var(--kb-bg-opacity,100%),transparent) 65%);box-shadow:inset 0 0 0 .07em #ffffff21}
 .kb-instagram{--insta:linear-gradient(135deg,#7638bf,#d62976 58%,#ff923d)}
 .kb-instagram .kb-pill{background:linear-gradient(115deg,#31172f,#171021 65%,#321a22);background:linear-gradient(115deg,color-mix(in srgb,#31172f var(--kb-bg-opacity,100%),transparent),color-mix(in srgb,#171021 var(--kb-bg-opacity,100%),transparent) 65%,color-mix(in srgb,#321a22 var(--kb-bg-opacity,100%),transparent))}
 .kb-instagram .kb-emblem,.kb-instagram .kb-medal{width:5.4em;height:5.4em;background:var(--insta);border-radius:50%;color:white}
 .kb-instagram .kb-emblem{margin:auto}
 .kb-instagram .kb-emblem svg{width:68%}
 .kb-instagram:not(.kb-tinted) .kb-action:not(.kb-done){background:linear-gradient(115deg,#7935bc,#c51d64 70%,#b94325)}
 .kb-instagram small{color:#ffc3dc}
 .kb-instagram .kb-title b{text-transform:none}
 .kb-instagram .kb-title svg,.kb-instagram .kb-end{color:#ff93c5}
 .kb-instagram .kb-end{gap:1em}
 .kb-instagram .kb-end strong{font-size:1.65em}
 .kb-instagram .kb-end b{font-size:2.48em;text-transform:none}
 .kb-instagram:not(.kb-tinted) .kb-end b{background:linear-gradient(105deg,#caa5ff,#ff87be,#ffc17d);background-clip:text;-webkit-background-clip:text;color:transparent}
 .kb-discord .kb-pill{background:linear-gradient(115deg,#20234a,#101124);background:linear-gradient(115deg,color-mix(in srgb,#20234a var(--kb-bg-opacity,100%),transparent),color-mix(in srgb,#101124 var(--kb-bg-opacity,100%),transparent))}
 .kb-youtube .kb-pill{background:linear-gradient(115deg,#23171a,#100f11);background:linear-gradient(115deg,color-mix(in srgb,#23171a var(--kb-bg-opacity,100%),transparent),color-mix(in srgb,#100f11 var(--kb-bg-opacity,100%),transparent))}
 .kb-emblem,.kb-medal,.kb-action,.kb-title,.kb-end{position:absolute;display:flex;align-items:center;justify-content:center}
 .kb-emblem{inset:0;color:var(--tone)}
 .kb-emblem svg{width:4.55em}
 .kb-medal{left:1.6em;top:1.1em;width:5.4em;height:5.4em;background:#252527;border-radius:50%;overflow:hidden;color:var(--tone)}
 .kb-medal svg{width:65%}
 .kb-youtube .kb-emblem,.kb-youtube .kb-medal{color:white;background-color:var(--tone);border-radius:50%;width:5.4em;height:5.4em}
 .kb-youtube .kb-emblem{margin:auto}
 .kb-medal img{width:100%;height:100%;object-fit:cover}
 .kb-copy{position:absolute;left:7.42em;top:0;width:14.36em;height:100%;display:grid;grid-template-columns:minmax(0,1fr);align-content:center;gap:.14em;text-align:center;white-space:nowrap}
 .kb-title{position:relative;gap:.29em;min-width:0;height:2.15em;padding:0 .16em}
 .kb-title b{display:block;flex:none;width:max-content;max-width:none;white-space:pre;font:500 1.93em/1 "Segoe UI",Arial,sans-serif;letter-spacing:-.025em}
 .kb-title svg{flex:none;width:1.42em;height:1.42em;color:var(--tone)}
 .kb-copy small{font:500 .94em/1.15 "Segoe UI",Arial,sans-serif;color:#a9e8bc;clip-path:inset(0)}
 .kb-discord small{color:#c2ccff}.kb-youtube small{color:#ffc4c5}
 .kb-action{right:1.55em;top:2.35em;width:10.15em;height:2.9em;border-radius:3em;color:var(--on);background:var(--tone);letter-spacing:.025em}
 .kb-action span{font-size:1.37em;font-weight:800}
 .kb-action.kb-done{background:white;color:#151518}
 .kb-done span{font-size:1.14em}
 .kb-arrow{position:absolute;left:28em;top:3.91em;width:2.76em;filter:drop-shadow(0 .15em .13em #0007)}
 .kb-ring{position:absolute;left:20.4em;top:-3.2em;width:14em;height:14em;border-radius:50%;border:1.4em solid var(--tone);box-shadow:0 0 2em var(--tone),inset 0 0 2em var(--tone);border-radius:48% 52% 43% 57% / 55% 45% 54% 46%;border-width:1.15em .55em 1em .8em}
 .kb-sheen{position:absolute;inset:0;background:linear-gradient(112deg,transparent 38%,var(--tone) 53%,transparent 68%);opacity:.14}
 .kb-end{inset:0;color:var(--tone);gap:1.9em;white-space:nowrap}
 .kb-end strong{font:800 2.04em/1 Arial,sans-serif}
 .kb-end svg{width:11.7em}
 .kb-end b{font-size:3em;letter-spacing:-.05em}
 .kb-discord .kb-end{color:#adb6ff}.kb-youtube .kb-end{color:#ff475c}
 .kb-dock[data-surface="midnight"] .kb-pill{background:linear-gradient(125deg,#142744,#081322);background:linear-gradient(125deg,color-mix(in srgb,#142744 var(--kb-bg-opacity,100%),transparent),color-mix(in srgb,#081322 var(--kb-bg-opacity,100%),transparent))}
 .kb-dock[data-surface="charcoal"] .kb-pill{background:linear-gradient(125deg,#34363a,#101113);background:linear-gradient(125deg,color-mix(in srgb,#34363a var(--kb-bg-opacity,100%),transparent),color-mix(in srgb,#101113 var(--kb-bg-opacity,100%),transparent))}
 .kb-dock[data-surface="plum"] .kb-pill{background:linear-gradient(125deg,#412642,#1f1227);background:linear-gradient(125deg,color-mix(in srgb,#412642 var(--kb-bg-opacity,100%),transparent),color-mix(in srgb,#1f1227 var(--kb-bg-opacity,100%),transparent))}
 .kb-tinted .kb-title svg,.kb-tinted .kb-end,.kb-tinted .kb-copy small{color:var(--highlight)}
 .kb-event .kb-end{gap:.9em}.kb-event .kb-end strong{font-size:1.75em;max-width:22em;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.kb-event .kb-end svg{width:7em}.kb-event .kb-copy small{overflow:hidden;text-overflow:ellipsis}
 .kb-tinted .kb-emblem,.kb-tinted .kb-medal{--tone:var(--brand)}
 .kb-kick.kb-event .kb-emblem,.kb-kick.kb-event .kb-medal,.kb-kick.kb-event .kb-end svg{color:var(--kb-logo,var(--brand))}
 .kb-preview .kb-dock{top:0;bottom:0;justify-content:center;font-size:calc(2.42cqw * var(--kb-scale,1))}
 `;
 document.head.append(style);
 function player(host){
  const stage=document.createElement('div');stage.className='kb-stage';host.append(stage);
  let token=0, timers=[],observer;
  function stop(){token++;observer?.disconnect();observer=null;timers.forEach(clearTimeout);timers=[];stage.replaceChildren()}
  function resize(size){
   const percent=Number.isInteger(size)&&size>=30&&size<=100?size:100;
   stage.style.setProperty('--kb-scale',String(percent/100));
  }
  function opacity(v){stage.style.setProperty('--kb-bg-opacity',(Number.isInteger(v)&&v>=0&&v<=100?v:100)+'%')}
  function show(id,item,pos,size=100,eventType){
   opacity(item?.opacity);
   resize(size);
   stop();if(!ids.includes(id)||!item?.name)return;
   const [brand,tone,on,baseAct,baseDone,path]=platforms[id];
   const meta=eventType&&eventLabels[eventType]?eventCopy(eventType,Math.max(1,Math.min(99999999,Number(item.count)||1)),item.giftName):null;
   const act=meta?.act||baseAct,done=meta?.done||baseDone;
   const svg='<svg viewBox="0 0 24 24" fill="currentColor">'+path+'</svg>';
   const dock=document.createElement('div');dock.className='kb-dock kb-'+id+(meta?' kb-event':'');dock.dataset.pos=pos;
   dock.dataset.surface=item.surface||'brand';
   dock.style.setProperty('--brand',tone);
   if(meta&&id==='kick')dock.style.setProperty('--kb-logo',/^#[0-9a-f]{6}$/i.test(item.logoColor||'')?item.logoColor:tone);
   const custom=/^#[0-9a-f]{6}$/i.test(item.accent||'');
   const accent=custom?item.accent:tone;
   dock.style.setProperty('--tone',accent);
   if(custom){
    const rgb=accent.slice(1).match(/../g).map(x=>parseInt(x,16));
    const light=rgb.map(v=>v<=10?v/3294.6:((v/255+.055)/1.055)**2.4);
    const lum=.2126*light[0]+.7152*light[1]+.0722*light[2];
    dock.style.setProperty('--on',lum>.18?'#080808':'white');
    dock.style.setProperty('--highlight',lum>.36?accent:'rgb('+rgb.map(v=>Math.round(v*.45+140)).join(',')+')');
    dock.classList.add('kb-tinted');
   }else dock.style.setProperty('--on',on);
   const slogan={kick:'Follow on',youtube:'Subscribe to',discord:'Join our',instagram:'Follow on'}[id];
   const word=id==='kick'?'<svg viewBox="0 0 31 10" fill="currentColor"><path d="M0 0h3v3h1V2h1V0h4v4H8v1H7v1h1v1h1v3H5V9H4V8H3v2H0z"/><path d="M10 0h3v10h-3zM15 0h6v3h-4v4h4v3h-6V9h-1V1h1zM22 0h3v3h1V2h1V0h4v4h-1v1h-1v1h1v1h1v3h-4V9h-1V8h-1v2h-3z"/></svg>':'<b>'+brand+'</b>';
   dock.innerHTML=`<div class="kb-unit"><div class="kb-pill">
    <div class="kb-emblem">${svg}</div>
    <div class="kb-medal">${svg}</div>
    <div class="kb-copy"><div class="kb-title"><b dir="auto"></b><svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 0l3 2 4-.1 1 4 3 2-.8 4 .8 4-3 2-1 4-4-.1-3 2-3-2-4 .1-1-4-3-2 .8-4L1 8l3-2 1-4 4 .1z"/><path stroke="#101012" stroke-width="3" fill="none" d="M6 12l4 4 8-9"/></svg></div><small>${slogan} ${brand}!</small></div>
    <div class="kb-ring"></div><div class="kb-action"><span>${act}</span></div>
    <div class="kb-sheen"></div><div class="kb-end"><strong>${slogan}</strong>${word}</div></div>
    <svg class="kb-arrow" viewBox="0 0 28 37"><path d="M1 1L27 23L15 23L21 34L15 36L9 25L2 33Z" fill="white" stroke="#161619" stroke-width="1.3" stroke-linejoin="round"/></svg></div>`;
   const q=s=>dock.querySelector(s),medal=q('.kb-medal'),button=q('.kb-action'),name=q('.kb-title b');
   if(meta){q('small').textContent=meta.label;q('.kb-end strong').textContent=meta.label;}
   name.textContent=(id==='kick'||id==='instagram')?'@'+item.name.replace(/^@+/,''):item.name;
   if(item.photo){
    const img=new Image();img.alt='';img.onerror=()=>{medal.innerHTML=svg};img.src=item.photo;medal.replaceChildren(img);
   }
   stage.replaceChildren(dock);
   // Measure the full, unshrunk label. The badge may be scaled to zero during entry.
   const title=q('.kb-title');
   function fitName(){
    const em=parseFloat(getComputedStyle(title).fontSize);
    const available=title.getBoundingClientRect().width-em*(1.42+.29+.32+.24);
    if(!(available>0))return;
    name.style.fontSize='1.93em';
    const natural=name.getBoundingClientRect().width;
    if(natural>available)name.style.fontSize=(1.93*available/natural)+'em';
   }
   fitName();
   if(typeof ResizeObserver==='function'){
    observer=new ResizeObserver(fitName);
    observer.observe(title);
   }
   // Use one animation per property so delayed exit frames never mask the entrance.
   const track=(el,key,points)=>{
    const duration=points.at(-1)[0];
    el.animate(points.map(([ms,value,easing='ease-in-out'])=>({offset:ms/duration,[key]:value,easing})),{duration,fill:'both'});
   };
   const move=(el,...pts)=>track(el,'transform',pts);
   const fade=(el,...pts)=>track(el,'opacity',pts);
   const closed='inset(0 13.2em round 4em)',open='inset(0 0em round 4em)';
   const outside=pos?.startsWith('top')?'translateY(-24cqw)':'translateY(24cqw)';
   move(q('.kb-unit'),[0,outside,'cubic-bezier(.12,.75,.23,1)'],[520,'translateY(-.35em)'],[790,'translateY(0)'],[10020,'translateY(0)','ease-in'],[10500,outside]);
   track(q('.kb-pill'),'clipPath',[[0,closed],[920,closed,'cubic-bezier(.54,.02,.16,1)'],[2180,open],[9420,open],[10050,closed]]);
   const emblem=q('.kb-emblem');
   move(emblem,[0,'none'],[920,'translateX(0)'],[1500,'translateX(-12.7em)'],[1600,'translateX(0)']);
   fade(emblem,[0,1],[1240,1],[1440,0],[9680,0],[9940,1]);
   fade(medal,[0,0],[1230,0],[1470,1]);
   move(medal,[0,'translateX(6em) scale(.6)'],[1140,'translateX(6em) scale(.6)'],[1710,'none'],[7290,'none'],[8100,'translateX(-8em)']);
   track(q('.kb-copy'),'clipPath',[[0,'inset(0 100% 0 0)'],[1080,'inset(0 100% 0 0)'],[1570,'inset(0 0% 0 0)'],[7320,'inset(0 0 0 0%)'],[7860,'inset(0 0 0 100%)']]);
   track(q('small'),'clipPath',[[0,'inset(0 100% 0 0)'],[1300,'inset(0 100% 0 0)','steps(15)'],[1840,'inset(0 0% 0 0)']]);
   move(q('.kb-title svg'),[0,'scale(0)'],[1390,'scale(0)'],[1770,'scale(1.14)'],[1930,'scale(1)']);
   move(button,[0,'scale(0)'],[1240,'scale(0)'],[1850,'scale(1)'],[2950,'scale(1)'],[3100,'scale(.88)'],[3280,'scale(1.04)'],[3420,'scale(1)'],[7730,'translateX(0)'],[8360,'translateX(12em)']);
   const arrow=q('.kb-arrow');
   move(arrow,[0,'translate(7em,14em)'],[2250,'translate(7em,14em)','cubic-bezier(.3,.05,.2,1)'],[2930,'translate(0,0)'],[3100,'scale(.82)'],[3290,'scale(1)'],[3380,'translate(0,0)','ease-in'],[3870,'translate(8em,14em)']);
   fade(arrow,[0,0],[2250,0],[2430,1],[3650,1],[3870,0]);
   const ring=q('.kb-ring');
   fade(ring,[0,0],[2960,0],[3120,1],[3330,.94],[3710,0]);
   move(ring,[0,'scale(.1)'],[2960,'scale(.1)','ease-out'],[3700,'scale(1.21) rotate(46deg)']);
   const current=token;
   timers.push(setTimeout(()=>{
    if(current!==token)return;
    q('.kb-action span').textContent=done;button.classList.add('kb-done');
   },3120));
   move(q('.kb-sheen'),[0,'translateX(-100%)'],[4380,'translateX(-100%)','linear'],[7450,'translateX(100%)']);
   const end=q('.kb-end');
   track(end,'clipPath',[[0,'inset(0 100% 0 0)'],[7400,'inset(0 100% 0 0)'],[8250,'inset(0 0% 0 0)']]);
   move(end,[0,'translateX(3em)'],[7540,'translateX(3em)'],[8360,'translateX(0)'],[9450,'translateX(0)'],[9920,'translateX(-6em)']);
   fade(end,[0,1],[9640,1],[9900,0]);
   timers.push(setTimeout(stop,10600));
  }
  return {show,stop,resize,opacity};
 }
 window.KBSocial={platforms,ids,player,eventCopy,duration:10600};
})();

// Persistent context card: the same player is used by the local preview and OBS.
(()=>{
 const css=document.createElement('style');
 css.textContent=`
 .kb-context-layer{position:absolute;inset:0;overflow:hidden;pointer-events:none;container-type:size;z-index:90}
 .kb-context-layer[hidden]{display:none!important}
 .kb-context{position:absolute;display:flex;align-items:center;gap:1.15em;overflow:hidden;width:46em;height:8.9em;padding:1.05em 1.5em;font:700 calc(1.045cqw * var(--size,1))/1.15 "Segoe UI",Arial,sans-serif;border-radius:5em;box-sizing:border-box;background:var(--bg);background:linear-gradient(115deg,color-mix(in srgb,color-mix(in srgb,var(--bg),white 6%) var(--kb-bg-opacity,100%),transparent),color-mix(in srgb,var(--bg) var(--kb-bg-opacity,100%),transparent) 70%);box-shadow:0 .5em 1em #0005,inset 0 0 0 .07em #ffffff32;isolation:isolate;color:white}
 .kb-context *{box-sizing:border-box}
 .kb-context-icon{width:6.5em;height:6.5em;border-radius:50%;background:#ffffff13;display:grid;place-items:center;flex:none;color:var(--accent);position:relative}
 .kb-context-icon::before{content:"";position:absolute;inset:0;border:1px solid var(--accent);border-radius:50%;animation:kbCtxRing 2.5s ease-in-out infinite}
 .kb-context-icon[hidden],.kb-context-status[hidden]{display:none!important}
 .kb-context-icon img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover;object-position:center;border-radius:50%;clip-path:circle(50%);margin:0;padding:0}
 .kb-context-icon img[data-fit="contain"]{inset:15%;width:70%;height:70%;object-fit:contain;border-radius:0;clip-path:none}
 .kb-context-icon:has(img:not([hidden]))::before{z-index:1;pointer-events:none}
 .kb-context-icon img[hidden],.kb-context-icon svg[hidden]{display:none!important}
 .kb-context.kb-ctx-text-only .kb-context-copy{text-align:center}
 .kb-context-icon svg{width:62%;height:62%;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;animation:kbCtxPulse 2.5s ease-in-out infinite}
 .kb-context-copy{flex:1;min-width:0;overflow:hidden;display:grid;gap:.45em;animation:kbCtxText 5s ease-in-out infinite}
 .kb-context-title{color:var(--title);font-size:2.05em;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:-.035em}
 .kb-context-sub{color:var(--sub);font-size:1.14em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .kb-context-status{background:var(--status);color:var(--ink);border-radius:4em;padding:.89em 1.05em;font-size:1.23em;font-weight:900;display:flex;align-items:center;gap:.5em;flex:none}
 .kb-context-status i{background:currentColor;width:.6em;height:.6em;border-radius:50%;animation:kbCtxDot 2s ease-in-out infinite}
 .kb-context-shine{position:absolute;inset:0;width:8em;transform:translateX(-10em);pointer-events:none;background:linear-gradient(112deg,transparent,#fff1,transparent);animation:kbCtxSheen 5s ease-in-out infinite}
 .kb-context.kb-ctx-enter{animation:kbCtxEnter .75s cubic-bezier(.15,.75,.25,1) both}
 .kb-context.kb-ctx-exit{animation:kbCtxExit .45s ease-in both}

 .kb-context[data-motion="slide"].kb-ctx-enter{animation:kbDirectionalEnter .68s cubic-bezier(.18,.82,.25,1) both}
 .kb-context[data-motion="slide"].kb-ctx-exit{animation:kbDirectionalExit .45s cubic-bezier(.5,0,.85,.35) both}
 .kb-context[data-motion="fade"].kb-ctx-enter{animation:kbFadeEnter .55s ease-out both}
 .kb-context[data-motion="fade"].kb-ctx-exit{animation:kbFadeExit .4s ease-in both}
 .kb-context[data-motion="zoom"].kb-ctx-enter{animation:kbZoomEnter .65s cubic-bezier(.2,.8,.2,1) both}
 .kb-context[data-motion="zoom"].kb-ctx-exit{animation:kbZoomExit .42s ease-in both}
 @keyframes kbDirectionalEnter{from{transform:translate3d(var(--dx,0),var(--dy,0),0);opacity:0}to{transform:translate3d(0,0,0);opacity:1}}
 @keyframes kbDirectionalExit{from{transform:translate3d(0,0,0);opacity:1}to{transform:translate3d(var(--dx,0),var(--dy,0),0);opacity:0}}
 @keyframes kbFadeEnter{from{opacity:0}to{opacity:1}}
 @keyframes kbFadeExit{from{opacity:1}to{opacity:0}}
 @keyframes kbZoomEnter{from{opacity:0;transform:scale(.72)}to{opacity:1;transform:scale(1)}}
 @keyframes kbZoomExit{from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(.78)}}
 .kb-context-copy.kb-ctx-change{animation:kbCtxChange .42s ease-out both,kbCtxText 5s .42s ease-in-out infinite}
 @keyframes kbCtxEnter{0%{transform:translateY(90%);opacity:0;clip-path:inset(0 40% round 5em)}35%{transform:none;opacity:1;clip-path:inset(0 40% round 5em)}100%{transform:none;opacity:1;clip-path:inset(0 0 round 5em)}}
 @keyframes kbCtxExit{0%{opacity:1}65%{clip-path:inset(0 40% round 5em);opacity:1}100%{clip-path:inset(0 40% round 5em);transform:translateY(80%);opacity:0}}
 @keyframes kbCtxRing{0%,100%{opacity:.17;transform:scale(.97)}50%{opacity:.6;transform:scale(1.05)}}
 @keyframes kbCtxPulse{0%,100%{transform:scale(.96)}50%{transform:scale(1.05)}}
 @keyframes kbCtxDot{0%,100%{opacity:.45}50%{opacity:1}}
 @keyframes kbCtxSheen{0%,65%{transform:translateX(-10em)}90%,100%{transform:translateX(55em)}}
 @keyframes kbCtxText{0%,65%,100%{transform:none}77%{transform:translateY(-.12em);opacity:.87}90%{transform:none;opacity:1}}
 @keyframes kbCtxChange{from{opacity:0;transform:translateY(1.3em)}to{opacity:1;transform:none}}
 @media(prefers-reduced-motion:reduce){.kb-context,.kb-context *,.kb-context *::before{animation:none!important}}
 `;
 const icons={gang:'<path d="M5 4l2 8 18 17M5 4l8 2 6 6M18 22l7-7M27 4l-2 8-18 17M27 4l-8 2-6 6M14 22l-7-7"/>',rp:'<path d="M16 4l13 24H3zM16 13v7M16 24h.01"/>',custom:'<path d="M5 5h22v17H14l-7 5v-5H5zM10 11h12M10 16h9"/>',prediction:'<path d="M5 26V6h22M9 22l6-8 5 4 7-9M21 9h6v6"/>'};
 const color=(s,f)=>/^#[0-9a-f]{6}$/i.test(s||'')?s:f;
 const number=(v,f,min,max)=>Number.isFinite(v)?Math.max(min,Math.min(max,v)):f;
 // Normalized positions map to the entire usable canvas with no hidden edge inset.
 function contextPosition(width,height,cardWidth,cardHeight,x,y){
  return {left:Math.max(0,width-cardWidth)*number(x,50,0,100)/100,top:Math.max(0,height-cardHeight)*number(y,100,0,100)/100};
 }
 function contextPointer(width,height,cardWidth,cardHeight,x,y){
  return {x:Math.round(number((x-cardWidth/2)/Math.max(1,width-cardWidth)*100,50,0,100)),y:Math.round(number((y-cardHeight/2)/Math.max(1,height-cardHeight)*100,100,0,100))};
 }
 const directions=['left','right','top','bottom','top-left','top-right','bottom-left','bottom-right'];
 function contextMotion(value,x,y){
  if(directions.includes(value)||['fade','zoom','original'].includes(value))return value;
  x=number(x,50,0,100);y=number(y,100,0,100);
  const h=x<=25?'left':x>=75?'right':'',v=y<=25?'top':y>=75?'bottom':'';
  return [v,h].filter(Boolean).join('-')||'zoom';
 }
 function player(host){
  if(!css.isConnected)document.head.append(css);
  const layer=document.createElement('div');layer.className='kb-context-layer';layer.hidden=true;host.appendChild(layer);
  layer.innerHTML='<div class="kb-context"><div class="kb-context-icon kb-context-left"><svg viewBox="0 0 32 32"></svg><img alt="" hidden></div><div class="kb-context-copy"><div class="kb-context-title"></div><div class="kb-context-sub"></div></div><div class="kb-context-status"><i></i><span>LIVE</span></div><div class="kb-context-icon kb-context-right" hidden><img alt="" hidden></div><div class="kb-context-shine"></div></div>';
  const card=layer.firstElementChild,icon=card.querySelector('svg'),copy=card.querySelector('.kb-context-copy'),title=card.querySelector('.kb-context-title'),sub=card.querySelector('.kb-context-sub');
  const left=card.querySelector('.kb-context-left'),right=card.querySelector('.kb-context-right'),badge=card.querySelector('.kb-context-status');
  const leftImg=left.querySelector('img'),rightImg=right.querySelector('img');
  const validLogo=v=>typeof v==='string'&&v.length<=16000&&/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(v);
  function updateLogo(img,value,fit){if(validLogo(value)){if(img.getAttribute('src')!==value)img.setAttribute('src',value);img.dataset.fit=fit==='contain'?'contain':'cover';img.hidden=false;return true}img.hidden=true;if(img.hasAttribute('src'))img.removeAttribute('src');return false}
  let timer=0,prev='',cfg;
  card.addEventListener('animationend',e=>{if(e.target===card&&card.classList.contains('kb-ctx-enter'))card.classList.remove('kb-ctx-enter')});
  function layout(){
   if(layer.hidden||!cfg)return;
   const position=contextPosition(layer.clientWidth,layer.clientHeight,card.offsetWidth,card.offsetHeight,cfg.x,cfg.y);
   card.style.left=position.left+'px';card.style.top=position.top+'px';
   title.style.fontSize='2.05em';let size=2.05;while(title.scrollWidth>title.clientWidth+1&&size>1.15){size-=.07;title.style.fontSize=size+'em'}
  }
  const observer=new ResizeObserver(layout);observer.observe(layer);
  function show(config){
   cfg=config;clearTimeout(timer);
   if(!cfg?.active){if(!layer.hidden){card.classList.remove('kb-ctx-enter');card.classList.add('kb-ctx-exit');timer=setTimeout(()=>{layer.hidden=true;prev=''},460)}return}
   const p=cfg.profiles?.[cfg.preset];if(!p)return;
   const motion=contextMotion(p.motion,cfg.x,cfg.y);
   card.dataset.motion=directions.includes(motion)?'slide':motion;
   card.style.setProperty('--dx',motion.includes('left')?'-105%':motion.includes('right')?'105%':'0%');
   card.style.setProperty('--dy',motion.includes('top')?'-125%':motion.includes('bottom')?'125%':'0%');
   const first=layer.hidden||card.classList.contains('kb-ctx-exit');layer.hidden=false;card.classList.remove('kb-ctx-exit');
   card.style.setProperty('--size',number(cfg.size,100,30,100)/100);card.style.setProperty('--kb-bg-opacity',number(p.opacity,100,0,100)+'%');
   for(const [k,v,f] of [['accent',p.accent,'#53fc18'],['title',p.titleColor,'#f8f8fa'],['sub',p.subColor,'#53fc18'],['status',p.statusColor,'#53fc18'],['bg',p.background,'#17171b']])card.style.setProperty('--'+k,color(v,f));
   const c=color(p.statusColor,'#53fc18');let rgb=c.slice(1).match(/../g).map(x=>parseInt(x,16));card.style.setProperty('--ink',.299*rgb[0]+.587*rgb[1]+.114*rgb[2]>145?'#111318':'#ffffff');
   const leftOn=p.leftEnabled!==false,rightOn=p.rightEnabled===true&&validLogo(p.rightLogo);
   left.hidden=!leftOn;right.hidden=!rightOn;
   icon.hidden=leftOn&&updateLogo(leftImg,leftOn?p.leftLogo:'',p.leftFit);
   if(!leftOn)updateLogo(leftImg,'');
   updateLogo(rightImg,rightOn?p.rightLogo:'',p.rightFit);
   badge.hidden=p.showStatus===false||(!leftOn&&!rightOn);
   badge.querySelector('span').textContent=(p.kind||cfg.preset)==='prediction'?'OPEN':'LIVE';
   card.classList.toggle('kb-ctx-text-only',!leftOn&&!rightOn);
   const signature=JSON.stringify([cfg.preset,p.title,p.sub]);if(signature!==prev){title.textContent=p.title;sub.textContent=p.sub;icon.innerHTML=icons[p.kind||cfg.preset]||icons.custom;copy.classList.remove('kb-ctx-change');void copy.offsetWidth;copy.classList.add('kb-ctx-change');prev=signature;}
   if(first){card.classList.remove('kb-ctx-enter');void card.offsetWidth;card.classList.add('kb-ctx-enter')}
   layout();
  }
  return {show,layout};
 }
 window.KBContext={player,position:contextPosition,fromPoint:contextPointer,motion:contextMotion};
})();
