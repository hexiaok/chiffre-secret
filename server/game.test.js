import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as g from './game.js';

function setup(ids = ['p1', 'p2', 'p3']) {
  let seed = 1;
  const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const room = g.createRoom('TEST', rng);
  for (const id of ids) g.addPlayer(room, id, id);
  return room;
}

// Everyone prepares all their cards with the given number.
function prepareAll(room, target = 5) {
  for (const id of room.players.keys()) {
    const hand = room.hands.get(id) ?? [];
    hand.forEach((_, i) => room.phase === g.PHASES.PREP && g.submitCard(room, id, i, `indice de ${id}`, target));
  }
}

test('players get distinct avatar colors', () => {
  const room = setup();
  const colors = [...room.players.values()].map((p) => p.color);
  assert.equal(new Set(colors).size, colors.length);
});

test('scoring: exact 4, one off 2, else 0', () => {
  assert.equal(g.scoreFor(7, 7), 4);
  assert.equal(g.scoreFor(6, 7), 2);
  assert.equal(g.scoreFor(8, 7), 2);
  assert.equal(g.scoreFor(5, 7), 0);
});

test('needs at least 2 players', () => {
  const room = setup(['solo']);
  assert.throws(() => g.startGame(room, 'solo'));
});

test('start: everyone gets their own cards to prepare', () => {
  const room = setup();
  g.setCardsPerPlayer(room, 'p1', 2);
  g.startGame(room, 'p1');
  assert.equal(room.phase, g.PHASES.PREP);
  for (const id of ['p1', 'p2', 'p3']) assert.equal(room.hands.get(id).length, 2);
});

test('prep: number must be a whole number 0–10 and the clue not empty', () => {
  const room = setup();
  g.startGame(room, 'p1');
  assert.throws(() => g.submitCard(room, 'p1', 0, 'clue', 11));
  assert.throws(() => g.submitCard(room, 'p1', 0, 'clue', 4.5));
  assert.throws(() => g.submitCard(room, 'p1', 0, '   ', 4));
  assert.throws(() => g.submitCard(room, 'p1', 5, 'clue', 4)); // no such card
  g.submitCard(room, 'p1', 0, 'clue', 8);
  assert.equal(room.hands.get('p1')[0].target, 8);
});

test('prep: others only see progress, never your number or clue', () => {
  const room = setup();
  g.startGame(room, 'p1');
  g.submitCard(room, 'p1', 0, 'secret clue', 9);
  const seenByP2 = g.viewFor(room, 'p2');
  assert.equal(seenByP2.myHand[0].target, null); // p2's own, not filled yet
  assert.deepEqual(seenByP2.progress.find((x) => x.id === 'p1'), { id: 'p1', done: 1, total: 1 });
  assert.ok(!JSON.stringify(seenByP2).includes('secret clue'));
  assert.equal(g.viewFor(room, 'p1').myHand[0].target, 9);
});

test('prep: you can swap a card or edit it before everyone is ready', () => {
  const room = setup();
  g.startGame(room, 'p1');
  g.submitCard(room, 'p1', 0, 'clue', 3);
  g.editCard(room, 'p1', 0);
  assert.equal(room.hands.get('p1')[0].done, false);
  const before = room.hands.get('p1')[0].card;
  g.newCard(room, 'p1', 0);
  assert.notDeepEqual(room.hands.get('p1')[0].card, before);
});

test('play starts by itself when everyone is ready', () => {
  const room = setup();
  g.startGame(room, 'p1');
  g.submitCard(room, 'p1', 0, 'a', 1);
  g.submitCard(room, 'p2', 0, 'b', 2);
  assert.equal(room.phase, g.PHASES.PREP);
  g.submitCard(room, 'p3', 0, 'c', 3);
  assert.equal(room.phase, g.PHASES.GUESS);
  assert.equal(room.queue.length, 3);
  assert.equal(room.psychicId, 'p1');
  assert.equal(room.clue, 'a');
});

test('host can start without waiting; unready cards are skipped', () => {
  const room = setup();
  g.startGame(room, 'p1');
  assert.throws(() => g.startPlay(room, 'p1')); // nobody ready yet
  g.submitCard(room, 'p2', 0, 'b', 2);
  assert.throws(() => g.startPlay(room, 'p2')); // not the host
  g.startPlay(room, 'p1');
  assert.equal(room.phase, g.PHASES.GUESS);
  assert.equal(room.queue.length, 1);
  assert.equal(room.psychicId, 'p2');
});

test('disconnected players do not block the automatic start', () => {
  const room = setup();
  g.startGame(room, 'p1');
  g.setDisconnected(room, 'p3');
  g.submitCard(room, 'p1', 0, 'a', 1);
  g.submitCard(room, 'p2', 0, 'b', 2);
  assert.equal(room.phase, g.PHASES.GUESS);
});

test('late joiners during prep get cards too', () => {
  const room = setup();
  g.startGame(room, 'p1');
  g.addPlayer(room, 'p4', 'p4');
  assert.equal(room.hands.get('p4').length, 1);
});

test('cards are played in turns: everyone’s 1st card, then everyone’s 2nd', () => {
  const room = setup(['a', 'b']);
  g.setCardsPerPlayer(room, 'a', 2);
  g.startGame(room, 'a');
  prepareAll(room);
  assert.deepEqual(room.queue.map((c) => c.owner), ['a', 'b', 'a', 'b']);
});

test('play: target hidden from guessers, visible to the card’s author', () => {
  const room = setup();
  g.startGame(room, 'p1');
  prepareAll(room, 2);
  assert.equal(room.psychicId, 'p1');
  assert.equal(g.viewFor(room, 'p2').target, null);
  assert.equal(g.viewFor(room, 'p1').target, 2);
});

test('shared needle: any guesser moves it (snapping), the author cannot', () => {
  const room = setup();
  g.startGame(room, 'p1');
  prepareAll(room);
  assert.throws(() => g.moveDial(room, 'p1', 10));
  g.moveDial(room, 'p2', 6.4);
  assert.equal(room.dial, 6);
  g.moveDial(room, 'p3', 42);
  assert.equal(room.dial, 10);
  assert.equal(room.moverId, 'p3');
});

test('full game: group scores, authors rotate, ends after every card', () => {
  const room = setup();
  g.startGame(room, 'p1');
  prepareAll(room, 5);
  const authors = [];
  for (let i = 0; i < 3; i++) {
    authors.push(room.psychicId);
    const guesser = [...room.players.keys()].find((id) => id !== room.psychicId);
    g.moveDial(room, guesser, 5);
    g.lockDial(room, guesser);
    assert.equal(room.phase, g.PHASES.REVEAL);
    g.nextRound(room, 'p1');
  }
  assert.deepEqual(authors, ['p1', 'p2', 'p3']);
  assert.equal(room.phase, g.PHASES.OVER);
  assert.equal(room.score, 12);
  assert.equal(room.history.length, 3);
});

test('someone stands in as host while the host is away', () => {
  const room = setup();
  for (const id of ['p1', 'p2', 'p3']) g.setDisconnected(room, id);
  g.addPlayer(room, 'p2', 'p2');
  assert.equal(g.effectiveHost(room), 'p2');
  assert.equal(g.viewFor(room, 'p2').hostId, 'p2');
});

test('host keeps the role after refreshing the page', () => {
  const room = setup();
  g.setDisconnected(room, 'p1');
  assert.equal(g.effectiveHost(room), 'p2');
  g.addPlayer(room, 'p1', 'p1'); // came back
  assert.equal(g.effectiveHost(room), 'p1');
  g.setCardsPerPlayer(room, 'p1', 2);
  assert.throws(() => g.setCardsPerPlayer(room, 'p2', 3));
});

test('reactions: only the four allowed emojis, and no spamming', () => {
  const room = setup();
  assert.equal(g.allowReaction(room, 'p1', '❤️', 0), true);
  assert.equal(g.allowReaction(room, 'p2', '👍', 0), true);
  assert.equal(g.allowReaction(room, 'p3', '👎', 0), true);
  assert.equal(g.allowReaction(room, 'p1', '🔥', 0), false);
  assert.equal(g.allowReaction(room, 'stranger', '💩', 0), false);
  for (let i = 1; i < 6; i++) assert.equal(g.allowReaction(room, 'p1', '💩', i), true);
  assert.equal(g.allowReaction(room, 'p1', '💩', 10), false); // 7th within 3 s
  assert.equal(g.allowReaction(room, 'p2', '💩', 10), true); // others unaffected
  assert.equal(g.allowReaction(room, 'p1', '❤️', 3500), true); // window has passed
});
