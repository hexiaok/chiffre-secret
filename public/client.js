/* global io */
const $ = (id) => document.getElementById(id);

// Per-tab player id (sessionStorage survives refresh but not shared between tabs),
// so you can open several tabs to test as different players.
let playerId = sessionStorage.getItem('playerId');
if (!playerId) {
  playerId = crypto.randomUUID();
  sessionStorage.setItem('playerId', playerId);
}

const socket = io({ auth: { playerId } });
let state = null;

const send = (event, payload = {}) =>
  new Promise((resolve) => {
    socket.emit(event, payload, (res) => {
      if (res && !res.ok) showError(res.error);
      resolve(res);
    });
  });

function showError(msg) {
  for (const id of ['home-error', 'lobby-error', 'game-error']) $(id).textContent = msg || '';
  if (msg) setTimeout(() => showError(''), 3000);
}

// ---------- Home ----------
$('name').value = localStorage.getItem('name') || '';
const urlCode = new URLSearchParams(location.search).get('room');
if (urlCode) $('code').value = urlCode.toUpperCase();

function getName() {
  const name = $('name').value.trim();
  localStorage.setItem('name', name); // prefill next time
  sessionStorage.setItem('name', name);
  return name;
}

async function enter(event, payload) {
  const res = await send(event, { ...payload, name: getName() });
  if (res?.ok) {
    sessionStorage.setItem('room', res.code);
    history.replaceState(null, '', `?room=${res.code}`);
  }
}

$('create').onclick = () => enter('create');
$('join').onclick = () => enter('join', { code: $('code').value });
$('code').addEventListener('keydown', (e) => e.key === 'Enter' && $('join').click());

// Auto-rejoin after refresh.
socket.on('connect', () => {
  const room = urlCode || sessionStorage.getItem('room');
  const name = sessionStorage.getItem('name');
  if (room && name && !state) send('join', { code: room, name });
});

// ---------- Lobby ----------
$('start').onclick = () => send('start');
$('copy-link').onclick = async () => {
  const link = `${location.origin}/?room=${state.code}`;
  await navigator.clipboard?.writeText(link);
  $('copy-link').textContent = '✅ Copié !';
  setTimeout(() => ($('copy-link').textContent = '🔗 Copier le lien'), 1500);
};

// ---------- Avatars ----------
const playerById = (id) => state.players.find((p) => p.id === id);
const avatar = (p, extra = '') => `<span class="avatar ${extra}" aria-hidden="true">${p.emoji ?? '🙂'}</span>`;

// ---------- Dial geometry ----------
// Whole numbers 0..10, each one a colored slice of the top semicircle (11 slices).
const R = 100; // outer radius
const R0 = 26; // inner radius (hole around the hub)
const MAX = 10;
const SLICES = MAX + 1;
const SLICE_COLORS = ['#9fcbf3', '#7286f5', '#b8a4f5', '#34c26e', '#8bd450', '#ede84a', '#ffc94d', '#f27b35', '#ee5d5d', '#f49ac9', '#ff9eaa'];
// Value v (-0.5..10.5) -> angle from PI (left) to 0 (right).
const toAngle = (v) => Math.PI - ((v + 0.5) / SLICES) * Math.PI;
const point = (v, r) => [r * Math.cos(toAngle(v)), -r * Math.sin(toAngle(v))];
const f = (n) => n.toFixed(2);

function slicePath(i, r1) {
  const [ax, ay] = point(i - 0.5, r1);
  const [bx, by] = point(i + 0.5, r1);
  const [cx, cy] = point(i + 0.5, R0);
  const [dx, dy] = point(i - 0.5, R0);
  return `M${f(dx)} ${f(dy)} L${f(ax)} ${f(ay)} A${r1} ${r1} 0 0 1 ${f(bx)} ${f(by)} L${f(cx)} ${f(cy)} A${R0} ${R0} 0 0 0 ${f(dx)} ${f(dy)} Z`;
}

// Who is moving the needle right now: shown for a moment after each move.
let activeMover = null;
let moverTimer = null;
function flashMover(id) {
  activeMover = id;
  clearTimeout(moverTimer);
  moverTimer = setTimeout(() => {
    activeMover = null;
    if (state && state.phase !== 'lobby') renderGame();
  }, 1500);
}

// Prep: the card you're filling in (first one not done yet), and the number you're
// picking for it. The number stays on your device until you submit the card.
let pickedTarget = 5;
let pickedKey = null;
const editIndex = () => (state?.phase === 'prep' ? state.myHand.findIndex((c) => !c.done) : -1);
const isPicking = () => editIndex() >= 0;
const isReveal = () => state.phase === 'reveal' || state.phase === 'over';
const inPlay = () => ['guess', 'reveal', 'over'].includes(state?.phase);
const cardLine = (c) => `${c.leftEmoji} ${escape(c.left)} ↔ ${escape(c.right)} ${c.rightEmoji}`;

function renderDial() {
  const parts = [];
  const target = isPicking() ? null : state.target; // only sent to those allowed to see it
  const needleAt = isPicking() ? pickedTarget : state.dial;
  const showNeedle = isPicking() || inPlay();

  for (let i = 0; i <= MAX; i++) {
    const on = showNeedle && i === needleAt;
    const isTarget = i === target;
    const dim = isReveal() && !isTarget && !on;
    const r1 = isTarget ? R + 10 : on ? R + 5 : R;
    parts.push(`<path class="slice${on ? ' on' : ''}${dim ? ' dim' : ''}" d="${slicePath(i, r1)}" fill="${SLICE_COLORS[i]}" />`);
    const [tx, ty] = point(i, r1 - 13);
    parts.push(`<text class="num" x="${f(tx)}" y="${f(ty)}">${i}</text>`);
    if (isTarget) {
      const [ex, ey] = point(i, R + 22);
      parts.push(`<text class="target-emoji" x="${f(ex)}" y="${f(ey)}">🎯</text>`);
    }
  }

  if (showNeedle) {
    const [nx, ny] = point(needleAt, R - 26);
    parts.push(`<line class="needle" x1="0" y1="0" x2="${f(nx)}" y2="${f(ny)}" />`);
  }
  parts.push(`<circle class="hub" r="13" />`);

  const mover = activeMover && playerById(activeMover);
  if (mover && showNeedle) {
    // The mover's emoji avatar rides on the needle.
    const [ax, ay] = point(needleAt, R - 38);
    parts.push(`<circle cx="${f(ax)}" cy="${f(ay)}" r="11" fill="${mover.color}" stroke="#0d0d0d" stroke-width="1.5" />`);
    parts.push(`<text class="emoji" x="${f(ax)}" y="${f(ay + 0.5)}">${mover.emoji}</text>`);
  } else if (isPicking()) {
    parts.push(`<text class="emoji" x="0" y="0.5">🤫</text>`);
  }
  $('dial').innerHTML = parts.join('');

  // Big number under the dial.
  let value = '';
  if (isPicking()) value = `<strong>${pickedTarget}</strong><small>ton chiffre secret</small>`;
  else if (inPlay()) {
    value = `<strong>${state.dial}</strong>` +
      (isReveal() && state.target != null ? `<small>🎯 chiffre secret : ${state.target}</small>` : '');
  }
  $('dial-value').innerHTML = value;
}

let dragging = false;
const canMoveDial = () => isPicking() || (state?.phase === 'guess' && state.you !== state.psychicId);

function dialValueFromEvent(e) {
  const svg = $('dial');
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  let angle = Math.atan2(-p.y, p.x); // 0 on the right, PI on the left
  if (angle < 0) angle = p.x < 0 ? Math.PI : 0;
  const v = Math.round(((Math.PI - angle) / Math.PI) * SLICES - 0.5); // snap to whole numbers
  return Math.min(MAX, Math.max(0, v));
}

function onDrag(e) {
  if (!dragging || !canMoveDial()) return;
  const v = dialValueFromEvent(e);
  if (isPicking()) {
    // Private: the target is only sent to the server with the clue.
    if (v !== pickedTarget) {
      pickedTarget = v;
      renderGame();
    }
    return;
  }
  flashMover(state.you);
  if (v !== state.dial) {
    state.dial = v;
    socket.emit('dial', { value: v });
  }
  renderGame();
}
$('dial').addEventListener('pointerdown', (e) => {
  if (!canMoveDial()) return;
  dragging = true;
  $('dial').setPointerCapture(e.pointerId);
  onDrag(e);
});
$('dial').addEventListener('pointermove', onDrag);
$('dial').addEventListener('pointerup', () => {
  dragging = false;
});

// ---------- Render ----------
function show(screen) {
  for (const id of ['home', 'lobby', 'game']) $(id).classList.toggle('hidden', id !== screen);
}

function renderLobby() {
  const isHost = state.you === state.hostId;
  $('lobby-code').textContent = state.code;
  $('player-count').textContent = state.players.filter((p) => p.connected).length;
  $('lobby-players').innerHTML = state.players
    .map((p) => {
      const tags = [p.id === state.hostId ? '⭐ hôte' : '', p.id === state.you ? 'toi' : ''].filter(Boolean).join(' · ');
      return `<li class="${p.connected ? '' : 'away'}" style="background:${p.color}">${avatar(p)}${escape(p.name)}${tags ? `<span class="tag">${tags}</span>` : ''}</li>`;
    })
    .join('');
  $('rounds').innerHTML = state.cardOptions
    .map((n) => `<button type="button" role="radio" aria-checked="${n === state.cardsPerPlayer}" data-n="${n}" ${isHost ? '' : 'disabled'}>${n}</button>`)
    .join('');
  $('rounds').querySelectorAll('button').forEach((b) => (b.onclick = () => send('cardsPerPlayer', { n: Number(b.dataset.n) })));
  $('start').classList.toggle('hidden', !isHost);
  $('lobby-wait').classList.toggle('hidden', isHost);
}

function rating(score, max) {
  const pct = score / max;
  if (pct >= 0.75) return ['🧠', 'Vous lisez dans les pensées !'];
  if (pct >= 0.5) return ['🤩', 'Très bien joué !'];
  if (pct >= 0.3) return ['🙂', 'Pas mal !'];
  return ['💪', 'On continue à s’entraîner !'];
}

const PTS_EMOJI = { 4: '🎯', 2: '😮', 0: '😅' };

// French elision: "de Bob" but "d’Alice" / "d’Hugo".
const deName = (name) => (/^[aeiouyhàâäéèêëîïôöùûü]/i.test(name) ? 'd’' : 'de ') + escape(name);

// Prep: who is ready, shown to everyone while they write their cards.
function renderPrepBoard(isHost) {
  const rows = state.progress
    .map((pr) => ({ ...pr, p: playerById(pr.id) }))
    .filter((x) => x.p);
  const ready = rows.filter((x) => x.done === x.total).length;
  const anyDone = rows.some((x) => x.done > 0);
  const pills = rows
    .map(({ p, done, total }) => {
      const isReady = done === total;
      const state_ = !p.connected ? '💤 absent' : isReady ? '✅ prêt' : total > 1 ? `✍️ ${done}/${total}` : '✍️ écrit…';
      return `<li class="${isReady ? 'ready' : ''} ${p.connected ? '' : 'away'}" style="background:${p.color}">${avatar(p, 'small')}<span class="pname">${escape(p.name)}</span><span class="pstate">${state_}</span></li>`;
    })
    .join('');
  const skip = isHost && anyDone && ready < rows.length
    ? `<button id="start-play" class="btn small ghost">▶️ Lancer sans attendre</button>` : '';
  $('prep-board').innerHTML = `
    <div class="prep-head"><h3>Qui est prêt ?</h3><span class="prep-count">${ready} / ${rows.length}</span></div>
    <div class="prep-bar"><span style="width:${rows.length ? (ready / rows.length) * 100 : 0}%"></span></div>
    <ul class="prep-list">${pills}</ul>
    <p class="hint">Le jeu commence quand tout le monde est prêt 🚦</p>${skip}`;
  $('start-play')?.addEventListener('click', () => send('startPlay'));
}

function renderGame() {
  const me = playerById(state.you);
  const isPsychic = inPlay() && state.you === state.psychicId;
  const isHost = state.you === state.hostId;
  const psychic = playerById(state.psychicId);
  const idx = editIndex();
  const editing = idx >= 0 ? state.myHand[idx] : null;

  // New card to fill in: start the needle at its saved number (or 5).
  if (editing) {
    const key = `${idx}|${editing.card.left}|${editing.card.right}`;
    if (key !== pickedKey) {
      pickedKey = key;
      pickedTarget = editing.target ?? 5;
    }
  } else {
    pickedKey = null;
  }

  $('you-are').innerHTML = me ? `${avatar(me, 'small')}${escape(me.name)}` : '';
  $('round-chip').innerHTML = state.phase === 'prep'
    ? '✍️ <strong>Préparation</strong>'
    : `Tour <strong>${state.round}</strong>/${state.totalRounds}`;
  $('score').textContent = state.score;
  const c = (editing ? editing.card : state.card) ?? {};
  $('card-left').innerHTML = `<span class="e">${c.leftEmoji ?? ''}</span> ${escape(c.left ?? '')}`;
  $('card-right').innerHTML = `<span class="e">${c.rightEmoji ?? ''}</span> ${escape(c.right ?? '')}`;
  $('clue').classList.toggle('hidden', !state.clue);
  $('clue').innerHTML = state.clue ? `<small>L’indice ${deName(psychic?.name ?? '?')}</small>« ${escape(state.clue)} »` : '';
  renderDial();

  let reaction = '';
  let status = '';
  let sub = '';
  let html = '';
  let controlsKey = '';
  switch (state.phase) {
    case 'prep': {
      const total = state.myHand.length;
      if (editing) {
        status = 'À toi ! ✍️';
        sub = `Choisis un chiffre secret avec l’aiguille, puis écris un indice.${total > 1 ? ` <strong>Carte ${idx + 1}/${total}</strong>` : ''}`;
        html = `<form id="clue-form"><input id="clue-input" class="field" maxlength="80" placeholder="Ton indice…" autocomplete="off" value="${escape(editing.clue)}" />
                <button class="btn c-yellow">Valider ✅</button></form>
                <button id="new-card" class="btn small ghost">🔄 Autre carte</button>`;
        controlsKey = `prep|${pickedKey}`;
      } else {
        reaction = '👍';
        status = 'C’est prêt !';
        sub = 'On attend les autres… ⏳';
        html = `<ul class="my-cards">${state.myHand
          .map((h, i) => `<li><span class="mc-card">${cardLine(h.card)}</span>
              <span class="mc-secret"><strong>${h.target}</strong> « ${escape(h.clue)} »</span>
              <button class="btn small ghost edit-card" data-i="${i}">✏️ Modifier</button></li>`)
          .join('')}</ul>`;
        controlsKey = `prep-done|${state.myHand.map((h) => `${h.target}${h.clue}`).join('|')}`;
      }
      renderPrepBoard(isHost);
      break;
    }
    case 'guess': {
      const mover = activeMover && playerById(activeMover);
      if (isPsychic) {
        status = 'Chut ! 🤐';
        sub = 'C’est ta carte. Les autres devinent ton chiffre.';
      } else {
        status = 'À vous ! 🧐';
        sub = 'Bougez l’aiguille ensemble. Discutez, puis validez.';
        html = `<button id="lock" class="btn big c-green">✅ Valider</button>`;
      }
      if (mover) sub = `${mover.emoji} ${mover.id === state.you ? 'Tu bouges' : `${escape(mover.name)} bouge`} l’aiguille…`;
      break;
    }
    case 'reveal': {
      const locker = escape(playerById(state.lockedBy)?.name ?? '?');
      const p = state.lastPoints;
      reaction = PTS_EMOJI[p] ?? '🙂';
      status = p === 4 ? 'Dans le mille !' : p === 2 ? 'Presque !' : 'Raté !';
      sub = `+${p} points · ${locker} a validé`;
      if (isHost || isPsychic) {
        const last = state.round >= state.totalRounds;
        html = `<button id="next" class="btn big c-yellow">${last ? '🏁 Voir les résultats' : 'Tour suivant ➡️'}</button>`;
      } else {
        html = `<p class="hint">⏳ On attend le tour suivant…</p>`;
      }
      break;
    }
    case 'over': {
      const max = state.totalRounds * 4;
      const [emoji, msg] = rating(state.score, max);
      reaction = emoji;
      status = 'Fin de la partie !';
      sub = msg;
      html = `<p class="final-score">${state.score}<small> / ${max}</small></p>
        <div class="history">${state.history.map((p, i) => `<span class="pts pts-${p}" title="Tour ${i + 1}">${PTS_EMOJI[p] ?? ''} ${p}</span>`).join('')}</div>`;
      if (isHost) html += `<button id="to-lobby" class="btn big c-yellow">🔁 Rejouer</button>`;
      break;
    }
  }

  $('game').classList.toggle('is-over', state.phase === 'over');
  $('game').classList.toggle('is-waiting', state.phase === 'prep' && !editing); // all my cards done: hide the dial
  $('prep-board').classList.toggle('hidden', state.phase !== 'prep');
  $('player-list').classList.toggle('hidden', state.phase === 'prep');
  const reactionEl = $('reaction');
  if (reactionEl.textContent !== reaction) reactionEl.textContent = reaction; // re-renders trigger the pop only on change
  $('status').innerHTML = status;
  $('substatus').innerHTML = sub;

  // Don't wipe the clue input (and what's typed in it) on every update.
  controlsKey ||= `${state.phase}|${state.round}|${isPsychic}|${isHost}|${isReveal() ? state.score : ''}`;
  if ($('controls').dataset.key !== controlsKey) {
    $('controls').dataset.key = controlsKey;
    $('controls').innerHTML = html;
    $('clue-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      send('submitCard', { index: editIndex(), clue: $('clue-input').value, target: pickedTarget });
    });
    $('new-card')?.addEventListener('click', () => send('newCard', { index: editIndex() }));
    $('controls').querySelectorAll('.edit-card').forEach((b) => b.addEventListener('click', () => send('editCard', { index: Number(b.dataset.i) })));
    $('lock')?.addEventListener('click', () => send('lock'));
    $('next')?.addEventListener('click', () => send('next'));
    $('to-lobby')?.addEventListener('click', () => send('lobby'));
  }
  $('dial').classList.toggle('interactive', canMoveDial());

  $('player-list').innerHTML = state.players
    .map((p) => `<li class="${p.connected ? '' : 'away'}" style="background:${p.color}">${avatar(p, 'small')}${escape(p.name)}${p.id === state.psychicId ? ' 🔮' : ''}</li>`)
    .join('');
}

// ---------- Reactions ----------
// ❤️ and 💩 float up on everyone's screen; 💩 also plays a (synthesized) fart.
let muted = localStorage.getItem('muted') === '1';
let audio = null;
const renderMute = () => {
  $('mute').textContent = muted ? '🔇' : '🔊';
  $('mute').setAttribute('aria-label', muted ? 'Remettre le son' : 'Couper le son');
};
renderMute();
$('mute').onclick = () => {
  muted = !muted;
  localStorage.setItem('muted', muted ? '1' : '0');
  renderMute();
};

// Browsers only allow sound after the user has touched the page, so unlock audio on the first tap.
function unlockAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  audio ??= new Ctx();
  if (audio.state === 'suspended') audio.resume();
}
window.addEventListener('pointerdown', unlockAudio, { passive: true });
window.addEventListener('keydown', unlockAudio);

// A fart, made from scratch with the Web Audio API: a wobbling low buzz plus a little air noise.
// Every one is a bit different (length, pitch, wobble).
function fart() {
  if (muted || !audio || audio.state !== 'running') return;
  const t = audio.currentTime;
  const len = 0.35 + Math.random() * 0.55;
  const base = 70 + Math.random() * 45;

  const out = audio.createGain();
  out.gain.setValueAtTime(0.0001, t);
  out.gain.exponentialRampToValueAtTime(0.5, t + 0.025);
  out.gain.setValueAtTime(0.5, t + len * 0.7);
  out.gain.exponentialRampToValueAtTime(0.0001, t + len);
  const filter = audio.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(500 + Math.random() * 500, t);
  filter.frequency.exponentialRampToValueAtTime(220, t + len);
  filter.Q.value = 6;
  filter.connect(out).connect(audio.destination);

  // The buzz: a sawtooth whose pitch flutters quickly and slides down.
  const buzz = audio.createOscillator();
  buzz.type = 'sawtooth';
  buzz.frequency.setValueAtTime(base * 1.25, t);
  buzz.frequency.exponentialRampToValueAtTime(base * 0.7, t + len);
  const flutter = audio.createOscillator();
  flutter.frequency.value = 18 + Math.random() * 22;
  const flutterDepth = audio.createGain();
  flutterDepth.gain.value = base * (0.25 + Math.random() * 0.25);
  flutter.connect(flutterDepth).connect(buzz.frequency);
  buzz.connect(filter);

  // The air: a short burst of filtered noise.
  const frames = Math.ceil(audio.sampleRate * len);
  const buffer = audio.createBuffer(1, frames, audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * 0.35;
  const noise = audio.createBufferSource();
  noise.buffer = buffer;
  const air = audio.createBiquadFilter();
  air.type = 'bandpass';
  air.frequency.value = 350;
  air.Q.value = 1.2;
  noise.connect(air).connect(filter);

  for (const node of [buzz, flutter, noise]) {
    node.start(t);
    node.stop(t + len + 0.05);
  }
}

function spawnFloater(emoji, from) {
  const layer = $('floaters');
  if (layer.childElementCount > 30) layer.firstElementChild.remove(); // keep it light with a big class
  const p = state?.players.find((x) => x.id === from);
  const rand = (a, b) => a + Math.random() * (b - a);

  const el = document.createElement('div');
  el.className = 'floater';
  el.style.setProperty('--x', `${rand(3, 22)}%`); // like Meet: they rise up the left side
  el.style.setProperty('--dur', `${rand(3.2, 4)}s`);

  const emo = document.createElement('span');
  emo.className = 'emo';
  emo.textContent = emoji;
  el.append(emo);
  if (p) {
    const name = document.createElement('span');
    name.className = 'name';
    name.style.background = p.color;
    name.textContent = `${p.emoji} ${p.id === state.you ? 'Toi' : p.name}`;
    el.append(name);
  }
  el.addEventListener('animationend', (e) => e.animationName !== 'meetPop' && el.remove());
  layer.append(el);
}

document.querySelectorAll('.react-btn[data-emoji]').forEach((btn) => {
  let lastReact = 0;
  btn.addEventListener('click', () => {
    const now = performance.now();
    if (now - lastReact < 150) return; // tiny cooldown per button; the server also limits spam
    lastReact = now;
    socket.emit('react', { emoji: btn.dataset.emoji });
  });
});

socket.on('reaction', ({ emoji, from }) => {
  spawnFloater(emoji, from);
  if (emoji === '💩') fart();
});

socket.on('state', (s) => {
  if (state && s.phase === 'guess' && s.moverId && s.moverId !== s.you && s.dial !== state.dial) {
    flashMover(s.moverId);
  }
  // Don't let our own drag get yanked back by a slightly stale echo.
  if (dragging && state) s.dial = state.dial;
  state = s;
  $('reactbar').classList.remove('hidden');
  const me = s.players.find((p) => p.id === s.you);
  if (me) document.title = `${me.emoji ?? ''} ${me.name} · Chiffre secret`;
  if (s.phase === 'lobby') {
    show('lobby');
    renderLobby();
  } else {
    show('game');
    renderGame();
  }
});

function escape(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
