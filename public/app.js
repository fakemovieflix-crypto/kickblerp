const state = {
  me: null,
  rewards: [],
  sounds: [],
  previewAudio: null,
  previewSoundOn: false,
  rewardView: 'grid',
  kickBusy: false,
  pendingVisualFile: null,
};

const $ = (id) => document.getElementById(id);
const delegatedStudio = !!document.body?.classList?.contains('delegated-studio');
const delegateTabs = new Set(['rewards','markers','context']);
const studioApiUrl = url => delegatedStudio && url.startsWith('/api/') && !url.startsWith('/api/delegate/') ? '/api/delegate'+url.slice(4) : url;

async function api(url, options = {}) {
  const res = await fetch(studioApiUrl(url), {
    headers: options.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.authRequired) {
    window.location.href = delegatedStudio ? '/mod' : '/login';
    throw new Error(data.error || 'Login required');
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function showNotice(msg, isError = false) {
  const el = $('bannerNotice');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.classList.remove('hidden');
  clearTimeout(showNotice._t);
  showNotice._t = setTimeout(() => el.classList.add('hidden'), 6000);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function connectEffects(ctx, source, level, bassDb) {
  const gain = ctx.createGain();
  const bass = ctx.createBiquadFilter();
  bass.type = 'lowshelf';
  bass.frequency.value = 160;
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -3;
  compressor.knee.value = 3;
  compressor.ratio.value = 18;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.14;
  source.connect(bass);
  bass.connect(gain);
  gain.connect(compressor);
  compressor.connect(ctx.destination);
  function update(volume, db) {
    gain.gain.value = Math.max(0, Math.min(4.5, volume));
    bass.gain.value = Math.max(0, Math.min(18, db || 0));
  }
  update(level,bassDb);
  return {update, disconnect() { for (const node of [source,bass,gain,compressor]) node.disconnect(); }};
}
function pitchRate(st) { return 2 ** (Math.max(-12, Math.min(12, Number(st)||0))/12); }
let previewCtx, previewGraph, trimGraph;
function stopPreview(){
  previewId++;
  if(state.previewAudio) state.previewAudio.pause();
  state.previewAudio = null;
  previewGraph?.disconnect();
  previewGraph = null;
}
function setRate(audio, rate) {
  audio.preservesPitch=false;
  audio.defaultPlaybackRate=rate;
  audio.playbackRate=rate;
}
let previewId=0;
async function previewAudioUrl(audioUrl, volume = 1, bass = 0, pitch = 0) {
  if (!audioUrl) return showNotice('No audio file available for this reward.',true);
  stopPreview();
  stopTrimPreview();
  const id=previewId;
  try {
    previewCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if(previewCtx.state!=='running') await previewCtx.resume();
    if(id!==previewId)return;
    const url=new URL(audioUrl,window.location.href);
    if(url.origin===window.location.origin){
      const response=await fetch(url.href,{cache:'force-cache'});
      if(!response.ok)throw Error('Audio file unavailable');
      const buffer=await previewCtx.decodeAudioData(await response.arrayBuffer());
      if(id!==previewId)return;
      const src=previewCtx.createBufferSource();
      src.buffer=buffer;
      if($('rewardModal')?.open){
        const fx=readEffects();
        volume=fx.fx_volume;bass=fx.bass_db;pitch=fx.pitch_st;
      }
      src.playbackRate.value=pitchRate(pitch);
      previewGraph=connectEffects(previewCtx,src,volume,bass);
      state.previewAudio={pause:()=>src.stop(), set playbackRate(rate){src.playbackRate.value=rate;}};
      src.onended=()=>{if(id===previewId)stopPreview()};
      src.start();
    }else{
      const audio=new Audio();
      state.previewAudio=audio;
      if(volume>1 || bass || $('rewardModal')?.open){
        audio.crossOrigin='anonymous';
        previewGraph=connectEffects(previewCtx,previewCtx.createMediaElementSource(audio),volume,bass);
      }else audio.volume=Math.min(1,Math.max(0,volume));
      audio.src=url.href;
      setRate(audio,pitchRate(pitch));
      audio.onended=()=>{if(id===previewId)stopPreview()};
      await audio.play();
    }
  }catch{
    if(id!==previewId)return;
    stopPreview();
    showNotice('Unable to preview this audio. For external links, try uploading the file directly.',true);
  }
}
function updateEffects(){
  const level=+$('rwVolume').value, bass=+$('rwBass').value, pitch=+$('rwPitch').value;
  $('rwVolLabel').textContent=Math.round(level*100)+'%';
  $('rwBassLabel').textContent='+'+bass+' dB';
  $('rwPitchLabel').textContent=(pitch>0?'+':'')+pitch+' st';
  if (!$('rewardModal').open) return;
  $('rwVolume').dataset.touched='1';
  $('fxStatus').textContent='Unsaved · '+effectSummary(readEffects());
  previewGraph?.update(level,bass);
  trimGraph?.update(level,bass);
  if(state.previewAudio)setRate(state.previewAudio,pitchRate(pitch));
  if(trimState.sourceNode)trimState.sourceNode.playbackRate.value=pitchRate(pitch);
}
function setEffects(volume=1,bass=0,pitch=0){
  $('rwVolume').value=volume;
  $('rwBass').value=bass;
  $('rwPitch').value=pitch;
  updateEffects();
}
for(const id of ['rwVolume','rwBass','rwPitch']) $(id).addEventListener('input',updateEffects);
$('resetEffects').onclick=()=>setEffects();
$('rewardModal').addEventListener('close',stopPreview);
function readEffects(){
  return {fx_volume:Number($('rwVolume').value),bass_db:Number($('rwBass').value),pitch_st:Number($('rwPitch').value)};
}
function effectSummary(r){
  return Math.round((r.fx_volume ?? r.sound_volume ?? 1)*100)+'% · +'+Number(r.bass_db||0)+' dB · '+Number(r.pitch_st||0)+' st';
}
function confirmSavedEffects(saved,expected){
  if(!saved || Object.keys(expected).some(k=>saved[k]==null || Number(saved[k])!==expected[k])){
    throw new Error('Could not verify the saved effects. Your sliders are still available. Try Save effects again.');
  }
  const index=state.rewards.findIndex(r=>r.id===saved.id);
  if(index===-1) state.rewards.push(saved);
  else state.rewards[index]=saved;
  renderRewards();
  if(!delegatedStudio)renderCommunity();
}
async function saveOnlyEffects(){
  const id=$('rwId').value;
  if(!id || $('btnRewardSubmit').disabled)return;
  if(trimState.file || $('rwImportAudioUrl').value.trim() || $('rwSoundId').value!==(state.rewards.find(r=>r.id===id)?.sound_id||'')){
    $('fxStatus').textContent='Use Save Reward to save a different audio file with these effects.';
    return;
  }
  const effects=readEffects();
  $('saveEffects').disabled=$('btnRewardSubmit').disabled=true;
  $('fxStatus').textContent='Saving…';
  try{
    const {reward}=await api('/api/rewards/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(effects)});
    confirmSavedEffects(reward,effects);
    if($('rwId').value===id) $('fxStatus').textContent='Saved · '+effectSummary(reward);
  }catch(err){$('fxStatus').textContent=err.message;}
  finally{$('saveEffects').disabled=$('btnRewardSubmit').disabled=false;}
}
$('saveEffects').onclick=saveOnlyEffects;
function previewReward(r){
  return previewAudioUrl(r?.sound_audio_url,r?.fx_volume ?? r?.sound_volume ?? 1,r?.bass_db ?? 0,r?.pitch_st ?? 0);
}


const TAB_META = {
  markers:{title:'Content Studio',sub:'Capture GTA RP highlights, track scenes and prepare your next video.'},
  fun:{title:'Stream Fun',sub:'Control timed stream effects and cinematic moments.'},
  context:{title:"Stream context",sub:"Persistent animated custom messages on your existing OBS browser source."},
  engagement:{title:'Kick alerts',sub:'Custom animations for new follows and subscriptions.'},
  bot:{title:'Bot',sub:'Manage recurring Kick chat messages for your channel.'},
  social:{title:'Social overlays',sub:'Show your Kick, YouTube, Discord and Instagram profiles on stream.'},
  community: {title:'Community Sounds',sub:'Preview shared uploads, add one to a reward or manage your own sounds.'},
  rewards: {
    title: 'Kick Channel Point Rewards',
    sub: 'Upload, trim, drag & drop sounds, MP4 clips & GIFs directly into Channel Point Rewards, Mystery Boxes, Combos, and Chat Commands.',
  },
  overlay: {
    title: 'OBS Browser Source & Alert Style',
    sub: 'Download your local OBS file (no ngrok warning), manage the live alert queue, and customize Combo & Alert styles.',
  },
  guide: {
    title: 'Kick & Hosting Guide',
    sub: 'Step-by-step Moderator PC + Streamer Friend PC setup and backup instructions.',
  },
};

function privateUrlField(id, label) {
  const input = $(id + 'UrlInput');
  const eye = $(id + 'UrlEye');
  let url = '';
  let timer;
  function hide() {
    clearTimeout(timer);
    input.value = '';
    eye.setAttribute('aria-pressed', 'false');
    eye.title = 'Show ' + label + ' URL for 10 seconds';
    eye.setAttribute('aria-label', eye.title);
  }
  hide();
  eye.addEventListener('click', () => {
    if (input.value || !url) return hide();
    input.value = url;
    input.scrollLeft = 0;
    eye.setAttribute('aria-pressed', 'true');
    eye.title = 'Hide ' + label + ' URL';
    eye.setAttribute('aria-label', eye.title);
    timer = setTimeout(hide, 10000);
  });
  return {
    hide,
    update(value) {
      if (url !== value) hide();
      url = value || '';
      eye.disabled = !url;
    },
    async copy() {
      if (!url) return showNotice('URL unavailable', true);
      try {
        await navigator.clipboard.writeText(url);
        showNotice('Copied ' + label + ' URL!');
      } catch {
        showNotice('Clipboard unavailable. Use the eye to reveal and copy manually.', true);
      }
    }
  };
}
const obsLink = privateUrlField('overlay', 'OBS browser source');
const boardLink = privateUrlField('board', 'viewer soundboard');
function hideStudioUrls() {
  obsLink.hide();
  boardLink.hide();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) hideStudioUrls(); });
window.addEventListener('pagehide', hideStudioUrls);
window.addEventListener('pageshow', hideStudioUrls);
window.addEventListener('blur', hideStudioUrls);

// Tabs
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    if(delegatedStudio&&!delegateTabs.has(btn.dataset.tab))return;
    hideStudioUrls();
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    stopPreview();
    if (btn.dataset.tab==='community') loadSounds().catch(err=>showNotice(err.message,true));
    $(`tab-${btn.dataset.tab}`).classList.add('active');
    const meta = TAB_META[btn.dataset.tab];
    if (meta) {
      $('pageHeading').textContent = meta.title;
      $('pageSub').textContent = meta.sub;
    }
  });
});

// Modal close buttons
document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => $(btn.dataset.close).close());
});

function updateConnectionLogo(isConnected, detail = null) {
  const src = isConnected ? '/logo.svg' : '/logo-red.svg';
  const img = $('brandLogoImg');
  const wrap = $('brandLogoWrap');
  const fav = $('appFavicon');
  if (img && img.getAttribute('src') !== src) img.src = src;
  if (fav && fav.getAttribute('href') !== src) fav.href = src;
  if (wrap) {
    wrap.classList.toggle('connected', Boolean(isConnected));
    if (isConnected) {
      wrap.title = 'Kick & OBS Overlay Connected (Active)';
    } else if (detail) {
      const missing = [];
      if (!detail.kick) missing.push('Kick disconnected');
      if (!detail.obs) missing.push('OBS Overlay not connected');
      wrap.title = missing.length ? `Angry mode: ${missing.join(' · ')}` : 'Disconnected';
    } else {
      wrap.title = 'Disconnected';
    }
  }
  const sysDot = $('sysMainDot');
  const sysEng = $('sysEngineVal');
  if (sysDot) sysDot.classList.toggle('ok', Boolean(isConnected));
  if (sysEng) {
    sysEng.textContent = state.me ? 'Online' : 'Offline';
    sysEng.className = state.me ? 'sys-ok' : 'sys-bad';
  }
}

function obsVersionLabel(version) {
  if(version?.status==='current')return 'Up to date';
  if(version?.status==='pending')return 'Update pending';
  return 'OBS disconnected';
}
function obsVersionDetail(v) {
  if(!v?.connected)return 'No live OBS source connected.';
  const parts=[v.current+' / '+v.connected+' up to date'];
  if(v.outdated)parts.push(v.outdated+' older build');
  if(v.unknown)parts.push(v.unknown+' version not reported');
  return parts.join(' · ');
}
function renderObsVersion(data) {
  const v=data.streamer?.obs_version;
  const value=$('obsVersionValue');
  const status=v?.status==='current'?'current':v?.status==='pending'?'pending':'disconnected';
  if(value){
    value.className='obs-version-badge '+status;
    value.textContent=obsVersionLabel(v);
    $('obsVersionDetails').textContent=obsVersionDetail(v)+(v?.latest?' · Latest '+v.latest.slice(0,8):'')+
      (v?.unknown?' — Older sources may need one OBS restart.':'');
  }
  const panel=$('obsPairedVersionPanel'), rows=$('obsPairedVersionRows');
  if(!panel||!rows)return;
  const paired=data.isOwner&&Array.isArray(data.pairedObs)?data.pairedObs:[];
  panel.classList.toggle('hidden',!paired.length);
  rows.replaceChildren();
  for(const row of paired){
    const item=document.createElement('div');item.className='obs-version-row';
    const name=document.createElement('div');name.className='obs-version-channel';
    name.textContent='PC '+row.slot+' · '+row.username;
    const count=document.createElement('span');count.className='obs-version-count';count.textContent=obsVersionDetail(row.version);name.append(count);
    const badge=document.createElement('strong');
    badge.className='obs-version-badge '+(row.version?.status==='current'?'current':row.version?.status==='pending'?'pending':'disconnected');
    badge.textContent=obsVersionLabel(row.version);item.append(name,badge);rows.append(item);
  }
}

async function loadBootstrap() {
  let data;
  try {
    data = await api('/api/me');
  } catch (err) {
    updateConnectionLogo(false);
    throw err;
  }
  if(delegatedStudio){
    if(!data.delegated)throw Error('Moderator login required.');
    state.me=data;
    const st=data.streamer;
    $('delegateIdentity').hidden=false;
    $('delegateChannelName').textContent=st.username;
    $('delegateDisplayName').textContent=data.user.displayName;
    renderClaimStatus(st);
    window.contextChannel?.();
    window.markersChannel?.();
    return;
  }
  if (state.me?.user?.id !== data.user?.id || state.me?.streamer?.id !== data.streamer?.id) $('clipResult').textContent='';
  const slot = data.clipSlot;
  $('clipPanel').style.display = slot ? '' : 'none';
  const link = $('clipDownload');
  link.removeAttribute('href');
  if (slot) {
    link.href = '/downloads/KickBlerp-Setup.exe';
    $('clipPair').textContent = 'Pair PC '+slot;
  }
  state.me = data;
  window.teamChannel?.();
  window.socialChannel?.();
  window.botChannel?.();
  window.funChannel?.();
  window.engagementChannel?.();
  window.hijackChannel?.();
  window.contextChannel?.();
  window.markersChannel?.();
  const st = data.streamer;

  const isOwner = Boolean(data.isOwner);
  const guideNavBtn = document.querySelector('.tab[data-tab="guide"]');
  const guidePanel = $('tab-guide');
  if (guideNavBtn) guideNavBtn.classList.toggle('hidden', !isOwner);
  if (!isOwner && guidePanel && guidePanel.classList.contains('active')) {
    document.querySelector('.tab[data-tab="rewards"]')?.click();
  }
  if ($('btnKickSettings')) $('btnKickSettings').classList.toggle('hidden', !isOwner || data.kickConfig?.envLocked);

  const user = data.user;
  if ($('signedUserInfo') && $('guestAccountCta')) {
    if (user) {
      $('signedUserInfo').classList.remove('hidden');
      $('guestAccountCta').classList.add('hidden');
      $('signedUserName').textContent = user.displayName || 'Creator';
      $('signedUserEmail').textContent = user.email || '';
    } else {
      $('signedUserInfo').classList.add('hidden');
      $('guestAccountCta').classList.remove('hidden');
    }
  }

  const kickConnected = Boolean(st.kick_connected);
  const obsConnected = Number(st.overlay_clients || 0) > 0;
  updateConnectionLogo(kickConnected && obsConnected, { kick: kickConnected, obs: obsConnected });

  // Header & Sidebar status
  const pill = $('obsStatusPill');
  const version=st.obs_version;
  pill.classList.toggle('online', version?.status==='current');
  pill.classList.toggle('pending', version?.status==='pending');
  pill.classList.toggle('offline', !obsConnected);
  $('obsStatusText').textContent = 'OBS: '+obsVersionLabel(version);
  renderObsVersion(data);

  const sysObs = $('sysObsVal');
  const sysKick = $('sysKickVal');
  if (sysObs) {
    sysObs.textContent = version?.status==='current'?'Up to date':version?.status==='pending'?'Update pending':'Disconnected';
    sysObs.className = version?.status==='current'?'sys-ok':version?.status==='pending'?'sys-warn':'sys-bad';
  }
  if (sysKick) {
    sysKick.textContent = st.kick_connected ? 'Connected' : 'Disconnected';
    sysKick.className = st.kick_connected ? 'sys-ok' : 'sys-bad';
  }
  const avatar = $('accountAvatar');
  if (avatar) {
    const clean = String(st.username || 'KB').replace(/[^a-zA-Z0-9]/g, '');
    avatar.textContent = (clean.slice(0, 2) || 'KB').toUpperCase();
  }

  renderKickIntegration(data);

  const channels = data.channels || [];
  const switcher = $('channelSwitcher');
  const fallbackName = $('accountFallbackName');
  if (channels.length >= 1) {
    switcher.classList.remove('hidden');
    if (fallbackName) fallbackName.classList.add('hidden');
    switcher.innerHTML = channels
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.username)}</option>`)
      .join('');
    switcher.value = st.id;
  } else {
    switcher.classList.add('hidden');
    if (fallbackName) {
      fallbackName.classList.remove('hidden');
      fallbackName.textContent = st.username || 'Local Studio';
    }
  }

  // Overlay & Board URLs
  obsLink.update(st.overlay_url);
  boardLink.update(st.board_url);
  const desiredPreviewSrc = `/overlay/${st.overlay_key}?preview=1${state.previewSoundOn ? '&sound=1' : ''}`;
  if ($('overlayPreviewFrame').getAttribute('src') !== desiredPreviewSrc) {
    $('overlayPreviewFrame').src = desiredPreviewSrc;
  }

  renderClaimStatus(st);
  renderClaimMessageSettings(st);
  renderHour(st.happy_hour);
  // Settings form
  $('setMasterVolume').value = st.master_volume;
  $('masterVolLabel').textContent = `${Math.round(st.master_volume * 100)}%`;
  $('setAlertStyle').value = st.alert_style || 'neon-card';
  if ($('setDefaultOverlayPos')) $('setDefaultOverlayPos').value = st.default_overlay_position || 'top-center';
  window.rewardSizeChannel?.();
  $('setQueueMode').value = st.queue_mode || 'queue';
  $('setGlobalCooldown').value = st.global_cooldown_sec ?? 0;
  $('setViewerCooldown').value = st.reward_viewer_cooldown_sec ?? 15;
  $('setRewardQueueLimit').value = st.reward_queue_limit ?? 0;
  $('setComboEnabled').checked = st.combo_enabled !== false;
  $('setComboWindow').value = st.combo_window_sec ?? 20;
  $('setAutoAccept').checked = Boolean(st.auto_accept_redemptions);
  $('setChatCommands').checked = Boolean(st.chat_commands_enabled);
  $('btnQueuePause').textContent = st.queue_paused ? 'Resume Queue' : 'Pause Queue';

  // Guide URLs
  $('guideRedirectUri').textContent = data.kickConfig.redirectUri;
  $('guideWebhookUri').textContent = st.webhook_url;
  $('kcPublicBase').value = data.kickConfig.publicBaseUrl;
  $('kcRedirectUri').value = data.kickConfig.redirectUri;
}

function isOwnedCustomSound(sound) {
  if (delegatedStudio || !sound || sound.is_builtin) return false;
  const myId = state.me?.streamer?.id;
  const myChannelIds = new Set((state.me?.channels || []).map((c) => c.id));
  return sound.streamer_id === myId || myChannelIds.has(sound.streamer_id) || !state.me?.user;
}

function syncSelectedRewardSoundUi() {
  const soundId = $('rwSoundId')?.value || '';
  const selected = state.sounds.find((s) => s.id === soundId);
  const delBtn = $('btnRwDeleteSound');
  if (delBtn) delBtn.classList.toggle('hidden', !isOwnedCustomSound(selected));
  if (selected && !trimState.file) {
    if ($('rwSoundCategory') && selected.category) {
      $('rwSoundCategory').value = selected.category;
    }
  }
}

async function loadSounds() {
  const data = await api('/api/sounds?scope=all');
  state.sounds = data.sounds || [];
  let pending=$('cleanupNotice');
  if(!pending){
    pending=document.createElement('p');
    pending.id='cleanupNotice';
    pending.setAttribute('role','status');
    $('communityStatus').before(pending);
  }
  pending.hidden=!data.pendingCleanup;
  pending.textContent=data.pendingCleanup+' cloud file(s) awaiting deletion verification. KickBlerp retries automatically. Reopen this tab to refresh.';
  populateSoundSelect();
  if(!delegatedStudio)renderCommunity();
  if (!$('rewardModal').open) syncSelectedRewardSoundUi();
}

function populateSoundSelect() {
  const sel = $('rwSoundId');
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = `<option value="">-- No sound (TTS or visual only) --</option>` +
    state.sounds.map((s) => {
      const dur = Math.max(1, Math.round((s.duration_ms || 1000) / 1000));
      const tag = s.is_builtin ? 'Built-in' : (isOwnedCustomSound(s) ? 'My Upload' : 'Community');
      return `<option value="${escapeHtml(s.id)}">${escapeHtml(s.title)} [${escapeHtml(s.category)} · ${dur}s · ${tag}]</option>`;
    }).join('');
  if (prev && state.sounds.some((s) => s.id === prev)) sel.value = prev;
}

async function loadRewards() {
  const data = await api('/api/rewards',{cache:'no-store'});
  state.rewards = data.rewards || [];
  renderRewards();
  if(!delegatedStudio)renderCommunity();
}

function renderRewards() {
  const grid = $('rewardsGrid');
  const q = ($('rewardSearch')?.value || '').trim().toLowerCase();
  const filter = $('rewardFilter')?.value || 'all';

  let list = state.rewards || [];
  const mediaCount=list.filter(r=>r.image_url||r.sound_image_url).length;
  const soundCount=list.filter(r=>r.sound_id||r.is_mystery).length;
  for(const [id,value] of [['studioTotalRewards',list.length],['studioSoundRewards',soundCount],['studioMediaRewards',mediaCount]])if($(id))$(id).textContent=Number(value).toLocaleString();
  if (q) {
    list = list.filter((r) =>
      String(r.title || '').toLowerCase().includes(q) ||
      String(r.sound_title || '').toLowerCase().includes(q) ||
      String(r.chat_command || '').toLowerCase().includes(q)
    );
  }
  if (filter === 'enabled') list = list.filter((r) => r.is_enabled);
  if (filter === 'mystery') list = list.filter((r) => r.is_mystery);
  if (filter === 'synced') list = list.filter((r) => Boolean(r.kick_reward_id));

  grid.classList.toggle('list-mode', state.rewardView === 'list');
  const footer = $('rewardsFooter');
  if (footer) {
    footer.textContent = `Showing ${list.length} of ${state.rewards.length} reward${state.rewards.length === 1 ? '' : 's'}`;
  }

  if (!list.length) {
    grid.innerHTML = `<div class="panel-card">No matching rewards found. Click <strong>+ New Sound Reward</strong> to create one!</div>`;
    return;
  }
  grid.innerHTML = list.map((r) => {
    const claimPaused = claimReport?.id === state.me?.streamer?.id &&
      claimReport?.pausedIds?.includes(String(r.kick_reward_id));
    const color = /^#[0-9a-f]{6}$/i.test(r.background_color||'') ? r.background_color : '#9866e8';
    const mediaUrl = r.image_url || r.sound_image_url || '';
    const isVideo = /\.(mp4|webm)(?:$|\?)/i.test(mediaUrl);
    const kind = r.is_mystery ? 'MYSTERY' : isVideo ? 'VIDEO' : mediaUrl ? 'MEDIA' : 'SOUND';
    const bars = [12,21,34,19,42,28,48,36,22,44,55,38,20,31,48,56,31,43,21,37,46,26,14,30,20,11];
    return `
    <div class="card reward-card" style="--reward-color:${escapeHtml(color)}">
      <div class="reward-art ${mediaUrl?'reward-art-media':''}">
        <span class="reward-kind">${kind}</span>
        ${mediaUrl
          ? (isVideo
            ? `<video src="${escapeHtml(mediaUrl)}" muted loop playsinline preload="metadata"></video>`
            : `<img src="${escapeHtml(mediaUrl)}" alt="" loading="lazy" />`)
          : (r.is_mystery ? '<span class="reward-art-mystery" aria-hidden="true">◇</span>' : '<span class="reward-wave" aria-hidden="true">'+bars.map(h=>'<i style="--h:'+h+'px"></i>').join('')+'</span>')}
      </div>
      <div class="card-top">
        <div class="reward-head-left">
          <div style="min-width:0;">
            <h4 class="card-title">${escapeHtml(r.title)}</h4>
            <div class="card-sub">${r.is_mystery ? `🎲 Mystery Box (${escapeHtml(r.mystery_category || 'All')})` : (r.sound_title ? `🔊 ${escapeHtml(r.sound_title)}` : (isVideo ? '🎬 MP4 Video Alert' : (mediaUrl ? '🖼️ Visual Alert' : '🔇 No audio linked')))}</div>
          </div>
        </div>
        <span class="cost-pill">${state.me?.streamer?.happy_hour?.phase === 'active' && state.me.streamer.happy_hour.ids.includes(String(r.kick_reward_id)) ? '1 pt · Happy Hour' : Number(r.cost).toLocaleString() + ' pts'}</span>
      </div>
      <div class="meta-row">
        <span class="tag ${r.is_enabled && !claimPaused ? 'synced' : ''}">${claimPaused ? 'Claims paused on Kick' : r.is_enabled ? '● Enabled' : 'Disabled'}</span>
        ${r.sound_id ? '<span class="tag">'+effectSummary(r)+'</span>' : ''}
        ${r.overlay_position === 'fullscreen'
          ? '<span class="tag synced">👻 Full Screen</span>'
          : (r.overlay_position && r.overlay_position !== 'inherit' ? `<span class="tag">Pos: ${escapeHtml(r.overlay_position)}</span>` : '')}
        ${isVideo ? '<span class="tag">🎬 MP4 Video</span>' : ''}
        ${r.is_mystery ? '<span class="tag">🎲 Roulette</span>' : ''}
        ${r.chat_command ? `<span class="tag">${escapeHtml(r.chat_command)}</span>` : ''}
        ${r.kick_reward_id ? '<span class="tag synced">Synced to Kick</span>' : '<span class="tag">Local / Ready</span>'}
      </div>
      <div class="card-actions reward-actions-grid">
        <button class="btn btn-kick btn-sm" data-test-reward="${escapeHtml(r.id)}">▶ Test OBS</button>
        <button class="btn btn-ghost btn-sm" data-play-reward="${escapeHtml(r.id)}">▶ Preview</button>
        <button class="btn btn-ghost btn-sm btn-icon" data-edit-reward="${escapeHtml(r.id)}" title="Edit Reward">✏️</button>
        <button class="btn btn-ghost btn-sm" data-toggle-reward="${escapeHtml(r.id)}">${r.is_enabled ? 'Disable' : 'Enable'}</button>
        <button class="btn btn-danger btn-sm" data-del-reward="${escapeHtml(r.id)}">Delete</button>
      </div>
    </div>
  `;
  }).join('');

  grid.querySelectorAll('[data-test-reward]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const r = state.rewards.find((x) => x.id === btn.dataset.testReward);
      const res = await api('/api/alerts/test', {
        method: 'POST',
        body: JSON.stringify({
          rewardId: r.id,
        }),
      });
      showNotice(`Fired "${r.title}" to OBS (${res.overlayClients} overlay connected).`);
    });
  });

  grid.querySelectorAll('[data-play-reward]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const r = state.rewards.find((x) => x.id === btn.dataset.playReward);
      previewReward(r);
    });
  });

  grid.querySelectorAll('[data-edit-reward]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const r = state.rewards.find((x) => x.id === btn.dataset.editReward);
      if (r) openRewardModal(r);
    });
  });

  grid.querySelectorAll('[data-toggle-reward]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const r = state.rewards.find((x) => x.id === btn.dataset.toggleReward);
      await api(`/api/rewards/${encodeURIComponent(r.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_enabled: !r.is_enabled }),
      });
      loadRewards();
    });
  });

  grid.querySelectorAll('[data-del-reward]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if(delegatedStudio&&!confirm('Delete this reward from the channel?'))return;
      await api(`/api/rewards/${encodeURIComponent(btn.dataset.delReward)}`, { method: 'DELETE' });
      showNotice('Reward deleted.');
      loadRewards();
    });
  });
}

function syncMysteryToggleUi() {
  const isM = $('rwIsMystery').checked;
  $('rwSoundRow').classList.toggle('hidden', isM);
  $('rwMysteryRow').classList.toggle('hidden', !isM);
}

let rwGifObjectUrl = '';
function syncFullscreenMediaUi() {
  const hasMedia = Boolean($('rwImageUrl')?.value.trim() || state.pendingVisualFile || $('rwImageFile')?.files?.[0]);
  const pos = $('rwOverlayPos')?.value || 'inherit';
  if ($('rwFullscreenRow')) {
    $('rwFullscreenRow').classList.toggle('hidden', !(hasMedia || pos === 'fullscreen'));
  }
  if ($('rwFullscreenMedia')) {
    $('rwFullscreenMedia').checked = pos === 'fullscreen';
  }
  syncGifPreviewBar();
}

function syncGifPreviewBar() {
  const bar = $('rwGifPreviewBar');
  const img = $('rwGifPreviewImg');
  const vid = $('rwGifPreviewVideo');
  const lbl = $('rwGifPreviewUrl');
  if (!bar || !img || !lbl) return;
  const typedUrl = ($('rwImageUrl')?.value || '').trim();
  const pickedFile = state.pendingVisualFile || $('rwImageFile')?.files?.[0];
  if (rwGifObjectUrl) {
    try { URL.revokeObjectURL(rwGifObjectUrl); } catch {}
    rwGifObjectUrl = '';
  }
  const srcUrl = pickedFile ? (rwGifObjectUrl = URL.createObjectURL(pickedFile)) : typedUrl;
  if (!srcUrl) {
    img.removeAttribute('src');
    img.classList.add('hidden');
    if (vid) {
      vid.pause();
      vid.removeAttribute('src');
      vid.classList.add('hidden');
    }
    lbl.textContent = '';
    bar.classList.add('hidden');
    return;
  }
  const isVid = pickedFile
    ? (pickedFile.type.startsWith('video/') || /\.(mp4|webm)$/i.test(pickedFile.name || ''))
    : /\.(mp4|webm)(?:$|\?)/i.test(typedUrl);
  if (isVid && vid) {
    img.removeAttribute('src');
    img.classList.add('hidden');
    vid.src = srcUrl;
    vid.classList.remove('hidden');
  } else {
    if (vid) {
      vid.pause();
      vid.removeAttribute('src');
      vid.classList.add('hidden');
    }
    img.src = srcUrl;
    img.classList.remove('hidden');
  }
  lbl.textContent = pickedFile ? `📁 ${pickedFile.name} (${formatBytes(pickedFile.size)})` : typedUrl;
  bar.classList.remove('hidden');
}

function getChannelSavedGifs() {
  const seen = new Set();
  const list = [];
  for (const r of state.rewards || []) {
    const u = String(r?.image_url || '').trim();
    if (!u || seen.has(u)) continue;
    seen.add(u);
    list.push({ id: r.id, title: r.title || 'Saved GIF', previewUrl: u, gifUrl: u });
  }
  return list;
}

function renderGifGrid(items) {
  const grid = $('rwGifGrid');
  if (!grid) return;
  grid.innerHTML = '';
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gif-tile';
    btn.title = item.title || 'Select GIF';
    const img = document.createElement('img');
    img.src = item.previewUrl;
    img.alt = item.title || 'GIF';
    img.loading = 'lazy';
    btn.appendChild(img);
    btn.addEventListener('click', () => {
      if ($('rwImageFile')) $('rwImageFile').value = '';
      if ($('rwImageUrl')) $('rwImageUrl').value = item.gifUrl;
      syncFullscreenMediaUi();
      $('rwGifPickerBox')?.classList.add('hidden');
    });
    grid.appendChild(btn);
  }
}

async function runGifSearch() {
  if(delegatedStudio){renderGifGrid(getChannelSavedGifs().filter(g=>g.title.toLowerCase().includes(($('rwGifQuery').value||'').trim().toLowerCase())));$('rwGifStatus').textContent='Choose a saved GIF, paste a URL or upload a file.';return;}
  const status = $('rwGifStatus');
  const setupRow = $('rwGifSetupRow');
  const changeBtn = $('btnRwGifChangeKey');
  const q = ($('rwGifQuery')?.value || '').trim();
  if (status) status.textContent = q ? `Searching GIFs for "${q}"...` : 'Loading trending GIFs...';
  try {
    const res = await api(`/api/gifs/search?q=${encodeURIComponent(q)}&limit=18`);
    const saved = q ? [] : getChannelSavedGifs();
    const canConfig = Boolean(res.canConfigure ?? (res.isOwner && !res.envLocked));
    if (changeBtn) changeBtn.classList.toggle('hidden', !canConfig || !res.configured);
    if (!res.configured) {
      if (setupRow) setupRow.classList.toggle('hidden', !canConfig);
      const fallback = getChannelSavedGifs();
      renderGifGrid(fallback);
      if (status) {
        status.textContent = canConfig
          ? (fallback.length ? 'Showing your existing channel GIFs below. Save a free GIPHY/KLIPY API key above for live search.' : 'Paste a free GIPHY or KLIPY API key above to search GIFs (takes 30 sec, 0 MB server RAM).')
          : 'Live GIF search is not configured on this server yet — paste any GIF URL or upload a file instead.';
      }
      return;
    }
    if (setupRow) setupRow.classList.add('hidden');
    const seen = new Set();
    const combined = [...(res.items || []), ...saved].filter((it) => {
      if (!it?.gifUrl || seen.has(it.gifUrl)) return false;
      seen.add(it.gifUrl);
      return true;
    });
    renderGifGrid(combined);
    if (status) {
      status.textContent = combined.length
        ? `${res.provider === 'klipy' ? 'KLIPY' : 'GIPHY'} · Click a GIF to attach it (0 MB server RAM).`
        : 'No GIFs matched that search. Try another keyword.';
    }
  } catch (err) {
    if (status) status.textContent = err.message || 'GIF search failed.';
  }
}

async function saveGifApiKey() {
  const status = $('rwGifStatus');
  const provider = $('rwGifProvider')?.value || 'giphy';
  const apiKey = ($('rwGifApiKeyInput')?.value || '').trim();
  if (!apiKey) {
    if (status) status.textContent = 'Paste a GIPHY or KLIPY API key first.';
    return;
  }
  try {
    await api('/api/settings/gifs', {
      method: 'POST',
      body: JSON.stringify({ provider, apiKey }),
    });
    if ($('rwGifApiKeyInput')) $('rwGifApiKeyInput').value = '';
    showNotice(`Saved ${provider.toUpperCase()} API key!`);
    await runGifSearch();
  } catch (err) {
    if (status) status.textContent = err.message || 'Unable to save API key.';
  }
}

$('rwIsMystery').addEventListener('change', syncMysteryToggleUi);
$('rwImageUrl')?.addEventListener('input', () => {
  state.pendingVisualFile = null;
  if ($('rwImageFile')) $('rwImageFile').value = '';
  syncFullscreenMediaUi();
});
$('rwImageFile')?.addEventListener('change', () => {
  state.pendingVisualFile = $('rwImageFile')?.files?.[0] || null;
  syncFullscreenMediaUi();
});
$('btnRwClearGif')?.addEventListener('click', () => {
  state.pendingVisualFile = null;
  if ($('rwImageUrl')) $('rwImageUrl').value = '';
  if ($('rwImageFile')) $('rwImageFile').value = '';
  syncFullscreenMediaUi();
});
$('btnRwGifSearch')?.addEventListener('click', () => {
  const box = $('rwGifPickerBox');
  if (!box) return;
  const opening = box.classList.contains('hidden');
  box.classList.toggle('hidden', !opening);
  if (opening) {
    $('rwGifQuery')?.focus();
    runGifSearch();
  }
});
$('btnRwGifClose')?.addEventListener('click', () => $('rwGifPickerBox')?.classList.add('hidden'));
$('btnRwGifGo')?.addEventListener('click', runGifSearch);
$('rwGifQuery')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runGifSearch();
  }
});
$('btnRwGifSaveKey')?.addEventListener('click', saveGifApiKey);
$('btnRwGifChangeKey')?.addEventListener('click', () => {
  $('rwGifSetupRow')?.classList.toggle('hidden');
  $('rwGifApiKeyInput')?.focus();
});
$('rwGifApiKeyInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    saveGifApiKey();
  }
});
$('rwOverlayPos')?.addEventListener('change', syncFullscreenMediaUi);
$('rwFullscreenMedia')?.addEventListener('change', () => {
  if (!$('rwOverlayPos')) return;
  $('rwOverlayPos').value = $('rwFullscreenMedia').checked ? 'fullscreen' : 'inherit';
  syncFullscreenMediaUi();
});

function clearModalAudioSelection() {
  resetTrimBox();
  if ($('rwAudioFile')) $('rwAudioFile').value = '';
  if ($('rwSelectedFileBar')) $('rwSelectedFileBar').classList.add('hidden');
  if ($('rwSelectedFileName')) $('rwSelectedFileName').textContent = '';
  if ($('rwFilePrompt')) $('rwFilePrompt').classList.remove('hidden');
  if ($('rwUploadExtras')) $('rwUploadExtras').classList.add('hidden');
  syncSelectedRewardSoundUi();
}

async function selectModalAudioFile(file) {
  if (!file) return;
  showUploadError('');
  setProgressUi('uploadProgressBox', 'uploadProgressLabel', 'uploadProgressPct', 'uploadProgressFill', false);
  if ($('rwUrlRow')) $('rwUrlRow').classList.add('hidden');
  if ($('rwImportAudioUrl')) $('rwImportAudioUrl').value = '';
  if ($('rwSelectedFileBar')) $('rwSelectedFileBar').classList.remove('hidden');
  if ($('rwSelectedFileName')) $('rwSelectedFileName').textContent = `🎵 ${file.name} (${formatBytes(file.size)})`;
  if ($('rwFilePrompt')) $('rwFilePrompt').classList.add('hidden');
  if ($('rwUploadExtras')) $('rwUploadExtras').classList.remove('hidden');
  if ($('rwIsMystery') && $('rwIsMystery').checked) {
    $('rwIsMystery').checked = false;
    syncMysteryToggleUi();
  }
  await loadFileIntoTrimmer(file);
}

async function openRewardModal(reward = null, presetFile = null) {
  $('cloudDeleteReport')?.remove();
  stopPreview();
  populateSoundSelect();
  clearModalAudioSelection();
  showUploadError('');
  setProgressUi('uploadProgressBox', 'uploadProgressLabel', 'uploadProgressPct', 'uploadProgressFill', false);
  if ($('rwUrlRow')) $('rwUrlRow').classList.add('hidden');
  if ($('rwImportAudioUrl')) $('rwImportAudioUrl').value = '';
  if ($('rwSoundTags')) $('rwSoundTags').value = '';
  if ($('rwSoundPublic')) $('rwSoundPublic').checked = false;

  $('rewardModalTitle').textContent = reward ? 'Edit Sound Reward' : 'New Channel Point Sound Reward';
  $('rwId').value = reward?.id || '';
  $('rwTitle').value = reward?.title || (presetFile ? presetFile.name.replace(/\.[^/.]+$/, '').slice(0, 45) : '');
  $('rwCost').value = reward?.cost ?? 100;
  $('rwIsMystery').checked = Boolean(reward?.is_mystery);
  $('rwMysteryCat').value = reward?.mystery_category || 'All';
  $('rwSoundId').value = reward?.sound_id || '';
  syncMysteryToggleUi();

  const linkedSound = state.sounds.find((s) => s.id === (reward?.sound_id || ''));
  const initVol = Number(linkedSound?.volume ?? 1.0);
  if ($('rwSoundCategory')) $('rwSoundCategory').value = linkedSound?.category || 'Custom';
  syncSelectedRewardSoundUi();

  delete $('rwVolume').dataset.touched;
  setEffects(reward?.fx_volume ?? initVol,reward?.bass_db ?? 0,reward?.pitch_st ?? 0);
  $('saveEffects').classList.toggle('hidden',!reward?.id);
  $('fxStatus').textContent=reward?.id?'Saved · '+effectSummary(reward):'Use Save Reward to keep these settings.';
  $('rwDesc').value = reward?.description || '';
  $('rwColor').value = reward?.background_color || '#53FC18';
  $('rwMaxDur').value = reward?.max_duration_sec ?? 15;
  $('rwCommand').value = reward?.chat_command || '';
  if ($('rwOverlayPos')) $('rwOverlayPos').value = reward?.overlay_position || 'inherit';
  state.pendingVisualFile = null;
  if ($('rwImageFile')) $('rwImageFile').value = '';
  $('rwImageUrl').value = reward?.image_url || reward?.sound_image_url || '';
  if ($('rwGifPickerBox')) $('rwGifPickerBox').classList.add('hidden');
  if ($('rwGifQuery')) $('rwGifQuery').value = '';
  syncFullscreenMediaUi();
  $('rwUserInput').checked = Boolean(reward?.is_user_input_required);
  $('rwSyncKick').checked = true;
  if ($('btnRewardSubmit')) {
    $('btnRewardSubmit').disabled = false;
    $('btnRewardSubmit').textContent = 'Save Reward';
  }
  $('rewardModal').showModal();
  if (presetFile) {
    if (isVisualMediaFile(presetFile)) {
      state.pendingVisualFile = presetFile;
      syncFullscreenMediaUi();
    } else {
      await selectModalAudioFile(presetFile);
    }
  }
}

$('btnNewReward').addEventListener('click', () => openRewardModal());
$('rewardModal').addEventListener('close', stopTrimPreview);

$('rewardForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  showUploadError('');
  const id = $('rwId').value;
  const isMystery = $('rwIsMystery').checked;
  const title = $('rwTitle').value.trim();
  const effects=readEffects();
  const submitBtn = $('btnRewardSubmit');
  let soundId = isMystery ? null : ($('rwSoundId').value || null);
  let uploadedImageUrl = '';

  stopTrimPreview();
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving...';
  }

  try {
    if (!isMystery) {
      const urlField = $('rwImportAudioUrl');
      const importUrl = urlField && !$('rwUrlRow').classList.contains('hidden') ? urlField.value.trim() : '';

      if (trimState.file) {
        const rawFile = trimState.file;
        trimState.uploading = true;
        if(trimState.audioBuffer)syncTrimTools();
        const fd = new FormData();
        const isTrimmed = trimIsEdited();
        let uploadSize = rawFile.size || 0;
        let durationMs = trimState.duration ? Math.round(trimState.duration * 1000) : 3000;
        if (isTrimmed) {
          const wavBlob = encodeTrimmedWav(trimState.audioBuffer, trimState.start, trimState.end, trimKeptRanges());
          uploadSize = wavBlob.size;
          const baseName = rawFile.name.replace(/\.[^/.]+$/, '') || 'trimmed';
          fd.append('audio', wavBlob, `${baseName}-trimmed.wav`);
          durationMs = Math.max(100, Math.round(trimKeptDuration() * 1000));
        } else {
          fd.append('audio', rawFile);
        }
        if (uploadSize > MAX_SOUND_UPLOAD_BYTES) {
          throw new Error(delegatedStudio?'Moderator uploads are limited to 8 MB. Trim a shorter clip.':'File is too large (over 50 MB). Please trim a shorter clip before uploading.');
        }
        const imageFile = state.pendingVisualFile || $('rwImageFile')?.files?.[0];
        if (imageFile && uploadSize + imageFile.size > MAX_SOUND_UPLOAD_BYTES) {
          throw new Error(delegatedStudio?'Audio and media must fit within 8 MB combined.':'The audio and media file exceed 50 MB combined. Choose a smaller clip or trim the audio.');
        }
        if (imageFile) fd.append('image', imageFile);
        fd.append('title', title || rawFile.name.replace(/\.[^/.]+$/, '') || 'Custom Sound');
        fd.append('category', $('rwSoundCategory')?.value || 'Custom');
        fd.append('tags', $('rwSoundTags')?.value.trim() || '');
        fd.append('volume', '1');
        fd.append('durationMs', String(durationMs));
        fd.append('isPublic', $('rwSoundPublic')?.checked ? 'true' : 'false');

        setProgressUi('uploadProgressBox', 'uploadProgressLabel', 'uploadProgressPct', 'uploadProgressFill', true, 0, 'Preparing sound upload...');
        const upRes = await uploadWithProgress('/api/sounds/upload', fd, ({ pct, loaded, total }) => {
          const label = pct >= 100
            ? 'Sound sent. Saving reward...'
            : total ? `Uploading sound (${formatBytes(loaded)} / ${formatBytes(total)})` : 'Uploading sound...';
          setProgressUi('uploadProgressBox', 'uploadProgressLabel', 'uploadProgressPct', 'uploadProgressFill', true, pct, label);
          if (submitBtn) submitBtn.textContent = pct >= 100 ? 'Saving Reward...' : `Uploading ${pct}%`;
        });
        soundId = upRes.sound.id;
        uploadedImageUrl = upRes.sound.image_url || '';
        state.sounds.unshift(upRes.sound);
        populateSoundSelect();
      } else if (importUrl) {
        const impRes = await api('/api/sounds/from-url', {
          method: 'POST',
          body: JSON.stringify({
            audioUrl: importUrl,
            title: title || 'Imported Sound',
            category: $('rwSoundCategory')?.value || 'Custom',
            volume: 1,
            imageUrl: $('rwImageUrl').value.trim(),
          }),
        });
        soundId = impRes.sound.id;
        state.sounds.unshift(impRes.sound);
        populateSoundSelect();
      }
    }

    const standaloneImageFile = !trimState.file ? (state.pendingVisualFile || $('rwImageFile')?.files?.[0]) : null;
    if (standaloneImageFile) {
      if (standaloneImageFile.size > (delegatedStudio?8:25) * 1024 * 1024) {
        throw new Error(delegatedStudio?'Moderator media uploads are limited to 8 MB.':'Media file exceeds 25 MB. Please choose a smaller GIF, image, or MP4.');
      }
      const imgFd = new FormData();
      imgFd.append('image', standaloneImageFile);
      const imgRes = await api('/api/media/upload-image', { method: 'POST', body: imgFd });
      uploadedImageUrl = imgRes.imageUrl || '';
    }

    const finalImageUrl = uploadedImageUrl || $('rwImageUrl').value.trim();
    const rawOverlayPos = $('rwOverlayPos')?.value || 'inherit';
    const payload = {
      title,
      cost: Number($('rwCost').value),
      is_mystery: isMystery,
      mystery_category: $('rwMysteryCat').value,
      sound_id: isMystery ? null : soundId,
      description: $('rwDesc').value.trim(),
      ...effects,
      background_color: $('rwColor').value,
      max_duration_sec: Number($('rwMaxDur').value),
      chat_command: $('rwCommand').value.trim(),
      overlay_position: (rawOverlayPos === 'fullscreen' && !finalImageUrl) ? 'inherit' : rawOverlayPos,
      image_url: finalImageUrl,
      is_user_input_required: $('rwUserInput').checked,
      syncToKick: $('rwSyncKick').checked,
    };

    const res = id
      ? await api(`/api/rewards/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) })
      : await api('/api/rewards', { method: 'POST', body: JSON.stringify(payload) });
    confirmSavedEffects(res.reward,effects);
    $('rewardModal').close();
    if (res.kickSyncWarning) {
      showNotice(`Reward saved! Kick sync note: ${res.kickSyncWarning}`, true);
    } else {
      showNotice('Reward & sound saved!');
    }
    await Promise.all([loadRewards(), loadSounds()]);
  } catch (err) {
    setProgressUi('uploadProgressBox', 'uploadProgressLabel', 'uploadProgressPct', 'uploadProgressFill', false);
    showUploadError(err.message);
  } finally {
    trimState.uploading = false;
    if(trimState.audioBuffer)syncTrimTools();
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Save Reward';
    }
  }
});

// Sound Upload, Audio Trimmer & Drag-Drop
const MAX_SOUND_UPLOAD_BYTES = (delegatedStudio ? 8 : 50) * 1024 * 1024;
const MAX_TRIM_DECODE_BYTES = 25 * 1024 * 1024;
const UPLOAD_STALL_MS = 90000;

const trimState = {
  file: null,
  audioBuffer: null,
  audioCtx: null,
  sourceNode: null,
  duration: 0,
  start: 0,
  end: 0,
  playheadRaf: null,
  playStartedAt: 0,
  decodingId: 0,
  uploading: false,
  zoom: 1, pan: 0, peaks: null,
  cursor:0, parts:[], selected:0, history:[], playbackId:0,
};

function stopTrimPreview() {
  const wasPlaying=!!trimState.sourceNode;
  trimState.playbackId++;
  trimGraph?.disconnect();
  trimGraph=null;
  if (trimState.sourceNode) {
    try { trimState.sourceNode.stop(); } catch {}
    trimState.sourceNode.disconnect();
    trimState.sourceNode = null;
  }
  if (trimState.playheadRaf) {
    cancelAnimationFrame(trimState.playheadRaf);
    trimState.playheadRaf = null;
  }
  $('btnTrimPreview').textContent = '▶ Preview edited audio';
  if(wasPlaying&&trimState.audioBuffer)syncTrimTools();
  drawTrimWaveform();
}

function resetTrimBox() {
  stopTrimPreview();
  trimState.decodingId += 1;
  trimState.uploading = false;
  trimState.file = null;
  trimState.audioBuffer = null;
  trimState.duration = 0;
  trimState.start = 0;
  trimState.end = 0;
  $('trimBox').classList.add('hidden');
  $('rewardModal').classList.remove('trim-expanded');
  trimState.zoom=1;trimState.pan=0;trimState.peaks=null;trimState.cursor=0;trimState.parts=[];trimState.selected=0;trimState.history=[];
  $('trimZoom').value=1;$('trimPan').value=0;$('trimPan').disabled=true;
}

function getTrimOutputFormat(clipDuration, audioBuffer) {
  const safeDur = Math.max(0.1, Number(clipDuration || 0.1));
  const targetMaxBytes = 46 * 1024 * 1024;
  const srcRate = Math.min(44100, audioBuffer?.sampleRate || 44100);
  const srcChannels = Math.min(2, audioBuffer?.numberOfChannels || 1);
  let sampleRate = safeDur > 30 ? Math.min(22050, srcRate) : srcRate;
  let numChannels = safeDur > 45 ? 1 : srcChannels;
  if (safeDur * sampleRate * numChannels * 2 > targetMaxBytes) {
    numChannels = 1;
  }
  while (sampleRate > 8000 && safeDur * sampleRate * numChannels * 2 > targetMaxBytes) {
    sampleRate = Math.max(8000, Math.floor(sampleRate / 2));
  }
  return { sampleRate, numChannels };
}

function probeAudioDurationSec(file) {
  return new Promise((resolve) => {
    if (!file || typeof Audio === 'undefined') return resolve(0);
    const url = URL.createObjectURL(file);
    const probe = new Audio();
    let done = false;
    const finish = (sec) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      probe.removeAttribute('src');
      probe.load();
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(sec) && sec > 0 ? sec : 0);
    };
    const timer = setTimeout(() => finish(0), 3000);
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => finish(probe.duration);
    probe.onerror = () => finish(0);
    probe.src = url;
  });
}

function trimViewport(){
  const duration=trimState.duration;
  const span=duration/Math.max(1,trimState.zoom);
  const from=(duration-span)*trimState.pan;
  return {from,span};
}
// All edits reference the original source. No audio copies are made by splitting.
function trimSections(state=trimState){
  const parts=state.parts?.length?state.parts:[{start:0,end:state.duration,removed:false}];
  return parts.map((p,index)=>({index,start:Math.max(state.start,p.start),end:Math.min(state.end,p.end),removed:!!p.removed})).filter(p=>p.end>p.start);
}
function trimKeptRanges(state=trimState){
  const ranges=[];
  for(const p of trimSections(state)){
    if(p.removed)continue;
    const last=ranges.at(-1);
    if(last&&last.end===p.start)last.end=p.end;
    else ranges.push({start:p.start,end:p.end});
  }
  return ranges;
}
function trimKeptDuration(state=trimState){return trimKeptRanges(state).reduce((sum,p)=>sum+p.end-p.start,0);}
function trimSelected(state=trimState){return trimSections(state).find(p=>p.index===state.selected&&!p.removed);}
function trimSetCursor(time,select=true){
  trimState.cursor=Math.max(0,Math.min(trimState.duration,Number(time)||0));
  if(select){
    const parts=trimSections();
    const part=parts.find(p=>trimState.cursor>=p.start&&trimState.cursor<p.end)||parts.find(p=>trimState.cursor===p.end);
    trimState.selected=part?.index??-1;
  }
}
function trimChangeParts(state,action){
  const p=trimSelected(state);
  if(!p)return false;
  const rate=state.audioBuffer?.sampleRate||44100;
  const t=Math.round(state.cursor*rate)/rate;
  const interior=t>p.start&&t<p.end;
  if(action!=='delete'&&(!interior||state.parts.length>=128))return false;
  const snapshot={parts:state.parts.map(p=>({...p})),selected:state.selected,cursor:state.cursor};
  if(action==='delete')state.parts[p.index].removed=true;
  else{
    const original=state.parts[p.index];
    state.parts.splice(p.index,1,{...original,end:t,removed:action==='left'},{...original,start:t,removed:action==='right'});
    state.selected=action==='right'?p.index:p.index+1;
  }
  if(trimKeptDuration(state)+1e-8<Math.min(.1,state.duration)){
    state.parts=snapshot.parts;state.selected=snapshot.selected;return false;
  }
  state.history.push(snapshot);if(state.history.length>30)state.history.shift();
  if(action==='delete'){
    const next=trimSections(state).find(p=>!p.removed&&p.index>snapshot.selected)||trimSections(state).filter(p=>!p.removed).at(-1);
    state.selected=next?.index??-1;if(next)state.cursor=next.start;
  }
  return true;
}
function trimUndoParts(state){
  const snapshot=state.history.pop();if(!snapshot)return false;
  Object.assign(state,snapshot);return true;
}
function syncTrimTools(){
  const part=trimSelected(),t=trimState.cursor,ready=!!trimState.audioBuffer&&!trimState.uploading&&!trimState.sourceNode;
  const inside=ready&&!!part&&t>part.start&&t<part.end&&trimState.parts.length<128;
  for(const id of ['trimLeft','trimSplit','trimRight'])$(id).disabled=!inside;
  $('trimDeletePart').disabled=!ready||!part||trimKeptDuration()-(part.end-part.start)+1e-8<Math.min(.1,trimState.duration);
  $('trimUndo').disabled=!ready||!trimState.history.length;
  $('trimCursor').disabled=!ready;$('trimCursor').max=trimState.duration;$('trimCursor').value=t.toFixed(3);
  $('trimParts').replaceChildren(...trimSections().map((p,i)=>{
    const btn=document.createElement('button');btn.type='button';btn.className='trim-part'+(p.removed?' removed':'')+(p.index===trimState.selected?' selected':'');
    btn.textContent=(p.removed?'Removed ':'Part ')+(i+1)+' · '+(p.end-p.start).toFixed(3)+'s';
    btn.setAttribute('aria-pressed',String(p.index===trimState.selected));btn.disabled=!ready||p.removed;
    btn.onclick=()=>{stopTrimPreview();trimState.selected=p.index;trimState.cursor=(p.start+p.end)/2;syncTrimTools();drawTrimWaveform()};return btn;
  }));
}
function drawTrimWaveform(playheadSec = null) {
  const canvas=$('trimCanvas'),ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
  ctx.clearRect(0,0,w,h);ctx.fillStyle='#080d15';ctx.fillRect(0,0,w,h);
  const buf=trimState.audioBuffer;
  if(!buf||!trimState.duration)return;
  const {from,span}=trimViewport(),to=from+span;
  const pos=t=>(t-from)/span*w;
  const sections=trimSections();
  for(const p of sections){
    const l=Math.max(0,pos(p.start)),r=Math.min(w,pos(p.end));if(r<=l)continue;
    ctx.fillStyle=p.removed?'#fa526228':p.index===trimState.selected?'#53fc1836':'#53fc1815';ctx.fillRect(l,0,r-l,h-25);
  }
  // Cache peak amplitudes for this viewport. Playback/dragging redraws only the
  // bounded pixel array, never rescans the decoded audio every animation frame.
  const key=from+':'+span+':'+w;
  if(trimState.peaks?.key!==key){
    const arrays=Array.from({length:Math.min(buf.numberOfChannels,2)},(_,i)=>buf.getChannelData(i));
    const peaks=new Float32Array(w);
    for(let x=0;x<w;x++){
      const l=Math.max(0,Math.floor((from+span*x/w)*buf.sampleRate));
      const r=Math.min(buf.length,Math.max(l+1,Math.ceil((from+span*(x+1)/w)*buf.sampleRate)));
      let peak=0;
      for(const arr of arrays)for(let i=l;i<r;i++)peak=Math.max(peak,Math.abs(arr[i]));
      peaks[x]=peak;
    }
    trimState.peaks={key,peaks};
  }
  const available=h-30;
  ctx.strokeStyle='#ffffff12';ctx.beginPath();ctx.moveTo(0,available/2);ctx.lineTo(w,available/2);ctx.stroke();
  let partIndex=0;
  for(let x=0;x<w;x++){
    const v=Math.max(2,Math.min(available-12,trimState.peaks.peaks[x]*(available-12)));
    const t=from+x/w*span;while(partIndex<sections.length&&t>=sections[partIndex].end)partIndex++;
    const p=sections[partIndex]&&t>=sections[partIndex].start?sections[partIndex]:null;
    ctx.fillStyle=p?.removed?'#a74755':p?'#53fc18':'#42546a';ctx.fillRect(x,(available-v)/2,1,v);
  }
  ctx.fillStyle='#111c2a';ctx.fillRect(0,h-25,w,25);ctx.font='12px sans-serif';ctx.textAlign='center';
  for(let i=0;i<=8;i++){const x=i*w/8,t=from+span*i/8;ctx.fillStyle='#75869a';ctx.fillRect(x,0,1,h-25);ctx.fillStyle='#c0ccda';ctx.textAlign=i===0?'left':i===8?'right':'center';ctx.fillText(t.toFixed(span<10?3:2)+'s',Math.max(2,Math.min(w-2,x)),h-7)}
  for(const [time,tag] of [[trimState.start,'IN'],[trimState.end,'OUT']]){
    if(time<from-1e-6||time>to+1e-6)continue;
    const x=Math.max(2,Math.min(w-3,pos(time)));ctx.fillStyle='#e6f7ed';ctx.fillRect(x-1,0,3,h-25);
    const bx=Math.min(w-38,Math.max(0,x-19));ctx.fillStyle='#53fc18';ctx.fillRect(bx,0,38,22);ctx.fillStyle='#101b0b';ctx.textAlign='center';ctx.fillText(tag,bx+19,15);
  }
  for(const p of sections.slice(1)){
    if(p.start>=from&&p.start<=to){ctx.fillStyle='#dbb0ff';ctx.fillRect(pos(p.start),22,2,h-47)}
  }
  const cursor=playheadSec??trimState.cursor;
  if(cursor>=from&&cursor<=to){ctx.fillStyle='#00d2ff';ctx.fillRect(Math.min(w-2,pos(cursor)),0,2,h-25)}

}
function trimIsEdited(){
  const b=trimState.audioBuffer;
  return !!b&&(Math.round(trimState.start*b.sampleRate)>0||Math.round(trimState.end*b.sampleRate)<b.length||trimSections().some(p=>p.removed));
}
function setTrimView(zoom,center){
  trimState.zoom=Math.max(1,Math.min(32,zoom));
  const span=trimState.duration/trimState.zoom,range=trimState.duration-span;
  trimState.pan=range>0?Math.max(0,Math.min(1,(center-span/2)/range)):0;
  $('trimZoom').value=trimState.zoom;$('trimZoomLabel').textContent=trimState.zoom+'×';$('trimPan').value=Math.round(trimState.pan*1000);$('trimPan').disabled=!range;
  drawTrimWaveform();
}

function syncTrimControls(skipNumSync = false) {
  const dur = Math.max(0, Number(trimState.duration || 0));
  const minGap = Math.min(0.1, dur);
  trimState.start = Math.max(0, Math.min(trimState.start, Math.max(0, dur - minGap)));
  trimState.end = Math.min(dur, Math.max(trimState.end, trimState.start + minGap));

  const maxStr = (Math.ceil(dur * 1000) / 1000).toFixed(3);
  $('trimStartRange').max = maxStr;
  $('trimEndRange').max = maxStr;
  $('trimStartNum').max = maxStr;
  $('trimEndNum').max = maxStr;

  $('trimStartRange').value = trimState.start.toFixed(3);
  $('trimEndRange').value = trimState.end.toFixed(3);
  if (!skipNumSync) {
    $('trimStartNum').value = trimState.start.toFixed(3);
    $('trimEndNum').value = trimState.end.toFixed(3);
  }

  const selected = trimKeptDuration();
  const isTrimmed = trimIsEdited();
  const { sampleRate: estSampleRate, numChannels: estChannels } = getTrimOutputFormat(selected, trimState.audioBuffer);
  const estKb = Math.round((selected * estSampleRate * estChannels * 2) / 1024);
  $('trimSummary').textContent = isTrimmed
    ? `Uploading ${selected.toFixed(3)}s of ${dur.toFixed(3)}s (~${formatBytes(estKb * 1024)} trimmed)`
    : `Full clip: ${dur.toFixed(3)}s`;

  if(!trimSelected())trimState.selected=trimSections().find(p=>!p.removed)?.index??-1;
  syncTrimTools();
  drawTrimWaveform();
}

async function loadFileIntoTrimmer(file) {
  resetTrimBox();
  trimState.file = file;
  if (!file) return;
  const reqId = trimState.decodingId;
  if ($('rwTitle') && !$('rwTitle').value) {
    $('rwTitle').value = file.name.replace(/\.[^/.]+$/, '').slice(0, 45);
  }
  try {
    const probedDur = await probeAudioDurationSec(file);
    if (trimState.file !== file || trimState.decodingId !== reqId) return;
    if (probedDur > 0) {
      trimState.duration = probedDur;
      trimState.start = 0;
      trimState.end = probedDur;
    }
    if (file.size > MAX_TRIM_DECODE_BYTES) return;

    // OfflineAudioContext decodes cleanly without touching OS/Bluetooth audio hardware
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const decodeCtx = OfflineCtx
      ? new OfflineCtx(1, 1, 44100)
      : (trimState.audioCtx || (trimState.audioCtx = new (window.AudioContext || window.webkitAudioContext)()));
    const arrBuf = await file.arrayBuffer();
    if (trimState.file !== file || trimState.decodingId !== reqId || trimState.uploading) return;
    const decoded = await Promise.race([
      decodeCtx.decodeAudioData(arrBuf),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Decode timeout')), 15000)),
    ]);
    if (trimState.file !== file || trimState.decodingId !== reqId || trimState.uploading) return;
    trimState.audioBuffer = decoded;
    trimState.duration = decoded.duration;
    trimState.start = 0;
    trimState.end = decoded.duration;
    trimState.parts=[{start:0,end:decoded.duration,removed:false}];trimState.cursor=0;trimState.selected=0;trimState.history=[];
    $('trimBox').classList.remove('hidden');
    $('rewardModal').classList.add('trim-expanded');
    $('trimExpand').textContent='Compact editor';
    $('trimFileLabel').textContent=file.name;
    setTrimView(1,decoded.duration/2);
    syncTrimControls();
    requestAnimationFrame(()=>{if($('rewardModal').open&&trimState.file===file)$('trimBox').scrollIntoView({block:'nearest'})});
  } catch {
    if (trimState.file !== file || trimState.decodingId !== reqId) return;
    // Fallback: hide trimmer and still allow instant direct file upload
    trimState.audioBuffer = null;
    $('trimBox').classList.add('hidden');
  }
}

function encodeTrimmedWav(audioBuffer, startSec, endSec, ranges=[{start:startSec,end:endSec}]) {
  const clipDuration = ranges.reduce((sum,p)=>sum+p.end-p.start,0);
  if(clipDuration<=0)throw Error('Keep at least one audio section.');
  const { sampleRate, numChannels } = getTrimOutputFormat(clipDuration, audioBuffer);
  const ratio = audioBuffer.sampleRate / sampleRate;
  const clips=ranges.map(p=>{
    const start=Math.max(0,Math.round(p.start*audioBuffer.sampleRate));
    const end=Math.min(audioBuffer.length,Math.round(p.end*audioBuffer.sampleRate));
    return {start,end,length:Math.max(0,Math.floor((end-start)/ratio))};
  }).filter(p=>p.length>0);
  const outLen=clips.reduce((sum,p)=>sum+p.length,0);
  if(!outLen)throw Error('Keep at least one audio sample.');
  const bytesPerSample = 2;
  const dataSize = outLen * numChannels * bytesPerSample;
  if (44 + dataSize > MAX_SOUND_UPLOAD_BYTES) {
    throw new Error(delegatedStudio?'The trimmed audio exceeds 8 MB. Select a shorter clip.':'The trimmed audio exceeds 50 MB. Select a shorter clip.');
  }
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const srcChannels = audioBuffer.numberOfChannels;
  const channelArrays = Array.from({ length: srcChannels }, (_, idx) => audioBuffer.getChannelData(idx));
  const downmixStereo = numChannels === 1 && srcChannels > 1;
  let offset = 44;
  for(const clip of clips){
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.01), Math.floor(clip.length / 4));
  for (let i = 0; i < clip.length; i++) {
    const srcIdx = Math.min(clip.end - 1, clip.start + Math.floor(i * ratio));
    let fade = 1;
    if (fadeSamples > 0) {
      if (i < fadeSamples) fade = i / fadeSamples;
      else if (i > clip.length - fadeSamples) fade = (clip.length - i) / fadeSamples;
    }
    if (downmixStereo) {
      let sum = 0;
      for (let c = 0; c < srcChannels; c++) sum += channelArrays[c][srcIdx];
      let s = (sum / srcChannels) * fade;
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      view.setInt16(offset, Math.round(s * 32767), true);
      offset += 2;
    } else {
      for (let ch = 0; ch < numChannels; ch++) {
        let s = channelArrays[ch][srcIdx] * fade;
        if (s > 1) s = 1;
        else if (s < -1) s = -1;
        view.setInt16(offset, Math.round(s * 32767), true);
        offset += 2;
      }
    }
  }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function uploadWithProgress(url, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', studioApiUrl(url), true);
    let idleTimer;
    let sending = true;
    function watchForStall() {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        reject(new Error(sending
          ? 'No upload progress for 90 seconds. Check your connection and try again.'
          : 'The server did not confirm the save. Check My Uploads before retrying.'));
        xhr.abort();
      }, UPLOAD_STALL_MS);
    }
    xhr.upload.onprogress = (e) => {
      watchForStall();
      const pct = e.lengthComputable ? Math.min(99, Math.floor((e.loaded / e.total) * 100)) : 0;
      onProgress({ pct, loaded: e.loaded, total: e.total });
    };
    xhr.upload.onload = () => {
      sending = false;
      watchForStall();
      onProgress({ pct: 100 });
    };
    xhr.onload = () => {
      let data = {};
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        data = {};
      }
      if (xhr.status === 401 && data.authRequired) {
        window.location.href = delegatedStudio ? '/mod' : '/login';
        return reject(new Error(data.error || 'Login required'));
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        return reject(new Error(data.error || `Upload failed (${xhr.status})`));
      }
      if (!data?.sound) return reject(new Error('The server did not confirm the save. Check My Uploads before retrying.'));
      resolve(data);
    };
    xhr.onerror = () => reject(new Error(sending
      ? 'The connection dropped while sending the file. Check your connection and try again.'
      : 'The connection dropped while saving. Check My Uploads before retrying.'));
    xhr.onabort = () => reject(new Error('Upload canceled.'));
    xhr.onloadend = () => clearTimeout(idleTimer);
    watchForStall();
    try {
      xhr.send(formData);
    } catch (error) {
      clearTimeout(idleTimer);
      reject(error);
    }
  });
}

function setProgressUi(boxId, labelId, pctId, fillId, visible, pct = 0, labelText = '') {
  const box = $(boxId);
  if (!box) return;
  box.classList.toggle('hidden', !visible);
  if (visible) {
    $(labelId).textContent = labelText;
    $(pctId).textContent = `${pct}%`;
    $(fillId).style.width = `${pct}%`;
  } else {
    $(fillId).style.width = '0%';
  }
}

function showUploadError(msg) {
  const errEl = $('uploadErrorBox');
  if (errEl) {
    if (msg) {
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    } else {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
  }
  if (msg) showNotice(msg, true);
}

function isVisualMediaFile(file) {
  return Boolean(file && (
    file.type.startsWith('image/') ||
    file.type.startsWith('video/') ||
    /\.(gif|png|jpg|jpeg|webp|svg|mp4|webm)$/i.test(file.name)
  ));
}

function isAudioUploadFile(file) {
  return Boolean(file && (
    file.type.startsWith('audio/') ||
    /\.(mp3|mpga|mpeg|wav|wave|ogg|oga|opus|webm|m4a|3gp|flac|aac)$/i.test(file.name)
  ));
}

function wireDropTarget(el, onFiles, allowVisual = false) {
  if (!el) return;
  ['dragenter', 'dragover'].forEach((ev) => el.addEventListener(ev, (e) => {
    e.preventDefault();
    el.classList.add('dragover');
  }));
  ['dragleave', 'drop'].forEach((ev) => el.addEventListener(ev, (e) => {
    e.preventDefault();
    el.classList.remove('dragover');
  }));
  el.addEventListener('drop', (e) => {
    e.stopPropagation();
    const files = Array.from(e.dataTransfer.files || []).filter((f) =>
      allowVisual ? (isVisualMediaFile(f) || isAudioUploadFile(f)) : isAudioUploadFile(f)
    );
    if (!files.length) {
      return showNotice(
        allowVisual ? 'Drop audio, MP4 video, or GIF/image files.' : 'Drop audio files (MP3, WAV, OGG, OPUS, M4A, WebM, FLAC).',
        true
      );
    }
    onFiles(files);
  });
}


$('rwSoundId')?.addEventListener('change', () => {
  if (trimState.file) clearModalAudioSelection();
  syncSelectedRewardSoundUi();
  if(!$('rwId').value && !$('rwVolume').dataset.touched){
    const sound=state.sounds.find(s=>s.id===$('rwSoundId').value);
    $('rwVolume').value=sound?.volume ?? 1;
  }
  updateEffects();
});

$('btnRwClearFile')?.addEventListener('click', (e) => {
  e.stopPropagation();
  clearModalAudioSelection();
});

$('rwSoundDropZone')?.addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  $('rwAudioFile')?.click();
});
$('rwSoundDropZone')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    $('rwAudioFile')?.click();
  }
});

$('rwAudioFile')?.addEventListener('change', () => {
  const file = $('rwAudioFile').files?.[0];
  if (file) selectModalAudioFile(file);
});

wireDropTarget($('rwSoundDropZone'), async (files) => {
  await selectModalAudioFile(files[0]);
});

$('btnRwToggleUrl')?.addEventListener('click', () => {
  const row = $('rwUrlRow');
  if (!row) return;
  const opening = row.classList.contains('hidden');
  row.classList.toggle('hidden', !opening);
  if (opening) {
    if (trimState.file) clearModalAudioSelection();
    $('rwImportAudioUrl')?.focus();
  } else if ($('rwImportAudioUrl')) {
    $('rwImportAudioUrl').value = '';
  }
});

$('btnRwPreviewSound')?.addEventListener('click', () => {
  if (trimState.audioBuffer) {
    $('btnTrimPreview')?.click();
    return;
  }
  const urlRowOpen = $('rwUrlRow') && !$('rwUrlRow').classList.contains('hidden');
  const importUrl = urlRowOpen ? $('rwImportAudioUrl')?.value.trim() : '';
  const vol = Number($('rwVolume')?.value ?? 1.0);
  if (importUrl) {
    previewAudioUrl(importUrl, vol, +$('rwBass').value, +$('rwPitch').value);
    return;
  }
  const s = state.sounds.find((x) => x.id === $('rwSoundId')?.value);
  previewAudioUrl(s?.audio_url,vol,+$('rwBass').value,+$('rwPitch').value);
});

$('btnRwDeleteSound')?.addEventListener('click', async () => {
  const soundId = $('rwSoundId')?.value;
  if (!soundId) return;
  const selected = state.sounds.find((s) => s.id === soundId);
  if (!selected || !isOwnedCustomSound(selected)) return;
  if (!window.confirm(`Delete custom sound "${selected.title}"? Rewards using it will keep working without audio until reassigned.`)) return;
  try {
    const result=await api(`/api/sounds/${encodeURIComponent(soundId)}`, { method: 'DELETE' });
    $('rwSoundId').value = '';
    const message = {pending:'Cloud deletion pending. Retrying automatically.',shared:'Shared files were kept.',verified:'Cloud deletion verified.'};
    let report=$('cloudDeleteReport');
    if(!report){
      report=document.createElement('p');
      report.id='cloudDeleteReport';
      report.setAttribute('role','status');
      $('rwSoundId').parentElement.after(report);
    }
    report.textContent='Removed "' + selected.title + '". ' + (message[result.cleanup] || '');
    showNotice('Removed "' + selected.title + '". ' + (message[result.cleanup] || ''),result.cleanup==='pending');
    await Promise.all([loadSounds(), loadRewards()]);
  } catch (err) {
    showUploadError(err.message);
  }
});

function applyTrimStart(val, skipNumSync=false){
  const raw=Number(val);if(!Number.isFinite(raw)||!trimState.duration||trimState.uploading)return;
  if(trimState.sourceNode)stopTrimPreview();
  const prev=trimState.start;trimState.start=Math.max(0,Math.min(raw,trimState.end-Math.min(.1,trimState.duration)));
  if(trimKeptDuration()+1e-8<Math.min(.1,trimState.duration))trimState.start=prev;
  syncTrimControls(skipNumSync);
}
function applyTrimEnd(val, skipNumSync=false){
  const raw=Number(val);if(!Number.isFinite(raw)||!trimState.duration||trimState.uploading)return;
  if(trimState.sourceNode)stopTrimPreview();
  const prev=trimState.end;trimState.end=Math.min(trimState.duration,Math.max(raw,trimState.start+Math.min(.1,trimState.duration)));
  if(trimKeptDuration()+1e-8<Math.min(.1,trimState.duration))trimState.end=prev;
  syncTrimControls(skipNumSync);
}
$('trimStartRange').oninput=()=>applyTrimStart($('trimStartRange').value);
$('trimEndRange').oninput=()=>applyTrimEnd($('trimEndRange').value);
for(const [id,fn] of [['trimStartNum',applyTrimStart],['trimEndNum',applyTrimEnd]]){
 $(id).onchange=()=>fn($(id).value===''?(id==='trimStartNum'?0:trimState.duration):$(id).value);
 $(id).onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$(id).blur()}};
}
const trimCanvas=$('trimCanvas');let trimHandle=null;
function trimPointerTime(e){const r=trimCanvas.getBoundingClientRect(),{from,span}=trimViewport();return from+Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*span}
function trimDrag(e){
  if(!trimHandle||trimState.uploading)return;
  const time=Math.round(trimPointerTime(e)*1000)/1000;
  if(trimHandle==='cursor'){trimSetCursor(time);syncTrimTools();drawTrimWaveform()}
  else (trimHandle==='start'?applyTrimStart:applyTrimEnd)(time);
}
trimCanvas.onpointerdown=e=>{
  if(!trimState.audioBuffer||trimState.uploading)return;
  stopTrimPreview();const t=trimPointerTime(e),r=trimCanvas.getBoundingClientRect(),{span}=trimViewport();
  const near=span*12/Math.max(1,r.width);
  trimHandle=Math.min(Math.abs(t-trimState.start),Math.abs(t-trimState.end))<=near
    ?(Math.abs(t-trimState.start)<=Math.abs(t-trimState.end)?'start':'end'):'cursor';
  trimCanvas.setPointerCapture(e.pointerId);trimDrag(e);
};
trimCanvas.onpointermove=trimDrag;
trimCanvas.onpointerup=trimCanvas.onpointercancel=()=>{trimHandle=null};
$('trimCursor').onchange=()=>{if(trimState.uploading)return;stopTrimPreview();trimSetCursor($('trimCursor').value);syncTrimTools();drawTrimWaveform()};
for(const [id,action] of [['trimLeft','left'],['trimSplit','split'],['trimRight','right'],['trimDeletePart','delete']]){
  $(id).onclick=()=>{if(trimState.uploading)return;stopTrimPreview();if(trimChangeParts(trimState,action))syncTrimControls();else syncTrimTools()};
}
$('trimUndo').onclick=()=>{if(trimState.uploading)return;stopTrimPreview();if(trimUndoParts(trimState))syncTrimControls()};
$('trimZoom').oninput=()=>{const {from,span}=trimViewport();setTrimView(+$('trimZoom').value,from+span/2)};
$('trimPan').oninput=()=>{trimState.pan=+$('trimPan').value/1000;drawTrimWaveform()};
$('trimZoomSelection').onclick=()=>{const p=trimSelected()||trimState;setTrimView(Math.max(1,Math.min(32,Math.floor(trimState.duration/Math.max(.1,(p.end-p.start)*1.3)))),(p.start+p.end)/2)};
$('trimExpand').onclick=()=>{const full=$('rewardModal').classList.toggle('trim-expanded');$('trimExpand').textContent=full?'Compact editor':'Full-screen editor'};
$('btnTrimReset').onclick=()=>{if(!trimState.duration||trimState.uploading)return;stopTrimPreview();trimState.start=0;trimState.end=trimState.duration;trimState.parts=[{start:0,end:trimState.duration,removed:false}];trimState.selected=0;trimState.cursor=0;trimState.history=[];setTrimView(1,trimState.duration/2);syncTrimControls()};

$('btnTrimPreview').addEventListener('click', async () => {
  if (!trimState.audioBuffer||trimState.uploading) return;
  if (trimState.sourceNode) {stopTrimPreview();return}
  const id=++trimState.playbackId,buffer=trimState.audioBuffer,ranges=trimKeptRanges();
  if(!ranges.length)return;
  try{
    if (!trimState.audioCtx) trimState.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const ctx=trimState.audioCtx;
    if(ctx.state==='suspended')await ctx.resume();
    if(id!==trimState.playbackId||trimState.audioBuffer!==buffer)return;
    stopPreview();
    $('btnTrimPreview').textContent='■ Stop Preview';
    let index=0;
    function playNext(){
      if(id!==trimState.playbackId)return;
      const part=ranges[index++];
      if(!part){stopTrimPreview();return}
      const src=ctx.createBufferSource();
      src.buffer=buffer;src.playbackRate.value=pitchRate($('rwPitch').value);
      trimGraph?.disconnect();trimGraph=connectEffects(ctx,src,+$('rwVolume').value,+$('rwBass').value);
      trimState.sourceNode=src;
      trimSetCursor(part.start);syncTrimTools();
      let cursor=part.start,last=ctx.currentTime;
      src.onended=()=>{
        if(id!==trimState.playbackId||trimState.sourceNode!==src)return;
        if(trimState.playheadRaf)cancelAnimationFrame(trimState.playheadRaf);
        trimState.playheadRaf=null;trimSetCursor(part.end);src.disconnect();playNext();
      };
      src.start(0,part.start,part.end-part.start);
      const tick=()=>{
        if(id!==trimState.playbackId||trimState.sourceNode!==src)return;
        const now=ctx.currentTime;cursor=Math.min(part.end,cursor+(now-last)*src.playbackRate.value);last=now;
        trimSetCursor(cursor);$('trimCursor').value=cursor.toFixed(3);
        drawTrimWaveform(cursor);trimState.playheadRaf=requestAnimationFrame(tick);
      };
      trimState.playheadRaf=requestAnimationFrame(tick);
    }
    playNext();
  }catch{if(id===trimState.playbackId){stopTrimPreview();showNotice('Unable to preview the edited audio.',true)}}
});

async function handleRewardDropFiles(files) {
  if (!files || !files.length) return;
  if (files.length === 1) {
    await openRewardModal(null, files[0]);
    return;
  }
  let created = 0;
  try {
    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      const baseTitle = (file.name.replace(/\.[^/.]+$/, '') || `Alert ${idx + 1}`).slice(0, 45);
      if (isVisualMediaFile(file)) {
        if (file.size > (delegatedStudio?8:25) * 1024 * 1024) throw new Error(`${file.name} exceeds ${delegatedStudio?8:25} MB.`);
        const imgFd = new FormData();
        imgFd.append('image', file);
        const imgRes = await api('/api/media/upload-image', { method: 'POST', body: imgFd });
        await api('/api/rewards', {
          method: 'POST',
          body: JSON.stringify({
            title: baseTitle,
            cost: 100,
            sound_id: null,
            image_url: imgRes.imageUrl || '',
            syncToKick: true,
          }),
        });
        created += 1;
        continue;
      }
      if (file.size > MAX_SOUND_UPLOAD_BYTES) throw new Error(`${file.name} exceeds ${delegatedStudio?8:50} MB. Drop it alone to trim it first.`);
      const probedDur = await probeAudioDurationSec(file);
      const fd = new FormData();
      fd.append('audio', file);
      fd.append('title', baseTitle);
      fd.append('category', 'Custom');
      fd.append('durationMs', String(probedDur > 0 ? Math.round(probedDur * 1000) : 3000));
      const upRes = await uploadWithProgress('/api/sounds/upload', fd, ({ pct }) => {
        const overall = Math.round(((idx + pct / 100) / files.length) * 100);
        setProgressUi(
          'dropProgressBox',
          'dropProgressLabel',
          'dropProgressPct',
          'dropProgressFill',
          true,
          overall,
          `${pct === 100 ? 'Creating reward' : 'Uploading'} ${idx + 1}/${files.length}: ${file.name}`
        );
      });
      await api('/api/rewards', {
        method: 'POST',
        body: JSON.stringify({
          title: baseTitle,
          cost: 100,
          sound_id: upRes.sound.id,
          syncToKick: true,
        }),
      });
      created += 1;
    }
    showNotice(`Created ${created} sound reward(s)!`);
    await Promise.all([loadRewards(), loadSounds()]);
  } catch (err) {
    showNotice(err.message, true);
    if (created > 0) await Promise.all([loadRewards(), loadSounds()]);
  } finally {
    setProgressUi('dropProgressBox', 'dropProgressLabel', 'dropProgressPct', 'dropProgressFill', false);
  }
}

const dz = $('dropZone');
dz?.addEventListener('click', () => $('quickDropFileInput')?.click());
dz?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    $('quickDropFileInput')?.click();
  }
});
$('quickDropFileInput')?.addEventListener('change', async () => {
  const files = Array.from($('quickDropFileInput').files || []).filter((f) => isVisualMediaFile(f) || isAudioUploadFile(f));
  $('quickDropFileInput').value = '';
  if (files.length) await handleRewardDropFiles(files);
});
wireDropTarget(dz, handleRewardDropFiles, true);

// Filters

$('rewardSearch')?.addEventListener('input', renderRewards);
$('rewardFilter')?.addEventListener('change', renderRewards);
$('btnViewGrid')?.addEventListener('click', () => {
  state.rewardView = 'grid';
  $('btnViewGrid').classList.add('active');
  $('btnViewList').classList.remove('active');
  renderRewards();
});
$('btnViewList')?.addEventListener('click', () => {
  state.rewardView = 'list';
  $('btnViewList').classList.add('active');
  $('btnViewGrid').classList.remove('active');
  renderRewards();
});

// Overlay Settings & Controls
$('setMasterVolume').addEventListener('input', () => {
  $('masterVolLabel').textContent = `${Math.round($('setMasterVolume').value * 100)}%`;
});

// Keep the editor's unsaved text intact across the existing bootstrap refreshes.
let claimEditor = null;
function renderClaimMessageSettings(st) {
  if (!st) return;
  if (claimEditor?.id !== st.id) {
    claimEditor = {id:st.id,saving:false,dirty:false};
    $('claimPauseMessage').value = st.claim_messages?.pause || '';
    $('claimResumeMessage').value = st.claim_messages?.resume || '';
    $('claimMessagesStatus').textContent = '';
  }
  for (const id of ['claimPauseMessage','claimResumeMessage','claimMessagesSave'])
    $(id).disabled = claimEditor.saving;
}
for (const id of ['claimPauseMessage','claimResumeMessage']) $(id).addEventListener('input',()=>{
  if (!claimEditor) return;
  claimEditor.dirty = true;
  $('claimMessagesStatus').textContent = 'Unsaved changes · save before pausing or resuming.';
});
$('quickClaimMessages').onclick = () => {
  document.querySelector('.tab[data-tab="overlay"]')?.click();
  $('claimMessageEditor').scrollIntoView({block:'center',behavior:'smooth'});
  $('claimPauseMessage').focus({preventScroll:true});
};
$('claimMessagesSave').onclick = async () => {
  const editor = claimEditor, st = state.me?.streamer;
  if (!editor || editor.saving || editor.id !== st?.id) return;
  editor.saving = true;
  renderClaimMessageSettings(st);
  $('claimMessagesStatus').textContent = 'Saving…';
  try {
    const saved = await api('/api/streamer/claim-messages',{method:'POST',body:JSON.stringify({
      streamerId:editor.id,messages:{pause:$('claimPauseMessage').value,resume:$('claimResumeMessage').value}
    })});
    if (claimEditor !== editor || state.me?.streamer?.id !== saved.id) return;
    $('claimPauseMessage').value = saved.messages.pause;
    $('claimResumeMessage').value = saved.messages.resume;
    state.me.streamer.claim_messages = saved.messages;
    editor.dirty = false;
    $('claimMessagesStatus').textContent = 'Saved · no chat message sent.';
  } catch (error) {
    if (claimEditor === editor) $('claimMessagesStatus').textContent = error.message;
  } finally {
    editor.saving = false;
    if (claimEditor === editor) renderClaimMessageSettings(state.me.streamer);
  }
};

let claimReport = null, checkingClaims = false, claimReceipt = null;
async function checkKickClaims() {
  if (checkingClaims || claimPending) return;
  const st = state.me.streamer;
  if (!st.kick_connected) return;
  checkingClaims = true;
  $('checkKickClaims').disabled = true;
  $('checkKickClaims').textContent = 'Checking Kick…';
  try {
    const data = await api('/api/streamer/claim-status',{cache:'no-store'});
    if (data.id === state.me.streamer.id) claimReport = data;
  } catch (error) {
    claimReport = {id:st.id, detail:error.message};
  } finally {
    checkingClaims = false;
    $('checkKickClaims').textContent = 'Check Kick status';
    renderClaimStatus(state.me.streamer);
    renderRewards();
  }
}
$('checkKickClaims').onclick = checkKickClaims;
let claimPending = '';
function renderClaimStatus(st) {
  if (claimReport?.id !== st.id) claimReport = null;
  const phase = claimPending || st.claim_status || 'open';
  const legacy = phase === 'paused' && st.legacy_pause;
  const retry = phase === 'partial' || (phase === 'paused' && claimReport?.retry);
  for (const id of ['claimRetry','quickClaimRetry']) {
    $(id).textContent = legacy ? 'Hide paused rewards' : 'Retry Pause';
    $(id).classList.toggle('hidden', !retry && !legacy);
  }
  $('claimReport').textContent = claimReport?.detail || '';
  $('claimReport').classList.toggle('hidden', !claimReport?.detail);
  const working = phase === 'pausing' || phase === 'resuming';
  const closed = phase !== 'open';
  const label = $('claimStatus');
  label.textContent = ({
    paused: 'Reward claiming is paused.',
    open: 'Reward claiming is on.',
    partial: 'Some rewards may still be claimable. Retry the pause or resume.',
    pausing: 'Pausing rewards on Kick…',
    resuming: 'Resuming rewards on Kick…'
  })[phase];
  label.style.color = closed ? '#ffc466' : '#53fc18';
  const button = $('claimToggle');
  button.disabled = working || checkingClaims || !st.kick_connected;
  $('checkKickClaims').disabled = button.disabled;
  button.className = closed ? 'btn btn-kick' : 'btn btn-ghost';
  button.textContent = working ? 'Updating Kick…' : closed ? 'Resume reward claiming' : 'Pause reward claiming';

  $('claimRetry').disabled = button.disabled;
  const quick = $('quickClaim');
  quick.className = button.className;
  quick.disabled = button.disabled;
  quick.textContent = working ? (phase === 'pausing' ? 'Pausing…' : 'Resuming…')
    : closed ? 'Resume Rewards' : 'Pause Rewards';
  const info = $('quickClaimInfo');
  info.textContent = !st.kick_connected ? 'Connect Kick to manage rewards.'
    : legacy ? 'Paused rewards may still appear on Kick.'
    : retry ? 'Some rewards may still be visible.'
    : phase === 'paused' ? 'Reward claiming is paused.' : '';
  info.classList.toggle('hidden', !info.textContent);

  $('quickClaimRetry').disabled = button.disabled;
  const permission = claimReport?.chatWrite ?? st.chat_write;
  const needsChat = st.kick_connected && !permission;
  $('chatPermission').textContent = claimReport?.chatWrite === true ? 'Kick confirmed chat permission.'
    : claimReport?.chatWrite === false ? 'Kick has not granted chat:write.'
    : needsChat ? 'Chat access unconfirmed. Check Kick status.' : '';
  $('chatPermission').classList.toggle('hidden', !$('chatPermission').textContent);
  $('quickBotConnect').classList.toggle('hidden', !needsChat);
  $('quickBotConnect').disabled = working || checkingClaims || state.kickBusy || !state.me.kickAppConfigured;
  if (claimReceipt?.id !== st.id) claimReceipt = null;
  $('chatReceipt').textContent = claimReceipt?.text || '';
  $('chatReceipt').classList.toggle('hidden', !claimReceipt);
  $('claimChatNote').textContent = permission && st.kick_connected
    ? 'The bot sends your saved custom messages in Kick chat.'
    : 'Authorize the bot to send your custom announcements in Kick chat.';
  $('claimChatAuth').classList.toggle('hidden', !st.kick_user_id || (permission && st.kick_connected));
  $('claimChatAuth').disabled = working || state.kickBusy || !state.me.kickAppConfigured;
  $('claimNote').textContent = !st.kick_connected ? 'Connect Kick to manage claims.' :
    closed ? 'Resume claiming before editing or syncing rewards. Previously paused rewards stay paused.' : '';
}
async function updateClaims(paused) {
  if (claimPending || checkingClaims) return;
  claimReport = claimReceipt = null;
  const st = state.me.streamer;
  claimPending = paused ? 'pausing' : 'resuming';
  renderClaimStatus(st);
  try {
    const result = await api('/api/streamer/claim-pause', {method:'POST',
      body: JSON.stringify({streamerId:st.id, paused})});
    if (result.id !== state.me.streamer.id) return;
    state.me.streamer.claim_status = result.status;
    state.me.streamer.legacy_pause = result.legacy_pause;
    const action = result.status === 'paused' ? 'Reward claiming paused.' : 'Reward claiming resumed.';
    const receipt = result.warning || (result.announcement === 'sent' ? 'Kick confirmed your custom message was sent.' :
      result.announcement === 'skipped' ? 'No custom message configured. No chat message sent.' : 'No announcement sent.');
    claimReceipt = {id:st.id, text:receipt};
    showNotice(result.warning || (action+' '+receipt), !!result.warning);
  } catch (error) {
    showNotice(error.message, true);
    await loadBootstrap().catch(() => {});
  } finally {
    claimPending = '';
    renderClaimStatus(state.me.streamer);
    if (!claimReport && st.id === state.me.streamer.id) await checkKickClaims();
    else renderRewards();
  }
}
$('quickClaim').onclick = $('claimToggle').onclick = () => updateClaims(state.me.streamer.claim_status === 'open');
$('quickClaimRetry').onclick = $('claimRetry').onclick = () => updateClaims(true);
let botTestChannel;
$('testChatBot').onclick = async () => {
  const s = state.me.streamer;
  if (botTestChannel || !s.kick_connected) return;
  if (!window.confirm('Send “KickBlerp bot test” publicly in ' + s.username + '’s Kick chat?')) return;
  botTestChannel = s.id;
  const label = $('botTestStatus');
  $('testChatBot').disabled = true;
  label.textContent = 'Contacting Kick…';
  try {
    const r = await api('/api/streamer/bot-test',{method:'POST',body:JSON.stringify({streamerId:s.id,confirm:true})});
    label.textContent = s.username + ' · ' + (r.sent ? 'Kick confirmed bot delivery.' :
      'Bot delivery failed ' + (r.status ? '(HTTP ' + r.status + ') ' : '') + r.detail);
  } catch (error) { label.textContent = error.message; }
  finally { botTestChannel = null; $('testChatBot').disabled = false; }
};
$('quickBotConnect').onclick = $('claimChatAuth').onclick = () => $('btnLinkKick').click();

let hourTimer, hourPending = false, hourChecking = false;
function renderHour(hour) {
  if (hourTimer) clearInterval(hourTimer);
  hourTimer = null;
  const label = $('hourStatus'), button = $('hourToggle');
  function draw() {
    const remaining = Math.max(0, Math.ceil(((hour?.until || 0) - Date.now()) / 1000));
    const active = hour?.phase === 'active';
    const waiting = hour && !active && hour.phase !== 'retry';
    label.textContent = !hour ? 'Off' : active && remaining
      ? 'On · ' + hour.ids.length + ' alerts · ' + Math.floor(remaining/60) + ':' + String(remaining%60).padStart(2,'0') + ' left'
      : hour.phase === 'retry' ? 'Restoration pending · Check your Kick connection'
      : hour.phase === 'starting' ? 'Updating Kick prices…' : 'Restoring prices…';
    button.disabled = hourPending || Boolean(waiting);
    button.className = hour ? 'btn btn-danger' : 'btn btn-kick';
    button.textContent = hourPending ? 'Updating Kick…' : !hour ? 'Start Happy Hour'
      : hour.phase === 'retry' ? 'Retry restoration' : 'End Happy Hour';
    $('hourMinutes').disabled = hourPending || !!hour;
  }
  draw();
  if (hour && !hourPending) {
    let ticks = 0;
    hourTimer = setInterval(() => {
      draw();
      if (++ticks % 10 === 0) checkHour(false);
    }, 1000);
  }
}
async function checkHour(write) {
  if (hourPending || hourChecking) return;
  const st = state.me.streamer;
  hourChecking = true;
  if (write) {
    hourPending = true;
    renderHour(st.happy_hour);
    $('hourNotice').textContent = 'Verifying prices with Kick…';
  }
  try {
    const result = await api('/api/streamer/happy-hour', write ? {
      method: 'POST', body: JSON.stringify({ streamerId: st.id, minutes: st.happy_hour ? 0 : Number($('hourMinutes').value) })
    } : { cache: 'no-store' });
    if (state.me.streamer.id !== result.id) return;
    state.me.streamer.happy_hour = result.hour;
    $('hourNotice').textContent = result.warning || (result.hour ? 'Keep Kick connected until prices are restored.' : 'Happy Hour is off.');
    renderRewards();
  } catch (err) {
    $('hourNotice').textContent = 'Could not verify prices. Refresh and check Kick. ' + err.message;
  } finally {
    hourPending = hourChecking = false;
    renderHour(state.me.streamer.happy_hour);
  }
}
$('hourToggle').onclick = () => checkHour(true);

$('overlaySettingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/streamer/settings', {
    method: 'PATCH',
    body: JSON.stringify({
      master_volume: Number($('setMasterVolume').value),
      alert_style: $('setAlertStyle').value,
      default_overlay_position: $('setDefaultOverlayPos')?.value || 'top-center',
      queue_mode: $('setQueueMode').value,
      global_cooldown_sec: Number($('setGlobalCooldown').value),
      reward_viewer_cooldown_sec: Number($('setViewerCooldown').value),
      reward_queue_limit: Number($('setRewardQueueLimit').value),
      combo_enabled: $('setComboEnabled').checked ? 1 : 0,
      combo_window_sec: Number($('setComboWindow').value),
      auto_accept_redemptions: $('setAutoAccept').checked ? 1 : 0,
      chat_commands_enabled: $('setChatCommands').checked ? 1 : 0,
    }),
  });
  showNotice('Overlay & alert settings saved!');
});

$('btnCopyOverlay').addEventListener('click', obsLink.copy);
$('btnCopyBoard').addEventListener('click', boardLink.copy);
$('btnOpenBoard').addEventListener('click', () => {
  const slug = state.me?.streamer?.slug;
  if (slug) window.open('/u/' + encodeURIComponent(slug), '_blank', 'noopener,noreferrer');
});
$('btnRotateOverlay').addEventListener('click', async () => {
  await api('/api/streamer/rotate-overlay-key', { method: 'POST' });
  await loadBootstrap();
  showNotice('Overlay URL rotated! Update your OBS Browser Source.');
});

$('btnQueueSkip').addEventListener('click', () => api('/api/overlay/control', { method: 'POST', body: JSON.stringify({ action: 'skip' }) }));
$('btnQueueClear').addEventListener('click', () => api('/api/overlay/control', { method: 'POST', body: JSON.stringify({ action: 'clear' }) }));
$('btnQueuePause').addEventListener('click', async () => {
  const paused = state.me?.streamer?.queue_paused;
  const res = await api('/api/overlay/control', { method: 'POST', body: JSON.stringify({ action: paused ? 'resume' : 'pause' }) });
  state.me.streamer.queue_paused = res.paused;
  $('btnQueuePause').textContent = res.paused ? 'Resume Queue' : 'Pause Queue';
});

async function fireQuickTest() {
  const r = state.rewards[0];
  const s = state.sounds[0];
  const res = await api('/api/alerts/test', {
    method: 'POST',
    body: JSON.stringify(r ? { rewardId: r.id } : { soundId: s?.id }),
  });
  showNotice(`Test alert fired! (${res.overlayClients} OBS overlay connected)`);
}
$('btnQuickTest').addEventListener('click', fireQuickTest);
$('btnPreviewAlert').addEventListener('click', fireQuickTest);

$('btnTogglePreviewSound').addEventListener('click', () => {
  state.previewSoundOn = !state.previewSoundOn;
  $('btnTogglePreviewSound').textContent = state.previewSoundOn ? 'Preview Audio: On' : 'Preview Audio: Muted';
  if (state.me?.streamer?.overlay_key) {
    $('overlayPreviewFrame').src = `/overlay/${state.me.streamer.overlay_key}?preview=1${state.previewSoundOn ? '&sound=1' : ''}`;
  }
});

// Kick App Settings & Sync
$('btnKickSettings').addEventListener('click', () => $('kickConfigModal').showModal());
$('kickConfigForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/settings/kick', {
      method: 'POST',
      body: JSON.stringify({
        clientId: $('kcClientId').value.trim(),
        clientSecret: $('kcClientSecret').value.trim(),
        publicBaseUrl: $('kcPublicBase').value.trim(),
        redirectUri: $('kcRedirectUri').value.trim(),
      }),
    });
    $('kickConfigModal').close();
    await loadBootstrap();
    showNotice('Kick App configuration saved! Click "Connect with Kick" to authorize your channel.');
  } catch (err) {
    showNotice(err.message, true);
  }
});

$('btnSyncKick').addEventListener('click', async () => {
  try {
    const res = await api('/api/kick/sync-rewards', { method: 'POST' });
    showNotice(`Kick Sync complete: ${res.imported} imported, ${res.pushed} pushed to Kick.`);
    loadRewards();
  } catch (err) {
    showNotice(err.message, true);
  }
});

function renderKickIntegration(data) {
  const st = data.streamer;
  $('kickIntegration').classList.toggle('hidden', !data.user);
  $('linkGoogleAccount').classList.toggle('hidden', !data.googleLinkAvailable);
  if (!data.user) return;
  $('kickLinkStatus').textContent = st.kick_connected ? 'Connected' : st.kick_reconnect ? 'Reconnect required' : 'Not Connected';
  $('kickProfileName').textContent = st.kick_user_id ? ' · ' + st.username : '';
  const avatar = $('kickProfilePicture');
  const hasAvatar = Boolean(st.kick_user_id && /^https:\/\//i.test(st.avatar_url));
  avatar.classList.toggle('hidden', !hasAvatar);
  $('kickBrand').classList.toggle('hidden', hasAvatar);
  if (hasAvatar) avatar.src = st.avatar_url;
  else avatar.removeAttribute('src');
  const linked = st.kick_linked_at ? 'Linked ' + new Date(st.kick_linked_at).toLocaleDateString() + '.' : '';
  const synced = st.kick_synced_at ? ' Last synced ' + new Date(st.kick_synced_at).toLocaleString() + '.' : '';
  $('kickLinkDetails').textContent = st.kick_connected ? linked + synced :
    st.kick_reconnect ? 'Authorize Kick again to resume reward sync and redemptions.' :
    'Connect your Kick account to sync Channel Point rewards and receive redemptions.';
  $('btnLinkKick').classList.toggle('hidden', st.kick_connected && (claimReport?.chatWrite ?? st.chat_write));
  $('btnLinkKick').textContent = st.kick_user_id ? 'Reconnect Kick Account' : 'Link Kick Account';
  $('btnLinkKick').disabled = state.kickBusy || !data.kickAppConfigured;
  if (!data.kickAppConfigured && !st.kick_connected) $('kickLinkDetails').textContent = 'Kick account linking is currently unavailable.';
  $('btnDisconnectKick').classList.toggle('hidden', !(st.kick_connected || st.kick_reconnect));
  $('btnDisconnectKick').disabled = state.kickBusy;
}

$('btnLinkKick').addEventListener('click', async () => {
  if (state.kickBusy) return;
  state.kickBusy = true;
  $('btnLinkKick').disabled = true;
  $('btnLinkKick').textContent = 'Opening Kick…';
  try {
    const st = state.me.streamer;
    const { authorizationUrl } = await api('/api/auth/kick/start', {
      method: 'POST', body: JSON.stringify(st.kick_user_id ? { streamerId: st.id } : {}),
    });
    window.location.assign(authorizationUrl);
  } catch (err) {
    state.kickBusy = false;
    renderKickIntegration(state.me);
    showNotice(err.message, true);
  }
});

$('btnDisconnectKick').addEventListener('click', async () => {
  if (state.kickBusy || !window.confirm('Disconnect your Kick account? Kick reward sync and live redemptions will pause until you reconnect.')) return;
  state.kickBusy = true;
  $('btnDisconnectKick').disabled = true;
  try {
    const result = await api('/api/auth/kick/disconnect', {
      method: 'POST', body: JSON.stringify({ confirm: true, streamerId: state.me.streamer.id }),
    });
    await loadBootstrap();
    showNotice(result.providerRevoked ? 'Kick account disconnected.' :
      'KickBlerp disconnected your account. To confirm provider access was removed, review authorized apps in Kick.', !result.providerRevoked);
  } catch (error) {
    showNotice(error.message, true);
  } finally {
    state.kickBusy = false;
    renderKickIntegration(state.me);
  }
});

if ($('btnUserSignOut')) {
  $('btnUserSignOut').addEventListener('click', async () => {
    await api('/api/auth/user/logout', { method: 'POST' });
    window.location.href = delegatedStudio ? '/mod' : '/login';
  });
}

$('channelSwitcher').addEventListener('change', async () => {
  const val = $('channelSwitcher').value;
  await api('/api/moderator/switch-channel', {
    method: 'POST',
    body: JSON.stringify({ streamerId: val }),
  });
  await loadBootstrap();
  await Promise.all([loadSounds(), loadRewards()]);
  showNotice(`Switched to channel: ${state.me.streamer.username}`);
});

(async function init() {
  const params = new URLSearchParams(window.location.search);
  const messages = {
    email_verified: 'Email verified. Your Studio is ready.',
    kick_linked: 'Kick account connected.',
    kick_failed: 'Kick authorization did not complete. Please try linking again.',
    kick_in_use: 'This Kick account is already linked to another KickBlerp account.',
    kick_wrong_account: 'Select the original Kick account to reconnect this channel.',
    google_linked: 'Google account linked.',
    google_in_use: 'This Google account is already linked to another KickBlerp account.',
    google_email_mismatch: 'Select a Google account with the same verified email as your KickBlerp account.',
    google_failed: 'Google linking did not complete. Please try again.',
  };
  const result = params.get('status');
  if (Object.hasOwn(messages, result)) {
    showNotice(messages[result], result !== 'email_verified' && !result.endsWith('_linked'));
    params.delete('status');
    history.replaceState(null, '', location.pathname + (params.size ? '?' + params : '') + location.hash);
  }

  await loadBootstrap();
  await Promise.all([loadSounds(), loadRewards()]);

  if(!delegatedStudio)setInterval(() => {
    if (!document.hidden) loadBootstrap();
  }, 30000);
  else{
    $('delegateRefresh').onclick=async()=>{try{await loadBootstrap();await Promise.all([loadSounds(),loadRewards()]);showNotice('Channel refreshed.')}catch(e){showNotice(e.message,true)}};
    $('delegateLogout').onclick=async()=>{try{await api('/api/delegate/logout',{method:'POST'});location.href='/mod'}catch(e){showNotice(e.message,true)}};
  }
})();

let clipHideTimer;
async function clipManage(slot) {
  const st = state.me?.streamer;
  const out = $('clipResult');
  if (!st) return;
  const label = slot ? 'Pair PC '+slot+' with ' : 'Disconnect PC from ';
  if (!confirm(label + st.username + '?')) return;
  clearTimeout(clipHideTimer);
  out.textContent = 'Working…';
  try {
    const result = await api('/api/clips/manage', {method:'POST',body:JSON.stringify({
      id:st.id, slot, action:slot?'pair':'disconnect'
    })});
    if (state.me?.streamer?.id !== st.id) return;
    out.textContent = result.message || (result.channel+' · PC '+slot+' · Private code, valid for 5 minutes: '+result.code);
    clipHideTimer = setTimeout(()=>{out.textContent=''},300000);
  } catch(e) { out.textContent=e.message; }
}
$('clipPair')?.addEventListener('click',()=>clipManage(state.me.clipSlot));
$('clipRevoke')?.addEventListener('click',()=>clipManage(null));

function communitySounds(sounds, mine, query, order) {
  const list=sounds.filter(s=>!s.is_builtin && (mine?isOwnedCustomSound(s):Number(s.is_public)===1) &&
    [s.title,s.tags,s.owner_username,s.category].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return list.sort((a,b)=>order==='plays'? b.play_count-a.play_count : b.created_at-a.created_at);
}
function renderCommunity(){
  const mine=$('communityScope').value==='mine';
  const sounds=communitySounds(state.sounds,mine,$('communitySearch').value,$('communityOrder').value);
  const grid=$('communityGrid');
  grid.replaceChildren();
  $('communityStatus').textContent=sounds.length ? sounds.length+' sounds · '+(mine?'Manage which uploads appear in the community.':'Use any sound to create your own reward.') :
    ($('communitySearch').value?'No matching sounds.':mine?'Your custom uploads will appear here.':'No shared uploads yet. Share a sound or publish one from My uploads.');
  for (const sound of sounds) {
    const card=document.createElement('article');
    card.className='library-item';
    const owner=isOwnedCustomSound(sound);
    const meta=document.createElement('span');
    meta.className='muted';
    meta.textContent=(owner?'You':sound.owner_username||'Community')+' · '+(sound.category||'Custom')+' · '+Number(sound.play_count||0)+' plays';
    const title=document.createElement('strong');
    title.textContent=sound.title;
    const actions=document.createElement('div');
    actions.className='library-actions';
    function button(label,action,primary=false) {
      const btn=document.createElement('button');
      btn.className='btn btn-sm '+(primary?'btn-kick':'btn-ghost');
      btn.textContent=label;
      btn.onclick=async()=>{
        btn.disabled=true;
        try{await action()}catch(err){showNotice(err.message,true)}finally{btn.disabled=false}
      };
      actions.append(btn);
    }
    const versions=state.rewards.filter(r=>r.sound_id===sound.id);
    const select=document.createElement('select');
    if(versions.length){
      select.setAttribute('aria-label','Preview version of '+sound.title);
      versions.forEach(r=>select.add(new Option(r.title+' · '+effectSummary(r),r.id)));
      select.add(new Option('Original upload',''));
      card.append(select);
    }
    button('▶ Preview',()=>{
      const saved=versions.find(r=>r.id===select.value);
      if(saved)return previewReward(saved);
      previewAudioUrl(sound.audio_url,sound.volume);
    });
    button('Use in reward',async()=>{
      await openRewardModal();
      $('rwTitle').value=sound.title.slice(0,45);
      $('rwSoundId').value=sound.id;
      $('rwSoundId').dispatchEvent(new Event('change'));
    },true);
    if(owner) button(sound.is_public?'Unlist':'Share',async()=>{
      if(!confirm(sound.is_public?'Remove from community discovery? Existing reward links can still work.':'Share this audio with all KickBlerp users?'))return;
      await api('/api/sounds/'+encodeURIComponent(sound.id),{method:'PATCH',body:JSON.stringify({is_public:!sound.is_public})});
      await loadSounds();
    });
    card.prepend(title,meta);
    card.append(actions);
    grid.append(card);
  }
}
$('communitySearch').oninput=renderCommunity;
$('communityScope').onchange=renderCommunity;
$('communityOrder').onchange=renderCommunity;
$('communityUpload').onclick=()=>$('communityFile').click();
$('communityFile').onchange=async e=>{
  const file=e.target.files[0];
  e.target.value='';
  if(!file)return;
  if(file.size>=50*1024*1024)return showNotice('Choose a file under 50 MB.',true);
  const title=prompt('Public sound name · Share only audio you have permission to share.',file.name.replace(/\.[^.]+$/,''))?.trim();
  if(!title)return;
  const btn=$('communityUpload');
  btn.disabled=true;
  btn.textContent='Uploading…';
  try{
    const body=new FormData();
    body.append('audio',file);
    body.append('title',title);
    body.append('isPublic','true');
    await api('/api/sounds/upload',{method:'POST',body});
    $('communitySearch').value='';
    $('communityScope').value='public';
    $('communityOrder').value='new';
    await loadSounds();
    showNotice('Sound shared with the community.');
  }catch(err){showNotice(err.message,true)}finally{btn.disabled=false;btn.textContent='+ Share a sound'}
};

(()=>{
 const fields={title:'ctxTitle',sub:'ctxSub',accent:'ctxAccent',titleColor:'ctxTitleColor',subColor:'ctxSubColor',statusColor:'ctxStatusColor',background:'ctxBackground',motion:'ctxMotion'};
 const colorFields=['ctxAccent','ctxTitleColor','ctxSubColor','ctxStatusColor','ctxBackground'];
 const colorPalettes={
  violet:{name:'Premium Violet',colors:['#A78BFA','#FFFFFF','#C4B5FD','#8B5CF6','#110D20'],opacity:80},
  neon:{name:'Kick Neon',colors:['#53FC18','#FFFFFF','#A3FF82','#53FC18','#0B140E'],opacity:75},
  gold:{name:'Luxury Gold',colors:['#FFD700','#FFF8E7','#D4AF37','#F5C542','#17130D'],opacity:85},
  crimson:{name:'Crimson',colors:['#FF4757','#FFFFFF','#FF9CA8','#DC2626','#1C0C12'],opacity:80}
 };
 let id='',generation=0,cfg=null,loadedPreset='',busy=false,player,uploads=0,previewOn=false,liveName='',previewTimer=null;
 const enabled=()=>!!cfg&&!busy&&!uploads;
 function status(msg){$('ctxStatus').textContent=msg;toggleControls()}
 function toggleControls(){for(const el of $('tab-context').querySelectorAll('input,select'))el.disabled=!cfg||busy;for(const k of ['Show','Hide','Save','New','Duplicate','Rename','Delete','Preset','PreviewBtn','Test'])$('ctx'+k).disabled=!enabled();if(cfg){const custom=cfg.preset.startsWith('saved-');$('ctxRename').disabled=$('ctxDelete').disabled=!enabled()||!custom;$('ctxNew').disabled=$('ctxDuplicate').disabled=!enabled()||Object.keys(cfg.profiles).length>=12;}for(const b of $('ctxQuickPresets').querySelectorAll('button'))b.disabled=!enabled();for(const b of $('ctxPositionGrid').querySelectorAll('button'))b.disabled=!enabled();for(const b of $('ctxPalettes').querySelectorAll('button'))b.disabled=!enabled();$('ctxReplay').disabled=!enabled()||!previewOn;$('ctxTest').disabled=!enabled()||!!cfg?.active;$('ctxHide').disabled=!cfg||busy;const badge=$('ctxLiveState');badge.textContent=cfg?.active?'ON · '+liveName:'OFF';badge.dataset.live=String(!!cfg?.active);}
 function readFields(){
  if(!cfg||!loadedPreset)return;
  const p=cfg.profiles[loadedPreset];for(const [key,el] of Object.entries(fields))p[key]=$(el).value;
  p.leftEnabled=$('ctxLeftEnabled').checked;p.rightEnabled=$('ctxRightEnabled').checked;p.leftFit=$('ctxLeftFit').value;p.rightFit=$('ctxRightFit').value;p.showStatus=$('ctxShowStatus').checked;
  p.opacity=+$('ctxOpacity').value;p.size=cfg.size=+$('ctxSize').value;p.x=cfg.x=+$('ctxX').value;p.y=cfg.y=+$('ctxY').value;
 }
 function preview(){
  if(!cfg)return;
  for(const key of ['Opacity','Size','X','Y'])$('ctx'+key+'Value').textContent=$('ctx'+key).value+'%';
  syncColorPalette();
  positionLabel();
  if(previewOn){player ||= window.KBContext.player($('ctxPreview'));if(previewTimer===null)player.show({...cfg,active:true});}
 }
 function setPreview(on){clearTimeout(previewTimer);previewTimer=null;previewOn=!!on;$('ctxPreviewBtn').setAttribute('aria-pressed',String(previewOn));$('ctxPreviewBtn').textContent=previewOn?'Hide local preview':'Preview (local)';$('ctxPreviewHint').hidden=previewOn;if(!previewOn)player?.show({active:false});else preview();toggleControls();}
 function replayPreview(){
  if(!previewOn||!cfg)return;
  clearTimeout(previewTimer);player?.show({active:false});previewTimer=setTimeout(()=>{previewTimer=null;preview()},490);
  preview();
 }
 function positionLabel(){
  const names=['Top','Center','Bottom'],xs=['left','center','right'];
  const x=[0,50,100].indexOf(cfg.x),y=[0,50,100].indexOf(cfg.y);
  $('ctxPosition').textContent=x<0||y<0?'Custom position':x===1&&y===1?'Center':names[y]+' '+xs[x];
  for(const b of $('ctxPositionGrid').querySelectorAll('button'))b.setAttribute('aria-pressed',String(+b.dataset.x===cfg.x&&+b.dataset.y===cfg.y));
  const m=window.KBContext.motion(cfg.profiles[cfg.preset].motion,cfg.x,cfg.y);
  $('ctxMotionResolved').textContent=m==='zoom'?'Zoom in / out':m==='fade'?'Soft fade':m==='original'?'Original pill reveal':'Slide from '+m.replace('-',' ');
 }
 function refreshLogos(){
  if(!cfg)return;const p=cfg.profiles[cfg.preset];
  $('ctxShowStatus').checked=p.showStatus!==false;
  for(const side of ['Left','Right']){
   const key=side.toLowerCase(),url=p[key+'Logo']||'',img=$('ctx'+side+'Thumb'),empty=$('ctx'+side+'Empty');
   $('ctx'+side+'Enabled').checked=side==='Left'?p.leftEnabled!==false:p.rightEnabled===true;
   $('ctx'+side+'Fit').value=p[key+'Fit']==='contain'?'contain':'cover';img.dataset.fit=$('ctx'+side+'Fit').value;
   img.hidden=!url;empty.hidden=!!url;
   if(url){if(img.getAttribute('src')!==url)img.setAttribute('src',url)}else img.removeAttribute('src');
   $('ctx'+side+'Remove').disabled=!url;
  }
 }
 async function logoData(file){
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8*1024*1024)throw Error('Choose a PNG, JPG or WebP up to 8 MB.');
  const image=await createImageBitmap(file);
  try{
   const canvas=document.createElement('canvas'),context=canvas.getContext('2d');
   if(!context)throw Error('Image editing is unavailable in this browser.');
   for(const size of [192,160,128,96]){
    const scale=Math.min(1,size/Math.max(image.width,image.height));
    canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
    context.imageSmoothingQuality='high';context.clearRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
    for(const quality of [.86,.72,.58,.42]){
     const data=canvas.toDataURL('image/webp',quality);
     if(data.startsWith('data:image/webp;base64,')&&data.length<=16000)return data;
    }
   }
   throw Error('Logo is too detailed. Try a smaller image.');
  }finally{image.close()}
 }
 function fill(){
  const p=cfg.profiles[cfg.preset];$('ctxPreset').replaceChildren(...Object.entries(cfg.profiles).map(([k,v])=>new Option(v.name||k,k)));$('ctxPreset').value=cfg.preset;loadedPreset=cfg.preset;cfg.size=p.size;cfg.x=p.x;cfg.y=p.y;$('ctxOpacity').value=p.opacity;
  $('ctxQuickPresets').replaceChildren(...Object.entries(cfg.profiles).map(([k,v])=>{const b=document.createElement('button');b.type='button';b.className='btn btn-sm '+(k===cfg.preset?'btn-kick':'btn-ghost');b.textContent=v.name||k;b.onclick=()=>{if(!enabled())return;readFields();cfg.preset=k;fill()};return b}));toggleControls();
  $('ctxPredictionHelp').hidden=p.kind!=='prediction';
  $('ctxTitle').placeholder=p.kind==='prediction'?'Enter the Kick prediction question':'Enter overlay text';
  for(const [key,el] of Object.entries(fields))$(el).value=cfg.profiles[cfg.preset][key];
  for(const id of colorFields)syncContextHex(id);
  $('ctxSize').value=cfg.size;$('ctxX').value=cfg.x;$('ctxY').value=cfg.y;refreshLogos();positionLabel();preview();
 }
 window.contextChannel=async()=>{
  const permitted=(delegatedStudio||!!state.me?.clipSlot)&&!!state.me?.streamer?.id;
  $('contextNav').style.display=permitted?'':'none';
  if(!permitted){setPreview(false);generation++;id='';cfg=null;liveName='';loadedPreset='';busy=false;status('Unavailable');if($('contextNav').classList.contains('active'))document.querySelector('.tab[data-tab="rewards"]').click();return}
  const channel=String(state.me.streamer.id);if(id===channel&&(cfg||busy))return;
  setPreview(false);const token=++generation;id=channel;cfg=null;liveName='';loadedPreset='';busy=true;status('Loading…');
  try{const r=await api('/api/stream-context');if(token!==generation)return;if(String(r.streamerId)!==id)throw Error('Channel changed');cfg=r.config;liveName=r.liveName||'';fill();status(cfg.active?'ON · '+r.sources+' OBS source(s)':'OFF · ready to edit')}
  catch(e){if(token===generation)status(e.message)}finally{if(token===generation){busy=false;toggleControls()}}
 };
 async function save(action){
  if(action==='off'?!cfg||busy:!enabled())return;
  readFields();const token=generation;busy=true;status(action==='test'?'Sending test…':'Saving…');
  try{const r=await api('/api/stream-context',{method:'POST',body:JSON.stringify({streamerId:id,action,config:action==='off'?undefined:{...cfg,schema:3}})});if(token!==generation)return;liveName=r.liveName||'';
   if(action==='save'||action==='on'){cfg=r.config;fill()}else cfg.active=r.config.active;
   status(action==='save'?'Preset saved · OBS unchanged':action==='on'?(r.sources?'Live on '+r.sources+' OBS source(s)':'ON · waiting for OBS'):action==='off'?'Overlay hidden':r.sources?'Test sent · auto-hide in 5 seconds':'No updated OBS source connected');
  }catch(e){if(token===generation)status(e.message)}finally{if(token===generation){busy=false;toggleControls()}}
 }
 $('ctxPreset').onchange=()=>{if(!enabled())return;readFields();cfg.preset=$('ctxPreset').value;fill()};
 function addPreset(copy){if(!enabled()||Object.keys(cfg.profiles).length>=12)return;readFields();const name=prompt('Preset name (up to 32 characters)',copy?(cfg.profiles[cfg.preset].name+' copy').slice(0,32):'New context');if(!name?.trim())return;const key='saved-'+crypto.randomUUID().replaceAll('-','');const p=copy?cfg.profiles[cfg.preset]:{...cfg.profiles.custom,title:'Your custom message',sub:'STREAM UPDATE',kind:'custom',leftLogo:'',rightLogo:'',rightEnabled:false};cfg.profiles[key]={...p,name:name.trim().slice(0,32)};cfg.preset=key;fill();save('save')}
 $('ctxNew').onclick=()=>addPreset(false);$('ctxDuplicate').onclick=()=>addPreset(true);$('ctxRename').onclick=()=>{if(!enabled()||!cfg.preset.startsWith('saved-'))return;const p=cfg.profiles[cfg.preset],name=prompt('Rename preset',p.name);if(!name?.trim())return;readFields();p.name=name.trim().slice(0,32);fill();save('save')};
 $('ctxDelete').onclick=()=>{if(!enabled()||!cfg.preset.startsWith('saved-')||!confirm('Delete this preset?'))return;delete cfg.profiles[cfg.preset];cfg.preset='gang';fill();save('save')};$('ctxSave').onclick=()=>save('save');
 for(const el of Object.values(fields))$(el).oninput=()=>{readFields();preview()};
 function syncContextHex(id){
  const hex=$(id+'Hex');hex.value=$(id).value.toUpperCase();hex.removeAttribute('aria-invalid');
 }
 function bindContextHex(id){
  const picker=$(id),hex=$(id+'Hex');
  picker.oninput=()=>{syncContextHex(id);readFields();preview()};
  hex.oninput=()=>{
   const raw=hex.value.trim(),match=/^#?([0-9a-f]{6})$/i.exec(raw);
   if(!match){hex.setAttribute('aria-invalid','true');return;}
   picker.value='#'+match[1].toLowerCase();
   syncContextHex(id);readFields();preview();
  };
  hex.onblur=()=>syncContextHex(id);
 }
 for(const id of colorFields)bindContextHex(id);
 function syncColorPalette(){
  const match=Object.keys(colorPalettes).find(key=>{
   const p=colorPalettes[key];
   return p.opacity===+$('ctxOpacity').value&&p.colors.every((color,i)=>color.toLowerCase()===$(colorFields[i]).value.toLowerCase());
  });
  $('ctxPaletteName').textContent=match?colorPalettes[match].name:'Custom';
  for(const b of $('ctxPalettes').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.palette===match));
 }
 function applyColorPalette(key){
  if(!enabled()||!Object.hasOwn(colorPalettes,key))return;
  const p=colorPalettes[key];
  colorFields.forEach((id,i)=>{$(id).value=p.colors[i].toLowerCase();syncContextHex(id)});
  $('ctxOpacity').value=String(p.opacity);
  readFields();preview();
 }
 for(const b of $('ctxPalettes').querySelectorAll('button'))b.onclick=()=>applyColorPalette(b.dataset.palette);
 for(const k of ['Opacity','Size','X','Y'])$('ctx'+k).oninput=()=>{readFields();positionLabel();preview()};
 for(const b of $('ctxPositionGrid').querySelectorAll('button'))b.onclick=()=>{if(!enabled())return;$('ctxX').value=b.dataset.x;$('ctxY').value=b.dataset.y;readFields();if(previewOn)replayPreview();else preview()};
 $('ctxMotion').oninput=null;
 $('ctxMotion').onchange=()=>{if(!cfg)return;readFields();if(previewOn)replayPreview();else preview()};
 $('ctxReplay').onclick=()=>{if(!enabled()||!previewOn)return;readFields();replayPreview()};
 const stage=$('ctxPreview');let drag=false;
 function move(e){if(!drag||!cfg||busy||!previewOn)return;const layer=stage.querySelector('.kb-context-layer'),card=layer?.querySelector('.kb-context');if(!card)return;const b=layer.getBoundingClientRect(),p=window.KBContext.fromPoint(layer.clientWidth,layer.clientHeight,card.offsetWidth,card.offsetHeight,e.clientX-b.left,e.clientY-b.top);$('ctxX').value=p.x;$('ctxY').value=p.y;readFields();positionLabel();preview()}
 stage.onpointerdown=e=>{if(!cfg||busy||!previewOn)return;drag=true;stage.setPointerCapture(e.pointerId);move(e)};stage.onpointermove=move;stage.onpointerup=stage.onpointercancel=()=>drag=false;
 const logoJobs=new Map();
 for(const side of ['Left','Right']){
  const key=side.toLowerCase();
  $('ctx'+side+'Enabled').onchange=()=>{readFields();preview()};
  $('ctx'+side+'Fit').onchange=()=>{readFields();refreshLogos();preview()};
  $('ctx'+side+'Logo').onchange=async e=>{
   const file=e.target.files?.[0];e.target.value='';
   if(!file||!cfg||busy)return;
   readFields();const token=generation,preset=cfg.preset,job=preset+':'+key,serial=Symbol();
   logoJobs.set(job,serial);uploads++;status('Preparing logo…');
   try{
    const data=await logoData(file);
    if(token!==generation||logoJobs.get(job)!==serial)return;
    cfg.profiles[preset][key+'Logo']=data;cfg.profiles[preset][key+'Enabled']=true;
    if(cfg.preset===preset){refreshLogos();preview()}
    status('Logo ready · Save preset or press ON');
   }catch(e){if(token===generation)status(e.message)}
   finally{uploads--;if(token===generation){toggleControls()}else if(cfg){toggleControls()}}
  };
  $('ctx'+side+'Remove').onclick=()=>{
   if(!cfg||busy)return;readFields();logoJobs.delete(cfg.preset+':'+key);
   cfg.profiles[cfg.preset][key+'Logo']='';if(side==='Right')cfg.profiles[cfg.preset].rightEnabled=false;
   refreshLogos();preview();status('Logo removed · Save preset or press ON');
  };
 }
 $('ctxShowStatus').onchange=()=>{readFields();preview()};
 $('ctxShow').onclick=()=>save('on');$('ctxHide').onclick=()=>save('off');$('ctxTest').onclick=()=>save('test');
 $('ctxPreviewBtn').onclick=()=>{if(!enabled())return;readFields();setPreview(!previewOn)};
 document.querySelectorAll('.tab').forEach(btn=>btn.addEventListener('click',()=>{if(btn.dataset.tab!=='context')setPreview(false)}));
 if(state.me)window.contextChannel();
})();
