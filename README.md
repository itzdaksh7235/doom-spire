# Doom Spire

A voxel parkour tower climb that runs in the browser, with online multiplayer.

Climb randomly built floors before the clock runs out. Red blocks send you back to your last checkpoint. You can buy boosts with coins, finish missions, change your skin, add friends, and play in public or private rooms.

## Run it on your computer

Needs [Node.js](https://nodejs.org) 18 or newer.

```
npm install
npm start
```

Open http://localhost:5173. Other computers on the same Wi-Fi can join at `http://<this computer's IP>:5173`. Run `ipconfig` and look for "IPv4 Address" under Wi-Fi to find the IP.

Locally, profiles are saved in `server/data/profiles.json`.

## Controls

| Key | Action |
|---|---|
| WASD | Move |
| Space | Jump |
| Shift | Sprint |
| C | Crouch |
| R | Back to checkpoint |
| B | Shop |
| M | Missions |
| N | Skin |
| P | Players and friends |
| T | Chat |
| Esc | Pause |

## Put it online (Render + Neon)

1. **Database.** Make a free project on [neon.tech](https://neon.tech) and copy the connection string. It looks like `postgresql://user:password@ep-....neon.tech/neondb?sslmode=require`. The game creates its table by itself.
2. **Server.** On [render.com](https://render.com), choose **New + → Blueprint** and pick this GitHub repo. Render reads `render.yaml`. When it asks for `DATABASE_URL`, paste the connection string.
3. Wait for the deploy to finish, then open the `https://doom-spire-….onrender.com` link. Anyone with the link can play.

Every push to `main` deploys again automatically.

The free Render plan goes to sleep after about 15 minutes with no visitors. The first visit after that takes 30–60 seconds to load.

## Settings (environment variables)

| Name | What it does |
|---|---|
| `PORT` | Port to listen on. Hosts set this themselves. Default 5173. |
| `DATABASE_URL` | Postgres connection string. Without it, profiles go to a local JSON file, which is wiped on every restart on a host. |
| `TRUST_PROXY` | Set to `1` behind a reverse proxy other than Render, so per-player limits use the real address. |

## How it's built

- `index.html`, `style.css`, `src/`: the game. Plain JavaScript modules, with three.js from a CDN.
- `server/`: one Node.js server. It serves the game files and runs multiplayer over a WebSocket at `/ws`. The server builds the same tower as the players from a shared seed, so it can check floors, coins and finishes, and it pays out coins and missions itself.
- `src/rules.js`, `src/tower.js`, `src/skins.js`: shared by the game and the server, so both always follow the same rules.
