/* UU Gacha — runtime configuration
   loaded by index.html BEFORE script.js.
   DISCORD_BACKEND: where discord-server.js is hosted.
     ''        = same origin as the page (localhost dev / single-server deploy)
     'https…'  = hosted backend, e.g. 'https://uu-gacha-discord.onrender.com'
   When empty AND the page is on github.io (no backend there), Discord
   features politely report "server not reachable" — nothing breaks. */
window.UU_GACHA_CONFIG = {
  DISCORD_BACKEND: 'https://uu-gacha-backend.onrender.com',
};
