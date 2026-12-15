(function () {
  const parts = window.location.pathname.split('/').filter(Boolean);
  const overlayKey = parts[1] || '';
  const searchParams = new URLSearchParams(window.location.search);
  const isPreview = searchParams.get('preview') === '1';
  const isMutedPreview = isPreview && searchParams.get('sound') !== '1';

  const stage = document.getElementById('stage');
  const card = document.getElementById('alertCard');
  const thumb = document.getElementById('alertThumb');
  const headline = document.getElementById('alertHeadline');
  const sub = document.getElementById('alertSub');
  const ttsEl = document.getElementById('alertTts');
  const unlockBtn = document.getElementById('unlockBtn');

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

  async function loadAudioEntry(url) {
    if (!url) return null;
    const cached = getCachedMedia(url);
    if (cached) return cached;
    if (mediaInFlight.has(url)) return mediaInFlight.get(url);

    const pending = (async () => {
      try {
        const res = await fetch(url, { cache: 'force-cache' });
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

  function warmAlertMedia(alert) {
    if (alert?.audioUrl && !isMutedPreview) {
      loadAudioEntry(alert.audioUrl);
    }
    if (alert?.imageUrl) {
      const img = new Image();
      img.src = alert.imageUrl;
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

  function startSoundPlayback(audioUrl, volume, onEnded) {
    let stopped = false;
    const finishOnce = () => {
      if (stopped) return;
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
      const entry = await loadAudioEntry(audioUrl);
      if (stopped) return;
      const ctx = await ensureAudioUnlocked();
      if (stopped) return;

      if (ctx && ctx.state === 'running' && entry?.audioBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = entry.audioBuffer;
        const gain = ctx.createGain();
        gain.gain.value = Math.min(1.5, Math.max(0, Number(volume ?? 0.85)));
        src.connect(gain);
        gain.connect(ctx.destination);
        voiceStop = () => {
          src.onended = null;
          try { src.stop(); } catch {}
          try { src.disconnect(); gain.disconnect(); } catch {}
        };
        src.onended = () => {
          removeVoice(voice);
          try { src.disconnect(); gain.disconnect(); } catch {}
          finishOnce();
        };
        try {
          src.start(0);
          return;
        } catch {
          removeVoice(voice);
        }
      }

      const audio = new Audio(entry?.blobUrl || audioUrl);
      audio.volume = Math.min(1, Math.max(0, Number(volume ?? 0.85)));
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
    })();

    return voice.stop;
  }

  function showCard(alert) {
    const isHot = Number(alert.comboCount || 1) >= 3;
    stage.className = `stage style-${alert.alertStyle || 'neon-card'}`;
    card.className = `alert-card style-${alert.alertStyle || 'neon-card'}${isHot ? ' hot-combo' : ''} visible`;
    card.style.setProperty('--accent', alert.accentColor || '#53FC18');

    if (alert.imageUrl) {
      thumb.innerHTML = `<img src="${escapeHtml(alert.imageUrl)}" alt="" style="width:100%;height:100%;border-radius:12px;object-fit:cover;" />`;
    } else {
      thumb.textContent = alert.isMystery ? '🎲' : '🔊';
    }

    const comboHtml = Number(alert.comboCount || 1) >= 2
      ? `<span class="combo-pill">🔥 ${Number(alert.comboCount)}x COMBO!</span>`
      : '';
    headline.innerHTML = `<span class="user">${escapeHtml(alert.redeemerUsername || 'Viewer')}</span> redeemed ${escapeHtml(alert.rewardTitle || 'Sound')}${comboHtml}`;
    sub.textContent = `${alert.isMystery ? '🎲 Mystery: ' : ''}${alert.soundTitle || 'Alert'}${alert.cost ? ` · ${alert.cost} Kick pts` : ''}`;
    ttsEl.textContent = alert.ttsText ? `"${alert.ttsText}"` : (alert.userInput ? `"${alert.userInput}"` : '');
  }

  function hideCard() {
    card.classList.remove('visible');
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function speakTts(text, rate = 1.0) {
    return new Promise((resolve) => {
      if (!text || typeof window.speechSynthesis === 'undefined') return resolve();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(safety);
        resolve();
      };
      const safety = setTimeout(finish, 15000);
      try {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(text);
        utt.rate = Math.min(2, Math.max(0.6, Number(rate || 1.0)));
        utt.onend = finish;
        utt.onerror = finish;
        window.speechSynthesis.speak(utt);
      } catch {
        finish();
      }
    });
  }

  function playSingleAlert(alert) {
    return new Promise((resolve) => {
      showCard(alert);
      const maxMs = Math.max(1500, Number(alert.maxDurationSec || 15) * 1000);
      let settled = false;

      const finish = async () => {
        if (settled) return;
        settled = true;
        clearTimeout(currentTimer);
        if (activeQueueStop) {
          const stop = activeQueueStop;
          activeQueueStop = null;
          stop();
        }
        if (alert.ttsText && !isMutedPreview) {
          await speakTts(alert.ttsText, alert.ttsRate);
        }
        setTimeout(() => {
          hideCard();
          resolve();
        }, 450);
      };

      currentTimer = setTimeout(finish, maxMs);

      if (!alert.audioUrl || isMutedPreview) {
        setTimeout(finish, alert.ttsText && !isMutedPreview ? 300 : 2200);
        return;
      }

      activeQueueStop = startSoundPlayback(alert.audioUrl, alert.volume, finish);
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
    if (paused) return;
    warmAlertMedia(alert);
    if (alert.queueMode === 'overlap' && alert.audioUrl) {
      // Overlap mode: mix immediately via cached Web Audio / Blob without queuing lag
      if (!isMutedPreview) {
        startSoundPlayback(alert.audioUrl, alert.volume);
      }
      showCard(alert);
      clearTimeout(handleAlert._hideTimer);
      handleAlert._hideTimer = setTimeout(hideCard, 3500);
      if (alert.ttsText && !isMutedPreview) speakTts(alert.ttsText, alert.ttsRate);
      return;
    }
    if (queue.length >= MAX_QUEUE_LENGTH) {
      queue.shift();
    }
    queue.push(alert);
    pumpQueue();
  }

  const es = new EventSource(`/api/overlay/${encodeURIComponent(overlayKey)}/events${isPreview ? '?preview=1' : ''}`);
  es.addEventListener('hello', (e) => {
    const data = JSON.parse(e.data || '{}');
    paused = Boolean(data.paused);
  });
  es.addEventListener('alert', (e) => {
    const alert = JSON.parse(e.data);
    handleAlert(alert);
  });
  es.addEventListener('control', (e) => {
    const data = JSON.parse(e.data || '{}');
    if (data.action === 'pause') paused = true;
    if (data.action === 'resume') {
      paused = false;
      pumpQueue();
    }
    if (data.action === 'clear') {
      queue.length = 0;
      stopAllVoices();
    }
    if (data.action === 'skip' || data.action === 'clear') {
      if (activeQueueStop) {
        const stop = activeQueueStop;
        activeQueueStop = null;
        stop();
      }
      if (typeof window.speechSynthesis !== 'undefined') window.speechSynthesis.cancel();
    }
  });
})();
