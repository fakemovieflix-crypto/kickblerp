(() => {
  const nav = document.getElementById('kbNav');
  const particles = document.getElementById('kbParticles');
  const activeCard = document.getElementById('activeFeatureCard');
  const frontCrest = document.getElementById('frontCardCrest');
  const frontNum = document.getElementById('frontCardNum');
  const backNum = document.getElementById('backCardNum');
  const backArt = document.getElementById('backCardArt');
  const backTitle = document.getElementById('backCardTitle');
  const backDesc = document.getElementById('backCardDesc');
  const miniPrev = document.getElementById('cardMiniPrev');
  const miniNext = document.getElementById('cardMiniNext');
  const dotsEl = document.getElementById('deckDots');

  // Floating ambient sound sparks
  if (particles && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (let i = 0; i < 16; i += 1) {
      const sp = document.createElement('span');
      sp.className = 'kb-spark' + (i % 3 === 0 ? ' violet' : '');
      sp.style.left = ((i * 7 + (i % 5) * 4) % 98) + '%';
      sp.style.animationDuration = (10 + (i % 7) * 2.2) + 's';
      sp.style.animationDelay = (-i * 1.1) + 's';
      particles.appendChild(sp);
    }
  }

  // Sticky nav + parallax sun
  const sun = document.querySelector('.kb-hero-sun');
  window.addEventListener('scroll', () => {
    if (nav) nav.classList.toggle('scrolled', window.scrollY > 36);
    if (sun) sun.style.transform = `translate3d(0, ${(window.scrollY * 0.14).toFixed(1)}px, 0)`;
  }, { passive: true });

  // Reveal sections on scroll
  const reveals = document.querySelectorAll('.kb-reveal');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add('visible');
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.16 });
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('visible'));
  }

  // Feature Deck Cards (Kamui Flip Carousel)
  const CARDS = [
    {
      num: '01 / 04',
      title: 'SOUND ENGINE',
      crest: '/logo.svg',
      art: `<svg viewBox="0 0 180 150" width="150" height="125" aria-hidden="true">
        <circle cx="90" cy="75" r="48" fill="#0b1f13" stroke="#53fc18" stroke-width="3"/>
        <rect x="60" y="62" width="10" height="28" rx="5" fill="#53fc18"/>
        <rect x="76" y="48" width="10" height="54" rx="5" fill="#86efac"/>
        <rect x="92" y="40" width="10" height="70" rx="5" fill="#53fc18"/>
        <rect x="108" y="55" width="10" height="40" rx="5" fill="#00d2ff"/>
      </svg>`,
      desc: 'Drag & drop MP3, WAV, OGG, or OPUS straight into any reward, trim on the waveform canvas, and layer multi-redeems with Web Audio.',
    },
    {
      num: '02 / 04',
      title: 'JUMPSCARE GIFS',
      crest: '/logo-red.svg',
      art: `<svg viewBox="0 0 180 150" width="150" height="125" aria-hidden="true">
        <rect x="26" y="25" width="128" height="96" rx="14" fill="#1e0812" stroke="#ff2e4c" stroke-width="3"/>
        <path d="M62 60 L82 70 M118 60 L98 70" stroke="#ff2e4c" stroke-width="5" stroke-linecap="round"/>
        <circle cx="72" cy="76" r="7" fill="#fff"/>
        <circle cx="108" cy="76" r="7" fill="#fff"/>
        <text x="90" y="106" text-anchor="middle" fill="#ff7b8f" font-size="13" font-weight="800">FULL SCREEN</text>
      </svg>`,
      desc: 'Trigger borderless Full-Screen Jumpscare GIFs without card UI, search live GIPHY/KLIPY memes with zero server RAM, and preserve natural aspect ratios.',
    },
    {
      num: '03 / 04',
      title: 'COMBOS & COOLDOWNS',
      crest: '/logo.svg',
      art: `<svg viewBox="0 0 180 150" width="150" height="125" aria-hidden="true">
        <polygon points="90,22 146,52 146,104 90,134 34,104 34,52" fill="#1b1038" stroke="#a855f7" stroke-width="3"/>
        <text x="90" y="79" text-anchor="middle" fill="#53fc18" font-size="26" font-weight="900">5x</text>
        <text x="90" y="102" text-anchor="middle" fill="#e9d5ff" font-size="11" font-weight="700">COMBO GUARD</text>
      </svg>`,
      desc: 'Stop repeat sound spam with per-user cooldowns (and auto-reject points on Kick), reward Mystery Sound Boxes, and fire hype streak multipliers.',
    },
    {
      num: '04 / 04',
      title: 'OBS + KICK SYNC',
      crest: '/logo.svg',
      art: `<svg viewBox="0 0 180 150" width="150" height="125" aria-hidden="true">
        <rect x="24" y="30" width="132" height="84" rx="12" fill="#091522" stroke="#00d2ff" stroke-width="3"/>
        <circle cx="90" cy="72" r="22" fill="none" stroke="#53fc18" stroke-width="3"/>
        <polygon points="84,61 104,72 84,83" fill="#53fc18"/>
        <rect x="64" y="122" width="52" height="8" rx="4" fill="#00d2ff"/>
      </svg>`,
      desc: 'One-click Kick Channel Point sync, custom corner or banner overlay placements, spoken viewer TTS quotes, and a live encrypted Cloud OBS source.',
    },
  ];

  let idx = 0;
  let flipped = true;

  function miniCardHtml(card) {
    return `<div class="kb-mini-inner">
      <img src="${card.crest}" alt="" width="54" height="54" />
      <span class="kb-mini-num">${card.num}</span>
      <strong class="kb-mini-title">${card.title}</strong>
    </div>`;
  }

  function renderDeck() {
    const cur = CARDS[idx];
    const prev = CARDS[(idx - 1 + CARDS.length) % CARDS.length];
    const next = CARDS[(idx + 1) % CARDS.length];
    if (frontCrest) frontCrest.src = cur.crest;
    if (frontNum) frontNum.textContent = cur.num;
    if (backNum) backNum.textContent = cur.num;
    if (backArt) backArt.innerHTML = cur.art;
    if (backTitle) backTitle.textContent = cur.title;
    if (backDesc) backDesc.textContent = cur.desc;
    if (miniPrev) miniPrev.innerHTML = miniCardHtml(prev);
    if (miniNext) miniNext.innerHTML = miniCardHtml(next);
    if (activeCard) activeCard.classList.toggle('flipped', flipped);
    if (dotsEl) {
      dotsEl.innerHTML = CARDS.map((c, i) =>
        `<button type="button" class="kb-dot ${i === idx ? 'active' : ''}" data-i="${i}" aria-label="Show ${c.title}"></button>`
      ).join('');
      dotsEl.querySelectorAll('.kb-dot').forEach((d) => {
        d.addEventListener('click', () => {
          idx = Number(d.dataset.i);
          flipped = true;
          renderDeck();
        });
      });
    }
  }

  function stepDeck(delta) {
    idx = (idx + delta + CARDS.length) % CARDS.length;
    flipped = false;
    renderDeck();
    setTimeout(() => {
      flipped = true;
      renderDeck();
    }, 180);
  }

  activeCard?.addEventListener('click', () => {
    flipped = !flipped;
    renderDeck();
  });
  document.getElementById('btnCardPrev')?.addEventListener('click', () => stepDeck(-1));
  document.getElementById('btnDeckPrev')?.addEventListener('click', () => stepDeck(-1));
  document.getElementById('btnCardNext')?.addEventListener('click', () => stepDeck(1));
  document.getElementById('btnDeckNext')?.addEventListener('click', () => stepDeck(1));
  renderDeck();

  // Interactive Angry / Activated Orb Demo in Summon section
  const portalFrame = document.querySelector('.kb-portal-frame');
  const orbImg = document.getElementById('summonMascotImg');
  const stateLabel = document.getElementById('summonMascotState');
  const toggleBtn = document.getElementById('btnToggleMascotDemo');
  let angryDemo = false;
  toggleBtn?.addEventListener('click', () => {
    angryDemo = !angryDemo;
    if (orbImg) orbImg.src = angryDemo ? '/logo-red.svg' : '/logo.svg';
    if (portalFrame) portalFrame.classList.toggle('angry', angryDemo);
    if (stateLabel) stateLabel.textContent = angryDemo ? 'ANGRY · KICK OR OBS DISCONNECTED' : 'ACTIVE · KICK & OBS ONLINE';
    toggleBtn.textContent = angryDemo ? 'Restore Active Normal State' : 'Preview Disconnected State';
  });
})();
