// Pure game logic, no networking. The server owns all state; clients only
// see a filtered view (the target is hidden from guessers until reveal).
//
// Co-op mode: everyone is on one team. Each round one player (the clue-giver)
// picks a target number (0–10) and gives a clue; everyone else drags a single shared needle,
// then locks it in. The group scores together.
import { SPECTRUMS } from './spectrums.js';

export const DIAL_MIN = 0;
export const DIAL_MAX = 10; // whole numbers only
export const ROUND_OPTIONS = [5, 10, 15];
// Distance from the target (in whole numbers) for each scoring band.
export const BANDS = [
  { within: 0, points: 4 },
  { within: 1, points: 2 },
];
// Avatars (emoji + color), handed out in join order.
const AVATARS = [
  ['🦊', '#F27B35'], ['🐼', '#9FCBF3'], ['🐸', '#34C26E'], ['🐯', '#EDE84A'], ['🐙', '#F49AC9'],
  ['🦄', '#B8A4F5'], ['🐨', '#7286F5'], ['🐵', '#FFB86B'], ['🐰', '#EE5D5D'], ['🐧', '#8FE3CF'],
  ['🐶', '#F5D76E'], ['🐱', '#FF9EAA'], ['🦁', '#FFC94D'], ['🐢', '#8BD450'], ['🦉', '#C9A27E'],
  ['🐝', '#FFE14D'], ['🐳', '#6EC6F5'], ['🦋', '#C48BF5'], ['🐷', '#FFB3C7'], ['🐮', '#E8E8E8'],
];

export const PHASES = {
  LOBBY: 'lobby',
  CLUE: 'clue', // clue-giver picks the target number and writes a clue
  GUESS: 'guess', // everyone else moves the shared needle
  REVEAL: 'reveal',
  OVER: 'over',
};

const toDial = (n) => Math.min(DIAL_MAX, Math.max(DIAL_MIN, Math.round(n)));

export function scoreFor(dial, target) {
  const d = Math.abs(dial - target);
  for (const b of BANDS) if (d <= b.within) return b.points;
  return 0;
}

export function createRoom(code, rng = Math.random) {
  return {
    code,
    rng,
    players: new Map(), // id -> { id, name, color, connected }, in join order
    hostId: null,
    phase: PHASES.LOBBY,
    totalRounds: 10,
    round: 0,
    score: 0,
    history: [], // points per round
    psychicId: null,
    card: null,
    target: null,
    clue: '',
    dial: 50,
    moverId: null, // who last moved the needle
    lockedBy: null,
    lastPoints: null,
    deck: [],
    colorIndex: 0,
  };
}

const connected = (room) => [...room.players.values()].filter((p) => p.connected);

export function addPlayer(room, id, name) {
  let player = room.players.get(id);
  if (player) {
    player.connected = true;
    if (name) player.name = name;
  } else {
    const [emoji, color] = AVATARS[room.colorIndex++ % AVATARS.length];
    player = { id, name, emoji, color, connected: true };
    room.players.set(id, player);
  }
  if (!room.players.has(room.hostId)) room.hostId = id;
  return player;
}

// The host keeps the role across a page refresh. While they are away, the
// first connected player stands in so the room never gets stuck.
export function effectiveHost(room) {
  if (room.players.get(room.hostId)?.connected) return room.hostId;
  return connected(room)[0]?.id ?? room.hostId;
}
const isHost = (room, id) => id === effectiveHost(room);

export function setDisconnected(room, id) {
  const p = room.players.get(id);
  if (p) p.connected = false;
}

export function removePlayer(room, id) {
  room.players.delete(id);
  if (room.hostId === id) room.hostId = connected(room)[0]?.id ?? null;
}

export function setRounds(room, byId, n) {
  if (!isHost(room, byId) || room.phase !== PHASES.LOBBY) throw new Error('Seul l’hôte peut changer ça');
  if (!ROUND_OPTIONS.includes(Number(n))) throw new Error('Nombre de tours invalide');
  room.totalRounds = Number(n);
}

function drawCard(room) {
  if (room.deck.length === 0) {
    room.deck = SPECTRUMS.map((_, i) => i);
    for (let i = room.deck.length - 1; i > 0; i--) {
      const j = Math.floor(room.rng() * (i + 1));
      [room.deck[i], room.deck[j]] = [room.deck[j], room.deck[i]];
    }
  }
  const [left, right, leftEmoji = '', rightEmoji = ''] = SPECTRUMS[room.deck.pop()];
  return { left, right, leftEmoji, rightEmoji };
}

// Next connected player after the current clue-giver, in join order.
function nextPsychic(room) {
  const ids = [...room.players.keys()];
  const start = room.psychicId ? ids.indexOf(room.psychicId) : -1;
  for (let k = 1; k <= ids.length; k++) {
    const p = room.players.get(ids[(start + k) % ids.length]);
    if (p.connected) return p.id;
  }
  return null;
}

function startRound(room) {
  room.psychicId = nextPsychic(room);
  room.card = drawCard(room);
  room.target = null; // chosen by the clue-giver
  room.clue = '';
  room.dial = 5;
  room.moverId = null;
  room.lockedBy = null;
  room.lastPoints = null;
  room.round += 1;
  room.phase = PHASES.CLUE;
}

export function startGame(room, byId) {
  if (!isHost(room, byId)) throw new Error('Seul l’hôte peut commencer');
  if (connected(room).length < 2) throw new Error('Il faut au moins 2 joueurs');
  room.round = 0;
  room.score = 0;
  room.history = [];
  room.psychicId = null;
  startRound(room);
}

export function newCard(room, byId) {
  if (room.phase !== PHASES.CLUE || byId !== room.psychicId) throw new Error('Pas maintenant');
  room.card = drawCard(room);
}

export function submitClue(room, byId, clue, target) {
  if (room.phase !== PHASES.CLUE || byId !== room.psychicId) throw new Error('Pas maintenant');
  const text = String(clue ?? '').trim().slice(0, 80);
  if (!text) throw new Error('Écris un indice');
  const t = Number(target);
  if (!Number.isInteger(t) || t < DIAL_MIN || t > DIAL_MAX) throw new Error('Choisis un chiffre de 0 à 10');
  room.target = t;
  room.clue = text;
  room.phase = PHASES.GUESS;
}

function assertGuesser(room, byId) {
  if (room.phase !== PHASES.GUESS || !room.players.has(byId) || byId === room.psychicId) {
    throw new Error('Pas maintenant');
  }
}

export function moveDial(room, byId, value) {
  assertGuesser(room, byId);
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error('Valeur invalide');
  room.dial = toDial(n);
  room.moverId = byId;
}

export function lockDial(room, byId) {
  assertGuesser(room, byId);
  room.lockedBy = byId;
  room.lastPoints = scoreFor(room.dial, room.target);
  room.score += room.lastPoints;
  room.history.push(room.lastPoints);
  room.phase = PHASES.REVEAL;
}

export function nextRound(room, byId) {
  if (room.phase !== PHASES.REVEAL) throw new Error('Pas maintenant');
  if (!isHost(room, byId) && byId !== room.psychicId) throw new Error('Seul l’hôte ou la personne qui donne l’indice peut continuer');
  if (room.round >= room.totalRounds) {
    room.phase = PHASES.OVER;
    return;
  }
  startRound(room);
}

export function backToLobby(room, byId) {
  if (!isHost(room, byId)) throw new Error('Seul l’hôte peut faire ça');
  room.phase = PHASES.LOBBY;
  room.psychicId = null;
}

// What a given player is allowed to see.
export function viewFor(room, playerId) {
  const showTarget =
    room.phase === PHASES.REVEAL ||
    room.phase === PHASES.OVER ||
    (room.phase !== PHASES.LOBBY && playerId === room.psychicId);
  return {
    code: room.code,
    you: playerId,
    hostId: effectiveHost(room),
    phase: room.phase,
    players: [...room.players.values()].map(({ id, name, emoji, color, connected }) => ({ id, name, emoji, color, connected })),
    totalRounds: room.totalRounds,
    roundOptions: ROUND_OPTIONS,
    round: room.round,
    score: room.score,
    history: room.history,
    psychicId: room.psychicId,
    card: room.card,
    clue: room.clue,
    dial: room.dial,
    moverId: room.moverId,
    lockedBy: room.lockedBy,
    lastPoints: room.lastPoints,
    target: showTarget ? room.target : null,
  };
}

// ---------- Reactions ----------
export const REACTIONS = ['❤️', '👍', '👎', '💩'];
const REACTION_LIMIT = 6; // at most this many…
const REACTION_WINDOW_MS = 3000; // …per player in this window, so nobody floods the screen

// Returns true if this reaction should be shown to the room.
export function allowReaction(room, playerId, emoji, now = Date.now()) {
  if (!REACTIONS.includes(emoji) || !room.players.has(playerId)) return false;
  room.reactionLog ??= new Map();
  const recent = (room.reactionLog.get(playerId) ?? []).filter((t) => now - t < REACTION_WINDOW_MS);
  if (recent.length >= REACTION_LIMIT) {
    room.reactionLog.set(playerId, recent);
    return false;
  }
  recent.push(now);
  room.reactionLog.set(playerId, recent);
  return true;
}
