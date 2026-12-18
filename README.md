# Chiffre secret

An online multiplayer party game about reading minds on a spectrum. Everyone plays together as one group: each round one player secretly picks a number from 0 to 10 and gives a clue, and everyone else drags a shared needle to find it.

## Run it

```bash
npm install
npm run dev     # http://localhost:3000, restarts on server changes
npm test        # game logic tests
```

Create a room, then share the invite link or the 4-letter code. To test alone, open several tabs: each tab is a separate player.

## How a game works

1. **Lobby**: players join with a name and get an animal emoji avatar. The host (⭐) picks how many cards each player prepares (1, 2 or 3) and starts.
2. **Preparation** (everyone at once): each player gets their own card(s), e.g. *Froid ↔ Chaud*. For each card they drag the needle to secretly pick a number from 0 to 10 and write a clue. A board shows who is ready (✅) or still writing (✍️). Cards can be swapped (🔄) or edited (✏️) until the game starts.
3. **Play** starts by itself when everyone is ready (the host can also start without waiting; unfinished cards are skipped). Cards are played in turns: everyone's 1st card, then everyone's 2nd…
4. **Guess**: for each card, everyone except its author drags the one shared needle (it snaps to whole numbers), talks it over, and anyone locks it in.
5. **Reveal**: the group scores 4 points for the exact number, 2 for one off, 0 otherwise. At the end you see the total out of the maximum.

Anyone can send ❤️ 👍 👎 💩 reactions at any time; 💩 comes with a fart sound (🔊 mutes it).

## Project layout

```
server/
  index.js       Express + Socket.IO server, rooms, events
  game.js        Pure game state machine (phases, scoring, what each player can see)
  spectrums.js   Spectrum cards: add your own here
  game.test.js   Logic tests (node:test)
public/
  index.html     Screens: home, lobby, game
  client.js      Socket client, dial rendering and dragging
  style.css
```

The server is authoritative: clients send intentions (`submitCard`, `dial`, `lock`, `next`…) and receive a per-player `state` view. The target is withheld from everyone except the clue-giver until reveal.

## Deploy (Render)

`render.yaml` sets up a free Render web service. On render.com: **New → Blueprint**, pick this GitHub repository, then **Apply**. Every push to `main` redeploys.

The free plan sleeps after 15 minutes without visitors; the first visit after that takes about a minute. Rooms live in memory, so a sleep or redeploy ends games in progress.

## Ideas for next steps

- Persist rooms (Redis) so a server restart doesn't end games
- Turn timer, sound effects, custom card packs, spectator mode
