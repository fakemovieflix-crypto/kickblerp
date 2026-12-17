    const slug = decodeURIComponent(window.location.pathname.split('/').filter(Boolean)[1] || '');
    let currentAudio = null;

    function esc(s) {
      return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function showClaims(status) {
      const banner = document.getElementById('claimBanner');
      const closed = status && status !== 'open';
      banner.hidden = !closed;
      banner.textContent = !closed ? '' : status === 'paused'
        ? 'Reward claiming is paused. You can still preview sounds here.'
        : status === 'partial' ? 'Some rewards may be unavailable. Check Kick before claiming.'
        : 'Reward availability is changing. Please wait a moment.';
      document.getElementById('boardIntro').textContent = closed ? 'Sound previews' : 'Preview sounds here, then redeem them with Channel Points on Kick!';
      document.getElementById('boardHelp').hidden = !!closed;
    }

    async function refreshClaims() {
      if (document.hidden) return;
      try {
        const response = await fetch('/api/public/board/' + encodeURIComponent(slug) + '?status=claims', {cache:'no-store'});
        if (response.ok) showClaims((await response.json()).claim_status);
      } catch { /* Keep the last confirmed state. */ }
    }

    async function load() {
      const res = await fetch('/api/public/board/' + encodeURIComponent(slug));
      const data = await res.json();
      if (!res.ok) {
        document.getElementById('boardGrid').innerHTML = '<div class="panel-card">' + esc(data.error || 'Channel not found') + '</div>';
        return;
      }
      showClaims(data.claim_status);
      document.getElementById('chTitle').textContent = data.channel.username + ' — Soundboard';
      document.getElementById('kickLink').href = 'https://kick.com/' + encodeURIComponent(data.channel.slug);
      const grid = document.getElementById('boardGrid');
      if (!data.rewards.length) {
        grid.innerHTML = '<div class="panel-card">No active sound rewards yet.</div>';
        return;
      }
      grid.innerHTML = data.rewards.map((r) => `
        <div class="card">
          <div class="card-accent" style="background:${esc(r.background_color || '#53FC18')}"></div>
          <div class="card-top">
            <div>
              <h4 class="card-title">${esc(r.title)}</h4>
              <div class="card-sub">${esc(r.description || r.sound_title || 'Sound alert')}</div>
            </div>
            <span class="cost-pill">${Number(r.cost).toLocaleString()} pts</span>
          </div>
          <div class="meta-row">
            ${r.chat_command ? `<span class="tag">${esc(r.chat_command)}</span>` : ''}
          </div>
          <div class="card-actions">
            <button class="btn btn-kick btn-sm" data-audio="${esc(r.sound_audio_url || '')}">▶ Preview Sound</button>
          </div>
        </div>
      `).join('');

      grid.querySelectorAll('[data-audio]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const src = btn.dataset.audio;
          if (!src) return;
          if (currentAudio) currentAudio.pause();
          currentAudio = new Audio(src);
          currentAudio.play();
        });
      });
    }
    load();
    setInterval(refreshClaims, 15000);
    document.addEventListener('visibilitychange', refreshClaims);
