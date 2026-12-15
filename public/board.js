    const slug = decodeURIComponent(window.location.pathname.split('/').filter(Boolean)[1] || '');
    let currentAudio = null;

    function esc(s) {
      return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    async function load() {
      const res = await fetch('/api/public/board/' + encodeURIComponent(slug));
      const data = await res.json();
      if (!res.ok) {
        document.getElementById('boardGrid').innerHTML = '<div class="panel-card">' + esc(data.error || 'Channel not found') + '</div>';
        return;
      }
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
            ${r.tts_enabled ? '<span class="tag">Supports TTS</span>' : ''}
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
