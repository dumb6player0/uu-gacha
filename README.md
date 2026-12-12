# UU Gacha

A trading-card gacha game in vanilla HTML/CSS/JS — no build step.

Open packs, flip cards to reveal them, build your collection, sell duplicates,
claim daily rewards. Saves live in your browser's localStorage.

## Play locally

Just open `index.html`, **or** run the Discord backend (optional, for
Discord login / friends / invites):

```powershell
node discord-server.js   # reads keys from .env — see DISCORD_SETUP.md
```

then visit http://localhost:3000.

## Deploy to GitHub Pages

This repo is a pure static site (the backend in `discord-server.js` is
git-ignored on purpose — see below).

1. Create a GitHub repository:
   - Name it `<your-username>.github.io` for a user site at
     `https://<your-username>.github.io`, **or** any name for a project
     site at `https://<your-username>.github.io/<repo-name>`.
2. Push this folder's contents (`index.html`, `style.css`, `script.js`,
   `assets/`, `fonts/`, `.nojekyll`, this README).
   **Never commit `.env` or `friends.json`** — both are in `.gitignore`.
3. Repo **Settings → Pages → Build and deployment → Deploy from a branch**,
   branch `main`, folder `/ (root)`. Save.
4. Wait ~1 minute, then visit your site.

## Discord features (login / friends / invites)

GitHub Pages cannot run the Node backend, so on the Pages site those
features gracefully show "server not reachable" and the game runs fully
without them. To enable them for Pages visitors, host `discord-server.js`
anywhere Node runs (Render, Railway, a VPS…) with the env vars from
`DISCORD_SETUP.md`, add `https://<backend>/api/discord/callback` as a
redirect URI in the Discord app, and point the frontend's `/api/...`
calls at the backend origin.
