# Chiffre secret

An online multiplayer party game about reading minds on a spectrum. Everyone plays together as one group: each round one player secretly picks a number from 0 to 10 and gives a clue, and everyone else drags a shared needle to find it.

## Run it

```bash
npm install
npm run dev     # http://localhost:3000, restarts on server changes
npm test        # game logic tests
```

Create a room, then share the invite link or the 4-letter code. To test alone, open several tabs: each tab is a separate player.

## How a round works

1. **Lobby**: players join with a name and get an initials avatar. The host (★) picks 5, 10 or 15 rounds and starts.
2. **Clue**: the clue-giver (🔮, rotates each round) sees the spectrum card (e.g. *Cold ↔ Hot*), drags the needle to secretly pick a number from 0 to 10, then types a clue for it.
3. **Guess**: everyone else can drag the one shared needle, which snaps to whole numbers 0–10. Whoever is dragging is shown on the needle in their color. Talk it over, then anyone locks it in.
4. **Reveal**: the group scores 4 points for the exact number, 2 for one off, 0 otherwise. The host or clue-giver starts the next round.

At the end you see the group's total out of the maximum, plus a round-by-round breakdown.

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

The server is authoritative: clients send intentions (`clue`, `dial`, `lock`, `next`…) and receive a per-player `state` view. The target is withheld from everyone except the clue-giver until reveal.

## Deploy (Render)

`render.yaml` sets up a free Render web service. On render.com: **New → Blueprint**, pick this GitHub repository, then **Apply**. Every push to `main` redeploys.

The free plan sleeps after 15 minutes without visitors; the first visit after that takes about a minute. Rooms live in memory, so a sleep or redeploy ends games in progress.

## Ideas for next steps

- Persist rooms (Redis) so a server restart doesn't end games
- Turn timer, sound effects, custom card packs, spectator mode
