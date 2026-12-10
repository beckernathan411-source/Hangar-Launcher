const $ = s => document.querySelector(s);
const ACC = ['#7b93ff', '#2fd18b', '#ff6b81', '#f5a524', '#c084fc', '#22d3ee', '#f97316', '#ec4899'];
const STATUS_LABELS = {
  backlog: '🎯 À faire',
  playing: '🕹 En cours',
  done: '✅ Terminé',
  '100': '🏆 100 %',
  dropped: '⏸ Abandonné'
};
const SOCIAL_HOST = 'hangar-social-server.onrender.com';
const SOCIAL_URL = `https://${SOCIAL_HOST}`;

let games = [];
let collections = [];
let runningIds = new Set();
let tab = 'Tous';
let q = '';
let qf = 'all';
let statusF = '';
let tagF = '';
let colF = '';
let busy = false;
let inspectedId = null;
let selectedRating = 0;
let toastTimer = null;
let bigPicture = false;
let bpIndex = 0;
let bpFocusAction = 0;
let bpBootTimer = null;
let padConnected = false;
let padTimer = null;
let lastPadAction = 0;
let lastGuideToggle = 0;
let hoveredCard = null;

let selectMode = false;
let selectedIds = new Set();
let cmdOpen = false;
let cmdIndex = 0;
let breakTimer = null;

let socialToken = localStorage.getItem('hangar_social_token') || '';
let socialProfile = null;
let activeChatFriend = '';
let chatHistory = [];
let socialWs = null;
let unreadMessages = 0;

let S = {
  accent: ACC[0],
  theme: 'nebula',
  ratio: 'portrait',
  size: 175,
  gap: 18,
  radius: 15,
  sort: 'name',
  view: 'grid',
  showContinue: true,
  showHero: true,
  showProgress: true,
  compact: false,
  anim: true,
  holo: true,
  gridFx: false,
  glass: true,
  bpSound: true,
  breakReminder: '0',
  minimize: false,
  restoreOnExit: false,
  showPlayPill: true,
  showLaunchedBadge: true,
  showRating: true,
  confirmStop: false,
  fastLaunch: false,
  onlyLocal: false,
  hiddenStores: []
};

/* --- Effet visuel Confettis / Particules --- */
function launchConfetti() {
  if (!S.anim) return;
  const canvas = $('#fxCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const colors = [S.accent, '#22d3ee', '#2fd18b', '#fbbf24', '#f472b6'];
  const pieces = Array.from({ length: 75 }, () => ({
    x: canvas.width * (0.2 + Math.random() * 0.6),
    y: canvas.height * 0.35,
    vx: (Math.random() - 0.5) * 11,
    vy: -Math.random() * 10 - 3,
    size: 5 + Math.random() * 6,
    color: colors[Math.floor(Math.random() * colors.length)],
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.25
  }));

  let frame = 0;
  function step() {
    frame++;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.32;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = Math.max(0, 1 - frame / 95);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
      ctx.restore();
    }
    if (frame < 95) requestAnimationFrame(step);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  requestAnimationFrame(step);
}

/* --- Audio Mode Console --- */
const bpAudio = {
  ctx: null,
  ensure() {
    if (!S.bpSound) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  },
  tone(freq, { type = 'sine', dur = 0.12, gain = 0.08, delay = 0, slideTo = null } = {}) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  },
  bootMusic() {
    if (!S.bpSound) return;
    [146.83, 220.0, 277.18, 329.63].forEach((f, i) => {
      this.tone(f, { type: 'triangle', dur: 1.45, gain: 0.045, delay: i * 0.05 });
    });
    const notes = [293.66, 369.99, 440.0, 587.33, 659.25, 880.0];
    notes.forEach((f, i) => {
      this.tone(f, {
        type: i === notes.length - 1 ? 'sine' : 'triangle',
        dur: i === notes.length - 1 ? 0.75 : 0.24,
        gain: i === notes.length - 1 ? 0.08 : 0.055,
        delay: 0.14 + i * 0.11
      });
    });
  },
  move() { this.tone(520, { type: 'sine', dur: 0.065, gain: 0.06, slideTo: 640 }); },
  tab() {
    this.tone(392, { type: 'triangle', dur: 0.11, gain: 0.065 });
    this.tone(587.33, { type: 'sine', dur: 0.16, gain: 0.06, delay: 0.055 });
  },
  fav(on) {
    if (on) {
      this.tone(587.33, { type: 'sine', dur: 0.12, gain: 0.07 });
      this.tone(880, { type: 'sine', dur: 0.22, gain: 0.075, delay: 0.07 });
    } else {
      this.tone(440, { type: 'sine', dur: 0.14, gain: 0.06, slideTo: 330 });
    }
  },
  launch() {
    this.tone(330, { type: 'triangle', dur: 0.14, gain: 0.07 });
    this.tone(440, { type: 'triangle', dur: 0.16, gain: 0.075, delay: 0.08 });
    this.tone(659.25, { type: 'sine', dur: 0.36, gain: 0.08, delay: 0.16 });
  },
  stop() { this.tone(420, { type: 'sine', dur: 0.16, gain: 0.07, slideTo: 210 }); },
  exit() {
    this.tone(523.25, { type: 'triangle', dur: 0.12, gain: 0.06 });
    this.tone(349.23, { type: 'sine', dur: 0.2, gain: 0.06, delay: 0.07, slideTo: 261.63 });
  }
};

function syncSoundButton() {
  const btn = $('#bpSoundToggle');
  if (!btn) return;
  const on = S.bpSound !== false;
  btn.textContent = on ? '🔊 Sons ON' : '🔇 Muet';
  btn.classList.toggle('muted', !on);
}

const esc = s =>
  String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

const hue = s => Math.abs([...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)) % 360;
const bgOf = n => {
  const h = hue(n);
  return `linear-gradient(145deg,hsl(${h} 55% 35%),hsl(${(h + 50) % 360} 60% 45%))`;
};

const ago = t => {
  if (!t) return 'jamais joué';
  const d = Math.floor((Date.now() - t) / 864e5);
  return d < 1 ? 'joué aujourd’hui' : d === 1 ? 'joué hier' : `joué il y a ${d} j`;
};

const dur = s => {
  if (!s || s < 60) return '';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
};

const durFull = s => (!s || s < 1 ? 'Aucun temps enregistré' : dur(s) || `${s} s`);

function toast(msg) {
  const el = $('#t');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2800);
}

const saveS = () => api.saveSettings({ ...S, collections });

function closeAllDrawers() {
  $('#dr').classList.remove('on');
  $('#statsDr').classList.remove('on');
  $('#socialDr').classList.remove('on');
  closeInfo();
}

function setupBreakReminder() {
  clearInterval(breakTimer);
  const mins = Number(S.breakReminder || 0);
  if (!mins) return;
  breakTimer = setInterval(() => {
    if (runningIds.size > 0) {
      toast(`☕ Rappel bien-être : tu joues depuis ${mins >= 60 ? `${mins / 60} h` : `${mins} min`}, pense à faire une pause !`);
    }
  }, mins * 60 * 1000);
}

function applySettings() {
  const root = document.documentElement.style;
  root.setProperty('--accent', S.accent);
  root.setProperty('--size', `${S.size}px`);
  root.setProperty('--gap', `${S.gap || 18}px`);
  root.setProperty('--radius', `${S.radius ?? 15}px`);
  const ratios = { portrait: '2 / 3', square: '1 / 1', wide: '16 / 9' };
  root.setProperty('--ratio', ratios[S.ratio] || '2 / 3');

  document.body.dataset.theme = S.theme || 'nebula';
  document.body.classList.toggle('compact', !!S.compact);
  document.body.classList.toggle('noanim', !S.anim);
  document.body.classList.toggle('holo', S.holo !== false);
  document.body.classList.toggle('gridfx', !!S.gridFx);
  document.body.classList.toggle('noglass', S.glass === false);
  $('#vw').textContent = S.view === 'grid' ? 'Liste' : 'Grille';
  syncSoundButton();
  setupBreakReminder();
}

function getFilteredGames() {
  let list = games.filter(g => (tab === 'Masqués' ? g.hidden : !g.hidden && !S.hiddenStores.includes(g.store)));

  if (tab === 'Favoris') list = list.filter(g => g.fav);
  else if (tab === 'Récents') list = list.filter(g => g.last);
  else if (tab === 'Collections') list = list.filter(g => Array.isArray(g.collections) && g.collections.length > 0);
  else if (!['Tous', 'Masqués'].includes(tab)) list = list.filter(g => g.store === tab);

  if (S.onlyLocal) list = list.filter(g => !!(g.cwd || g.exe));

  if (qf === 'running') list = list.filter(g => runningIds.has(g.id));
  else if (qf === 'gamepad') list = list.filter(g => !!g.gamepad);
  else if (qf === 'pinned') list = list.filter(g => g.pinned);
  else if (qf === 'backlog') list = list.filter(g => g.status === 'backlog');
  else if (qf === 'unplayed') list = list.filter(g => !g.play && !g.last);
  else if (qf === 'played') list = list.filter(g => g.play > 0 || g.last > 0);
  else if (qf === 'long') list = list.filter(g => g.play >= 36000);
  else if (qf === 'missing') list = list.filter(g => !!g.missing);

  if (statusF) list = list.filter(g => g.status === statusF);
  if (tagF) list = list.filter(g => Array.isArray(g.tags) && g.tags.includes(tagF));
  if (colF) list = list.filter(g => Array.isArray(g.collections) && g.collections.includes(colF));

  if (q) {
    list = list.filter(
      g =>
        g.name.toLowerCase().includes(q) ||
        g.store.toLowerCase().includes(q) ||
        (g.note || '').toLowerCase().includes(q) ||
        (g.tags || []).some(t => t.toLowerCase().includes(q)) ||
        (g.collections || []).some(c => c.toLowerCase().includes(q))
    );
  }

  const sortBy = tab === 'Récents' ? 'last' : S.sort;
  list.sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;

    if (sortBy === 'fav') return ((b.fav ? 1 : 0) - (a.fav ? 1 : 0)) || a.name.localeCompare(b.name, 'fr');
    if (sortBy === 'last') return b.last - a.last;
    if (sortBy === 'play') return b.play - a.play;
    if (sortBy === 'rating') return (b.rating || 0) - (a.rating || 0) || a.name.localeCompare(b.name, 'fr');
    if (sortBy === 'store') return a.store.localeCompare(b.store, 'fr') || a.name.localeCompare(b.name, 'fr');
    return a.name.localeCompare(b.name, 'fr');
  });

  return list;
}

function updateSummary() {
  const visible = games.filter(g => !g.hidden && !S.hiddenStores.includes(g.store));
  const shown = getFilteredGames().length;
  $('#st').textContent = shown === visible.length ? `${visible.length} jeux` : `${shown} / ${visible.length} jeux`;

  const totalSec = visible.reduce((sum, g) => sum + (g.play || 0), 0);
  const doneCount = visible.filter(g => g.status === 'done' || g.status === '100').length;
  const pct = visible.length ? Math.round((doneCount / visible.length) * 100) : 0;

  $('#totPlay').textContent = [
    runningIds.size ? `${runningIds.size} lancé${runningIds.size > 1 ? 's' : ''}` : '',
    S.showProgress !== false && visible.length ? `Terminés : ${doneCount}/${visible.length} (${pct} %)` : '',
    totalSec >= 60 ? `Cumul : ${dur(totalSec)}` : ''
  ]
    .filter(Boolean)
    .join(' · ');
}

function updateBulkBar() {
  $('#selectModeBtn').classList.toggle('activeBtn', selectMode);
  $('#bulkBar').style.display = selectMode ? 'flex' : 'none';
  if (!selectMode) return;
  $('#bulkCount').textContent = `${selectedIds.size} jeu${selectedIds.size > 1 ? 'x' : ''} sélectionné${selectedIds.size > 1 ? 's' : ''}`;
  $('#bulkCol').innerHTML =
    `<option value="">Ajouter à une collection…</option>` +
    collections.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
}

function renderContinueRow() {
  const wrap = $('#continueWrap');
  if (S.showContinue === false || q || qf !== 'all' || statusF || tagF || colF || tab === 'Masqués') {
    wrap.innerHTML = '';
    return;
  }

  const pool = games.filter(g => !g.hidden && !S.hiddenStores.includes(g.store));
  const items = pool
    .filter(g => runningIds.has(g.id) || g.status === 'playing' || g.last > 0)
    .sort((a, b) => (runningIds.has(b.id) ? 1 : 0) - (runningIds.has(a.id) ? 1 : 0) || b.last - a.last)
    .slice(0, 8);

  if (!items.length) {
    wrap.innerHTML = '';
    return;
  }

  wrap.innerHTML = `<div class="continueBox">
    <div class="continueHead"><span>▶ À continuer / Reprendre</span></div>
    <div class="continueRow">
      ${items
        .map(
          g => `<div class="contItem" data-cont="${esc(g.id)}">
            <div class="contThumb" style="background:${bgOf(g.name)}">
              ${esc(g.name[0] || '?')}
              ${g.cover ? `<img src="${esc(g.cover)}" alt="">` : ''}
            </div>
            <div class="contMeta">
              <b>${esc(g.name)}</b>
              <small>${esc(runningIds.has(g.id) ? '🟢 En cours' : ago(g.last))}</small>
            </div>
          </div>`
        )
        .join('')}
    </div>
  </div>`;
}

function renderHero() {
  const wrap = $('#heroWrap');
  if (S.showHero === false || q || qf !== 'all' || statusF || tagF || colF || !['Tous', 'Favoris', 'Récents', 'Collections'].includes(tab)) {
    wrap.innerHTML = '';
    return;
  }

  const pool = games.filter(g => !g.hidden && !S.hiddenStores.includes(g.store));
  if (!pool.length) {
    wrap.innerHTML = '';
    return;
  }

  const featured =
    pool.find(g => runningIds.has(g.id)) ||
    [...pool].filter(g => g.last).sort((a, b) => b.last - a.last)[0] ||
    pool.find(g => g.fav) ||
    pool[0];

  const isRunning = runningIds.has(featured.id);
  const metaParts = [featured.store, durFull(featured.play), ago(featured.last)];
  if (featured.gamepad) metaParts.push('🎮 Manette');
  if (featured.status && STATUS_LABELS[featured.status]) metaParts.push(STATUS_LABELS[featured.status]);

  wrap.innerHTML = `<div class="hero">
    ${featured.cover ? `<div class="heroBg" style="background-image:url('${esc(featured.cover)}')"></div>` : ''}
    <div class="heroPoster" style="background:${bgOf(featured.name)}">
      ${esc(featured.name[0] || '?')}
      ${featured.cover ? `<img src="${esc(featured.cover)}" alt="">` : ''}
    </div>
    <div class="heroContent">
      <span class="heroKicker">${isRunning ? '● EN COURS DE SESSION' : '★ À LA UNE'}</span>
      <h2>${esc(featured.name)}</h2>
      <div class="heroMeta">${esc(metaParts.join(' · '))}</div>
      <div class="heroBtns">
        ${
          isRunning
            ? `<button class="b danger" id="heroStop">⏹ Arrêter le jeu</button>`
            : `<button class="b" id="heroPlay">▶ Jouer maintenant</button>`
        }
        <button class="b s" id="heroInfo">✎ Fiche & Options</button>
      </div>
    </div>
  </div>`;

  if ($('#heroPlay')) $('#heroPlay').onclick = () => play(featured);
  if ($('#heroStop')) $('#heroStop').onclick = () => stopGame(featured);
  $('#heroInfo').onclick = () => openInfo(featured.id);
}

function renderCard(g, index) {
  const isRunning = runningIds.has(g.id);
  const isSelected = selectMode && selectedIds.has(g.id);
  const playTxt = dur(g.play);
  const subParts = [g.store];
  if (g.missing) subParts.push('⚠ Introuvable');
  if (isRunning) subParts.push('Jeu lancé');
  if (playTxt) subParts.push(playTxt);
  subParts.push(ago(g.last));

  const starsHtml =
    S.showRating !== false && g.rating > 0
      ? `<div class="stars">${'★'.repeat(g.rating)}${'☆'.repeat(5 - g.rating)}</div>`
      : '';

  const labelBadges = [...(g.collections || []), ...(g.tags || [])];
  const tagsHtml = labelBadges.length
    ? `<div class="tags">${labelBadges.map(t => `<span>${esc(t)}</span>`).join('')}</div>`
    : '';

  const runningOverlay = isRunning
    ? `<div class="launchedFlag">${
        S.showLaunchedBadge !== false ? `<span class="runTag">Jeu lancé</span>` : ''
      }<button type="button" class="stopBtn" data-stop="${esc(g.id)}" title="Fermer le jeu">⏹ Arrêter le jeu</button></div>`
    : '';

  const statusBadge =
    g.status && STATUS_LABELS[g.status] ? `<span class="statusPill">${esc(STATUS_LABELS[g.status])}</span>` : '';

  const padBadge = g.gamepad ? `<span class="padPill">🎮</span>` : '';

  const removeOrHideBtn =
    g.store === 'Manuel'
      ? `<button class="x" data-r="${esc(g.id)}" title="Retirer">✕</button>`
      : `<button class="x" data-h="${esc(g.id)}" title="${g.hidden ? 'Réafficher' : 'Masquer'}">${g.hidden ? '↺' : '⊘'}</button>`;

  const fallbacksAttr = Array.isArray(g.fallbackCovers) && g.fallbackCovers.length
    ? ` data-fallbacks="${esc(JSON.stringify(g.fallbackCovers))}"`
    : '';

  return `<div class="card ${isRunning ? 'running' : ''} ${g.missing ? 'missing' : ''} ${isSelected ? 'selectedCard' : ''}" style="--i:${Math.min(index, 24)}" data-id="${esc(g.id)}">
    <div class="cv" style="background:${bgOf(g.name)}">
      ${esc(g.name[0] || '?')}
      ${g.cover ? `<img src="${esc(g.cover)}"${fallbacksAttr} alt="">` : ''}
      ${selectMode ? `<span class="selectCheck">${isSelected ? '✓' : ''}</span>` : `<span class="badge">${esc(g.store)}</span>`}
      ${runningOverlay}
      ${padBadge}
      ${statusBadge}
      ${S.showPlayPill !== false && playTxt ? `<span class="playPill">${esc(playTxt)}</span>` : ''}
      <button class="f ${g.fav ? 'on' : ''}" data-f="${esc(g.id)}" title="Favori">${g.fav ? '★' : '☆'}</button>
      <button class="pin ${g.pinned ? 'on' : ''}" data-p="${esc(g.id)}" title="${g.pinned ? 'Désépingler' : 'Épingler en haut'}">📌</button>
      <button class="ed" data-e="${esc(g.id)}" title="Modifier / Détails">✎</button>
      ${removeOrHideBtn}
    </div>
    <div class="i">
      <b>${esc(g.name)}</b>
      <small>${esc(subParts.join(' · '))}</small>
      ${starsHtml}
      ${tagsHtml}
    </div>
  </div>`;
}

function render() {
  const stores = [...new Set(games.map(g => g.store))].filter(s => !S.hiddenStores.includes(s));
  const tabs = [
    'Tous',
    'Favoris',
    'Récents',
    ...(collections.length ? ['Collections'] : []),
    ...stores,
    ...(games.some(g => g.hidden) ? ['Masqués'] : [])
  ];
  if (!tabs.includes(tab)) tab = 'Tous';

  $('#tabs').innerHTML = tabs
    .map(s => `<button data-s="${esc(s)}" class="${s === tab ? 'on' : ''}">${esc(s)}</button>`)
    .join('');

  const allTags = [...new Set(games.flatMap(g => g.tags || []))].sort((a, b) => a.localeCompare(b, 'fr'));
  $('#tagFilter').innerHTML =
    `<option value="">Toutes les catégories</option>` +
    allTags.map(t => `<option value="${esc(t)}" ${t === tagF ? 'selected' : ''}>${esc(t)}</option>`).join('');

  $('#colFilter').innerHTML =
    `<option value="">Toutes les collections</option>` +
    collections.map(c => `<option value="${esc(c)}" ${c === colF ? 'selected' : ''}>${esc(c)}</option>`).join('');

  renderContinueRow();
  renderHero();

  const items = getFilteredGames();
  $('#grid').className = S.view === 'list' ? 'list' : '';
  $('#grid').innerHTML = items.length
    ? items.map((g, i) => renderCard(g, i)).join('')
    : '<div class="e">Aucun jeu ici. Vérifiez vos lanceurs, vos filtres ou utilisez « + Jeu ».</div>';

  updateSummary();
  updateBulkBar();
  if (bigPicture) renderBigPicture();
}

async function scan() {
  $('#st').textContent = 'Analyse…';
  const r = await api.scan();
  games = Array.isArray(r?.games) ? r.games : [];
  collections = Array.isArray(r?.collections) ? r.collections : [];
  if (Array.isArray(r?.runningIds)) runningIds = new Set(r.runningIds);
  S = { ...S, ...(r?.settings || {}) };
  applySettings();
  render();
  if (inspectedId) openInfo(inspectedId, true);
}

/* --- Palette de commandes Ctrl+K --- */
function getCommandItems(queryText) {
  const ql = queryText.trim().toLowerCase();
  const baseCommands = [
    { label: '🎮 Ouvrir le Mode Console', hint: 'B', run: () => openBigPicture() },
    { label: '🎲 Lancer un jeu au hasard', hint: 'R', run: () => rollRandom() },
    { label: '▶ Reprendre le dernier jeu', hint: '', run: () => $('#lastBtn').click() },
    { label: '👥 Ouvrir Amis & Chat', hint: '', run: () => $('#friendsBtn').click() },
    { label: '🏆 Ouvrir Profil, Stats & Succès', hint: '', run: () => openStats() },
    { label: '☑ Activer / Quitter la sélection multiple', hint: '', run: () => toggleSelectMode() },
    { label: '⚙ Ouvrir les Paramètres', hint: '', run: () => $('#cfg').click() },
    { label: '↻ Actualiser la bibliothèque', hint: 'F5', run: () => scan() }
  ];

  const matchingCmds = baseCommands.filter(c => !ql || c.label.toLowerCase().includes(ql));
  const matchingGames = games
    .filter(g => !g.hidden && (!ql || g.name.toLowerCase().includes(ql) || g.store.toLowerCase().includes(ql)))
    .slice(0, 8)
    .map(g => ({
      label: `▶ Jouer à ${g.name}`,
      hint: g.store,
      run: () => play(g)
    }));

  return [...matchingCmds, ...matchingGames];
}

function renderCmdResults() {
  const items = getCommandItems($('#cmdInput').value || '');
  if (cmdIndex >= items.length) cmdIndex = 0;
  $('#cmdResults').innerHTML = items.length
    ? items
        .map(
          (it, idx) => `<div class="cmdItem ${idx === cmdIndex ? 'active' : ''}" data-cmdidx="${idx}">
            <span>${esc(it.label)}</span>
            <small>${esc(it.hint)}</small>
          </div>`
        )
        .join('')
    : '<small style="padding:12px;color:var(--muted)">Aucun résultat.</small>';
}

function openCmdPalette() {
  cmdOpen = true;
  cmdIndex = 0;
  $('#cmdInput').value = '';
  $('#cmdOverlay').classList.add('on');
  $('#cmdOverlay').setAttribute('aria-hidden', 'false');
  renderCmdResults();
  setTimeout(() => $('#cmdInput').focus(), 20);
}

function closeCmdPalette() {
  cmdOpen = false;
  $('#cmdOverlay').classList.remove('on');
  $('#cmdOverlay').setAttribute('aria-hidden', 'true');
}

$('#cmdBtn').onclick = openCmdPalette;
$('#cmdOverlay').addEventListener('click', e => {
  if (e.target === $('#cmdOverlay')) closeCmdPalette();
});
$('#cmdInput').oninput = () => {
  cmdIndex = 0;
  renderCmdResults();
};
$('#cmdResults').addEventListener('click', e => {
  const row = e.target.closest('[data-cmdidx]');
  if (!row) return;
  const item = getCommandItems($('#cmdInput').value || '')[Number(row.dataset.cmdidx)];
  closeCmdPalette();
  if (item) item.run();
});

/* --- Sélection multiple --- */
function toggleSelectMode() {
  selectMode = !selectMode;
  selectedIds.clear();
  render();
}

$('#selectModeBtn').onclick = toggleSelectMode;
$('#bulkCancel').onclick = () => {
  selectMode = false;
  selectedIds.clear();
  render();
};
$('#bulkSelectAll').onclick = () => {
  const visibleIds = getFilteredGames().map(g => g.id);
  if (selectedIds.size === visibleIds.length) selectedIds.clear();
  else selectedIds = new Set(visibleIds);
  render();
};
$('#bulkStatus').onchange = async e => {
  const val = e.target.value;
  if (!val || !selectedIds.size) return;
  for (const id of selectedIds) await api.updateGame(id, { status: val });
  e.target.value = '';
  if (val === 'done' || val === '100') launchConfetti();
  toast(`Statut mis à jour pour ${selectedIds.size} jeu(x)`);
  await scan();
};
$('#bulkCol').onchange = async e => {
  const col = e.target.value;
  if (!col || !selectedIds.size) return;
  for (const id of selectedIds) {
    const g = games.find(x => x.id === id);
    if (!g) continue;
    const cols = [...new Set([...(g.collections || []), col])];
    await api.updateGame(id, { collections: cols });
  }
  e.target.value = '';
  toast(`Ajouté à « ${col} »`);
  await scan();
};
$('#bulkFav').onclick = async () => {
  if (!selectedIds.size) return;
  for (const id of selectedIds) await api.fav(id);
  toast(`Favoris basculés pour ${selectedIds.size} jeu(x)`);
  await scan();
};
$('#bulkHide').onclick = async () => {
  if (!selectedIds.size) return;
  for (const id of selectedIds) await api.hide(id, true);
  selectedIds.clear();
  toast('Jeux masqués');
  await scan();
};

/* --- Système Amis & Chat --- */
function updateUnreadBadge() {
  const badge = $('#unreadBadge');
  if (!badge) return;
  badge.style.display = unreadMessages > 0 ? 'inline-flex' : 'none';
  badge.textContent = unreadMessages > 9 ? '9+' : String(unreadMessages);
}

async function socialApi(route, method = 'GET', body = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (socialToken) headers.Authorization = `Bearer ${socialToken}`;
  const res = await fetch(`${SOCIAL_URL}${route}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erreur réseau');
  return data;
}

async function syncPresence() {
  if (!socialToken) return;
  const activeNames = [...runningIds]
    .map(id => games.find(g => g.id === id)?.name)
    .filter(Boolean);
  try {
    await socialApi('/api/presence', 'POST', { playing: activeNames.join(', ') });
  } catch {}
}

function renderChatMessages() {
  const box = $('#chatMessages');
  if (!box) return;
  box.innerHTML = chatHistory.length
    ? chatHistory
        .map(
          m => `<div class="chatMsg ${m.from === socialProfile?.username ? 'mine' : ''}">
            <small><b>${esc(m.from)}</b> · ${new Date(m.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</small>
            <div>${esc(m.text)}</div>
          </div>`
        )
        .join('')
    : '<small style="color:var(--muted)">Aucun message. Commencez la discussion !</small>';
  box.scrollTop = box.scrollHeight;
}

function renderSocialDrawer() {
  const logged = !!socialProfile;
  $('#authBox').style.display = logged ? 'none' : 'flex';
  $('#socialLogged').style.display = logged ? 'block' : 'none';
  if (!logged) return;

  $('#mePseudo').textContent = socialProfile.username;
  const av = $('#meAvatar');
  av.textContent = (socialProfile.username[0] || '?').toUpperCase();
  av.style.background = bgOf(socialProfile.username);

  const activeNames = [...runningIds].map(id => games.find(g => g.id === id)?.name).filter(Boolean);
  $('#meStatusTxt').textContent = activeNames.length ? `🎮 Joue à ${activeNames.join(', ')}` : '🟢 En ligne';

  $('#incomingBox').innerHTML = (socialProfile.incoming || []).length
    ? socialProfile.incoming
        .map(
          u => `<div class="friendRow">
            <span>Demande de <b>${esc(u)}</b></span>
            <div class="rowInput">
              <button type="button" class="b" data-acc="${esc(u)}" style="padding:4px 8px;font-size:11px">✓</button>
              <button type="button" class="b s" data-ref="${esc(u)}" style="padding:4px 8px;font-size:11px">✕</button>
            </div>
          </div>`
        )
        .join('')
    : '';

  const friends = socialProfile.friends || [];
  $('#friendsList').innerHTML = friends.length
    ? friends
        .map(f => {
          const statusTxt = f.online
            ? f.playing ? `🎮 Joue à ${f.playing}` : '🟢 En ligne'
            : '⚫ Hors ligne';
          return `<div class="friendRow">
            <div style="display:flex;align-items:center;gap:9px;min-width:0">
              <div class="avatarCircle" style="width:30px;height:30px;font-size:13px;background:${bgOf(f.username)}">${esc((f.username[0] || '?').toUpperCase())}</div>
              <div style="min-width:0">
                <b>${esc(f.username)}</b>
                <small style="display:block;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(statusTxt)}</small>
              </div>
            </div>
            <div class="rowInput">
              <button type="button" class="b s" data-chat="${esc(f.username)}" style="padding:4px 8px;font-size:11px">💬 Chat</button>
              <button type="button" class="b s" data-rmfriend="${esc(f.username)}" style="padding:4px 8px;font-size:11px">✕</button>
            </div>
          </div>`;
        })
        .join('')
    : '<small style="color:var(--muted)">Aucun ami pour le moment.</small>';
}

async function refreshSocialProfile() {
  if (!socialToken) {
    socialProfile = null;
    renderSocialDrawer();
    return;
  }
  try {
    const data = await socialApi('/api/me');
    socialProfile = data.profile;
    renderSocialDrawer();
  } catch {
    socialToken = '';
    socialProfile = null;
    localStorage.removeItem('hangar_social_token');
    renderSocialDrawer();
  }
}

function connectSocialWs() {
  if (socialWs) { socialWs.close(); socialWs = null; }
  if (!socialToken) return;
  socialWs = new WebSocket(`wss://${SOCIAL_HOST}?token=${encodeURIComponent(socialToken)}`);
  socialWs.onmessage = async ev => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'friends_updated') {
        await refreshSocialProfile();
      } else if (msg.type === 'chat_message') {
        const drawerOpen = $('#socialDr').classList.contains('on');
        if (drawerOpen && activeChatFriend && msg.peer.toLowerCase() === activeChatFriend.toLowerCase()) {
          chatHistory.push(msg.message);
          renderChatMessages();
        } else if (msg.message.from !== socialProfile?.username) {
          unreadMessages++;
          updateUnreadBadge();
          toast(`💬 ${msg.message.from} : ${msg.message.text}`);
        }
      }
    } catch {}
  };
}

async function openChatWith(friendName) {
  activeChatFriend = friendName;
  $('#chatPanel').style.display = 'flex';
  $('#chatTitle').textContent = `Chat avec ${friendName}`;
  const data = await socialApi(`/api/chat/${encodeURIComponent(friendName)}`);
  chatHistory = data.messages || [];
  renderChatMessages();
}

/* --- Lancement & Arrêt --- */
async function play(g) {
  if (!g || busy) return;
  if (g.missing) {
    toast(`Fichier introuvable pour ${g.name}`);
    return openInfo(g.id);
  }
  busy = true;
  closeAllDrawers();
  runningIds.add(g.id);
  render();
  syncPresence();
  if (bigPicture) bpAudio.launch();

  if (!S.fastLaunch) {
    $('#ovc').style.background = bgOf(g.name);
    $('#ovc').innerHTML = esc(g.name[0] || '?') + (g.cover ? `<img src="${esc(g.cover)}" alt="">` : '');
    $('#ovn').textContent = g.name;
    const bar = $('#ovp i');
    bar.style.width = '0';
    $('#ov').classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.width = '100%'; }));
    await new Promise(r => setTimeout(r, S.anim ? 1150 : 150));
  }

  await api.launch(g);
  $('#ov').classList.remove('on');
  busy = false;

  const target = games.find(x => x.id === g.id);
  if (target) target.last = Date.now();
  runningIds.add(g.id);
  render();
  syncPresence();
  toast('Jeu lancé : ' + g.name);
}

async function stopGame(g) {
  const target = typeof g === 'string'
    ? games.find(x => x.id === g)
    : games.find(x => x.id === g?.id) || g;
  if (!target?.id) return;

  if (S.confirmStop && !window.confirm(`Arrêter « ${target.name || 'ce jeu'} » maintenant ?`)) return;

  if (bigPicture) bpAudio.stop();
  runningIds.delete(target.id);
  render();
  syncPresence();
  if (inspectedId === target.id) openInfo(target.id, true);

  await api.stopGame(target);
  toast('Jeu arrêté : ' + (target.name || target.id));
}

function syncRatingButtons(val) {
  selectedRating = val;
  $('#edRating').querySelectorAll('button').forEach(btn => {
    btn.classList.toggle('on', Number(btn.dataset.rate) === val);
  });
}

function openInfo(id, silent = false) {
  const g = games.find(x => x.id === id);
  if (!g) return closeInfo();
  inspectedId = id;
  $('#dr').classList.remove('on');
  $('#statsDr').classList.remove('on');
  $('#socialDr').classList.remove('on');
  $('#infTitle').textContent = g.name;

  const isRunning = runningIds.has(g.id);
  const sourceLabel = g.exe || g.uri || g.xbox || '—';

  $('#infBody').innerHTML = [
    `<div class="metaRow"><span>État</span><b>${isRunning ? '🟢 Jeu lancé' : g.missing ? '⚠ Fichier manquant' : 'Inactif'}</b></div>`,
    `<div class="metaRow"><span>Lanceur</span><b>${esc(g.store)}</b></div>`,
    `<div class="metaRow"><span>Temps de jeu</span><b>${esc(durFull(g.play))}</b></div>`,
    `<div class="metaRow"><span>Dernier lancement</span><b>${esc(g.last ? ago(g.last) : 'Jamais')}</b></div>`,
    g.collections?.length ? `<div class="metaRow"><span>Collections</span><b>${esc(g.collections.join(', '))}</b></div>` : '',
    g.note ? `<div class="metaRow"><span>Note</span><b>${esc(g.note)}</b></div>` : '',
    `<div class="metaRow"><span>Cible</span><b>${esc(sourceLabel)}</b></div>`
  ]
    .filter(Boolean)
    .join('');

  $('#edName').value = g.name;
  $('#edStatus').value = g.status || '';
  $('#edGamepad').checked = !!g.gamepad;
  $('#edCols').innerHTML = collections.length
    ? collections
        .map(
          c => `<label class="ck"><input type="checkbox" data-edcol="${esc(c)}" ${(g.collections || []).includes(c) ? 'checked' : ''}> ${esc(c)}</label>`
        )
        .join('')
    : '<small style="color:var(--muted)">Aucune collection créée dans Paramètres.</small>';

  syncRatingButtons(Number(g.rating) || 0);
  $('#edCover').value = g.cover || '';
  $('#edTags').value = (g.tags || []).join(', ');
  $('#edArgs').value = typeof g.args === 'string' ? g.args : '';
  $('#edNote').value = g.note || '';
  $('#edHours').value = g.play ? (g.play / 3600).toFixed(1) : '0';

  $('#edPick').onclick = async () => {
    const dataUrl = await api.pickCover();
    if (dataUrl) $('#edCover').value = dataUrl;
  };

  $('#edSave').onclick = async () => {
    const hrs = parseFloat($('#edHours').value);
    const chosenCols = [...$('#edCols').querySelectorAll('[data-edcol]:checked')].map(el => el.dataset.edcol);
    const newStatus = $('#edStatus').value;
    const prevStatus = g.status;
    await api.updateGame(g.id, {
      name: $('#edName').value,
      status: newStatus,
      gamepad: $('#edGamepad').checked,
      collections: chosenCols,
      rating: selectedRating,
      cover: $('#edCover').value,
      tags: $('#edTags').value.split(','),
      args: $('#edArgs').value,
      note: $('#edNote').value,
      play: Number.isFinite(hrs) ? Math.round(hrs * 3600) : g.play
    });
    if ((newStatus === 'done' || newStatus === '100') && prevStatus !== newStatus) {
      launchConfetti();
      toast(`🎉 Félicitations pour ${g.name} !`);
    } else {
      toast('Modifications enregistrées');
    }
    await scan();
  };

  $('#edReset').onclick = async () => {
    await api.updateGame(g.id, {
      name: '',
      status: '',
      gamepad: false,
      collections: [],
      rating: 0,
      cover: '',
      tags: [],
      args: '',
      note: ''
    });
    toast('Personnalisation réinitialisée');
    await scan();
  };

  const canFolder = !!(g.cwd || g.exe);
  $('#infActions').innerHTML = [
    isRunning
      ? `<button class="b danger" id="infStop">⏹ Arrêter le jeu</button>`
      : `<button class="b" id="infPlay">▶ Lancer</button>`,
    `<button class="b s" id="infFav">${g.fav ? '★ Favori' : '☆ Favori'}</button>`,
    `<button class="b s" id="infPin">${g.pinned ? '📌 Épinglé' : '📌 Épingler'}</button>`,
    `<button class="b s" id="infClone">⧉ Cloner</button>`,
    sourceLabel !== '—' ? `<button class="b s" id="infCopy">📋 Cible</button>` : '',
    canFolder ? `<button class="b s" id="infDir">📂 Dossier</button>` : '',
    g.store === 'Manuel'
      ? `<button class="b s" id="infRem">✕ Retirer</button>`
      : `<button class="b s" id="infHide">${g.hidden ? '↺ Réafficher' : '⊘ Masquer'}</button>`
  ].join('');

  if ($('#infPlay')) $('#infPlay').onclick = () => play(g);
  if ($('#infStop')) $('#infStop').onclick = () => stopGame(g);
  $('#infFav').onclick = async () => { await api.fav(g.id); await scan(); };
  $('#infPin').onclick = async () => { await api.pin(g.id); await scan(); };
  $('#infClone').onclick = async () => {
    if (await api.cloneGame(g)) { toast('Jeu dupliqué'); await scan(); }
  };
  if ($('#infCopy')) $('#infCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(sourceLabel); toast('Cible copiée'); } catch { toast('Copie impossible'); }
  };
  if ($('#infDir')) $('#infDir').onclick = async () => {
    const ok = await api.openFolder(g);
    toast(ok ? 'Dossier ouvert' : 'Dossier introuvable');
  };
  if ($('#infHide')) $('#infHide').onclick = async () => {
    await api.hide(g.id, !g.hidden);
    if (!g.hidden) closeInfo();
    await scan();
  };
  if ($('#infRem')) $('#infRem').onclick = async () => {
    await api.remove(g.id);
    closeInfo();
    await scan();
  };

  if (!silent) $('#infoDr').classList.add('on');
}

function closeInfo() {
  inspectedId = null;
  $('#infoDr').classList.remove('on');
}

/* --- Profil, Statistiques & Succès --- */
function openStats() {
  closeAllDrawers();
  const visible = games.filter(g => !g.hidden);
  const totalSec = visible.reduce((sum, g) => sum + (g.play || 0), 0);
  const playedCount = visible.filter(g => g.play > 0 || g.last > 0).length;
  const favCount = visible.filter(g => g.fav).length;
  const doneCount = visible.filter(g => g.status === 'done' || g.status === '100').length;
  const hundredCount = visible.filter(g => g.status === '100').length;
  const storesCount = new Set(visible.map(g => g.store)).size;

  $('#statsSummary').innerHTML = [
    `<div class="metaRow"><span>Total des jeux</span><b>${visible.length}</b></div>`,
    `<div class="metaRow"><span>Jeux lancés / joués</span><b>${playedCount} (${visible.length ? Math.round((playedCount / visible.length) * 100) : 0} %)</b></div>`,
    `<div class="metaRow"><span>Jeux terminés</span><b>${doneCount}</b></div>`,
    `<div class="metaRow"><span>Favoris</span><b>${favCount}</b></div>`,
    `<div class="metaRow"><span>Temps de jeu total</span><b>${esc(durFull(totalSec))}</b></div>`
  ].join('');

  const achievements = [
    { title: '📚 Collectionneur', desc: 'Posséder au moins 25 jeux', ok: visible.length >= 25 },
    { title: '🌐 Multi-plateforme', desc: '3 lanceurs différents ou plus', ok: storesCount >= 3 },
    { title: '⏱ Marathonien', desc: 'Cumuler 50 heures de jeu', ok: totalSec >= 50 * 3600 },
    { title: '✅ Finisseur', desc: 'Terminer au moins 5 jeux', ok: doneCount >= 5 },
    { title: '🏆 Perfectionniste', desc: 'Un jeu terminé à 100 %', ok: hundredCount >= 1 },
    { title: '👥 Sociable', desc: 'Connecté avec au moins 1 ami', ok: (socialProfile?.friends?.length || 0) >= 1 }
  ];

  $('#achievementsGrid').innerHTML = achievements
    .map(
      a => `<div class="achCard ${a.ok ? 'unlocked' : ''}">
        <b>${esc(a.title)}</b>
        <small>${esc(a.desc)}</small>
      </div>`
    )
    .join('');

  const byStore = {};
  for (const g of visible) byStore[g.store] = (byStore[g.store] || 0) + 1;
  $('#statsStores').innerHTML = Object.entries(byStore)
    .sort((a, b) => b[1] - a[1])
    .map(([store, count]) => `<div class="metaRow"><span>${esc(store)}</span><b>${count} jeu${count > 1 ? 'x' : ''}</b></div>`)
    .join('') || '<div class="metaRow"><span>Aucune donnée</span><b>—</b></div>';

  const top5 = [...visible].filter(g => g.play > 0).sort((a, b) => b.play - a.play).slice(0, 5);
  $('#statsTop').innerHTML = top5.length
    ? top5.map((g, i) => `<div class="metaRow"><span>#${i + 1} ${esc(g.name)}</span><b>${esc(dur(g.play) || `${g.play} s`)}</b></div>`).join('')
    : '<div class="metaRow"><span>Aucun temps enregistré</span><b>—</b></div>';

  $('#statsDr').classList.add('on');
}

/* --- Mode Console --- */
function updateBpClock() {
  if (document.hidden || !bigPicture) return;
  const el = $('#bpClock');
  if (!el) return;
  el.textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
setInterval(updateBpClock, 15000);

function triggerBootAnimation() {
  const boot = $('#bpBoot');
  if (!boot) return;
  clearTimeout(bpBootTimer);
  boot.classList.remove('active');
  void boot.offsetWidth;
  if (!S.anim) return;
  boot.classList.add('active');
  bpAudio.bootMusic();
  bpBootTimer = setTimeout(() => {
    boot.classList.remove('active');
  }, 1350);
}

function renderBigPicture() {
  if (!bigPicture) return;
  const stores = [...new Set(games.map(g => g.store))].filter(s => !S.hiddenStores.includes(s));
  const tabs = ['Tous', 'Favoris', 'Récents', ...(collections.length ? ['Collections'] : []), ...stores];
  if (!tabs.includes(tab)) tab = 'Tous';

  $('#bpTabs').innerHTML = tabs
    .map(t => `<button type="button" data-bptab="${esc(t)}" class="${t === tab ? 'on' : ''}">${esc(t)}</button>`)
    .join('');

  const items = getFilteredGames();
  if (!items.length) {
    $('#bpBg').style.backgroundImage = '';
    $('#bpDetails').innerHTML = `<span class="bpKicker">BIBLIOTHÈQUE VIDE</span><h2>Aucun jeu dans cette catégorie</h2>`;
    $('#bpCarousel').innerHTML = '';
    return;
  }

  if (bpIndex < 0) bpIndex = items.length - 1;
  if (bpIndex >= items.length) bpIndex = 0;

  const current = items[bpIndex];
  const isRunning = runningIds.has(current.id);
  $('#bpBg').style.backgroundImage = current.cover ? `url('${esc(current.cover)}')` : '';

  const metaParts = [current.store, durFull(current.play), ago(current.last)];
  if (current.rating > 0) metaParts.push('★'.repeat(current.rating));
  if (current.status && STATUS_LABELS[current.status]) metaParts.push(STATUS_LABELS[current.status]);

  const pills = [
    ...(current.gamepad ? ['🎮 Manette'] : []),
    ...(current.collections || []).map(c => `📁 ${c}`),
    ...(current.tags || []).map(t => `#${t}`)
  ];

  $('#bpDetails').innerHTML = `
    <span class="bpKicker">${isRunning ? '🟢 EN COURS DE SESSION' : `${bpIndex + 1} / ${items.length}`}</span>
    <h2>${esc(current.name)}</h2>
    <div class="bpMeta">${esc(metaParts.join(' · '))}</div>
    ${pills.length ? `<div class="bpBadges">${pills.map(p => `<span>${esc(p)}</span>`).join('')}</div>` : ''}
    <div class="bpActions">
      ${
        isRunning
          ? `<button class="b danger ${bpFocusAction === 0 ? 'focusAction' : ''}" id="bpActionStop" type="button">⏹ Arrêter le jeu</button>`
          : `<button class="b ${bpFocusAction === 0 ? 'focusAction' : ''}" id="bpActionPlay" type="button">▶ Lancer le jeu</button>`
      }
      <button class="b s ${bpFocusAction === 1 ? 'focusAction' : ''}" id="bpActionFav" type="button">${current.fav ? '★ Retirer des favoris' : '☆ Ajouter aux favoris'}</button>
      <button class="b s ${bpFocusAction === 2 ? 'focusAction' : ''}" id="bpActionLast" type="button">↩ Dernier jeu</button>
    </div>
  `;

  if ($('#bpActionPlay')) $('#bpActionPlay').onclick = () => play(current);
  if ($('#bpActionStop')) $('#bpActionStop').onclick = () => stopGame(current);
  $('#bpActionFav').onclick = async () => {
    const nextFav = !current.fav;
    bpAudio.fav(nextFav);
    await api.fav(current.id);
    await scan();
    renderBigPicture();
  };
  $('#bpActionLast').onclick = () => {
    const lastGame = [...games].filter(g => g.last).sort((a, b) => b.last - a.last)[0];
    if (lastGame) play(lastGame);
    else toast('Aucun jeu récent');
  };

  $('#bpCarousel').innerHTML = items
    .map(
      (g, idx) => `<div class="bpItem ${idx === bpIndex ? 'active' : ''}" data-bpidx="${idx}" style="background:${bgOf(g.name)}">
        ${esc(g.name[0] || '?')}
        ${g.cover ? `<img src="${esc(g.cover)}" alt="">` : ''}
        <div class="bpItemTitle">${esc(g.name)}</div>
      </div>`
    )
    .join('');

  const activeEl = $('#bpCarousel').querySelector('.bpItem.active');
  if (activeEl) activeEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
}

function executeBpFocusedAction(current) {
  if (bpFocusAction === 0) {
    if (current) (runningIds.has(current.id) ? stopGame(current) : play(current));
  } else if (bpFocusAction === 1) {
    if (current) {
      bpAudio.fav(!current.fav);
      api.fav(current.id).then(scan).then(renderBigPicture);
    }
  } else if (bpFocusAction === 2) {
    const lastGame = [...games].filter(g => g.last).sort((a, b) => b.last - a.last)[0];
    if (lastGame) play(lastGame);
  }
}

function openBigPicture() {
  closeAllDrawers();
  bigPicture = true;
  bpIndex = 0;
  bpFocusAction = 0;
  $('#bpClock').textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  $('#bpOverlay').classList.add('on');
  $('#bpOverlay').setAttribute('aria-hidden', 'false');
  if (api.setFullscreen) api.setFullscreen(true);
  renderBigPicture();
  triggerBootAnimation();
}

function closeBigPicture() {
  if (!bigPicture) return;
  bpAudio.exit();
  clearTimeout(bpBootTimer);
  $('#bpBoot')?.classList.remove('active');
  bigPicture = false;
  $('#bpOverlay').classList.remove('on');
  $('#bpOverlay').setAttribute('aria-hidden', 'true');
  if (api.setFullscreen) api.setFullscreen(false);
}

/* --- Écouteurs IPC & DOM --- */
api.onGameState(({ id, running, runningIds: ids }) => {
  if (Array.isArray(ids)) runningIds = new Set(ids);
  else if (id) running ? runningIds.add(id) : runningIds.delete(id);
  render();
  syncPresence();
});

api.onPlayUpdated(({ id, added, total }) => {
  runningIds.delete(id);
  const g = games.find(x => x.id === id);
  if (g) {
    g.play = total;
    render();
    syncPresence();
    toast(`Session terminée : +${dur(added) || `${added} s`} sur ${g.name}`);
  }
});

$('#grid').addEventListener('error', e => {
  if (e.target.tagName !== 'IMG') return;
  const img = e.target;
  try {
    const list = JSON.parse(img.dataset.fallbacks || '[]');
    if (Array.isArray(list) && list.length) {
      const next = list.shift();
      img.dataset.fallbacks = JSON.stringify(list);
      img.src = next;
      return;
    }
  } catch {}
  img.remove();
}, true);

$('#grid').addEventListener('dragover', e => {
  const card = e.target.closest('.card');
  if (!card) return;
  e.preventDefault();
  card.classList.add('dropTarget');
});

$('#grid').addEventListener('dragleave', e => {
  const card = e.target.closest('.card');
  if (card && !card.contains(e.relatedTarget)) card.classList.remove('dropTarget');
});

$('#grid').addEventListener('drop', async e => {
  const card = e.target.closest('.card');
  if (!card) return;
  e.preventDefault();
  card.classList.remove('dropTarget');
  const file = e.dataTransfer?.files?.[0];
  if (!file || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = async () => {
    if (typeof reader.result !== 'string') return;
    await api.updateGame(card.dataset.id, { cover: reader.result });
    toast('Jaquette mise à jour');
    await scan();
  };
  reader.readAsDataURL(file);
});

$('#grid').addEventListener('click', async e => {
  const stopBtn = e.target.closest('[data-stop]');
  if (stopBtn) {
    e.stopPropagation();
    const g = games.find(x => x.id === stopBtn.dataset.stop);
    return stopGame(g);
  }
  const f = e.target.closest('[data-f]');
  const p = e.target.closest('[data-p]');
  const r = e.target.closest('[data-r]');
  const h = e.target.closest('[data-h]');
  const ed = e.target.closest('[data-e]');

  if (f) { await api.fav(f.dataset.f); return scan(); }
  if (p) { await api.pin(p.dataset.p); return scan(); }
  if (ed) return openInfo(ed.dataset.e);
  if (r) { await api.remove(r.dataset.r); return scan(); }
  if (h) {
    const g = games.find(x => x.id === h.dataset.h);
    if (g) { await api.hide(g.id, !g.hidden); return scan(); }
  }
  const card = e.target.closest('.card');
  if (!card) return;

  if (selectMode) {
    const id = card.dataset.id;
    if (selectedIds.has(id)) selectedIds.delete(id);
    else selectedIds.add(id);
    return render();
  }

  play(games.find(x => x.id === card.dataset.id));
});

$('#grid').addEventListener('contextmenu', e => {
  const card = e.target.closest('.card');
  if (!card) return;
  e.preventDefault();
  openInfo(card.dataset.id);
});

$('#continueWrap').addEventListener('click', e => {
  const item = e.target.closest('[data-cont]');
  if (!item) return;
  const g = games.find(x => x.id === item.dataset.cont);
  if (g) (runningIds.has(g.id) ? stopGame(g) : play(g));
});

$('#grid').addEventListener('pointermove', e => {
  if (!S.anim || S.view === 'list') return;
  const card = e.target.closest('.card');
  if (hoveredCard && hoveredCard !== card) {
    hoveredCard.style.setProperty('--rx', '0deg');
    hoveredCard.style.setProperty('--ry', '0deg');
  }
  hoveredCard = card;
  if (!card) return;
  const b = card.getBoundingClientRect();
  const x = (e.clientX - b.left) / b.width;
  const y = (e.clientY - b.top) / b.height;
  card.style.setProperty('--ry', `${(x - 0.5) * 14}deg`);
  card.style.setProperty('--rx', `${(0.5 - y) * 14}deg`);
  card.style.setProperty('--mx', `${x * 100}%`);
  card.style.setProperty('--my', `${y * 100}%`);
});

$('#grid').addEventListener('pointerleave', () => {
  if (hoveredCard) {
    hoveredCard.style.setProperty('--rx', '0deg');
    hoveredCard.style.setProperty('--ry', '0deg');
    hoveredCard = null;
  }
});

$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-s]');
  if (b) { tab = b.dataset.s; render(); }
});

$('#subbar').addEventListener('click', e => {
  const b = e.target.closest('[data-qf]');
  if (!b) return;
  qf = b.dataset.qf;
  $('#subbar').querySelectorAll('[data-qf]').forEach(x => x.classList.toggle('on', x === b));
  render();
});

$('#statusFilter').onchange = e => { statusF = e.target.value; render(); };
$('#tagFilter').onchange = e => { tagF = e.target.value; render(); };
$('#colFilter').onchange = e => { colF = e.target.value; render(); };

$('#edRating').addEventListener('click', e => {
  const btn = e.target.closest('[data-rate]');
  if (btn) syncRatingButtons(Number(btn.dataset.rate));
});

$('#lastBtn').onclick = () => {
  const lastGame = [...games].filter(g => g.last).sort((a, b) => b.last - a.last)[0];
  if (lastGame) play(lastGame);
  else toast('Aucun jeu lancé récemment');
};

$('#bigBtn').onclick = openBigPicture;
$('#bpExit').onclick = closeBigPicture;
$('#bpPrev').onclick = () => { bpAudio.move(); bpIndex--; renderBigPicture(); };
$('#bpNext').onclick = () => { bpAudio.move(); bpIndex++; renderBigPicture(); };

$('#bpSoundToggle').onclick = () => {
  S.bpSound = S.bpSound === false ? true : false;
  syncSoundButton();
  saveS();
  if (S.bpSound) bpAudio.tab();
  toast(S.bpSound ? 'Sons du Mode Console activés' : 'Sons du Mode Console coupés');
};

$('#bpTabs').addEventListener('click', e => {
  const btn = e.target.closest('[data-bptab]');
  if (!btn) return;
  bpAudio.tab();
  tab = btn.dataset.bptab;
  bpIndex = 0;
  render();
  renderBigPicture();
});

$('#bpCarousel').addEventListener('click', e => {
  const card = e.target.closest('[data-bpidx]');
  if (!card) return;
  const idx = Number(card.dataset.bpidx);
  if (idx === bpIndex) {
    const g = getFilteredGames()[bpIndex];
    if (g) (runningIds.has(g.id) ? stopGame(g) : play(g));
  } else {
    bpAudio.move();
    bpIndex = idx;
    renderBigPicture();
  }
});

$('#q').oninput = e => { q = e.target.value.trim().toLowerCase(); render(); };
$('#q').onkeydown = e => { if (e.key === 'Enter') { const g = getFilteredGames()[0]; if (g) play(g); } };
$('#rs').onclick = scan;

$('#add').onclick = async () => {
  const n = await api.addManual();
  if (n) { toast(`${n} jeu${n > 1 ? 'x' : ''} ajouté${n > 1 ? 's' : ''}`); await scan(); }
};

$('#addDir').onclick = async () => {
  const n = await api.addFolder();
  toast(n ? `${n} jeu${n > 1 ? 'x' : ''} importé${n > 1 ? 's' : ''}` : 'Aucun nouveau jeu trouvé dans ce dossier');
  if (n) await scan();
};

$('#statsBtn').onclick = openStats;

$('#friendsBtn').onclick = async () => {
  closeAllDrawers();
  unreadMessages = 0;
  updateUnreadBadge();
  $('#socialDr').classList.add('on');
  await refreshSocialProfile();
};
$('#socialClose').onclick = () => $('#socialDr').classList.remove('on');

async function submitAuth(endpoint) {
  $('#authErr').textContent = '';
  try {
    const data = await socialApi(endpoint, 'POST', {
      username: $('#authUser').value.trim(),
      password: $('#authPass').value
    });
    socialToken = data.token;
    localStorage.setItem('hangar_social_token', socialToken);
    socialProfile = data.profile;
    $('#authPass').value = '';
    connectSocialWs();
    await syncPresence();
    renderSocialDrawer();
    toast(`Connecté en tant que ${socialProfile.username}`);
  } catch (err) {
    $('#authErr').textContent = err.message;
  }
}

$('#loginBtn').onclick = () => submitAuth('/api/login');
$('#registerBtn').onclick = () => submitAuth('/api/register');

$('#logoutBtn').onclick = () => {
  socialToken = '';
  socialProfile = null;
  activeChatFriend = '';
  $('#chatPanel').style.display = 'none';
  localStorage.removeItem('hangar_social_token');
  if (socialWs) socialWs.close();
  renderSocialDrawer();
};

$('#sendFriendReq').onclick = async () => {
  const pseudo = $('#addFriendInput').value.trim();
  if (!pseudo) return;
  try {
    const data = await socialApi('/api/friends/request', 'POST', { username: pseudo });
    socialProfile = data.profile;
    $('#addFriendInput').value = '';
    renderSocialDrawer();
    toast(`Demande envoyée à ${pseudo}`);
  } catch (err) {
    toast(err.message);
  }
};

$('#incomingBox').addEventListener('click', async e => {
  const acc = e.target.closest('[data-acc]');
  const ref = e.target.closest('[data-ref]');
  const target = acc?.dataset.acc || ref?.dataset.ref;
  if (!target) return;
  const data = await socialApi('/api/friends/respond', 'POST', { username: target, accept: !!acc });
  socialProfile = data.profile;
  renderSocialDrawer();
});

$('#friendsList').addEventListener('click', async e => {
  const chatBtn = e.target.closest('[data-chat]');
  const rmBtn = e.target.closest('[data-rmfriend]');
  if (chatBtn) return openChatWith(chatBtn.dataset.chat);
  if (rmBtn) {
    const data = await socialApi('/api/friends/remove', 'POST', { username: rmBtn.dataset.rmfriend });
    socialProfile = data.profile;
    if (activeChatFriend.toLowerCase() === rmBtn.dataset.rmfriend.toLowerCase()) {
      activeChatFriend = '';
      $('#chatPanel').style.display = 'none';
    }
    renderSocialDrawer();
  }
});

async function sendChatMessage(overrideText = '') {
  const text = (overrideText || $('#chatInput').value || '').trim();
  if (!text || !activeChatFriend) return;
  if (!overrideText) $('#chatInput').value = '';
  try {
    await socialApi(`/api/chat/${encodeURIComponent(activeChatFriend)}`, 'POST', { text });
  } catch (err) {
    toast(err.message);
  }
}

$('#chatSend').onclick = () => sendChatMessage();
$('#chatInput').onkeydown = e => { if (e.key === 'Enter') sendChatMessage(); };
$('#chatInviteBtn').onclick = () => {
  const activeNames = [...runningIds].map(id => games.find(g => g.id === id)?.name).filter(Boolean);
  const inviteTxt = activeNames.length
    ? `🎮 Tu me rejoins sur ${activeNames[0]} ?`
    : '🎮 Tu es dispo pour jouer ensemble ?';
  sendChatMessage(inviteTxt);
};

$('#vw').onclick = () => { S.view = S.view === 'grid' ? 'list' : 'grid'; saveS(); applySettings(); render(); };

async function rollRandom() {
  const list = getFilteredGames();
  if (!list.length || busy) return;
  busy = true;
  const cards = [...document.querySelectorAll('.card')];
  const pick = list[Math.floor(Math.random() * list.length)];
  const steps = S.anim ? 14 : 0;
  for (let i = 0; i < steps; i++) {
    const c = cards[Math.floor(Math.random() * cards.length)];
    if (!c) continue;
    c.classList.add('hl');
    c.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    await new Promise(r => setTimeout(r, 60 + i * 18));
    c.classList.remove('hl');
  }
  const pc = cards[list.indexOf(pick)];
  if (pc) {
    pc.classList.add('hl');
    pc.scrollIntoView({ block: 'center', behavior: 'smooth' });
    await new Promise(r => setTimeout(r, S.anim ? 700 : 0));
  }
  busy = false;
  play(pick);
}

$('#rnd').onclick = rollRandom;

$('#sw').innerHTML = ACC.map(c => `<button style="background:${c}" data-c="${c}"></button>`).join('');

function renderCollectionsDrawer() {
  $('#colList').innerHTML = collections.length
    ? collections
        .map(
          c => `<div class="colRow">
            <span>${esc(c)}</span>
            <button type="button" class="b s" data-delcol="${esc(c)}" style="padding:3px 8px;font-size:11px">✕</button>
          </div>`
        )
        .join('')
    : '<small style="color:var(--muted)">Aucune collection pour l’instant.</small>';
}

function syncDrawer() {
  $('#sw').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.c === S.accent));
  $('#theme').value = S.theme || 'nebula';
  $('#ratio').value = S.ratio || 'portrait';
  $('#sz').value = S.size;
  $('#szVal').textContent = S.size;
  $('#gap').value = S.gap || 18;
  $('#gapVal').textContent = S.gap || 18;
  $('#rad').value = S.radius ?? 15;
  $('#radVal').textContent = S.radius ?? 15;
  $('#so').value = S.sort;
  $('#showContinue').checked = S.showContinue !== false;
  $('#showHero').checked = S.showHero !== false;
  $('#showProgress').checked = S.showProgress !== false;
  $('#compact').checked = !!S.compact;
  $('#an').checked = S.anim;
  $('#holo').checked = S.holo !== false;
  $('#gridFx').checked = !!S.gridFx;
  $('#glass').checked = S.glass !== false;
  $('#bpSound').checked = S.bpSound !== false;
  $('#breakReminder').value = String(S.breakReminder || '0');
  $('#mn').checked = S.minimize;
  $('#rsExit').checked = !!S.restoreOnExit;
  $('#sp').checked = S.showPlayPill !== false;
  $('#sl').checked = S.showLaunchedBadge !== false;
  $('#showRating').checked = S.showRating !== false;
  $('#cfStop').checked = !!S.confirmStop;
  $('#noov').checked = !!S.fastLaunch;
  $('#onlyLocal').checked = !!S.onlyLocal;
  renderCollectionsDrawer();
  $('#hs').innerHTML = [...new Set(games.map(g => g.store))]
    .map(s => `<label class="ck"><input type="checkbox" data-st="${esc(s)}" ${S.hiddenStores.includes(s) ? '' : 'checked'}> ${esc(s)}</label>`)
    .join('');
}

$('#addColBtn').onclick = async () => {
  const name = ($('#newColName').value || '').trim();
  if (!name || collections.includes(name)) return;
  collections.push(name);
  $('#newColName').value = '';
  await saveS();
  renderCollectionsDrawer();
  render();
};

$('#colList').addEventListener('click', async e => {
  const btn = e.target.closest('[data-delcol]');
  if (!btn) return;
  const target = btn.dataset.delcol;
  collections = collections.filter(c => c !== target);
  if (colF === target) colF = '';
  await saveS();
  renderCollectionsDrawer();
  render();
});

$('#autoBackupNow').onclick = async () => {
  const ok = await api.autoBackup('manual');
  toast(ok ? 'Sauvegarde automatique créée' : 'Impossible de créer la sauvegarde');
};

$('#cfg').onclick = () => { closeAllDrawers(); syncDrawer(); $('#dr').classList.add('on'); };
$('#cl').onclick = () => $('#dr').classList.remove('on');
$('#infClose').onclick = closeInfo;
$('#statsClose').onclick = () => $('#statsDr').classList.remove('on');

$('#sw').onclick = e => {
  const b = e.target.closest('[data-c]');
  if (b) { S.accent = b.dataset.c; applySettings(); syncDrawer(); saveS(); }
};
$('#theme').onchange = e => { S.theme = e.target.value; applySettings(); saveS(); };
$('#ratio').onchange = e => { S.ratio = e.target.value; applySettings(); saveS(); };
$('#sz').oninput = e => { S.size = +e.target.value; $('#szVal').textContent = S.size; applySettings(); saveS(); };
$('#gap').oninput = e => { S.gap = +e.target.value; $('#gapVal').textContent = S.gap; applySettings(); saveS(); };
$('#rad').oninput = e => { S.radius = +e.target.value; $('#radVal').textContent = S.radius; applySettings(); saveS(); };
$('#so').onchange = e => { S.sort = e.target.value; saveS(); render(); };
$('#showContinue').onchange = e => { S.showContinue = e.target.checked; saveS(); render(); };
$('#showHero').onchange = e => { S.showHero = e.target.checked; saveS(); render(); };
$('#showProgress').onchange = e => { S.showProgress = e.target.checked; saveS(); render(); };
$('#compact').onchange = e => { S.compact = e.target.checked; applySettings(); saveS(); };
$('#an').onchange = e => { S.anim = e.target.checked; applySettings(); saveS(); };
$('#holo').onchange = e => { S.holo = e.target.checked; applySettings(); saveS(); };
$('#gridFx').onchange = e => { S.gridFx = e.target.checked; applySettings(); saveS(); };
$('#glass').onchange = e => { S.glass = e.target.checked; applySettings(); saveS(); };
$('#bpSound').onchange = e => { S.bpSound = e.target.checked; syncSoundButton(); saveS(); };
$('#breakReminder').onchange = e => { S.breakReminder = e.target.value; applySettings(); saveS(); };
$('#mn').onchange = e => { S.minimize = e.target.checked; saveS(); };
$('#rsExit').onchange = e => { S.restoreOnExit = e.target.checked; saveS(); };
$('#sp').onchange = e => { S.showPlayPill = e.target.checked; saveS(); render(); };
$('#sl').onchange = e => { S.showLaunchedBadge = e.target.checked; saveS(); render(); };
$('#showRating').onchange = e => { S.showRating = e.target.checked; saveS(); render(); };
$('#cfStop').onchange = e => { S.confirmStop = e.target.checked; saveS(); };
$('#noov').onchange = e => { S.fastLaunch = e.target.checked; saveS(); };
$('#onlyLocal').onchange = e => { S.onlyLocal = e.target.checked; saveS(); render(); };

$('#hs').onchange = e => {
  const inp = e.target.closest('[data-st]');
  if (!inp) return;
  const s = inp.dataset.st;
  S.hiddenStores = inp.checked ? S.hiddenStores.filter(x => x !== s) : [...S.hiddenStores, s];
  saveS();
  render();
};

$('#uh').onclick = async () => {
  for (const g of games.filter(g => g.hidden)) await api.hide(g.id, false);
  toast('Jeux réaffichés');
  await scan();
};

$('#exp').onclick = async () => {
  if (await api.exportMeta()) toast('Sauvegarde exportée');
};

$('#imp').onclick = async () => {
  if (await api.importMeta()) { toast('Sauvegarde restaurée'); await scan(); }
};

/* --- Clavier & Manette --- */
document.addEventListener('keydown', e => {
  const inInput = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (cmdOpen) closeCmdPalette();
    else openCmdPalette();
    return;
  }

  if (cmdOpen) {
    const items = getCommandItems($('#cmdInput').value || '');
    if (e.key === 'Escape') { e.preventDefault(); closeCmdPalette(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); cmdIndex = (cmdIndex + 1) % Math.max(items.length, 1); renderCmdResults(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); cmdIndex = (cmdIndex - 1 + Math.max(items.length, 1)) % Math.max(items.length, 1); renderCmdResults(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = items[cmdIndex];
      closeCmdPalette();
      if (chosen) chosen.run();
    }
    return;
  }

  if (bigPicture) {
    const current = getFilteredGames()[bpIndex];
    if (e.key === 'Escape') { e.preventDefault(); closeBigPicture(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); bpAudio.move(); bpIndex++; renderBigPicture(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); bpAudio.move(); bpIndex--; renderBigPicture(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); bpAudio.move(); bpFocusAction = (bpFocusAction + 1) % 3; renderBigPicture(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); bpAudio.move(); bpFocusAction = (bpFocusAction + 2) % 3; renderBigPicture(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      executeBpFocusedAction(current);
    } else if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      if (current) {
        bpAudio.fav(!current.fav);
        api.fav(current.id).then(scan).then(renderBigPicture);
      }
    }
    return;
  }

  if (e.key === 'Escape') {
    closeAllDrawers();
    if (selectMode) toggleSelectMode();
  }
  if (e.key === '/' && !inInput) { e.preventDefault(); $('#q').focus(); }
  if (e.key.toLowerCase() === 'b' && !inInput && !e.ctrlKey && !e.metaKey) { e.preventDefault(); openBigPicture(); }
  if (e.key.toLowerCase() === 'r' && !inInput && !e.ctrlKey && !e.metaKey) { e.preventDefault(); rollRandom(); }
  if ((e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) && !inInput) {
    e.preventDefault();
    scan();
  }
});

window.addEventListener('gamepadconnected', e => {
  padConnected = true;
  $('#bpPad').textContent = `🎮 ${e.gamepad.id.slice(0, 22)}`;
  $('#bpPad').classList.add('connected');
  toast('Manette détectée');
  startPadLoop();
});

window.addEventListener('gamepaddisconnected', () => {
  const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
  padConnected = pads.length > 0;
  if (!padConnected) {
    $('#bpPad').textContent = '🎮 Clavier / Manette';
    $('#bpPad').classList.remove('connected');
    stopPadLoop();
  }
});

function startPadLoop() {
  if (padTimer) return;
  padTimer = setInterval(pollGamepad, 120);
}

function stopPadLoop() {
  if (!padTimer) return;
  clearInterval(padTimer);
  padTimer = null;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopPadLoop();
  else if (padConnected) startPadLoop();
});

function pollGamepad() {
  if (document.hidden) return;
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const pad = [...pads].find(Boolean);
  if (!pad) return;
  const now = Date.now();

  const xboxGuideBtn = !!pad.buttons?.[16]?.pressed;

  if (xboxGuideBtn && now - lastGuideToggle > 550) {
    lastGuideToggle = now;
    lastPadAction = now;
    if (bigPicture) closeBigPicture();
    else openBigPicture();
  } else if (now - lastPadAction > 190) {
    const axX = pad.axes?.[0] || 0;
    const axY = pad.axes?.[1] || 0;
    const left = pad.buttons?.[14]?.pressed || axX < -0.55;
    const right = pad.buttons?.[15]?.pressed || axX > 0.55;
    const up = pad.buttons?.[12]?.pressed || axY < -0.55;
    const down = pad.buttons?.[13]?.pressed || axY > 0.55;
    const btnA = pad.buttons?.[0]?.pressed;
    const btnB = pad.buttons?.[1]?.pressed;
    const btnX = pad.buttons?.[2]?.pressed;
    const btnY = pad.buttons?.[3]?.pressed;
    const lb = pad.buttons?.[4]?.pressed;
    const rb = pad.buttons?.[5]?.pressed;

    if (!bigPicture && btnA && pad.buttons?.[9]?.pressed) {
      lastPadAction = now;
      openBigPicture();
    } else if (bigPicture) {
      const current = getFilteredGames()[bpIndex];
      if (left) { lastPadAction = now; bpAudio.move(); bpIndex--; renderBigPicture(); }
      else if (right) { lastPadAction = now; bpAudio.move(); bpIndex++; renderBigPicture(); }
      else if (down) { lastPadAction = now; bpAudio.move(); bpFocusAction = (bpFocusAction + 1) % 3; renderBigPicture(); }
      else if (up) { lastPadAction = now; bpAudio.move(); bpFocusAction = (bpFocusAction + 2) % 3; renderBigPicture(); }
      else if (lb || rb) {
        lastPadAction = now;
        bpAudio.tab();
        const stores = [...new Set(games.map(g => g.store))].filter(s => !S.hiddenStores.includes(s));
        const tabs = ['Tous', 'Favoris', 'Récents', ...(collections.length ? ['Collections'] : []), ...stores];
        const nextIdx = (tabs.indexOf(tab) + (rb ? 1 : -1) + tabs.length) % tabs.length;
        tab = tabs[nextIdx];
        bpIndex = 0;
        render();
        renderBigPicture();
      } else if (btnA) {
        lastPadAction = now;
        executeBpFocusedAction(current);
      } else if (btnX) {
        lastPadAction = now;
        const lastGame = [...games].filter(g => g.last).sort((a, b) => b.last - a.last)[0];
        if (lastGame) play(lastGame);
      } else if (btnY) {
        lastPadAction = now;
        if (current) {
          bpAudio.fav(!current.fav);
          api.fav(current.id).then(scan).then(renderBigPicture);
        }
      } else if (btnB) {
        lastPadAction = now;
        closeBigPicture();
      }
    }
  }
}

const initialPads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
if (initialPads.length) {
  padConnected = true;
  startPadLoop();
}

if (socialToken) {
  connectSocialWs();
  refreshSocialProfile().then(syncPresence);
}

scan();
