# Discord login setup (UU Gacha)

Real Discord sign-in uses **OAuth2**. Discord requires a *client secret*, and
secrets must never be in a web page — so the login round-trip goes through
the small included backend, `discord-server.js`. The game itself already
knows how to talk to it:

- **Link with Discord** button (Accounts page) → redirects through the server
  to Discord's consent screen → server exchanges the code, sets a signed
  `httpOnly` session cookie → back to `/#accounts`, now showing
  *"Signed in with Discord as @you (verified)"* and saving your verified
  username onto the active local profile.
- If the server isn't running (plain `index.html` / static hosting), the
  button automatically falls back to the old manual-username label. Nothing
  breaks.

## Step 1 — Create the Discord application (≈2 minutes)

1. Go to <https://discord.com/developers/applications> → **New Application**,
   name it e.g. `UU Gacha`.
2. Left sidebar → **OAuth2**. Copy the **Client ID**.
3. Click **Reset Secret** / **Copy** under **Client Secret** (keep it safe —
   anyone with it can impersonate your app; never commit or share it).
4. Under **Redirects**, click **Add Redirect** and enter exactly:
   - Local testing: `http://localhost:3000/api/discord/callback`
   - If you host it (Render/Railway/VPS/etc.): `https://YOUR-DOMAIN/api/discord/callback`

## Step 2 — Run the server

Requirements: **Node.js 18+**. From this folder:

```powershell
# PowerShell (Windows)
$env:DISCORD_CLIENT_ID = "your-client-id"
$env:DISCORD_CLIENT_SECRET = "your-client-secret"
$env:SESSION_SECRET = "any-long-random-string"   # optional; defaults to the client secret
node discord-server.js
```

```bash
# macOS/Linux
DISCORD_CLIENT_ID=... DISCORD_CLIENT_SECRET=... SESSION_SECRET=... node discord-server.js
```

Then open <http://localhost:3000> (not the file directly — OAuth needs
http). Accounts → **Link with Discord** → approve on Discord → you're back
in-game verified.

## Step 3 — Hosting (game on GitHub Pages, backend on a free host)

GitHub Pages can only serve static files — it can't run `discord-server.js`.
So: **game stays on github.io, the Discord backend runs on a free Node host**
(Render free tier works fine), and the game talks to it cross-origin.

1. **Make a separate backend repo.** `discord-server.js` is gitignored in the
   game repo (it must never be public with secrets next to it), so create a
   second GitHub repo (e.g. `uu-gacha-backend`), copy **only**
   `discord-server.js` into it, and push. (No `.env` file — secrets go in the
   host's env vars, step 3. `friends.json` is created automatically.)
2. **Deploy on Render** (render.com → New → Web Service → connect that repo):
   - Build command: *(leave empty / `true`)*
   - Start command: `node discord-server.js`
   - Render gives you a URL like `https://uu-gacha-backend.onrender.com`
     and sets `PORT` automatically (the server reads it).
3. **Set FOUR env vars in Render → Environment** (see `.env.example`):
   - `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` — same app as local dev
   - `SESSION_SECRET` — any long random string
   - `ALLOWED_ORIGINS=https://dumb6player0.github.io`
   - `GAME_URL=https://dumb6player0.github.io/uu-gacha`
4. **In the Discord app** (OAuth2 → Redirects) add:
   `https://uu-gacha-backend.onrender.com/api/discord/callback`
   (keep the `localhost:3000` one too, for local dev).
5. **Point the game at the backend:** in `config.js` set
   `DISCORD_BACKEND: 'https://uu-gacha-backend.onrender.com'`
   (no trailing slash), commit, push the game repo — Pages redeploys and
   Discord login/friends/invites now work on the github.io site.

Notes:

- The server auto-enables CORS + `Secure; SameSite=None` cookies for the
  origins in `ALLOWED_ORIGINS`; with no `ALLOWED_ORIGINS` it behaves exactly
  as before (same-origin local play).
- Render free services sleep after ~15 min idle; the first Discord probe
  after waking can take ~30–60s and may briefly show "server not reachable"
  until the service is awake. Normal for the free tier.
- `friends.json` lives on the host's (ephemeral) disk: a redeploy may wipe
  the friends/invite registry. Profiles re-register on next login, but
  friend edges and unclaimed invite balances would reset. Fine for now;
  a persistent disk/message queue would be the upgrade later.
- Local dev is unaffected: with `DISCORD_BACKEND: ''` the game on
  `localhost:3000` still talks to the same-origin local server.

## What players experience

- Click **Link with Discord** → Discord asks "UU Gacha wants to access your
  Discord account" with the single `identify` scope (username/avatar/id only
  — no friends, no messages, no server access).
- After approving, the Accounts page shows their verified `@username`.
- **Unlink** clears the session cookie and the saved username.
- Sessions last 30 days (`httpOnly`, HMAC-signed cookie).

## Friends

The Discord page has a **Friends** section (requires Discord sign-in):
each player gets a friend link (`/#friend=<discord-id>`). Opening it while
signed in adds the two players to each other's lists (mutual); opening it
while signed out completes the add right after sign-in. Friendships are
stored server-side in `friends.json` (created automatically; the server
refuses to serve it over HTTP).

How a link target is resolved to a username/avatar, in order:

1. The link sender must have logged in through this server at least once
   (their profile is then registered automatically).
2. Otherwise, if the sender is already in someone's friend list, the
   stored snapshot is used.
3. Otherwise, optionally, add a **bot token**: Discord portal → your app →
   **Bot** → Reset Token, then set `DISCORD_BOT_TOKEN=...` in `.env` and
   restart. With it, links resolve for *any* Discord user, even before
   they've visited. (The bot never needs to join a server for user lookups.)

## Invites (+500 gems)

Each linked player also gets an **invite link** (`/#invite=<discord-id>`,
shown under Friends on the Discord page). Flow:

1. A visitor opens the invite link → the server stores the inviter in a
   short-lived `pending_invite` cookie (30 min).
2. If that visitor is a **brand-new Discord user to this server** (their
   first-ever login here) and completes Discord sign-in in that window,
   the OAuth callback registers the claim **once** in `friends.json`
   (`invites[inviteeId]`) and credits the inviter's `inviteBalances`.
3. The inviter sees a gold **🎁 Invite +500** button in the top bar and
   claims the gems into their local save (`POST /invite/claim` zeroes the
   balance server-side, so it can't be claimed twice).

Anti-farm notes: the claim is keyed by the invitee's Discord ID and
recorded at first login, so clearing browser data / new browsers don't
reset it; already-known users and self-invites never pay. The invitee
gets a "You joined via @X's invite!" toast (no reward for them).

## Admin access (server admin keys)

The Admin dashboard is unlocked **server-side** — there is no password in
the page's code or in browser storage anymore.

- Set `ADMIN_KEYS` on the server (comma-separated; make up long random
  keys). Locally: add it to `.env`. On Render: Environment tab. Never
  commit it anywhere.
- In game: **Admin → enter a key → Unlock**. The server checks it
  (`POST /api/discord/admin/verify`) and, on a match, sets a signed
  httpOnly `admin` cookie for 30 days — reopening the Admin page later
  passes automatically until you click **Lock** or the cookie expires.
- Wrong key → rejected (401); no keys configured on the server → 503 with
  a hint in the UI. Multiple keys work (share one with a trusted helper
  without sharing yours).
- The same admin standing also authorizes setting Signed-card stock
  (below): either the admin-key cookie **or** a Discord session whose ID
  is in `ADMIN_DISCORD_IDS`.

Honest limits: admin key checks protect the dashboard UI and server
endpoints (stock changes). Card/pack CRUD and gem/card grants still edit
this browser's local save files, which anyone can tamper with in their own
browser — that's inherent to the client-only save design.

## Signed-edition limited stock

Signed cards are **server-limited**: the backend keeps a per-card stock of
Signed copies in `signed_stock.json` (next to `discord-server.js`). Every
card defaults to **0** — no Signed copies exist until the admin sets some.

- When a player rolls a Signed card, the game asks the server to claim one
  copy (`POST /api/discord/signed/claim`, Discord sign-in required). Claim
  succeeds → the card really is Signed and the stock drops by 1. Stock at 0
  → the card becomes **Golden** instead (with a toast), keeping the roll's
  value as the next-best edition.
- Not Discord-linked players can't claim, so their Signed rolls also become
  Golden while the backend is reachable. If the backend is unreachable
  (asleep/offline, timeout), the Signed is kept as-is (offline fallback) —
  stock is enforced whenever the server answers.
- Setting stock: in-game Admin page → each card row has a "Signed stock"
  control. The server only accepts changes from a server admin: either an
  unlocked admin key (see above) or a signed-in Discord user whose ID is
  listed in the **`ADMIN_DISCORD_IDS`** env var (comma-separated; find your
  ID in your `/#friend=<id>` link). Neither configured = nobody can change
  stock. Locally, add to `.env`; on Render, add as env vars.
- Like `friends.json`, `signed_stock.json` sits on the host's disk — a
  Render redeploy may reset it to empty (all zero). Re-set the numbers in
  the Admin page after redeploying if you notice Signed cards vanished.

## Notes / limitations

- This verifies *which Discord account* is linked to the local profile in
  that browser. Game saves are still per-browser localStorage (see
  Export/Import) — Discord login here is identity linking, not cloud saves.
  For cloud saves you'd store each account's state server-side keyed by the
  Discord user ID from `/api/discord/me` — the endpoint already returns it.
- The session cookie is signed but the user payload is only *encoded*, not
  encrypted — fine for a username/avatar, don't put secrets in it.
