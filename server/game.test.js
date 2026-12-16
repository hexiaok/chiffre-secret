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

test('clue-giver picks a whole-number target from 0 to 10', () => {
  const room = setup();
  g.startGame(room, room.hostId);
  assert.equal(room.target, null);
  assert.throws(() => g.submitClue(room, 'p1', 'clue', 11));
  assert.throws(() => g.submitClue(room, 'p1', 'clue', 4.5));
  assert.throws(() => g.submitClue(room, 'p1', 'clue'));
  g.submitClue(room, 'p1', 'clue', 8);
  assert.equal(room.target, 8);
});

test('needle snaps to whole numbers', () => {
  const room = setup();
  g.startGame(room, room.hostId);
  g.submitClue(room, 'p1', 'clue', 3);
  g.moveDial(room, 'p2', 6.4);
  assert.equal(room.dial, 6);
  g.moveDial(room, 'p2', 42);
  assert.equal(room.dial, 10);
});

test('needs at least 2 players', () => {
  const room = setup(['solo']);
  assert.throws(() => g.startGame(room, 'solo'));
});

test('target is hidden from guessers but visible to clue-giver', () => {
  const room = setup();
  g.startGame(room, room.hostId);
  g.submitClue(room, 'p1', 'clue', 2);
  assert.equal(room.psychicId, 'p1');
  assert.equal(g.viewFor(room, 'p2').target, null);
  assert.equal(typeof g.viewFor(room, 'p1').target, 'number');
});

test('shared needle: any guesser moves it, clue-giver cannot', () => {
  const room = setup();
  g.startGame(room, room.hostId);
  g.submitClue(room, 'p1', 'lukewarm tea', 5);
  assert.throws(() => g.moveDial(room, 'p1', 10));
  g.moveDial(room, 'p2', 3);
  g.moveDial(room, 'p3', 4);
  assert.equal(room.dial, 4);
  assert.equal(room.moverId, 'p3');
});

test('full round scores for the group and rotates the clue-giver', () => {
  const room = setup();
  g.startGame(room, room.hostId);
  g.submitClue(room, 'p1', 'clue', 5);
  g.moveDial(room, 'p2', room.target);
  g.lockDial(room, 'p3');
  assert.equal(room.phase, g.PHASES.REVEAL);
  assert.equal(room.score, 4);
  g.nextRound(room, room.hostId);
  assert.equal(room.phase, g.PHASES.CLUE);
  assert.equal(room.psychicId, 'p2');
});

test('disconnected players are skipped as clue-giver', () => {
  const room = setup();
  g.startGame(room, room.hostId);
  g.setDisconnected(room, 'p2');
  g.submitClue(room, 'p1', 'clue', 5);
  g.lockDial(room, 'p3');
  g.nextRound(room, 'p1');
  assert.equal(room.psychicId, 'p3');
});

test('game ends after the chosen number of rounds', () => {
  const room = setup();
  g.setRounds(room, room.hostId, 5);
  g.startGame(room, room.hostId);
  for (let i = 0; i < 5; i++) {
    g.submitClue(room, room.psychicId, 'clue', 5);
    const guesser = [...room.players.keys()].find((id) => id !== room.psychicId);
    g.lockDial(room, guesser);
    g.nextRound(room, room.hostId);
  }
  assert.equal(room.phase, g.PHASES.OVER);
  assert.equal(room.history.length, 5);
});

test('host passes to a player who rejoins when the host is away', () => {
  const room = setup();
  for (const id of ['p1', 'p2', 'p3']) g.setDisconnected(room, id);
  g.addPlayer(room, 'p2', 'p2');
  assert.equal(room.hostId, 'p2');
});
