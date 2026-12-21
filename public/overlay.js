(function () {
  const localCfg = window.__KB_OBS_CONFIG || null;
  const BASE_URL = localCfg?.baseUrl || '';
  const NGROK_HEADERS = localCfg?.ngrokHeaders || null;
  const parts = window.location.pathname.split('/').filter(Boolean);
  const overlayKey = localCfg?.overlayKey || parts[1] || '';
  const searchParams = new URLSearchParams(window.location.search);
  const isPreview = searchParams.get('preview') === '1';
  const isMutedPreview = isPreview && searchParams.get('sound') !== '1';
  const posOverride = searchParams.get('pos') || '';
  const overlayBuild = document.documentElement?.getAttribute?.('data-kb-overlay-build') || '';
  const validBuild = v => typeof v === 'string' && /^[a-f0-9]{20}$/.test(v);
  const safeSize=v=>Number.isInteger(v)&&v>=30&&v<=100?v:100;
  let previewRewardSizes=null;
  const safeOpacity=v=>Number.isInteger(v)&&v>=0&&v<=100?v:100;
  let appearance={};
  function applyAppearance(data){appearance={...appearance,...data};for(const k of ['sound','gif','hijack','cinematic','fun']){const value=safeOpacity(appearance[k+'_overlay_opacity']);document.body?.style.setProperty('--'+k+'-bg-opacity',value+'%')} }

  function resolveMediaUrl(urlPath) {
    if (!urlPath) return '';
    return urlPath.startsWith('http') ? urlPath : (BASE_URL + urlPath);
  }

  const root = document.getElementById('rd-root');
  const slot = document.getElementById('rd-slot');
  const cardS = document.getElementById('rd-sound');
  const cardG = document.getElementById('rd-gif');
  const fsBox = document.getElementById('rd-fs');
  const media = document.getElementById('rd-media');
  const ph = document.getElementById('rd-ph');
  const wave = document.getElementById('rd-wave');
  const unlockBtn = document.getElementById('unlockBtn');

  if (isPreview && window.location.hash !== '#obs') {
    root.classList.add('rd-preview');
  }
  if (posOverride) {
    slot.setAttribute('data-pos', posOverride);
  }

  // Build GPU-friendly waveform bars once
  const WAVE_BAR_COUNT = 36;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < WAVE_BAR_COUNT; i++) {
    const b = document.createElement('b');
    b.style.setProperty('--h', (0.25 + Math.random() * 0.75).toFixed(2));
    b.style.setProperty('--s', (0.28 + Math.random() * 0.4).toFixed(2) + 's');
    b.style.setProperty('--d', (-Math.random()).toFixed(2) + 's');
    frag.appendChild(b);
  }
  wave.appendChild(frag);

  const MAX_CACHED_MEDIA = 48;
  const MAX_OVERLAP_VOICES = 12;
  const MAX_QUEUE_LENGTH = 100;

  const queue = [];
  const mediaCache = new Map();
  const mediaInFlight = new Map();
  const activeVoices = [];
  let sharedAudioCtx = null;
  let isPlaying = false;
  let paused = false;
  let activeQueueStop = null;
  let currentTimer = null;
  let outroTimer = null;
  let holdTimer = null;
  let overlapHideTimer = null;
  let queueToken = '';
  let finishCurrent = null;
  function acknowledge(alert) {
    if (!alert?._queueToken || !alert.id) return;
    const token = alert._queueToken;
    alert._queueToken = '';
    const body = JSON.stringify({token, id: alert.id});
    const url = BASE_URL + '/api/overlay/' + encodeURIComponent(overlayKey) + '/reward-ack';
    const send = () => fetch(url, {method:'POST', headers:{...NGROK_HEADERS,'Content-Type':'application/json'}, body, keepalive:true});
    send().then(r=>{if(r.status>=500) setTimeout(()=>send().catch(()=>{}),1000)}).catch(()=>setTimeout(()=>send().catch(()=>{}),1000));
  }

  function getAudioContext() {
    if (sharedAudioCtx) return sharedAudioCtx;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
    return sharedAudioCtx;
  }

  async function ensureAudioUnlocked() {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      try { await ctx.resume(); } catch {}
    }
    return ctx;
  }

  unlockBtn.addEventListener('click', async () => {
    await ensureAudioUnlocked();
    unlockBtn.style.display = 'none';
  });

  function getCachedMedia(url) {
    const entry = mediaCache.get(url);
    if (!entry) return null;
    mediaCache.delete(url);
    mediaCache.set(url, entry);
    return entry;
  }

  function setCachedMedia(url, entry) {
    if (mediaCache.has(url)) mediaCache.delete(url);
    mediaCache.set(url, entry);
    while (mediaCache.size > MAX_CACHED_MEDIA) {
      const oldestKey = mediaCache.keys().next().value;
      const oldest = mediaCache.get(oldestKey);
      mediaCache.delete(oldestKey);
      if (oldest?.blobUrl) URL.revokeObjectURL(oldest.blobUrl);
    }
    return entry;
  }

  async function loadAudioEntry(urlPath) {
    const url = resolveMediaUrl(urlPath);
    if (!url) return null;
    const cached = getCachedMedia(url);
    if (cached) return cached;
    if (mediaInFlight.has(url)) return mediaInFlight.get(url);

    const pending = (async () => {
      try {
        const fetchOpts = NGROK_HEADERS && (!BASE_URL || url.startsWith(BASE_URL))
          ? { headers: NGROK_HEADERS, cache: 'force-cache' }
          : { cache: 'force-cache' };
        const res = await fetch(url, fetchOpts);
        if (!res.ok) return null;
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        let audioBuffer = null;
        const ctx = getAudioContext();
        if (ctx) {
          try {
            const arr = await blob.arrayBuffer();
            audioBuffer = await ctx.decodeAudioData(arr);
          } catch {}
        }
        return setCachedMedia(url, { blobUrl, audioBuffer });
      } catch {
        return null;
      } finally {
        mediaInFlight.delete(url);
      }
    })();
    mediaInFlight.set(url, pending);
    return pending;
  }

  function loadImageWithCache(urlPath, imgEl, onReady, onFail) {
    const url = resolveMediaUrl(urlPath);
    if (!url) return;
    if (NGROK_HEADERS && (!BASE_URL || url.startsWith(BASE_URL))) {
      const cached = getCachedMedia('img:' + url);
      if (cached?.blobUrl) {
        imgEl.onload = onReady;
        imgEl.onerror = onFail;
        imgEl.src = cached.blobUrl;
        return;
      }
      fetch(url, { headers: NGROK_HEADERS, cache: 'force-cache' })
        .then((res) => (res.ok ? res.blob() : Promise.reject()))
        .then((blob) => {
          const entry = setCachedMedia('img:' + url, { blobUrl: URL.createObjectURL(blob) });
          imgEl.onload = onReady;
          imgEl.onerror = onFail;
          imgEl.src = entry.blobUrl;
        })
        .catch(() => {
          imgEl.onload = onReady;
          imgEl.onerror = onFail;
          imgEl.src = url;
        });
      return;
    }
    imgEl.onload = onReady;
    imgEl.onerror = onFail;
    imgEl.src = url;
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
  function needsBuffer(url, volume, bassDb) {
    return Boolean(NGROK_HEADERS || /\.ogg(?:$|[?#])/i.test(url) ||
      ((volume > 1 || bassDb > 0) && /^https?:/i.test(url) && !url.startsWith(window.location.origin + '/')));
  }

  function warmAlertMedia(alert) {
    if (alert?.audioUrl && !isMutedPreview &&
        (needsBuffer(alert.audioUrl, alert.volume, alert.bassDb) || (isPlaying && alert.queueMode !== 'overlap'))) {
      loadAudioEntry(alert.audioUrl);
    }
    if (alert?.imageUrl && !isVideoMediaUrl(alert.imageUrl) && !(NGROK_HEADERS && (!BASE_URL || resolveMediaUrl(alert.imageUrl).startsWith(BASE_URL)))) {
      const img = new Image();
      img.src = resolveMediaUrl(alert.imageUrl);
    }
  }

  function removeVoice(voice) {
    const idx = activeVoices.indexOf(voice);
    if (idx !== -1) activeVoices.splice(idx, 1);
  }

  function stopAllVoices() {
    while (activeVoices.length) {
      const v = activeVoices.shift();
      try { v.stop(); } catch {}
    }
  }

  function startSoundPlayback(audioUrl, volume, onEnded, onDuration, fx = {}) {
    const rate = pitchRate(fx.pitchSt);
    const boost = volume > 1 || fx.bassDb > 0;
    let graph;
    let stopped = false;
    const finishOnce = () => {
      if (stopped) return;
      graph?.disconnect();
      stopped = true;
      if (onEnded) onEnded();
    };

    let voiceStop = () => {};
    const voice = {
      stop: () => {
        if (stopped) return;
        try { voiceStop(); } catch {}
        removeVoice(voice);
        finishOnce();
      },
    };

    while (activeVoices.length >= MAX_OVERLAP_VOICES) {
      const oldest = activeVoices.shift();
      if (oldest) oldest.stop();
    }
    activeVoices.push(voice);

    (async () => {
      const url = resolveMediaUrl(audioUrl);
      // Stream a cold sound immediately. Reuse decoded audio for prefetched queue entries.
      const entry = needsBuffer(url, volume, fx.bassDb) || mediaInFlight.has(url)
        ? await loadAudioEntry(audioUrl) : getCachedMedia(url);
      if (stopped) return;
      if (entry?.audioBuffer?.duration && onDuration) {
        onDuration(entry.audioBuffer.duration / rate);
      }
      const ctx = entry?.audioBuffer || boost ? await ensureAudioUnlocked() : null;
      if (stopped) return;

      if (ctx && ctx.state === 'running' && entry?.audioBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = entry.audioBuffer;
        src.playbackRate.value = rate;
        graph = connectEffects(ctx,src,volume,fx.bassDb);
        voiceStop = () => {
          src.onended = null;
          try { src.stop(); } catch {}
          try { src.disconnect(); } catch {}
        };
        src.onended = () => {
          removeVoice(voice);
          try { src.disconnect(); } catch {}
          finishOnce();
        };
        try {
          src.start(0);
          return;
        } catch {
          removeVoice(voice);
        }
      }

      const audio = new Audio(entry?.blobUrl || url);
      audio.preservesPitch = false;
      audio.defaultPlaybackRate = rate;
      audio.playbackRate = rate;
      if (ctx?.state === 'running' && boost && (entry?.blobUrl || !/^https?:/i.test(url) || url.startsWith(window.location.origin + '/'))) {
        graph = connectEffects(ctx,ctx.createMediaElementSource(audio),volume,fx.bassDb);
      } else {
        audio.volume = Math.min(1, Math.max(0, Number(volume ?? 0.85)));
      }
      if (onDuration) {
        audio.addEventListener('loadedmetadata', () => {
          if (Number.isFinite(audio.duration) && audio.duration > 0) onDuration(audio.duration / rate);
        }, { once: true });
      }
      voiceStop = () => {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      };
      audio.addEventListener('ended', () => {
        removeVoice(voice);
        finishOnce();
      }, { once: true });
      audio.addEventListener('error', () => {
        removeVoice(voice);
        finishOnce();
      }, { once: true });
      audio.play().catch(() => {
        if (isPreview) unlockBtn.style.display = 'block';
        removeVoice(voice);
        setTimeout(finishOnce, 1200);
      });
    })().catch(() => { removeVoice(voice); finishOnce(); });

    return voice.stop;
  }

  function fmtSeconds(s) {
    const rounded = Math.max(1, Math.round(Number(s || 0)));
    const mins = Math.floor(rounded / 60);
    const secs = rounded % 60;
    return mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  function isVideoMediaUrl(url) {
    return /\.(mp4|webm)(?:$|\?)/i.test(String(url || ''));
  }

  function resolveSlotPosition(alert) {
    if (posOverride) return posOverride;
    if (alert?.overlayPosition && alert.overlayPosition !== 'inherit') return alert.overlayPosition;
    return alert?.defaultOverlayPosition || 'top-center';
  }

  function clearMediaNodes(container) {
    if (!container) return;
    container.querySelectorAll('video').forEach((v) => {
      try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
      v.remove();
    });
    container.querySelectorAll('img').forEach((img) => img.remove());
  }

  function createOverlayVideo(alert, hooks = {}) {
    const video = document.createElement('video');
    video.playsInline = true;
    video.preload = 'auto';
    const mediaSrc = resolveMediaUrl(alert.imageUrl);
    if (!/^blob:|^data:/i.test(mediaSrc)) video.crossOrigin = 'anonymous';
    const hasOwnAudio = !alert.audioUrl;
    video.muted = Boolean(isMutedPreview || !hasOwnAudio);
    video.loop = Boolean(alert.audioUrl);
    if (!video.muted) {
      video.volume = Math.min(1, Math.max(0, Number(alert.volume ?? 0.85)));
    }
    video.src = mediaSrc;
    video.addEventListener('loadedmetadata', () => {
      if (hooks.onDimensions && video.videoWidth > 0 && video.videoHeight > 0) {
        hooks.onDimensions(video.videoWidth, video.videoHeight);
      }
      if (hasOwnAudio && hooks.onDuration && Number.isFinite(video.duration) && video.duration > 0) {
        hooks.onDuration(video.duration);
      }
    }, { once: true });
    video.addEventListener('loadeddata', () => {
      if (hooks.onReady) hooks.onReady();
      video.play().catch(() => {
        video.muted = true;
        video.play().catch(() => {});
        if (isPreview && !isMutedPreview) unlockBtn.style.display = 'block';
      });
    }, { once: true });
    video.addEventListener('ended', () => {
      if (hasOwnAudio && hooks.onEnded) hooks.onEnded();
    }, { once: true });
    video.addEventListener('error', () => {
      if (hooks.onError) hooks.onError();
    }, { once: true });
    return video;
  }

  function showCard(alert, durSec, hooks = {}) {
    clearTimeout(holdTimer);
    clearTimeout(outroTimer);
    if (alert.alertStyle === 'audio-only') {
      clearMediaNodes(media);
      cardS.classList.remove('rd-in', 'rd-out', 'rd-show');
      cardG.classList.remove('rd-in', 'rd-out', 'rd-show');
      if (fsBox) {
        fsBox.classList.remove('rd-in', 'rd-out', 'rd-show', 'rd-fs-loaded');
        clearMediaNodes(fsBox);
      }
      return;
    }

    const hasVideo = isVideoMediaUrl(alert.imageUrl);

    if (fsBox && alert.imageUrl && alert.overlayPosition === 'fullscreen') {
      clearMediaNodes(media);
      cardS.classList.remove('rd-in', 'rd-out', 'rd-show');
      cardG.classList.remove('rd-in', 'rd-out', 'rd-show');
      clearMediaNodes(fsBox);
      fsBox.classList.remove('rd-out', 'rd-in', 'rd-fs-loaded');
      if (hasVideo) {
        const fsVideo = createOverlayVideo(alert, {
          onDuration: hooks.onDuration,
          onReady: () => { fsBox.classList.add('rd-fs-loaded'); },
          onEnded: hooks.onEnded,
          onError: () => {
            clearMediaNodes(fsBox);
            fsBox.classList.remove('rd-show', 'rd-fs-loaded');
            if (hooks.onEnded) hooks.onEnded();
          },
        });
        fsBox.appendChild(fsVideo);
      } else {
        const fsImg = new Image();
        fsImg.alt = '';
        loadImageWithCache(
          alert.imageUrl,
          fsImg,
          () => { fsBox.classList.add('rd-fs-loaded'); },
          () => { fsImg.remove(); fsBox.classList.remove('rd-show', 'rd-fs-loaded'); }
        );
        fsBox.appendChild(fsImg);
      }
      fsBox.classList.add('rd-show');
      void fsBox.offsetWidth;
      fsBox.classList.add('rd-in');
      return;
    }

    if (fsBox) {
      fsBox.classList.remove('rd-in', 'rd-out', 'rd-show', 'rd-fs-loaded');
      clearMediaNodes(fsBox);
    }

    slot.setAttribute('data-pos', resolveSlotPosition(alert));
    root.style.setProperty('--rd-accent', alert.accentColor || (alert.imageUrl ? '#b38aff' : '#53FC18'));

    const isGif = Boolean(alert.imageUrl);
    const isMinimal = alert.alertStyle === 'minimal-toast';
    const card = isGif ? cardG : cardS;
    const other = isGif ? cardS : cardG;
    const size = previewRewardSizes?.[isGif?'gif':'sound'] ?? safeSize(alert.overlaySize);
    card.style.setProperty('--rd-scale',String(size/100));
    card.style.setProperty('--rd-bg-opacity',safeOpacity(appearance[(isGif?'gif':'sound')+'_overlay_opacity']??alert.overlayOpacity)+'%');

    other.classList.remove('rd-in', 'rd-out', 'rd-show');

    const isHot = Number(alert.comboCount || 1) >= 3;
    const who = '@' + String(alert.redeemerUsername || 'Viewer').replace(/^@+/, '');
    const costLabel = alert.cost ? Number(alert.cost).toLocaleString() + ' pts' : '';
    const comboLabel = Number(alert.comboCount || 1) >= 2 ? '🔥 ' + Number(alert.comboCount) + 'x COMBO' : '';
    const secs = Math.max(1.5, Number(durSec || 4));

    card.classList.toggle('rd-hot', isHot);
    card.classList.toggle('rd-minimal', isMinimal);

    if (isGif) {
      clearMediaNodes(media);
      media.classList.remove('rd-media-loaded');
      ph.style.display = '';
      const tagEl = document.getElementById('rd-g-tag');
      const mediaTag = hasVideo ? 'MP4' : ((alert.previewSample||/\.gif(?:$|\?)/i.test(alert.imageUrl)) ? 'GIF' : 'MEDIA');
      if (tagEl) tagEl.textContent = mediaTag;
      const emblem = document.getElementById('rd-g-emblem');
      if (emblem) emblem.textContent = mediaTag;

      if (hasVideo) {
        const vidFg = createOverlayVideo(alert, {
          onDuration: hooks.onDuration,
          onReady: () => { if (vidFg.parentNode === media) media.classList.add('rd-media-loaded'); },
          onEnded: hooks.onEnded,
          onError: () => {
            if (vidFg.parentNode !== media) return;
            clearMediaNodes(media);
            media.classList.remove('rd-media-loaded');
            if (hooks.onEnded) hooks.onEnded();
          },
        });
        vidFg.className = 'rd-media-fg';
        media.insertBefore(vidFg, media.firstChild);
      } else {
        const imgFg = new Image();
        imgFg.className = 'rd-media-fg';
        imgFg.alt = alert.rewardTitle || 'Alert';
        loadImageWithCache(
          alert.imageUrl,
          imgFg,
          () => {
            if (imgFg.parentNode !== media) return;
            media.classList.add('rd-media-loaded');
          },
          () => {
            if (imgFg.parentNode !== media) return;
            imgFg.remove();
            media.classList.remove('rd-media-loaded');
          }
        );
        media.insertBefore(imgFg, media.firstChild);
      }

      document.getElementById('rd-g-who').textContent = who;
      document.getElementById('rd-g-name').textContent = alert.rewardTitle || alert.soundTitle || 'Alert';
      document.getElementById('rd-g-chip').textContent = costLabel;
      document.getElementById('rd-g-combo').textContent = comboLabel;
    } else {
      clearMediaNodes(media);
      document.getElementById('rd-s-who').textContent = who;
      document.getElementById('rd-s-name').textContent = alert.soundTitle || alert.rewardTitle || 'Sound Alert';
      document.getElementById('rd-s-chip').textContent = costLabel;
      document.getElementById('rd-s-combo').textContent = comboLabel;
      document.getElementById('rd-s-status').textContent = alert.isMystery ? 'MYSTERY' : 'PLAYING';
      document.getElementById('rd-s-len').textContent = fmtSeconds(secs);
    }

    card.style.setProperty('--dur', secs.toFixed(2) + 's');
    card.classList.remove('rd-out', 'rd-in');
    card.classList.add('rd-show');
    void card.offsetWidth;
    card.classList.add('rd-in');
  }

  function updateCardDuration(durSec, maxSec) {
    const secs = Math.min(maxSec, Math.max(1.5, Number(durSec || 4)));
    cardS.style.setProperty('--dur', secs.toFixed(2) + 's');
    cardG.style.setProperty('--dur', secs.toFixed(2) + 's');
    const lenEl = document.getElementById('rd-s-len');
    if (lenEl) lenEl.textContent = fmtSeconds(secs);
  }

  function hideCards() {
    clearTimeout(outroTimer);
    [cardS, cardG, fsBox].forEach((el) => {
      if (!el) return;
      if (!el.classList.contains('rd-show')) return;
      el.classList.remove('rd-in');
      el.classList.add('rd-out');
    });
    outroTimer = setTimeout(() => {
      [cardS, cardG, fsBox].forEach((el) => {
        if (el) el.classList.remove('rd-out', 'rd-show', 'rd-fs-loaded');
      });
      clearMediaNodes(fsBox);
      clearMediaNodes(media);
    }, 450);
  }

  function playSingleAlert(alert) {
    return new Promise((resolve) => {
      const maxSec = Math.max(2, Number(alert.maxDurationSec || 15));
      const maxMs = maxSec * 1000;
      const shownAt = Date.now();
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        finishCurrent = null;
        clearTimeout(currentTimer);
        if (activeQueueStop) {
          const stop = activeQueueStop;
          activeQueueStop = null;
          stop();
        }
        const elapsed = Date.now() - shownAt;
        // Only the visual stays on screen. A new sound can start as soon as this one ends.
        if (!queue.length) holdTimer = setTimeout(hideCards, Math.max(0, 1800 - elapsed));
        else hideCards();
        acknowledge(alert);
        resolve();
      };
      finishCurrent = finish;

      const hasVideoNoAudio = isVideoMediaUrl(alert.imageUrl) && !alert.audioUrl && !isMutedPreview;
      const noAudioMs = maxSec < 15 ? maxMs : 3500;
      const imageOnly = alert.imageUrl && !alert.audioUrl && !hasVideoNoAudio;
      showCard(alert, imageOnly ? noAudioMs / 1000 : Math.min(maxSec, 4), {
        onDuration: (realSec) => updateCardDuration(realSec, maxSec),
        onEnded: finish,
      });

      currentTimer = setTimeout(finish, maxMs);

      if (hasVideoNoAudio) {
        return;
      }

      if (!alert.audioUrl || isMutedPreview) {
        setTimeout(finish, noAudioMs);
        return;
      }

      activeQueueStop = startSoundPlayback(
        alert.audioUrl,
        alert.volume,
        finish,
        (realSec) => updateCardDuration(realSec, maxSec), alert
      );
    });
  }

  async function pumpQueue() {
    if (isPlaying || paused) return;
    const next = queue.shift();
    if (!next) return;
    isPlaying = true;
    await playSingleAlert(next);
    isPlaying = false;
    pumpQueue();
  }

  function handleAlert(alert) {
    if (!alert || typeof alert !== 'object') return;
    if (paused) { acknowledge(alert); return; }
    warmAlertMedia(alert);
    if (alert.queueMode === 'overlap' && alert.audioUrl) {
      const maxSec = Math.max(2, Number(alert.maxDurationSec || 15));
      if (!isMutedPreview) {
        let timer;
        const stop = startSoundPlayback(
          alert.audioUrl,
          alert.volume,
          () => {clearTimeout(timer); acknowledge(alert);},
          (realSec) => updateCardDuration(realSec, maxSec), alert
        );
        timer = setTimeout(stop, maxSec * 1000);
      }
      showCard(alert, Math.min(maxSec, 3.5));
      clearTimeout(overlapHideTimer);
      overlapHideTimer = setTimeout(hideCards, 3600);
      return;
    }
    if (queue.length >= MAX_QUEUE_LENGTH) {
      acknowledge(alert);
      return;
    }
    queue.push(alert);
    pumpQueue();
  }

  // Optional custom compatibility adapters (postMessage / CustomEvent / window.showRedemption)
  function normalizeExternalRedemption(d) {
    return {
      redeemerUsername: d.user || d.redeemerUsername || 'Viewer',
      rewardTitle: d.title || d.rewardTitle || d.sound || 'Redemption',
      soundTitle: d.sound || d.soundTitle || '',
      imageUrl: d.gif || d.imageUrl || '',
      audioUrl: d.audio || d.audioUrl || '',
      cost: Number(d.cost || 0),
      maxDurationSec: Number(d.seconds || d.maxDurationSec || 5),
      alertStyle: d.alertStyle || 'neon-card',
      queueMode: d.queueMode || 'queue',
      overlaySize: safeSize(d.overlaySize),
      overlayOpacity: safeOpacity(d.overlayOpacity),
    };
  }
  window.showRedemption = (d) => handleAlert(normalizeExternalRedemption(d));
  window.addEventListener('message', (e) => {
    if(isPreview&&e.origin===window.location.origin&&e.source===window.parent&&e.data?.kbRewardSizes){
      const data=e.data.kbRewardSizes;
      previewRewardSizes={sound:safeSize(data.sound),gif:safeSize(data.gif)};applyAppearance(data);
      cardS.style.setProperty('--rd-bg-opacity',safeOpacity(data.sound_overlay_opacity)+'%');cardG.style.setProperty('--rd-bg-opacity',safeOpacity(data.gif_overlay_opacity)+'%');
      cardS.style.setProperty('--rd-scale',String(previewRewardSizes.sound/100));
      cardG.style.setProperty('--rd-scale',String(previewRewardSizes.gif/100));
      if(['sound','gif'].includes(data.sample)&&!isPlaying){
        // Purely local, silent preview using the same renderer. No server alert or asset fetch.
        let imageUrl='';
        if(data.sample==='gif'){
          const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
          const ctx=canvas.getContext('2d');
          ctx.fillStyle='#261a3e';ctx.fillRect(0,0,320,180);
          ctx.fillStyle='#b38aff';ctx.beginPath();ctx.arc(160,90,60,0,Math.PI*2);ctx.fill();
          ctx.fillStyle='#1b102d';ctx.font='bold 32px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('GIF',160,90);
          imageUrl=canvas.toDataURL('image/png');
        }
        showCard({redeemerUsername:'Preview Viewer',rewardTitle:data.sample==='gif'?'GIF Reward':'Sound Reward',imageUrl,cost:500,previewSample:true,accentColor:data.sample==='gif'?'#b38aff':'#53fc18',defaultOverlayPosition:data.position,alertStyle:'neon-card'},5);
        holdTimer=setTimeout(hideCards,5000);
      }
      return;
    }
    if (e.data && e.data.redemption) window.showRedemption(e.data.redemption);
  });
  window.addEventListener('redemption', (e) => {
    if (e.detail) window.showRedemption(e.detail);
  });

  if (!overlayKey) return;

  const socials=window.KBSocial?.player(document.body);
  let schedule,series=[],rotation=0,promoConfig;
  function cancelSeries(){
    series.forEach(clearTimeout);busyUntil=0;series=[];socials?.stop();
  }
  const activeCards=cfg=>window.KBSocial.ids.filter(id=>cfg.cards[id]?.name&&cfg.cards[id].enabled!==false);
  let busyUntil=0,engagementRunning=false,engagementWake,engagementAudio,pendingPromo;
  const engagementQueue=[];
  function stopEngagement(){
    clearTimeout(engagementWake);engagementWake=null;engagementQueue.length=0;engagementRunning=false;pendingPromo=null;
    if(engagementAudio){engagementAudio.pause();engagementAudio.src='';engagementAudio=null}
  }
  function drainEngagement(){
    clearTimeout(engagementWake);engagementWake=null;
    if(paused||engagementRunning)return;
    if(!engagementQueue.length){if(pendingPromo){const p=pendingPromo;pendingPromo=null;socialEvent(p)}return;}
    const wait=Math.max(0,busyUntil-Date.now());
    if(wait){engagementWake=setTimeout(drainEngagement,wait);return}
    const e=engagementQueue.shift();
    engagementRunning=true;busyUntil=Date.now()+window.KBSocial.duration+400;
    socials.show('kick',e.card,e.position,e.size,e.type);
    if(e.audioUrl&&!isMutedPreview){
      try{engagementAudio=new Audio(resolveMediaUrl(e.audioUrl));engagementAudio.volume=Math.max(0,Math.min(1,Number(e.volume??1)));engagementAudio.play().catch(()=>{})}catch{}
    }
    engagementWake=setTimeout(()=>{
      if(engagementAudio){engagementAudio.pause();engagementAudio.src='';engagementAudio=null}
      engagementRunning=false;busyUntil=0;drainEngagement();
    },window.KBSocial.duration+400);
  }
  function playCards(cfg,list,manual){
    if(!list.length)return;
    cancelSeries();
    const gap=window.KBSocial.duration+400;
    busyUntil=Date.now()+gap*list.length;
    list.forEach((id,i)=>series.push(setTimeout(()=>{
      if(manual||(!paused&&!document.hidden))socials.show(id,cfg.cards[id],cfg.position,cfg.size);
    },i*gap)));
  }
  function socialEvent(data){
    if(!socials||isPreview)return;
    if(data.engagement){
      const e=data.engagement;
      if(!paused&&['follow','subscribe','renew','gift','kicks'].includes(e.type)&&e.card?.name&&engagementQueue.length<8){
        engagementQueue.push(e);if(!engagementRunning)drainEngagement();
      }
      return;
    }
    if(engagementRunning&&(data.sequence||data.play)){pendingPromo=data;return}
    if(data.sequence)return playCards(data.sequence,activeCards(data.sequence),true);
    if(data.play){
      cancelSeries();busyUntil=Date.now()+window.KBSocial.duration+400;
      socials.show(data.play,data.card,data.position,data.size);
      return;
    }
    const cfg=data.config;
    if(!cfg)return;
    if(JSON.stringify(promoConfig)===JSON.stringify(cfg))return;
    clearInterval(schedule);if(!engagementRunning)cancelSeries();rotation=0;
    promoConfig=cfg;
    if(!cfg.auto)return;
    const ids=activeCards(cfg);
    if(!ids.length)return;
    schedule=setInterval(()=>{
      if(paused||document.hidden||Date.now()<busyUntil)return;
      const next=cfg.mode==='all'?ids:cfg.mode==='rotate'?[ids[rotation++%ids.length]]:[cfg.mode];
      playCards(cfg,next.filter(id=>ids.includes(id)),false);
    },cfg.minutes*60000);
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden){stopEngagement();cancelSeries()}});
  const funDirector=document.getElementById('kb-fun-director');
  const funTimers={director:null};
  function hideFun(key,el){clearTimeout(funTimers[key]);funTimers[key]=null;if(el)el.hidden=true}
  function showFun(key,el,duration){if(!el)return;clearTimeout(funTimers[key]);el.hidden=false;funTimers[key]=setTimeout(()=>hideFun(key,el),duration)}
  function stopFun(){hideFun('director',funDirector)}
  function funEvent(data){
    if(isPreview||!data||typeof data.type!=='string')return;
    if(data.type==='stop-all'){stopFun();return}
    if(data.type==='stop'){hideFun('director',funDirector);return}
    if(document.hidden)return;
    const duration=Math.max(1000,Math.min(Number(data.duration)||5000,30000));
    if(funDirector&&['siren','cinematic','fake-lag'].includes(data.type)){
      funDirector.setAttribute('data-effect',data.type);
      document.getElementById('kb-fun-effect-title').textContent=data.type==='siren'?'SIREN':data.type==='fake-lag'?'BUFFERING…':'';
      document.getElementById('kb-fun-effect-caption').textContent=data.type==='siren'?'STREAM EFFECT · STAY CALM':data.type==='fake-lag'?'SIMULATED LAG · JUST FOR FUN':'';
      showFun('director',funDirector,duration);
    }
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stopFun()});
  // The existing SSE hello advertises the build. No separate version polling.
  let targetBuild='', updateTimer=null, idleSince=0, lastReloadAt=0;
  const updateStorageKey='kb-overlay-last-update';
  try {lastReloadAt=Number(window.sessionStorage?.getItem(updateStorageKey))||0;}catch{}
  function hasOverlayWork() {
    const hijacked=document.getElementById('kb-hijack')?.hidden===false;
    return isPlaying || queue.length>0 || activeVoices.length>0 ||
      [cardS,cardG,fsBox].some(el=>el?.classList.contains('rd-show')) ||
      engagementRunning || engagementQueue.length>0 || Boolean(pendingPromo) ||
      busyUntil>Date.now() || hijacked || funTimers.director!==null;
  }
  function checkOverlayUpdate() {
    updateTimer=null;
    if(!targetBuild)return;
    const now=Date.now();
    if(hasOverlayWork()){idleSince=0;updateTimer=setTimeout(checkOverlayUpdate,500);return;}
    if(!idleSince)idleSince=now;
    // A quiet window avoids cutting off a newly-arrived alert, and storage prevents reload loops.
    const wait=Math.max(750-(now-idleSince),15000-(now-lastReloadAt),0);
    if(wait>0){updateTimer=setTimeout(checkOverlayUpdate,wait);return;}
    try {
      const next=localCfg ? new URL(localCfg.autoUpdateUrl) : new URL(window.location.href);
      if(!['http:','https:'].includes(next.protocol))return;
      if(localCfg){
        if(next.origin!==new URL(BASE_URL).origin || next.pathname!=='/overlay/'+encodeURIComponent(overlayKey))return;
        // Keep source positioning/options when moving the downloaded file to its hosted equivalent.
        for(const [key,value] of searchParams)next.searchParams.set(key,value);
        next.hash=window.location.hash;
      }
      next.searchParams.set('kbv',targetBuild);
      lastReloadAt=now;
      try{window.sessionStorage?.setItem(updateStorageKey,String(now));}catch{}
      window.location.replace(next.href);
    }catch{}
  }
  function noticeOverlayVersion(version) {
    if(isPreview || !validBuild(overlayBuild) || !validBuild(version) ||
      (localCfg&&!localCfg.autoUpdateUrl))return;
    if(version===overlayBuild){
      targetBuild='';idleSince=0;
      if(updateTimer!==null)clearTimeout(updateTimer);
      updateTimer=null;return;
    }
    if(targetBuild===version && updateTimer!==null)return;
    targetBuild=version;idleSince=0;
    if(updateTimer!==null)clearTimeout(updateTimer);
    updateTimer=setTimeout(checkOverlayUpdate,0);
  }

  let contextPlayer,contextLive={active:false},contextTestTimer=null;
  function showContext(data){if(isPreview||!window.KBContext)return;contextPlayer ||= window.KBContext.player(document.body);contextPlayer.show(data)}
  function cancelContextTest(){if(contextTestTimer!==null)clearTimeout(contextTestTimer);contextTestTimer=null}
  function onSseEvent(eventName, rawData) {
    let data = {};
    try { data = JSON.parse(rawData || '{}'); } catch { return; }
    if (eventName!=='hello' && targetBuild) idleSince=0;
    if(eventName==='appearance'){if(isPreview&&previewRewardSizes)return;applyAppearance(data);cardS.style.setProperty('--rd-bg-opacity',safeOpacity(data.sound_overlay_opacity)+'%');cardG.style.setProperty('--rd-bg-opacity',safeOpacity(data.gif_overlay_opacity)+'%');return;}
    if(eventName==='context'){cancelContextTest();contextLive=data;showContext(contextLive);return;}
    if(eventName==='context-test'){if(isPreview||contextLive.active||data.active!==true)return;cancelContextTest();showContext(data);contextTestTimer=setTimeout(()=>{contextTestTimer=null;showContext(contextLive)},5000);return;}
    if (eventName === 'cinematic') {
      const display=document.getElementById('kb-cinematic');
      if(display&&!isPreview&&typeof data.active==='boolean')display.hidden=!data.active;
      return;
    }
    if (eventName === 'hijack') {
      const display=document.getElementById('kb-hijack');
      if(display&&!isPreview&&typeof data.active==='boolean')display.hidden=!data.active;
      return;
    }
    if (eventName === 'social') return socialEvent(data);
    if (eventName === 'fun') return funEvent(data);
    if (eventName === 'hello') {
      queueToken = data.queueToken || '';
      paused = Boolean(data.paused);
      noticeOverlayVersion(data.overlayVersion);
    } else if (eventName === 'alert') {
      data._queueToken = queueToken;
      handleAlert(data);
    } else if (eventName === 'control') {
      if (['clear','skip','pause'].includes(data.action)) {stopEngagement();cancelSeries();}
      if (data.action === 'pause') paused = true;
      if (data.action === 'resume') {
        paused = false;
        pumpQueue();
      }
      if (data.action === 'clear') {
        for(const alert of queue) acknowledge(alert);
        queue.length = 0;
        clearTimeout(holdTimer);
        stopAllVoices();
        hideCards();
      }
      if (data.action === 'skip' || data.action === 'clear') {
        finishCurrent?.();
      }
    }
  }

  async function connectFetchStream(streamUrl) {
    while (true) {
      try {
        const res = await fetch(streamUrl, { headers: NGROK_HEADERS, cache: 'no-store' });
        if (!res.ok || !res.body) throw new Error('Stream error');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let sep;
          while ((sep = buf.indexOf('\n\n')) !== -1) {
            const block = buf.slice(0, sep);
            buf = buf.slice(sep + 2);
            let ev = 'message';
            const dataLines = [];
            for (const line of block.split(/\r?\n/)) {
              if (line.startsWith('event:')) ev = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length) onSseEvent(ev, dataLines.join('\n'));
          }
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  const streamUrl = `${BASE_URL}/api/overlay/${encodeURIComponent(overlayKey)}/events${isPreview ? '?preview=1&appearance=1' : '?appearance=1&social=1&engagement=1&hijack=1&queueack=1&fun=1&cinematic=1&context=1&contextTest=1'}${validBuild(overlayBuild)?'&build='+overlayBuild:''}`;
  if (NGROK_HEADERS) {
    connectFetchStream(streamUrl);
  } else {
    const es = new EventSource(streamUrl);
    es.addEventListener('appearance',(e)=>onSseEvent('appearance',e.data));
    es.addEventListener('social', (e) => onSseEvent('social', e.data));
    es.addEventListener('fun', (e) => onSseEvent('fun', e.data));
    es.addEventListener('context-test',(e)=>onSseEvent('context-test',e.data));
    es.addEventListener('context', (e) => onSseEvent('context', e.data));
    es.addEventListener('cinematic', (e) => onSseEvent('cinematic', e.data));
    es.addEventListener('hijack', (e) => onSseEvent('hijack', e.data));
    es.addEventListener('hello', (e) => onSseEvent('hello', e.data));
    es.addEventListener('alert', (e) => onSseEvent('alert', e.data));
    es.addEventListener('control', (e) => onSseEvent('control', e.data));
  }
})();
