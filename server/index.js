import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Server } from 'socket.io';
import * as game from './game.js';

const PORT = Number(process.env.PORT) || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

const httpServer = createServer(app);
const io = new Server(httpServer);

/** @type {Map<string, ReturnType<typeof game.createRoom>>} */
const rooms = new Map();

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do {
    code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function broadcast(room) {
  for (const [, socket] of io.of('/').sockets) {
    if (socket.data.roomCode === room.code) {
      socket.emit('state', game.viewFor(room, socket.data.playerId));
    }
  }
}

io.on('connection', (socket) => {
  // playerId is a stable id the client keeps in localStorage, so refreshes rejoin cleanly.
  const playerId = String(socket.handshake.auth?.playerId || socket.id).slice(0, 64);
  socket.data.playerId = playerId;

  const withRoom = (fn) => (payload, ack) => {
    const room = rooms.get(socket.data.roomCode);
    try {
      if (!room) throw new Error('Tu n’es pas dans une partie');
      fn(room, payload);
      broadcast(room);
      ack?.({ ok: true });
    } catch (err) {
      ack?.({ ok: false, error: err.message });
    }
  };

  socket.on('create', ({ name } = {}, ack) => {
    const code = makeCode();
    const room = game.createRoom(code);
    rooms.set(code, room);
    joinRoom(room, name, ack);
  });

  socket.on('join', ({ code, name } = {}, ack) => {
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return ack?.({ ok: false, error: 'Partie introuvable' });
    joinRoom(room, name, ack);
  });

  function joinRoom(room, name, ack) {
    const cleanName = String(name || '').trim().slice(0, 20);
    if (!cleanName) return ack?.({ ok: false, error: 'Écris ton prénom' });
    socket.data.roomCode = room.code;
    game.addPlayer(room, playerId, cleanName);
    ack?.({ ok: true, code: room.code });
    broadcast(room);
  }

  socket.on('cardsPerPlayer', withRoom((room, { n } = {}) => game.setCardsPerPlayer(room, playerId, n)));
  socket.on('start', withRoom((room) => game.startGame(room, playerId)));
  socket.on('newCard', withRoom((room, { index } = {}) => game.newCard(room, playerId, index)));
  socket.on('submitCard', withRoom((room, { index, clue, target } = {}) => game.submitCard(room, playerId, index, clue, target)));
  socket.on('editCard', withRoom((room, { index } = {}) => game.editCard(room, playerId, index)));
  socket.on('startPlay', withRoom((room) => game.startPlay(room, playerId)));
  socket.on('dial', withRoom((room, { value } = {}) => game.moveDial(room, playerId, value)));
  socket.on('lock', withRoom((room) => game.lockDial(room, playerId)));
  socket.on('next', withRoom((room) => game.nextRound(room, playerId)));
  socket.on('lobby', withRoom((room) => game.backToLobby(room, playerId)));

  // Reactions are fire-and-forget: they float up on everyone's screen and aren't part of the game state.
  socket.on('react', ({ emoji } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !game.allowReaction(room, playerId, emoji)) return;
    for (const [, s] of io.of('/').sockets) {
      if (s.data.roomCode === room.code) s.emit('reaction', { emoji, from: playerId });
    }
  });

  socket.on('leave', withRoom((room) => {
    game.removePlayer(room, playerId);
    socket.data.roomCode = null;
    if (room.players.size === 0) rooms.delete(room.code);
  }));

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    // Another tab for the same player may still be connected.
    const stillHere = [...io.of('/').sockets.values()].some(
      (s) => s !== socket && s.data.playerId === playerId && s.data.roomCode === room.code,
    );
    if (stillHere) return;
    game.setDisconnected(room, playerId);
    broadcast(room);
    const anyone = [...room.players.values()].some((p) => p.connected);
    if (!anyone) {
      // Give everyone a few minutes to come back before cleaning up.
      setTimeout(() => {
        const r = rooms.get(room.code);
        if (r && ![...r.players.values()].some((p) => p.connected)) rooms.delete(room.code);
      }, 10 * 60 * 1000);
    }
  });
});

httpServer.listen(PORT, () => {
  console.log(`Game server running at http://localhost:${PORT}`);
});
