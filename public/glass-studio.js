// Presentation-only navigation. All actions still use the original dashboard controls.
(()=>{
 const sidebar=document.getElementById('studioSidebar'),nav=sidebar.querySelector('.sidebar-nav');
 const rail=document.getElementById('studioRailToggle'),more=document.getElementById('studioMobileMore');
 const backdrop=document.getElementById('studioDrawerBackdrop'),search=document.getElementById('studioNavSearch');
 const mobile=document.getElementById('studioMobileNav'),workspace=document.querySelector('.workspace');
 const compact=window.matchMedia('(max-width: 1000px)'),phone=window.matchMedia('(max-width: 600px)');
 const tabs=[...nav.querySelectorAll('.tab')],items=[...tabs,...nav.querySelectorAll('.nav-link-showcase')];
 const shortcuts=[...mobile.querySelectorAll('[data-mobile-tab]')];
 const labels={rewards:'Rewards',community:'Community Sounds',overlay:'OBS Browser Source',context:'Stream Context',engagement:'Kick Alerts',social:'Social Overlays',bot:'Kick Bot',fun:'Stream Fun',guide:'Hosting Guide'};
 let opener=null;
 const allowed=tab=>!tab?.hidden&&!tab?.classList.contains('hidden')&&tab?.style.display!=='none';
 function sync(){
  const active=tabs.find(t=>t.classList.contains('active'));
  if(active)document.getElementById('studioBreadcrumb').textContent=labels[active.dataset.tab]||active.textContent.trim();
  for(const btn of shortcuts){
   const tab=tabs.find(t=>t.dataset.tab===btn.dataset.mobileTab);
   btn.hidden=!tab||!allowed(tab);
   const selected=tab===active;btn.classList.toggle('active',selected);
   if(selected)btn.setAttribute('aria-current','page');else btn.removeAttribute('aria-current');
  }
  // Mobile: four shortcuts plus More; show community if restricted tabs are unavailable.
  const context=shortcuts.find(b=>b.dataset.mobileTab==='context'),alerts=shortcuts.find(b=>b.dataset.mobileTab==='engagement'),sounds=shortcuts.find(b=>b.dataset.mobileTab==='community');
  if(!context.hidden&&!alerts.hidden)sounds.hidden=true;
  more.classList.toggle('active',!!active&&!shortcuts.some(b=>!b.hidden&&b.dataset.mobileTab===active.dataset.tab));
  for(const t of tabs)t.setAttribute('aria-selected',String(t===active));
 }
 function filter(){const q=search.value.trim().toLowerCase();for(const el of items)el.classList.toggle('studio-filtered',!!q&&!el.textContent.toLowerCase().includes(q));}
 function setOpen(open,trigger,focus=true){
  open=!!open&&compact.matches;const wasOpen=document.body.classList.contains('studio-drawer-open');
  document.body.classList.toggle('studio-drawer-open',open);backdrop.hidden=!open;
  rail.setAttribute('aria-expanded',String(open));more.setAttribute('aria-expanded',String(open));
  rail.setAttribute('aria-label',open?'Close studio menu':'Expand studio menu');
  workspace.inert=open;
  if(open){opener=trigger||opener;if(!wasOpen&&focus)search.focus()}
  else{search.value='';filter();if(wasOpen&&focus&&opener?.isConnected)opener.focus();opener=null}
 }
 for(const t of items){const label=t.querySelector('span:last-child')?.textContent.trim()||t.textContent.trim();t.title=label;t.setAttribute('aria-label',label);if(t.matches('.tab')){t.setAttribute('role','tab');t.setAttribute('aria-controls','tab-'+t.dataset.tab)}t.addEventListener('click',()=>{const wasOpen=compact.matches&&document.body.classList.contains('studio-drawer-open');if(wasOpen)setOpen(false,null,false);sync();if((phone.matches||wasOpen)&&t.matches('.tab')){const heading=document.getElementById('pageHeading');heading.focus({preventScroll:true});heading.scrollIntoView({block:'start',behavior:'instant'})}})}
 shortcuts.forEach(b=>b.addEventListener('click',()=>{const tab=tabs.find(t=>t.dataset.tab===b.dataset.mobileTab);if(tab&&allowed(tab)){setOpen(false,null,false);tab.click()}}));
 rail.onclick=()=>setOpen(!document.body.classList.contains('studio-drawer-open'),rail);
 more.onclick=()=>setOpen(!document.body.classList.contains('studio-drawer-open'),more);
 backdrop.onclick=()=>setOpen(false);search.oninput=filter;
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&document.body.classList.contains('studio-drawer-open')){e.preventDefault();setOpen(false)}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!document.querySelector('dialog[open]')){e.preventDefault();if(compact.matches)setOpen(true,phone.matches?more:rail);search.focus()}
 });
 compact.addEventListener('change',()=>setOpen(false,null,false));
 phone.addEventListener('change',()=>setOpen(false,null,false));
 // Only react to existing permission and selected-state changes; no timers or network calls.
 const observer=new MutationObserver(sync);
 for(const t of tabs)observer.observe(t,{attributes:true,attributeFilter:['style','class','hidden']});
 sync();
})();
