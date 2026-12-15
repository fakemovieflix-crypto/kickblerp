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

  const queue = [];
  let isPlaying = false;
  let paused = false;
  let currentAudio = null;
  let currentTimer = null;

  unlockBtn.addEventListener('click', () => {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    unlockBtn.style.display = 'none';
  });

  function showCard(alert) {
    const isHot = Number(alert.comboCount || 1) >= 3;
    stage.className = `stage style-${alert.alertStyle || 'neon-card'}`;
    card.className = `alert-card style-${alert.alertStyle || 'neon-card'}${isHot ? ' hot-combo' : ''} visible`;
    card.style.setProperty('--accent', alert.accentColor || '#53FC18');

    if (alert.imageUrl) {
      thumb.innerHTML = `<img src="${alert.imageUrl}" alt="" style="width:100%;height:100%;border-radius:12px;object-fit:cover;" />`;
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
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function speakTts(text, rate = 1.0) {
    return new Promise((resolve) => {
      if (!text || typeof window.speechSynthesis === 'undefined') return resolve();
      try {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(text);
        utt.rate = Math.min(2, Math.max(0.6, Number(rate || 1.0)));
        utt.onend = () => resolve();
        utt.onerror = () => resolve();
        window.speechSynthesis.speak(utt);
      } catch {
        resolve();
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
        if (currentAudio) {
          currentAudio.pause();
          currentAudio = null;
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

      const audio = new Audio(alert.audioUrl);
      audio.volume = Math.min(1, Math.max(0, Number(alert.volume ?? 0.85)));
      currentAudio = audio;

      audio.addEventListener('ended', finish, { once: true });
      audio.addEventListener('error', finish, { once: true });
      audio.play().catch(() => {
        if (isPreview) unlockBtn.style.display = 'block';
        setTimeout(finish, 2000);
      });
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
    if (alert.queueMode === 'overlap' && alert.audioUrl) {
      // Overlap mode: play sound immediately without waiting in queue
      if (!isMutedPreview) {
        const audio = new Audio(alert.audioUrl);
        audio.volume = Math.min(1, Math.max(0, Number(alert.volume ?? 0.85)));
        audio.play().catch(() => {
          if (isPreview) unlockBtn.style.display = 'block';
        });
      }
      showCard(alert);
      clearTimeout(handleAlert._hideTimer);
      handleAlert._hideTimer = setTimeout(hideCard, 3500);
      if (alert.ttsText && !isMutedPreview) speakTts(alert.ttsText, alert.ttsRate);
      return;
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
    }
    if (data.action === 'skip' || data.action === 'clear') {
      if (currentAudio) {
        currentAudio.pause();
        currentAudio.dispatchEvent(new Event('ended'));
      }
      if (typeof window.speechSynthesis !== 'undefined') window.speechSynthesis.cancel();
    }
  });
})();
