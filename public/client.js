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
$('rounds').onchange = (e) => send('rounds', { rounds: Number(e.target.value) });
$('copy-link').onclick = async () => {
  const link = `${location.origin}/?room=${state.code}`;
  await navigator.clipboard?.writeText(link);
  $('copy-link').textContent = 'Copié !';
  setTimeout(() => ($('copy-link').textContent = 'Copier le lien'), 1500);
};

// ---------- Avatars ----------
const initials = (name) =>
  String(name)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => [...w][0] ?? '')
    .join('')
    .toUpperCase() || '?';
const playerById = (id) => state.players.find((p) => p.id === id);
function avatar(p, extra = '') {
  return `<span class="avatar ${extra}" style="background:${p.color}" title="${escape(p.name)}">${escape(initials(p.name))}</span>`;
}

// ---------- Dial geometry ----------
// The dial shows whole numbers 0..10, mapped to an angle 180°..0° across the top semicircle.
const R = 100;
const MAX = 10;
const toAngle = (v) => Math.PI - (v / MAX) * Math.PI;
const point = (v, r = R) => [r * Math.cos(toAngle(v)), -r * Math.sin(toAngle(v))];

function wedge(from, to, cls) {
  from = Math.max(0, from);
  to = Math.min(MAX, to);
  if (to <= from) return '';
  const [x1, y1] = point(from);
  const [x2, y2] = point(to);
  return `<path class="${cls}" d="M0 0 L${x1} ${y1} A${R} ${R} 0 0 1 ${x2} ${y2} Z" />`;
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

// The clue-giver's target pick, kept locally until they submit the clue.
let pickedTarget = 5;
let pickedRound = null;
const isPicking = () => state?.phase === 'clue' && state.you === state.psychicId;

function renderDial() {
  const svg = $('dial');
  const parts = [wedge(0, MAX, 'face')];
  // 0–10 scale around the rim. The target number (when you're allowed to see it)
  // gets a highlighted label and a marker on the rim.
  const target = isPicking() ? null : state.target;
  for (let i = 0; i <= MAX; i++) {
    const isTarget = i === target;
    const [x1, y1] = point(i, isTarget ? R - 16 : R - 7);
    const [x2, y2] = point(i, R);
    parts.push(`<line class="tick${isTarget ? ' target' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" />`);
    const [tx, ty] = point(i, R + 9);
    if (isTarget) parts.push(`<circle class="target-dot" cx="${tx}" cy="${ty}" r="6" />`);
    parts.push(`<text class="tick-label${isTarget ? ' target' : ''}" x="${tx}" y="${ty}">${i}</text>`);
  }
  const mover = activeMover && playerById(activeMover);
  const color = mover ? mover.color : 'var(--needle)';
  const needleAt = isPicking() ? pickedTarget : state.dial;
  const [nx, ny] = point(needleAt, R - 6);
  parts.push(`<line class="needle" x1="0" y1="0" x2="${nx}" y2="${ny}" style="stroke:${color}" />`);
  parts.push(`<circle class="hub" r="7" style="fill:${color}" />`);
  if (mover) {
    // Avatar bubble near the needle tip, pulled inward so it stays on the dial.
    const [ax, ay] = point(state.dial, R - 24);
    parts.push(`<g class="mover"><circle cx="${ax}" cy="${ay}" r="9" style="fill:${mover.color}" />
      <text x="${ax}" y="${ay}">${escape(initials(mover.name))}</text></g>`);
  }
  svg.innerHTML = parts.join('');

  // Big number under the dial.
  const reveal = state.phase === 'reveal' || state.phase === 'over';
  let value = '';
  if (isPicking()) value = `<strong>${pickedTarget}</strong><small>ton chiffre</small>`;
  else if (state.phase !== 'clue') {
    value = `<strong style="color:${color}">${state.dial}</strong>` +
      (reveal && state.target != null ? `<small>chiffre secret : ${state.target}</small>` : '');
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
  return Math.round(MAX - (angle / Math.PI) * MAX); // snap to whole numbers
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

function playerChip(p) {
  const tags = [
    p.id === state.hostId ? '★ hôte' : '',
    p.id === state.you ? 'toi' : '',
  ].filter(Boolean).join(' · ');
  return `<li class="${p.connected ? '' : 'away'}">${avatar(p)}<span>${escape(p.name)}${tags ? ` <small>${tags}</small>` : ''}</span></li>`;
}

function renderLobby() {
  $('lobby-code').textContent = state.code;
  $('player-count').textContent = `(${state.players.filter((p) => p.connected).length})`;
  $('lobby-players').innerHTML = state.players.map(playerChip).join('');
  const isHost = state.you === state.hostId;
  $('rounds').innerHTML = state.roundOptions
    .map((n) => `<option value="${n}" ${n === state.totalRounds ? 'selected' : ''}>${n} tours</option>`)
    .join('');
  $('rounds').disabled = !isHost;
  $('start').classList.toggle('hidden', !isHost);
}

function rating(score, max) {
  const pct = score / max;
  if (pct >= 0.75) return 'Vous lisez dans les pensées ! 🧠✨';
  if (pct >= 0.5) return 'Très bien joué ! 🎯';
  if (pct >= 0.3) return 'Pas mal ! 📡';
  return 'On continue à s’entraîner ! 📻';
}

function renderGame() {
  if (state.phase === 'clue' && pickedRound !== state.round) {
    pickedRound = state.round;
    pickedTarget = 5;
  }
  const me = playerById(state.you);
  const isPsychic = state.you === state.psychicId;
  const isHost = state.you === state.hostId;
  const psychic = playerById(state.psychicId);
  const psychicName = escape(psychic?.name ?? '?');

  $('you-are').innerHTML = me ? `${avatar(me, 'small')} Tu es <strong>${escape(me.name)}</strong>` : '';
  $('round').textContent = state.round;
  $('total-rounds').textContent = state.totalRounds;
  $('score').textContent = state.score;
  $('card-left').textContent = state.card?.left ?? '';
  $('card-right').textContent = state.card?.right ?? '';
  $('clue').textContent = state.clue ? `“${state.clue}”` : '';
  renderDial();

  let status = '';
  let html = '';
  switch (state.phase) {
    case 'clue':
      if (isPsychic) {
        status = 'C’est ton tour ! Choisis un chiffre secret (0 à 10) avec l’aiguille. Puis écris un indice.';
        html = `<form id="clue-form"><input id="clue-input" maxlength="80" placeholder="Ton indice" autofocus />
                <button class="primary">Envoyer</button></form>
                <button id="new-card" class="small">Autre carte</button>`;
      } else {
        status = `${psychicName} cherche un indice…`;
      }
      break;
    case 'guess': {
      const mover = activeMover && playerById(activeMover);
      if (isPsychic) {
        status = 'Les autres devinent. Chut, pas d’aide !';
      } else {
        status = 'Tout le monde peut bouger l’aiguille. Discutez, puis validez.';
        html = `<button id="lock" class="primary">Valider</button>`;
      }
      if (mover) status = `${mover.id === state.you ? 'Tu bouges' : `${escape(mover.name)} bouge`} l’aiguille…`;
      break;
    }
    case 'reveal': {
      const locker = escape(playerById(state.lockedBy)?.name ?? '?');
      const p = state.lastPoints;
      const msg = p === 4 ? 'Dans le mille ! 🎯' : p === 2 ? 'Presque !' : 'Raté !';
      status = `${msg} +${p} points. (${locker} a validé.)`;
      if (isHost || isPsychic) {
        const last = state.round >= state.totalRounds;
        html = `<button id="next" class="primary">${last ? 'Voir les résultats' : 'Tour suivant'}</button>`;
      }
      break;
    }
    case 'over': {
      const max = state.totalRounds * 4;
      status = `Fin de la partie ! ${state.score} / ${max} points. ${rating(state.score, max)}`;
      html = `<div class="history">${state.history.map((p, i) => `<span class="pts pts-${p}" title="Tour ${i + 1}">${p}</span>`).join('')}</div>`;
      if (isHost) html += `<button id="to-lobby" class="primary">Rejouer</button>`;
      break;
    }
  }

  $('status').innerHTML = status;
  // Don't wipe the clue input (and what's typed in it) on every update.
  const controlsKey = `${state.phase}|${state.round}|${isPsychic}|${isHost}|${state.phase === 'over' || state.phase === 'reveal' ? state.score : ''}`;
  if ($('controls').dataset.key !== controlsKey) {
    $('controls').dataset.key = controlsKey;
    $('controls').innerHTML = html;
    $('clue-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      send('clue', { clue: $('clue-input').value, target: pickedTarget });
    });
    $('new-card')?.addEventListener('click', () => send('newCard'));
    $('lock')?.addEventListener('click', () => send('lock'));
    $('next')?.addEventListener('click', () => send('next'));
    $('to-lobby')?.addEventListener('click', () => send('lobby'));
  }
  $('dial').classList.toggle('interactive', canMoveDial());

  $('player-list').innerHTML = state.players
    .map((p) => `<li class="${p.connected ? '' : 'away'}">${avatar(p, 'small')}${escape(p.name)}${p.id === state.psychicId ? ' 🔮' : ''}</li>`)
    .join('');
}

socket.on('state', (s) => {
  if (state && s.phase === 'guess' && s.moverId && s.moverId !== s.you && s.dial !== state.dial) {
    flashMover(s.moverId);
  }
  // Don't let our own drag get yanked back by a slightly stale echo.
  if (dragging && state) s.dial = state.dial;
  state = s;
  const me = s.players.find((p) => p.id === s.you);
  if (me) document.title = `${me.name} · Chiffre secret`;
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
