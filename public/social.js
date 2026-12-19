(() => {
 const platforms = {
  kick: ['Kick','#53fc18','#081007','Follow','Following','<path d="M2 2h7v5h3V4h3V2h7v7h-3v2h-3v2h3v2h3v7h-7v-2h-3v-3H9v5H2z"/>'],
  youtube: ['YouTube','#ff0033','#fff','Subscribe','Subscribed','<rect x="0" y="4" width="24" height="16" rx="5"/><path fill="#ff0033" d="M10 8v8l7-4z"/>'],
  discord: ['Discord','#5865f2','#fff','Join','Joined','<path d="M5 4l4-1 1 2h4l1-2 4 1q4 6 4 14l-6 3-1.5-2.5 2-1.5q-5.5 2-11 0l2 1.5L7 21l-6-3q0-8 4-14"/><g fill="#5865f2"><ellipse cx="8.2" cy="12.5" rx="1.65" ry="2.1"/><ellipse cx="15.8" cy="12.5" rx="1.65" ry="2.1"/></g>']
 };
 const ids=Object.keys(platforms);
 const style=document.createElement('style');
 style.textContent=`
 .kb-stage{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:100;container-type:inline-size}
 .kb-dock{position:absolute;display:flex;justify-content:center;align-items:center;left:0;right:0;bottom:6.4%;padding-inline:4%;font:700 min(1.1vw,2vh)/1.1 "Segoe UI",Arial,sans-serif;font-size:min(1.12cqw,26px);color:white}
 .kb-dock[data-pos^="top"]{top:6.4%;bottom:auto}
 .kb-dock[data-pos$="left"]{justify-content:flex-start}
 .kb-dock[data-pos$="right"]{justify-content:flex-end}
 .kb-dock *{box-sizing:border-box}
 .kb-unit{position:relative;width:28em;height:6em;isolation:isolate;filter:drop-shadow(0 .55em .75em #0005)}
 .kb-pill{position:absolute;inset:.48em 0 .48em 1em;border-radius:4em;overflow:hidden;display:flex;align-items:center;gap:.6em;padding:0 .83em 0 5.65em;background:linear-gradient(118deg,#25292c,#0d1012 72%);border:1px solid #ffffff30;box-shadow:inset 0 -.13em 0 var(--tone)}
 .kb-youtube .kb-pill{background:linear-gradient(115deg,#fff,#f5f5f7);color:#111216;border-color:#fff}
 .kb-discord .kb-pill{background:linear-gradient(108deg,#434dbf,#252944 70%,#202338)}
 .kb-pill:before{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at 0% 80%,var(--tone),transparent 55%);opacity:.17}
 .kb-medal{position:absolute;width:6em;height:6em;border-radius:50%;display:grid;place-items:center;background:var(--tone);color:var(--on);box-shadow:0 .18em .6em #0004,inset 0 .1em .2em #fff7}
 .kb-medal img{width:92%;height:92%;border-radius:50%;object-fit:cover;background:#181923;border:.15em solid #14141b}
 .kb-medal svg{width:56%}
 .kb-youtube .kb-medal svg,.kb-youtube .kb-badge svg{color:white}
 .kb-badge{position:absolute;bottom:-.03em;right:-.07em;width:2.1em;height:2.1em;border-radius:50%;border:.13em solid white;background:var(--tone);color:var(--on);display:grid;place-items:center}
 .kb-badge svg{width:69%}
 .kb-copy{position:relative;min-width:0;flex:1;text-align:left;white-space:nowrap}
 .kb-copy small{display:block;font-size:.75em;font-weight:850;letter-spacing:.17em;text-transform:uppercase;color:var(--tone);margin:0 0 .38em .05em}
 .kb-discord small{color:#cdd3ff}
 .kb-copy b{display:block;overflow:hidden;text-overflow:ellipsis;font-size:1.57em;font-weight:800;letter-spacing:-.035em;line-height:1.18}
 .kb-action{display:grid;place-items:center;position:relative;background:var(--tone);color:var(--on);border-radius:4em;min-width:7.6em;height:2.82em;font-size:1.02em;letter-spacing:-.02em;font-weight:800;box-shadow:inset 0 .09em 0 #ffffff55}
 .kb-done{background:#eff0f5;color:#191920}
 .kb-youtube .kb-done{background:#e1e1e6}
 .kb-shine{position:absolute;inset:0;background:linear-gradient(108deg,transparent 38%,#ffffff35 49%,transparent 60%);transform:translateX(-120%)}
 .kb-arrow{position:absolute;right:2.4em;top:3.2em;width:1.65em;opacity:0;filter:drop-shadow(0 .15em .13em #0005)}
 .kb-spark{position:absolute;right:4.6em;top:2.8em;width:.32em;height:.7em;border-radius:.4em;opacity:0;background:var(--tone)}
 .kb-preview .kb-dock{top:0;bottom:0;justify-content:center;font-size:2.8cqw}
 `;
 document.head.append(style);
 function player(host){
  const stage=document.createElement('div');stage.className='kb-stage';host.append(stage);
  let token=0, timers=[];
  function stop(){token++;timers.forEach(clearTimeout);timers=[];stage.replaceChildren()}
  function show(id,item,pos){
   stop();if(!ids.includes(id)||!item?.name)return;
   const [brand,tone,on,act,done,path]=platforms[id];
   const svg='<svg viewBox="0 0 24 24" fill="currentColor">'+path+'</svg>';
   const dock=document.createElement('div');dock.className='kb-dock kb-'+id;dock.dataset.pos=pos;
   dock.style.setProperty('--tone',tone);dock.style.setProperty('--on',on);
   dock.innerHTML='<div class="kb-unit"><div class="kb-pill"><div class="kb-copy"><small>'+brand+'</small><b dir="auto"></b></div><div class="kb-action">'+act+'</div><div class="kb-shine"></div></div><div class="kb-medal">'+svg+'</div><svg class="kb-arrow" viewBox="0 0 28 34"><path d="M2 2L25 19L15 20L20 30L14 33L9 22L2 29Z" fill="white" stroke="#15161c" stroke-width="2" stroke-linejoin="round"/></svg></div>';
   const q=s=>dock.querySelector(s), medal=q('.kb-medal'),button=q('.kb-action');
   q('b').textContent=item.name;
   if(item.photo){
    const img=new Image();img.src=item.photo;img.alt='';
    const badge=document.createElement('div');badge.className='kb-badge';badge.innerHTML=svg;
    img.onerror=()=>{medal.innerHTML=svg};medal.replaceChildren(img,badge);
   }
   stage.replaceChildren(dock);
   const name=q('b');
   for(let size=1.57;name.scrollWidth>name.clientWidth&&size>1;){size-=.06;name.style.fontSize=size+'em'}
   const anim=(el,frames,duration,delay=0,easing='cubic-bezier(.2,.85,.25,1)')=>el.animate(frames,{duration,delay,easing,fill:'both'});
   const move=(el,frames,ms,delay)=>anim(el,frames.map(transform=>({transform})),ms,delay);
   anim(medal,[{opacity:0,transform:'translateX(11em) scale(.2) rotate(-50deg)'},{opacity:1,transform:'translateX(11em) scale(1.12) rotate(6deg)',offset:.36},{transform:'translateX(11em) scale(1)',offset:.52},{transform:'none'}],1020);
   anim(q('.kb-pill'),[{clipPath:'inset(0 52% 0 48% round 5em)'},{clipPath:'inset(0 0 0 0 round 5em)'}],660,480);
   anim(q('.kb-copy'),[{opacity:0,transform:'translateY(1.2em)'},{opacity:1,transform:'none'}],460,810);
   move(button,['scale(0)','scale(1.08)','scale(1)'],500,910);
   move(q('.kb-shine'),['translateX(-110%)','translateX(110%)'],1100,1240);
   anim(q('.kb-arrow'),[{opacity:0,transform:'translate(3em,3em)'},{opacity:1,transform:'none',offset:.35},{opacity:1,transform:'scale(.86)',offset:.5},{opacity:1,transform:'none',offset:.62},{opacity:0,transform:'translate(1.4em,2em)'}],1250,2075,'ease-in-out');
   const current=token;
   timers.push(setTimeout(()=>{
    if(current!==token)return;
    button.textContent='✓ '+done;button.classList.add('kb-done');
    move(button,['scale(.87)','scale(1.08)','scale(1)'],390,0);
    for(let i=0;i<12;i++){
     const ray=document.createElement('i');ray.className='kb-spark';q('.kb-unit').append(ray);
     const r='rotate('+(i*30)+'deg) ';
     anim(ray,[{opacity:1,transform:r+'translateY(-1em)'},{opacity:0,transform:r+'translateY(-4.3em) scale(.3)'}],540);
    }
   },2700));
   anim(q('.kb-unit'),[{transform:'none',opacity:1},{transform:'translateY(-.3em) scale(1.02)',opacity:1,offset:.25},{transform:'translateY(1em) scale(.86)',opacity:0}],530,6180,'ease-in');
   timers.push(setTimeout(stop,6800));
  }
  return {show,stop};
 }
 window.KBSocial={platforms,ids,player};
})();