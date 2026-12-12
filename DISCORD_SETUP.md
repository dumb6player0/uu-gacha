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

## Step 3 — Hosting (optional, for real players)

The game is still fully static + local save data; only the *login* needs the
server. Anywhere you can run Node works (Render, Railway, Fly.io, a VPS with
`node discord-server.js` behind HTTPS). Remember:

- Set the three env vars in your host's dashboard.
- Add your public callback URL (`https://YOUR-DOMAIN/api/discord/callback`)
  in the Discord app's Redirects, and set `DISCORD_REDIRECT_URI` only if your
  host terminates TLS oddly.
- Put it behind HTTPS — browsers treat auth cookies properly only on HTTPS
  (localhost is the exception).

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

## Notes / limitations

- This verifies *which Discord account* is linked to the local profile in
  that browser. Game saves are still per-browser localStorage (see
  Export/Import) — Discord login here is identity linking, not cloud saves.
  For cloud saves you'd store each account's state server-side keyed by the
  Discord user ID from `/api/discord/me` — the endpoint already returns it.
- The session cookie is signed but the user payload is only *encoded*, not
  encrypted — fine for a username/avatar, don't put secrets in it.
