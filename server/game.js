// Pure game logic, no networking. The server owns all state; clients only
// see a filtered view (secret numbers are hidden until the reveal).
//
// Co-op mode, in two steps:
//  1. PREP: every player gets their own card(s), secretly picks a number (0–10)
//     and writes a clue for each. Everyone sees who is ready.
//  2. PLAY: the group goes through the prepared cards one by one. For each card,
//     everyone except its author drags a single shared needle and locks it in.
//     The group scores together.
import { SPECTRUMS } from './spectrums.js';

export const DIAL_MIN = 0;
export const DIAL_MAX = 10; // whole numbers only
export const CARD_OPTIONS = [1, 2, 3]; // cards each player prepares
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
  PREP: 'prep', // everyone picks numbers and writes clues for their own cards
  GUESS: 'guess', // everyone except the card's author moves the shared needle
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
    players: new Map(), // id -> { id, name, emoji, color, connected }, in join order
    hostId: null,
    phase: PHASES.LOBBY,
    cardsPerPlayer: 1,
    hands: new Map(), // id -> [{ card, target, clue, done }] during prep
    queue: [], // prepared cards to play: [{ owner, card, target, clue }]
    round: 0,
    score: 0,
    history: [], // points per round
    psychicId: null, // author of the card being played
    card: null,
    target: null,
    clue: '',
    dial: 5,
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
    if (room.phase === PHASES.PREP) dealHand(room, id); // late joiners can still prepare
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
  room.hands.delete(id);
  if (room.hostId === id) room.hostId = connected(room)[0]?.id ?? null;
}

export function setCardsPerPlayer(room, byId, n) {
  if (!isHost(room, byId) || room.phase !== PHASES.LOBBY) throw new Error('Seul l’hôte peut changer ça');
  if (!CARD_OPTIONS.includes(Number(n))) throw new Error('Nombre de cartes invalide');
  room.cardsPerPlayer = Number(n);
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

function dealHand(room, id) {
  room.hands.set(
    id,
    Array.from({ length: room.cardsPerPlayer }, () => ({ card: drawCard(room), target: null, clue: '', done: false })),
  );
}

// ---------- Step 1: preparation ----------

export function startGame(room, byId) {
  if (!isHost(room, byId)) throw new Error('Seul l’hôte peut commencer');
  if (connected(room).length < 2) throw new Error('Il faut au moins 2 joueurs');
  room.round = 0;
  room.score = 0;
  room.history = [];
  room.queue = [];
  room.psychicId = null;
  room.hands = new Map();
  for (const id of room.players.keys()) dealHand(room, id);
  room.phase = PHASES.PREP;
}

function handCard(room, byId, index) {
  if (room.phase !== PHASES.PREP) throw new Error('Pas maintenant');
  const slot = room.hands.get(byId)?.[Number(index)];
  if (!slot) throw new Error('Carte introuvable');
  return slot;
}

export function newCard(room, byId, index) {
  const slot = handCard(room, byId, index);
  slot.card = drawCard(room);
  slot.done = false;
}

export function submitCard(room, byId, index, clue, target) {
  const slot = handCard(room, byId, index);
  const text = String(clue ?? '').trim().slice(0, 80);
  if (!text) throw new Error('Écris un indice');
  const t = Number(target);
  if (!Number.isInteger(t) || t < DIAL_MIN || t > DIAL_MAX) throw new Error('Choisis un chiffre de 0 à 10');
  slot.target = t;
  slot.clue = text;
  slot.done = true;
  // Everyone here is ready: let's play.
  if (connected(room).every((p) => isReady(room, p.id))) beginPlay(room);
}

export function editCard(room, byId, index) {
  handCard(room, byId, index).done = false;
}

const isReady = (room, id) => (room.hands.get(id) ?? []).every((c) => c.done);
const doneCards = (room) =>
  [...room.hands.entries()].flatMap(([owner, hand]) => hand.filter((c) => c.done).map((c) => ({ owner, ...c })));

// The host can start without waiting for slow players (their cards are skipped).
export function startPlay(room, byId) {
  if (!isHost(room, byId)) throw new Error('Seul l’hôte peut lancer le jeu');
  if (room.phase !== PHASES.PREP) throw new Error('Pas maintenant');
  if (doneCards(room).length === 0) throw new Error('Personne n’est encore prêt');
  beginPlay(room);
}

function beginPlay(room) {
  // Take turns: everyone's 1st card, then everyone's 2nd card…
  const perOwner = [...room.hands.entries()].map(([owner, hand]) =>
    hand.filter((c) => c.done).map(({ card, target, clue }) => ({ owner, card, target, clue })),
  );
  room.queue = [];
  for (let i = 0; i < room.cardsPerPlayer; i++) {
    for (const cards of perOwner) if (cards[i]) room.queue.push(cards[i]);
  }
  room.hands = new Map();
  room.round = 0;
  startRound(room);
}

// ---------- Step 2: play ----------

function startRound(room) {
  const next = room.queue[room.round];
  room.psychicId = next.owner;
  room.card = next.card;
  room.target = next.target;
  room.clue = next.clue;
  room.dial = 5;
  room.moverId = null;
  room.lockedBy = null;
  room.lastPoints = null;
  room.round += 1;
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
  if (!isHost(room, byId) && byId !== room.psychicId) throw new Error('Seul l’hôte ou l’auteur de la carte peut continuer');
  if (room.round >= room.queue.length) {
    room.phase = PHASES.OVER;
    return;
  }
  startRound(room);
}

export function backToLobby(room, byId) {
  if (!isHost(room, byId)) throw new Error('Seul l’hôte peut faire ça');
  room.phase = PHASES.LOBBY;
  room.psychicId = null;
  room.hands = new Map();
}

// What a given player is allowed to see.
export function viewFor(room, playerId) {
  const inPlay = room.phase === PHASES.GUESS || room.phase === PHASES.REVEAL || room.phase === PHASES.OVER;
  const showTarget = room.phase === PHASES.REVEAL || room.phase === PHASES.OVER || (inPlay && playerId === room.psychicId);
  return {
    code: room.code,
    you: playerId,
    hostId: effectiveHost(room),
    phase: room.phase,
    players: [...room.players.values()].map(({ id, name, emoji, color, connected }) => ({ id, name, emoji, color, connected })),
    cardsPerPlayer: room.cardsPerPlayer,
    cardOptions: CARD_OPTIONS,
    // Prep: your own cards in full; for others, only how far along they are.
    myHand: room.phase === PHASES.PREP ? (room.hands.get(playerId) ?? []) : [],
    progress: room.phase === PHASES.PREP
      ? [...room.hands.entries()].map(([id, hand]) => ({ id, done: hand.filter((c) => c.done).length, total: hand.length }))
      : [],
    totalRounds: room.queue.length,
    round: room.round,
    score: room.score,
    history: room.history,
    psychicId: inPlay ? room.psychicId : null,
    card: inPlay ? room.card : null,
    clue: inPlay ? room.clue : '',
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
