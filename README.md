# Mindi

Online multiplayer **Mindi** (Mendicot): two teams, trick-taking, win by collecting more **10s** (mindis) than the other team.

Create a room, share the 6-digit code (or the link), and play in the browser.

## Play

1. Open the site and **Create Room** (or **Join Room** with a code).
2. Choose even players from **4–12**, **1–8** decks, and trump mode (**Katte** or **Hide**).
3. Empty seats sit as players. Extra people **watch** when the room is full.
4. The first joiner is the owner. The game starts when the room is full, or when the owner presses Start.
5. Tap a highlighted card on your turn. You must follow the led suit if you have it.

In-app **How to play** (the **i** button on every page) has the full rules: tricks, hukam, scoring, disconnects, and bots.

## Features

- Teams sit alternately: 1st, 3rd… **Team A**; 2nd, 4th… **Team B**
- Only **7–Ace** are dealt; leftover cards that do not split evenly are dropped (7s first)
- **Katte:** first cut sets trump. **Hide:** one card is face down until someone cannot follow suit
- When every 10 is taken, the round ends if one team has more mindis. If the 10s are tied, play continues until the hands are empty (then hands won decide)
- Disconnect: 1 minute to rejoin the same seat. If they do not come back, the owner can add a **bot**. After a round, the owner can remove a bot so a real player can sit
- At least one real player must stay (the table cannot be all bots)
- Watchers see the table and score, not hands
- Rooms, seats, score, and live game are saved in `data/rooms.json` (survives a restart if that folder is persistent)

## Run locally

```bash
npm install
npm start
```

Then open `http://localhost:3000`.

```bash
npm run dev
```

restarts the server on file changes (ignores `data/`).

### Environment

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DATA_DIR` | `./data` | Where `rooms.json` is stored |
| `RECONNECT_SECONDS` | `60` | Time to rejoin after a disconnect |
| `NODE_ENV` | — | Logged at startup |

On hosts with an ephemeral disk (for example Render), set `DATA_DIR` to a persistent volume if you want rooms and in-progress games to survive deploys.

## Stack

Node.js, Express, Socket.IO, EJS. No database — JSON file only.
