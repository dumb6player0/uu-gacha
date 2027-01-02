/* ======================================================================
   Gacha Card Collector - self-contained game logic
   - No external assets: card art is generated inline (SVG icons)
   - Progress (gems + collection) is saved to localStorage
   - Gems regenerate passively: 1 every 10 seconds, capped at GEM_CAP
   ====================================================================== */

/* ---------- Configuration ---------- */
const STARTER_GEMS = 500;
const PACK_COST = 100;
const PACK_SIZE = 5;
const BULK_MIN = 1;            // min packs for bulk open
const BULK_MAX = 50;           // hard max packs per bulk open (also caps the Bulk All button)
const BULK_DEFAULT = 5;
const GEM_CAP = 5000;
const REGEN_INTERVAL_MS = 10000; // 1 gem every 10 seconds
// Daily login gem reward: base + 100 gems per consecutive day (capped at DAILY_STREAK_CAP days).
const BASE_DAILY_REWARD = 1000;
const DAILY_STREAK_CAP = 14;
// Diamond icon shown wherever the word "Gem(s)" would appear. In toast
// messages use the literal token {gem} (see showToast) so user-entered
// text stays escaped.
const GEM_ICON = '<img class="gem-icon" src="assets/diamond.png" alt="" />';
const PAGE_SIZE = 30;            // collection cards per page
const ACCOUNTS_KEY = 'gacha_accounts_v1';
const LEGACY_KEY = 'gacha_collector_v1';
const POOL_KEY = 'gacha_pool_v1';       // admin-managed card pool (global, all accounts)
const POOL_REMOVED_KEY = 'gacha_pool_removed_v1'; // built-in ids the admin deleted (so pool merges don't resurrect them)

const PACKS_KEY = 'gacha_packs_v1'; // admin-managed packs (global, all accounts)
const PACKS_VERSION_KEY = 'gacha_packs_version_v1';
const PACKS_VERSION = 14; // bump to force the built-in pack updates below onto existing saves
const REMOVED_PACK_IDS = ['platinum', 'diamond', 'mythic']; // packs removed in v3
// Per-pack rarity chances (%). Boosted packs use their own odds instead of the
// global RARITIES weights; any rarity missing from a pack's map means 0% there.
const BOOSTED_I_RATES = { Common: 28.115, Uncommon: 44, Rare: 20, Epic: 7, Legendary: 0.825, Mythic: 0.06 };
const BOOSTED_II_RATES = { Common: 0, Uncommon: 15.71, Rare: 50, Epic: 33, Legendary: 1.2, Mythic: 0.09 };
const DEFAULT_PACKS = [
  { id: 'daily',   name: 'Daily Pack',   cost: 0, size: 5, pool: null, img: 'assets/packs/daily.png', isDaily: true, desc: 'One FREE pack per day!' },
  { id: 'basic',   name: 'Basic Pack',   cost: 100, size: 5, pool: null, img: 'assets/packs/basic.png?v=2', desc: 'Contains 5 random cards. Guaranteed at least 1 Rare or better!' },
  { id: 'silver',  name: 'Boosted Pack I',   cost: 200, size: 3, pool: null, img: 'assets/packs/boosted1.png?v=2', rarityRates: { ...BOOSTED_I_RATES }, desc: 'Contains 3 cards with boosted odds. Guaranteed at least 1 Rare or better!' },
  { id: 'gold',    name: 'Boosted Pack II',   cost: 300, size: 3, pool: null, img: 'assets/packs/boosted2.png?v=3', rarityRates: { ...BOOSTED_II_RATES }, desc: 'Contains 3 cards with greatly boosted odds. Guaranteed at least 1 Rare or better!' },
];
let packs = DEFAULT_PACKS.map(p => ({ ...p }));

function currentPack() { return packs[state.currentPackIndex] || packs[0]; }
function loadPacks() {
  try {
    const raw = localStorage.getItem(PACKS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (Array.isArray(p) && p.length) packs = p;
    }
  } catch (e) { /* keep defaults */ }
  if (!packs.length) packs = DEFAULT_PACKS.map(p => ({ ...p, ...(p.rarityRates ? { rarityRates: { ...p.rarityRates } } : {}) }));
  // One-time migrations, even on saves where packs were stored in localStorage:
  // v2: Silver Pack -> Boosted Pack I, Gold Pack -> Boosted Pack II, with their
  // own rarity odds. v3: Platinum / Diamond / Mythic packs removed.
  // v4: Legendary/Mythic quartered; v5: halved again; v6: doubled.
  // The % difference goes to/from Common (or Uncommon when a pack has no
  // Common). Built-ins get the new static tables; custom packs with
  // rarityRates get adjusted in place once.
  // v9: Daily Pack moved to the front of the carousel.
  // v10: artwork for Boosted Pack I / II.
  // v11: boosted art restored to the same 1024x1024 canvas as Basic (?v=2).
  // v12: Boosted II artwork scaled to 96% (it read slightly larger); ?v=3.
  // v13: artwork for the Daily Pack.
  // v14: Legendary/Mythic TRIPLED on every pack (built-in tables above and
  // the global RARITIES weights; custom packs adjusted in place by the x3
  // block below, taking the added % from Common or Uncommon).
  try {
    if (localStorage.getItem(PACKS_VERSION_KEY) !== String(PACKS_VERSION)) {
      const boosted = {
        silver: { name: 'Boosted Pack I', cost: 200, size: 3, rarityRates: { ...BOOSTED_I_RATES }, desc: 'Contains 3 cards with boosted odds. Guaranteed at least 1 Rare or better!' },
        gold:   { name: 'Boosted Pack II', cost: 300, size: 3, rarityRates: { ...BOOSTED_II_RATES }, desc: 'Contains 3 cards with greatly boosted odds. Guaranteed at least 1 Rare or better!' },
      };
      let changed = false;
      // Remember which pack was selected so removing packs doesn't silently
      // move the player to a different one (clampPackIndex runs after loadPacks).
      const selectedId = packs[state.currentPackIndex] && packs[state.currentPackIndex].id;
      packs = packs.map(p => {
        const b = boosted[p.id];
        if (!b) return p;
        changed = true;
        return { ...p, name: b.name, cost: b.cost, size: b.size, rarityRates: { ...b.rarityRates }, desc: b.desc };
      });
      // v14: TRIPLE Legendary/Mythic on custom-rate packs (built-ins above
      // already carry the new tables), taking the added % from Common,
      // or Uncommon if the pack has no Common chance.
      packs = packs.map(p => {
        if (!p.rarityRates || p.id === 'silver' || p.id === 'gold') return p;
        const leg = p.rarityRates.Legendary || 0;
        const myth = p.rarityRates.Mythic || 0;
        if (leg <= 0 && myth <= 0) return p;
        const rates = { ...p.rarityRates };
        rates.Legendary = leg * 3;
        rates.Mythic = myth * 3;
        let needed = 2 * (leg + myth); // the extra % the tripling adds
        if ((rates.Common || 0) > 0) {
          const take = Math.min(needed, rates.Common);
          rates.Common -= take;
          needed -= take;
        }
        if (needed > 0 && (rates.Uncommon || 0) > 0) {
          rates.Uncommon = Math.max(0, rates.Uncommon - needed);
        }
        changed = true;
        return { ...p, rarityRates: rates };
      });
      // v7/v8: give the Basic Pack its artwork (only if it has none yet, so an
      // admin-chosen image is never overwritten). v8 swaps the plain path
      // for a cache-busted one (the transparent-background replacement).
      packs = packs.map(p => {
        if (p.id === 'basic' && (!p.img || p.img === 'assets/packs/basic.png')) {
          changed = true;
          return { ...p, img: 'assets/packs/basic.png?v=2' };
        }
        return p;
      });
      // v10: give Boosted I/II their artwork (only if a pack has none yet, so
      // an admin-chosen image is never overwritten). v11: upgrade the plain
      // paths to cache-busted ?v=2 ones (files restored to Basic's canvas).
      const packImgs = { silver: 'assets/packs/boosted1.png?v=2', gold: 'assets/packs/boosted2.png?v=3', daily: 'assets/packs/daily.png' };
      const packImgUpgrades = { gold: 'assets/packs/boosted2.png?v=2' }; // v12
      packs = packs.map(p => {
        const img = packImgs[p.id];
        if (img && (!p.img || p.img === img.split('?')[0] || p.img === packImgUpgrades[p.id])) {
          changed = true;
          return { ...p, img };
        }
        return p;
      });
      const beforeRemoval = packs.length;
      packs = packs.filter(p => !REMOVED_PACK_IDS.includes(p.id));
      if (packs.length !== beforeRemoval) changed = true;
      if (!packs.length) packs = DEFAULT_PACKS.map(p => ({ ...p, ...(p.rarityRates ? { rarityRates: { ...p.rarityRates } } : {}) }));
      DEFAULT_PACKS.forEach(def => {
        if (!packs.some(p => p.id === def.id)) {
          packs.push({ ...def, ...(def.rarityRates ? { rarityRates: { ...def.rarityRates } } : {}) });
          changed = true;
        }
      });
      // v9: Daily Pack first (stable - all other packs keep their order).
      // Runs after the re-add loop above so a re-added Daily also lands first;
      // selection is restored by id just below.
      const dailyIdx = packs.findIndex(p => p.id === 'daily');
      if (dailyIdx > 0) {
        const [daily] = packs.splice(dailyIdx, 1);
        packs.unshift(daily);
        changed = true;
      }
      const newIndex = packs.findIndex(p => p.id === selectedId);
      if (newIndex >= 0) state.currentPackIndex = newIndex;
      // else currentPackIndex now points at whatever slid into that slot;
      // clampPackIndex() (called right after loadPacks) keeps it in range.
      if (changed) persistPacks();
      localStorage.setItem(PACKS_VERSION_KEY, String(PACKS_VERSION));
    }
  } catch (e) { /* storage unavailable: defaults above still apply next load */ }
}
function persistPacks() {
  try { localStorage.setItem(PACKS_KEY, JSON.stringify(packs)); } catch (e) { /* quota/unavailable */ }
}
function clampPackIndex() {
  if (state.currentPackIndex < 0) state.currentPackIndex = 0;
  if (state.currentPackIndex > packs.length - 1) state.currentPackIndex = packs.length - 1;
}

const RARITIES = {
  Common:    { color: '#94a3b8', weight: 46.385 },
  Uncommon:  { color: '#22c55e', weight: 32 },
  Rare:      { color: '#3b82f6', weight: 16 },
  Epic:      { color: '#a855f7', weight: 5 },
  Legendary: { color: '#f59e0b', weight: 0.6 },
  Mythic:    { color: '#e11d48', weight: 0.015 },
};

// Card editions: rolled per drawn card. Remaining chance = no edition.
const EDITIONS = {
  Foil:    { weight: 5 },     // blue
  Holo:    { weight: 1 },     // rainbow
  FullArt: { weight: 0.6 },   // white
  Golden:  { weight: 0.3 },   // yellow/gold
  Signed:  { weight: 0.012 }, // blue-green gradient
};
// Display colors for editions (dot next to the % on the pack card)
const EDITION_COLORS = {
  Foil:    '#3b82f6', // blue
  Holo:    'linear-gradient(90deg,#ef4444,#f59e0b,#22c55e,#3b82f6,#a855f7)', // rainbow
  FullArt: '#ffffff', // white
  Golden:  '#eab308', // yellow/gold
  Signed:  '#10b981', // blue-green gradient (representative color)
};
const RARITY_ORDER = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Mythic'];
const EDITION_ORDER = ['Foil', 'Holo', 'FullArt', 'Golden', 'Signed'];

// Each edition is rolled independently: a drawn card can carry several
// editions at once (e.g. ['Foil', 'Golden']). The card is Standard (no
// editions) when none of the rolls hits.
function rollEditions() {
  const out = [];
  for (const [name, e] of Object.entries(EDITIONS)) {
    if (Math.random() * 100 <= e.weight) out.push(name);
  }
  return out;
}

// An edition list for a card. Supports the new multi-edition cards
// (card.editions = ['Foil', 'Golden']) and legacy single-edition saves
// (card.edition = 'Foil' or missing).
function editionsOf(card) {
  if (!card) return [];
  if (Array.isArray(card.editions)) return card.editions.filter(e => typeof e === 'string' && e);
  if (typeof card.edition === 'string' && card.edition) return [card.edition];
  return [];
}
// Canonical key for a card's edition set (sorted, joined with '+').
// Standard cards (no editions) key to ''.
function editionsKey(card) {
  return editionsOf(card).slice().sort().join('+');
}

/* Signed editions are server-limited: the backend keeps a per-card stock of
   Signed copies (0 by default). A Signed roll only sticks if the server
   claims (decrements) one copy; out of stock -> the card becomes Golden.
   Resolves true = keep Signed, false = downgrade to Golden.
   Fallbacks: backend unreachable/asleep (network error, timeout, 5xx) keeps
   Signed (offline play isn't punished); backend reachable but the player is
   not Discord-linked (401) downgrades - link Discord to roll Signed cards. */
async function claimSignedCopy(cardId) {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/signed/claim`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardId }), signal: ctl.signal,
    });
    clearTimeout(timer);
    if (r.status === 401) return false; // not Discord-linked
    if (!r.ok) return true; // server trouble -> keep Signed
    const d = await r.json();
    if (typeof d.remaining === 'number' && typeof signedStockCache !== 'undefined') {
      signedStockCache[cardId] = d.remaining; // keep the Signed showcase counts fresh
    }
    return !!d.ok; // ok:false = out of stock
  } catch (e) { return true; } // unreachable -> keep Signed
}

// Sell values: base gems by rarity, plus an edition bonus (% extra on top)
const SELL_VALUES = { Common: 2, Uncommon: 4, Rare: 10, Epic: 50, Legendary: 150, Mythic: 500 };
const SELL_EDITION_BONUS = { Foil: 5, Holo: 10, FullArt: 25, Golden: 100, Signed: 300 }; // % bonus

function sellValue(card) {
  const base = SELL_VALUES[card.rarity] || 0;
  let bonus = 0;
  for (const e of editionsOf(card)) bonus += (SELL_EDITION_BONUS[e] || 0);
  return Math.round(base * (1 + bonus / 100));
}

// Account Value: score of the whole collection. Each owned copy adds its
// rarity points + its edition points (Standard edition = 0 bonus points).
const ACCOUNT_VALUE_RARITY = { Common: 1, Uncommon: 2, Rare: 4, Epic: 10, Legendary: 100, Mythic: 250 };
const ACCOUNT_VALUE_EDITION = { Foil: 10, Holo: 25, FullArt: 50, Golden: 100, Signed: 1000 };

function accountValue() {
  let total = 0;
  for (const c of state.collection) {
    total += ACCOUNT_VALUE_RARITY[c.rarity] || 0;
    for (const e of editionsOf(c)) total += ACCOUNT_VALUE_EDITION[e] || 0;
  }
  return total;
}

const TYPE_ICONS = {
  Character: '<svg viewBox="0 0 32 32"><path d="M16 6c-3.3 0-6 2.7-6 6v4c0 1.1 0.9 2 2 2h8c1.1 0 2-0.9 2-2v-4c0-3.3-2.7-6-6-6z"/><path d="M10 16c0-2.2 1.8-4 4-4s4 1.8 4 4c0 1.1-0.9 2-2 2h-4c-1.1 0-2-0.9-2-2z" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg>',
  Weapon:    '<svg viewBox="0 0 32 32"><path d="M12 6l10 10-6 6-10-10z"/><path d="M20 14l-6 6M16 10l6-6" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg>',
  Spell:     '<svg viewBox="0 0 32 32"><path d="M16 4c-4.4 0-8 3.6-8 8 0 2.8 1.5 5.2 3.7 6.6L8 22l5 2 3.7-1.4C18.5 27.2 20 24.8 20 22c0-4.4-3.6-8-8-8z" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg>',
  Item:      '<svg viewBox="0 0 32 32"><path d="M16 6c-2.2 0-4 1.8-4 4s1.8 4 4 4 4-1.8 4-4-1.8-4-4-4z"/><path d="M16 10v12M14 8l4-4 4 4" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg>',
  Artifact:  '<svg viewBox="0 0 32 32"><path d="M16 4l6 8h-4v8l-4 4-4-4v-8h-4zM16 16l-4-4M16 16l4-4" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/></svg>'
};

const CARD_DB = [
  { name: 'Village Guard',    type: 'Character',  rarity: 'Common',    flavor: 'Always first in line.' },
  { name: 'Apprentice Mage',  type: 'Character',  rarity: 'Common',    flavor: 'Still learning the basics.' },
  { name: 'Forest Archer',    type: 'Character',  rarity: 'Common',    flavor: 'Never misses twice.' },
  { name: 'Knight Captain',   type: 'Character',  rarity: 'Uncommon',  flavor: 'Leads from the front.' },
  { name: 'Fire Sorceress',   type: 'Character',  rarity: 'Uncommon',  flavor: 'Burns bright and fast.' },
  { name: 'Elven Ranger',     type: 'Character',  rarity: 'Uncommon',  flavor: 'One with the wilds.' },
  { name: 'Dragon Knight',    type: 'Character',  rarity: 'Rare',      flavor: 'Rides into the storm.' },
  { name: 'Archmage',         type: 'Character',  rarity: 'Rare',      flavor: 'Commands the arcane.' },
  { name: 'Shadow Assassin',  type: 'Character',  rarity: 'Rare',      flavor: 'Seen only at the end.' },
  { name: 'Celestial Paladin',type: 'Character',  rarity: 'Epic',      flavor: 'Blessed by the stars.' },
  { name: 'Demon Lord',       type: 'Character',  rarity: 'Epic',      flavor: 'Rules the infernal pits.' },
  { name: 'The Eternal Emperor', type: 'Character', rarity: 'Legendary', flavor: 'Time bows to none.' },
  { name: 'Iron Longsword',   type: 'Weapon',     rarity: 'Common',    flavor: 'A blade that never dulls.' },
  { name: 'Oak Shortbow',     type: 'Weapon',     rarity: 'Common',    flavor: 'Steady and true.' },
  { name: 'Frostbrand',       type: 'Weapon',     rarity: 'Uncommon',  flavor: 'Chills the blood.' },
  { name: 'Dragonbane Spear', type: 'Weapon',     rarity: 'Rare',      flavor: 'Forged in wyrmfire.' },
  { name: 'Stormcaller Axe',  type: 'Weapon',     rarity: 'Epic',      flavor: 'Thunder in every swing.' },
  { name: 'Worldender',       type: 'Weapon',     rarity: 'Legendary', flavor: 'Cuts reality itself.' },
  { name: 'Minor Heal',       type: 'Spell',      rarity: 'Common',    flavor: 'Patches small wounds.' },
  { name: 'Firebolt',         type: 'Spell',      rarity: 'Common',    flavor: 'A spark of destruction.' },
  { name: 'Lightning Lash',   type: 'Spell',      rarity: 'Uncommon',  flavor: 'Strikes without warning.' },
  { name: 'Time Stop',        type: 'Spell',      rarity: 'Rare',      flavor: 'The world holds its breath.' },
  { name: 'Meteor Swarm',     type: 'Spell',      rarity: 'Epic',      flavor: 'Brings the sky down.' },
  { name: 'Reality Rift',     type: 'Spell',      rarity: 'Legendary', flavor: 'Tears the fabric apart.' },
  { name: 'Health Potion',    type: 'Item',       rarity: 'Common',    flavor: 'Tastes like cherries.' },
  { name: 'Mana Crystal',     type: 'Item',       rarity: 'Uncommon',  flavor: 'Pure, bottled magic.' },
  { name: 'Phoenix Feather', type: 'Item',       rarity: 'Rare',      flavor: 'Brings one back from death.' },
  { name: 'Elixir of Ages',  type: 'Item',       rarity: 'Epic',      flavor: 'A sip of eternity.' },
  { name: 'Primordial Orb',  type: 'Item',       rarity: 'Legendary', flavor: 'Holds the first spark.' },
  { name: 'Copper Talisman', type: 'Artifact',   rarity: 'Common',    flavor: 'Worn but trustworthy.' },
  { name: 'Silver Amulet',   type: 'Artifact',   rarity: 'Uncommon',  flavor: 'Whispers of protection.' },
  { name: 'Crown of Thorns', type: 'Artifact',   rarity: 'Rare',      flavor: 'Power demands sacrifice.' },
  { name: 'Aether Lens',      type: 'Artifact',   rarity: 'Epic',      flavor: 'Sees beyond the veil.' },
  { name: 'Heart of the World', type: 'Artifact', rarity: 'Legendary', flavor: 'The pulse beneath all things.' },

  // Mythic
  { name: 'The Void Sovereign', type: 'Character', rarity: 'Mythic', flavor: 'Reality kneels at its gaze.' },
  { name: 'Eclipse Blade',      type: 'Weapon',    rarity: 'Mythic', flavor: 'Forged where light dies.' },
  { name: 'Genesis',            type: 'Spell',     rarity: 'Mythic', flavor: 'Speaks the first word.' },
  { name: 'Seed of Creation',   type: 'Item',      rarity: 'Mythic', flavor: 'A universe waiting to bloom.' },
  { name: 'Chronos Core',       type: 'Artifact',  rarity: 'Mythic', flavor: 'Time is its beating heart.' },

  // --- 100 new cards (40 Common, 32 Uncommon, 16 Rare, 7 Epic, 4 Legendary, 1 Mythic) ---
  // Common (Character)
  { name: 'Stablehand',         type: 'Character', rarity: 'Common', flavor: 'First to rise, last to rest.' },
  { name: 'Market Cook',        type: 'Character', rarity: 'Common', flavor: 'Seasoned with salt and stories.' },
  { name: 'Rope Weaver',        type: 'Character', rarity: 'Common', flavor: 'Never ties a loose end.' },
  { name: 'Village Fisher',     type: 'Character', rarity: 'Common', flavor: 'Patient as the tide.' },
  { name: 'Pig Farmer',         type: 'Character', rarity: 'Common', flavor: 'His charges adore him.' },
  { name: 'Night Watchman',     type: 'Character', rarity: 'Common', flavor: 'Sees what others sleep through.' },
  { name: 'Bread Baker',        type: 'Character', rarity: 'Common', flavor: 'Warmth, daily.' },
  { name: 'Cart Driver',        type: 'Character', rarity: 'Common', flavor: 'Knows every rut by heart.' },
  // Common (Weapon)
  { name: 'Bent Dagger',        type: 'Weapon',    rarity: 'Common', flavor: 'Seen better days.' },
  { name: 'Wooden Club',        type: 'Weapon',    rarity: 'Common', flavor: 'Simple. Honest. Heavy.' },
  { name: 'Hunting Knife',      type: 'Weapon',    rarity: 'Common', flavor: 'For game, not glory.' },
  { name: 'Iron Shovel',        type: 'Weapon',    rarity: 'Common', flavor: 'Digging is half the battle.' },
  { name: 'Short Spear',        type: 'Weapon',    rarity: 'Common', flavor: 'Reach beats reach.' },
  { name: 'Flat Mace',          type: 'Weapon',    rarity: 'Common', flavor: 'Dents helmets and pride.' },
  { name: 'Old Crossbow',       type: 'Weapon',    rarity: 'Common', flavor: 'Creaks before it fires.' },
  { name: 'Training Sword',     type: 'Weapon',    rarity: 'Common', flavor: 'Blunt, but eager.' },
  // Common (Spell)
  { name: 'Spark Trick',        type: 'Spell',     rarity: 'Common', flavor: 'Mostly harmless. Mostly.' },
  { name: 'Mending Touch',      type: 'Spell',     rarity: 'Common', flavor: 'Good for scrapes and splinters.' },
  { name: 'Gust of Wind',       type: 'Spell',     rarity: 'Common', flavor: 'Ruffles hair and plans alike.' },
  { name: 'Glow Light',         type: 'Spell',     rarity: 'Common', flavor: 'A lantern that never runs out.' },
  { name: 'Chill Draft',        type: 'Spell',     rarity: 'Common', flavor: 'Cool relief on a hot day.' },
  { name: 'Tiny Shield',        type: 'Spell',     rarity: 'Common', flavor: 'Better than bare skin.' },
  { name: 'Swift Boots Spell',  type: 'Spell',     rarity: 'Common', flavor: 'For running away bravely.' },
  { name: 'Echo Trick',         type: 'Spell',     rarity: 'Common', flavor: 'Hears itself twice.' },
  // Common (Item)
  { name: 'Leather Waterskin',  type: 'Item',      rarity: 'Common', flavor: 'Leaks only when empty.' },
  { name: 'Rope Coil',          type: 'Item',      rarity: 'Common', flavor: 'Twenty feet of possibility.' },
  { name: 'Bandage Roll',       type: 'Item',      rarity: 'Common', flavor: 'Wrap first, worry later.' },
  { name: 'Trail Rations',      type: 'Item',      rarity: 'Common', flavor: 'Tastes like the trail.' },
  { name: 'Steel Flint',        type: 'Item',      rarity: 'Common', flavor: 'Sparks on demand.' },
  { name: 'Wool Blanket',       type: 'Item',      rarity: 'Common', flavor: 'Smells faintly of sheep.' },
  { name: 'Wooden Bucket',      type: 'Item',      rarity: 'Common', flavor: 'Holds water and secrets.' },
  { name: 'Pocket Map',         type: 'Item',      rarity: 'Common', flavor: 'Mostly accurate.' },
  // Common (Artifact)
  { name: 'Chipped Idol',       type: 'Artifact',  rarity: 'Common', flavor: 'Its luck ran out long ago.' },
  { name: 'Brass Compass',      type: 'Artifact',  rarity: 'Common', flavor: 'Points north. Usually.' },
  { name: 'Cracked Lens',       type: 'Artifact',  rarity: 'Common', flavor: 'The world, in pieces.' },
  { name: 'Iron Doorbell',      type: 'Artifact',  rarity: 'Common', flavor: 'Rings the last ring.' },
  { name: 'Faded Banner',       type: 'Artifact',  rarity: 'Common', flavor: 'A cause worth remembering.' },
  { name: 'Clay Flute',         type: 'Artifact',  rarity: 'Common', flavor: 'Plays only happy tunes.' },
  { name: 'Stone Dice',         type: 'Artifact',  rarity: 'Common', flavor: 'They always land wrong.' },
  { name: 'Glass Marble',       type: 'Artifact',  rarity: 'Common', flavor: 'A tiny captured storm.' },

  // Uncommon (Character)
  { name: 'Dune Nomad',         type: 'Character', rarity: 'Uncommon', flavor: 'The desert is home.' },
  { name: 'Lantern Keeper',     type: 'Character', rarity: 'Uncommon', flavor: 'Guides the lost back.' },
  { name: 'Sergeant-at-Arms',   type: 'Character', rarity: 'Uncommon', flavor: 'Order, enforced.' },
  { name: 'Herb Gatherer',      type: 'Character', rarity: 'Uncommon', flavor: 'Knows every leaf by name.' },
  { name: 'Bell Ringer',        type: 'Character', rarity: 'Uncommon', flavor: 'Time, rung loud.' },
  { name: 'Ice Fisher',         type: 'Character', rarity: 'Uncommon', flavor: 'Cold hands, full net.' },
  { name: 'Gravedigger',        type: 'Character', rarity: 'Uncommon', flavor: 'Restful work.' },
  { name: 'Shipwright',         type: 'Character', rarity: 'Uncommon', flavor: 'She builds the way out.' },
  // Uncommon (Weapon)
  { name: 'Serpent Fang Dagger', type: 'Weapon',   rarity: 'Uncommon', flavor: 'Venom optional.' },
  { name: 'Twin Hand Axes',     type: 'Weapon',    rarity: 'Uncommon', flavor: 'Twice the trouble.' },
  { name: 'Rune-Carved Bow',    type: 'Weapon',    rarity: 'Uncommon', flavor: 'The runes hum at dawn.' },
  { name: 'Barbed Flail',       type: 'Weapon',    rarity: 'Uncommon', flavor: 'Unpredictable, effective.' },
  { name: 'Obsidian Spear',     type: 'Weapon',    rarity: 'Uncommon', flavor: 'Black glass, sharper truth.' },
  { name: 'Mercenary Blade',    type: 'Weapon',    rarity: 'Uncommon', flavor: 'Loyal to the highest offer.' },
  // Uncommon (Spell)
  { name: 'Ember Nova',         type: 'Spell',     rarity: 'Uncommon', flavor: 'A small sun, briefly.' },
  { name: 'Frost Nova',         type: 'Spell',     rarity: 'Uncommon', flavor: 'Winter takes prisoners.' },
  { name: 'Chain Lightning',    type: 'Spell',     rarity: 'Uncommon', flavor: 'It hops from foe to foe.' },
  { name: 'Stone Skin',         type: 'Spell',     rarity: 'Uncommon', flavor: 'Granite courage.' },
  { name: 'Blink Step',         type: 'Spell',     rarity: 'Uncommon', flavor: 'Here. Gone. Behind you.' },
  { name: 'Healing Breeze',     type: 'Spell',     rarity: 'Uncommon', flavor: 'Smells of rain and mint.' },
  // Uncommon (Item)
  { name: 'Smoke Bomb',         type: 'Item',      rarity: 'Uncommon', flavor: 'Now you see me...' },
  { name: 'Grappling Hook',     type: 'Item',      rarity: 'Uncommon', flavor: 'Up and over, always.' },
  { name: 'Lockpick Set',       type: 'Item',      rarity: 'Uncommon', flavor: 'Opens doors and minds.' },
  { name: 'Elixir of Swiftness', type: 'Item',     rarity: 'Uncommon', flavor: 'Tastes like running downhill.' },
  { name: 'Bombardier Flask',   type: 'Item',      rarity: 'Uncommon', flavor: 'Handle with enthusiasm.' },
  { name: 'Tanglefoot Vial',    type: 'Item',      rarity: 'Uncommon', flavor: 'Sticky business.' },
  // Uncommon (Artifact)
  { name: 'Sun Medallion',      type: 'Artifact',  rarity: 'Uncommon', flavor: 'Warm at noon.' },
  { name: 'Moon Pendant',       type: 'Artifact',  rarity: 'Uncommon', flavor: 'Cool by midnight.' },
  { name: 'Tide Charm',         type: 'Artifact',  rarity: 'Uncommon', flavor: 'It pulls, gently.' },
  { name: 'Storm Whistle',      type: 'Artifact',  rarity: 'Uncommon', flavor: 'Every wind answers.' },
  { name: 'Ember Idol',         type: 'Artifact',  rarity: 'Uncommon', flavor: 'Never quite cold.' },
  { name: 'Frost Shard',        type: 'Artifact',  rarity: 'Uncommon', flavor: 'A splinter of deep winter.' },

  // Rare (Character)
  { name: 'Storm Herald',       type: 'Character', rarity: 'Rare', flavor: 'Announces the thunder.' },
  { name: 'Iron Duchess',       type: 'Character', rarity: 'Rare', flavor: 'Rules with a mailed fist.' },
  { name: 'Veiled Oracle',      type: 'Character', rarity: 'Rare', flavor: 'Speaks in riddles, answers true.' },
  { name: 'Cinder Witch',       type: 'Character', rarity: 'Rare', flavor: 'Her curses catch fire.' },
  // Rare (Weapon)
  { name: 'Galebrand',          type: 'Weapon',    rarity: 'Rare', flavor: 'It cuts the wind itself.' },
  { name: 'Thornspike',         type: 'Weapon',    rarity: 'Rare', flavor: 'Grown, not forged.' },
  { name: 'Soulforged Mace',    type: 'Weapon',    rarity: 'Rare', flavor: 'Heavy with old grudges.' },
  { name: 'Duskbow',            type: 'Weapon',    rarity: 'Rare', flavor: 'Arrows arrive before twilight.' },
  // Rare (Spell)
  { name: 'Prismatic Bolt',     type: 'Spell',     rarity: 'Rare', flavor: 'Every color, every burn.' },
  { name: 'Entangle Roots',     type: 'Spell',     rarity: 'Rare', flavor: 'The forest holds you now.' },
  { name: 'Shadow Mend',        type: 'Spell',     rarity: 'Rare', flavor: 'Healing, in darkness.' },
  { name: 'Gravity Well',       type: 'Spell',     rarity: 'Rare', flavor: 'Everything falls inward.' },
  // Rare (Item)
  { name: 'Phoenix Down Cloak', type: 'Item',      rarity: 'Rare', flavor: 'Warm as rebirth.' },
  { name: 'Everspring Flask',   type: 'Item',      rarity: 'Rare', flavor: 'Never empties in spring.' },
  // Rare (Artifact)
  { name: 'Astral Astrolabe',   type: 'Artifact',  rarity: 'Rare', flavor: 'Charts the unwritten stars.' },
  { name: 'Kingsbane Sigil',    type: 'Artifact',  rarity: 'Rare', flavor: 'Tyrants fear this mark.' },

  // Epic (Character)
  { name: 'Avalanche Knight',   type: 'Character', rarity: 'Epic', flavor: 'He rides the mountain down.' },
  { name: 'The Glass Queen',    type: 'Character', rarity: 'Epic', flavor: 'Beautiful. Brittle. Ruthless.' },
  // Epic (Weapon)
  { name: 'Starfall Greatsword', type: 'Weapon',   rarity: 'Epic', flavor: 'Forged from a fallen star.' },
  { name: 'Howling Warhammer',  type: 'Weapon',    rarity: 'Epic', flavor: 'It screams when it lands.' },
  // Epic (Spell)
  { name: 'Cataclysm',          type: 'Spell',     rarity: 'Epic', flavor: 'The end, rehearsed.' },
  // Epic (Item)
  { name: 'Ambrosia Vial',      type: 'Item',      rarity: 'Epic', flavor: 'A taste of the divine.' },
  // Epic (Artifact)
  { name: 'Mirror of Souls',    type: 'Artifact',  rarity: 'Epic', flavor: 'Shows what you buried.' },

  // Legendary (Character)
  { name: 'The Last Warden',    type: 'Character', rarity: 'Legendary', flavor: 'Still at his post, forever.' },
  // Legendary (Weapon)
  { name: 'Oathkeeper',         type: 'Weapon',    rarity: 'Legendary', flavor: 'Every vow it has ever cut.' },
  // Legendary (Spell)
  { name: 'Whisper of Eternity', type: 'Spell',    rarity: 'Legendary', flavor: 'Ages pass in a breath.' },
  // Legendary (Artifact)
  { name: 'Crown of the Deep',  type: 'Artifact',  rarity: 'Legendary', flavor: 'The ocean remembers its king.' },

  // Mythic
  { name: 'The First Flame',    type: 'Character', rarity: 'Mythic', flavor: 'Before it, only dark.' },

  // --- 150 more cards (60 Common, 48 Uncommon, 24 Rare, 12 Epic, 5 Legendary, 1 Mythic) ---
  // Common (Character)
  { name: 'Millhand', type: 'Character', rarity: 'Common', flavor: 'Flour in every crease.' },
  { name: 'Goat Herd', type: 'Character', rarity: 'Common', flavor: 'The goats decide the route.' },
  { name: 'Street Urchin', type: 'Character', rarity: 'Common', flavor: 'Faster than any guard.' },
  { name: 'Pilgrim', type: 'Character', rarity: 'Common', flavor: 'Walking toward a far shrine.' },
  { name: 'Chimney Sweep', type: 'Character', rarity: 'Common', flavor: 'Black from boots to grin.' },
  { name: 'Orchard Keeper', type: 'Character', rarity: 'Common', flavor: 'Every apple accounted for.' },
  { name: 'Dockworker', type: 'Character', rarity: 'Common', flavor: 'Shoulders like coiled rope.' },
  { name: 'Town Crier', type: 'Character', rarity: 'Common', flavor: 'News travels at his volume.' },
  { name: 'Barber Surgeon', type: 'Character', rarity: 'Common', flavor: 'Haircuts and stitches, one chair.' },
  { name: 'Mule Tender', type: 'Character', rarity: 'Common', flavor: 'The mules listen. Mostly.' },
  { name: 'Innkeeper', type: 'Character', rarity: 'Common', flavor: 'Knows every rumor in stock.' },
  { name: 'Flower Seller', type: 'Character', rarity: 'Common', flavor: 'Roses for the hopeful.' },
  // Common (Weapon)
  { name: 'Rusty Hatchet', type: 'Weapon', rarity: 'Common', flavor: 'Chops wood and arguments.' },
  { name: 'Stone Hammer', type: 'Weapon', rarity: 'Common', flavor: 'The original hammer.' },
  { name: 'Carved Shiv', type: 'Weapon', rarity: 'Common', flavor: 'Whittled during a long winter.' },
  { name: 'Lead Sling', type: 'Weapon', rarity: 'Common', flavor: 'Whirrs, then thuds.' },
  { name: 'Bronze Sword', type: 'Weapon', rarity: 'Common', flavor: 'Old, honest metal.' },
  { name: 'War Pitchfork', type: 'Weapon', rarity: 'Common', flavor: 'Four prongs of diplomacy.' },
  { name: 'Spiked Morningstar', type: 'Weapon', rarity: 'Common', flavor: 'It rises, then falls hard.' },
  { name: 'Camp Hatchet', type: 'Weapon', rarity: 'Common', flavor: 'Firewood first, foes second.' },
  { name: 'Oaken Staff', type: 'Weapon', rarity: 'Common', flavor: 'Good for walking and whacking.' },
  { name: 'Throwing Stones', type: 'Weapon', rarity: 'Common', flavor: 'Ammo grows on the ground.' },
  { name: 'Bamboo Spear', type: 'Weapon', rarity: 'Common', flavor: 'Light, springy, surprising.' },
  { name: 'Boar Spear', type: 'Weapon', rarity: 'Common', flavor: 'Made for charging prey.' },
  // Common (Spell)
  { name: 'Ember Spark', type: 'Spell', rarity: 'Common', flavor: 'A birthday candle, weaponized.' },
  { name: 'Frostbite', type: 'Spell', rarity: 'Common', flavor: 'Nips more than it bites.' },
  { name: 'Pebble Toss', type: 'Spell', rarity: 'Common', flavor: 'Magic throws the first stone.' },
  { name: 'Warm Hands', type: 'Spell', rarity: 'Common', flavor: 'Gloves are for quitters.' },
  { name: 'Light Flicker', type: 'Spell', rarity: 'Common', flavor: 'Sparks, when it feels like it.' },
  { name: 'Puddle Splash', type: 'Spell', rarity: 'Common', flavor: 'Wet socks are the real curse.' },
  { name: 'Thorn Sprout', type: 'Spell', rarity: 'Common', flavor: 'A prickly hello.' },
  { name: 'Static Zap', type: 'Spell', rarity: 'Common', flavor: 'Like touching laundry in winter.' },
  { name: 'Mud Slip', type: 'Spell', rarity: 'Common', flavor: 'The ground becomes traitorous.' },
  { name: 'Paper Ward', type: 'Spell', rarity: 'Common', flavor: 'Folded just so.' },
  { name: 'Hearth Glow', type: 'Spell', rarity: 'Common', flavor: 'Warmth with a heartbeat.' },
  { name: 'Gale Push', type: 'Spell', rarity: 'Common', flavor: 'A shove from the sky.' },
  // Common (Item)
  { name: 'Tin Cup', type: 'Item', rarity: 'Common', flavor: 'Dented by a hundred camps.' },
  { name: 'Travel Cloak', type: 'Item', rarity: 'Common', flavor: 'It has seen weather.' },
  { name: 'Spare Horseshoes', type: 'Item', rarity: 'Common', flavor: 'For the road ahead.' },
  { name: 'Candle Bundle', type: 'Item', rarity: 'Common', flavor: 'Light, in sticks.' },
  { name: 'Salt Pouch', type: 'Item', rarity: 'Common', flavor: 'Preserves food and reputations.' },
  { name: 'Fishing Net', type: 'Item', rarity: 'Common', flavor: 'Mended a dozen times.' },
  { name: 'Iron Padlock', type: 'Item', rarity: 'Common', flavor: 'With a key lost long ago.' },
  { name: 'Hourglass', type: 'Item', rarity: 'Common', flavor: 'Time, rationed by sand.' },
  { name: 'Quill and Ink', type: 'Item', rarity: 'Common', flavor: 'For signing brave letters.' },
  { name: 'Lantern Oil', type: 'Item', rarity: 'Common', flavor: 'Burns steady and orange.' },
  { name: 'Patch Kit', type: 'Item', rarity: 'Common', flavor: 'Needle, thread, hope.' },
  { name: 'Iron Ration', type: 'Item', rarity: 'Common', flavor: 'Hard enough to hammer a nail.' },
  // Common (Artifact)
  { name: 'Pebble of Luck', type: 'Artifact', rarity: 'Common', flavor: 'It has worked twice.' },
  { name: 'Wishing Penny', type: 'Artifact', rarity: 'Common', flavor: 'Spent wishes gather interest.' },
  { name: 'Pressed Clover', type: 'Artifact', rarity: 'Common', flavor: 'Found on the first try.' },
  { name: 'Acorn Totem', type: 'Artifact', rarity: 'Common', flavor: 'Small oak, big dreams.' },
  { name: 'Feather Token', type: 'Artifact', rarity: 'Common', flavor: 'From a bird that owed a favor.' },
  { name: 'River Shell', type: 'Artifact', rarity: 'Common', flavor: 'Hold it to hear yesterday.' },
  { name: 'Button Charm', type: 'Artifact', rarity: 'Common', flavor: 'Polished by pocket travel.' },
  { name: 'Message in a Bottle', type: 'Artifact', rarity: 'Common', flavor: 'The note reads: come find me.' },
  { name: 'Fox Tooth', type: 'Artifact', rarity: 'Common', flavor: 'Cleverness, carried.' },
  { name: 'Crow Feather', type: 'Artifact', rarity: 'Common', flavor: 'Dropped on purpose, probably.' },
  { name: 'Pinecone Idol', type: 'Artifact', rarity: 'Common', flavor: 'A forest god, pocket sized.' },
  { name: 'Wishbone Charm', type: 'Artifact', rarity: 'Common', flavor: 'You pulled. You won. Twice.' },

  // Uncommon (Character)
  { name: 'Dune Corsair', type: 'Character', rarity: 'Uncommon', flavor: 'Pirates the bandit roads.' },
  { name: 'Plateau Runner', type: 'Character', rarity: 'Uncommon', flavor: 'Letters arrive before senders blink.' },
  { name: 'Ember Monk', type: 'Character', rarity: 'Uncommon', flavor: 'Meditates in the crater.' },
  { name: 'Bog Herbalist', type: 'Character', rarity: 'Uncommon', flavor: 'Cures follow the smell.' },
  { name: 'Crow Keeper', type: 'Character', rarity: 'Uncommon', flavor: 'The flock reports to her.' },
  { name: 'Signal Runner', type: 'Character', rarity: 'Uncommon', flavor: 'Flags raised, messages flown.' },
  { name: 'Ferry Captain', type: 'Character', rarity: 'Uncommon', flavor: 'The river is a road to him.' },
  { name: 'Stone Mason', type: 'Character', rarity: 'Uncommon', flavor: 'Builds walls that argue back.' },
  { name: 'Star Counter', type: 'Character', rarity: 'Uncommon', flavor: 'All of them. Twice.' },
  { name: 'Frost Shepherd', type: 'Character', rarity: 'Uncommon', flavor: 'His flock glitters in the snow.' },
  // Uncommon (Weapon)
  { name: 'Coil Whip', type: 'Weapon', rarity: 'Uncommon', flavor: 'It remembers every target.' },
  { name: 'Runescarred Club', type: 'Weapon', rarity: 'Uncommon', flavor: 'Scars that spell ouch.' },
  { name: 'Gurkha Khukuri', type: 'Weapon', rarity: 'Uncommon', flavor: 'Drawn means used.' },
  { name: 'Emberbrand', type: 'Weapon', rarity: 'Uncommon', flavor: 'Warm to the touch, always.' },
  { name: 'Venomtip Arrows', type: 'Weapon', rarity: 'Uncommon', flavor: 'Dip once, regret forever.' },
  { name: 'Crushing Gauntlets', type: 'Weapon', rarity: 'Uncommon', flavor: 'Fists, armored.' },
  { name: 'Poleaxe', type: 'Weapon', rarity: 'Uncommon', flavor: 'Axe, spear, and yes.' },
  { name: 'Repeating Crossbow', type: 'Weapon', rarity: 'Uncommon', flavor: 'Ten bolts of punctuation.' },
  { name: 'Flamekissed Blade', type: 'Weapon', rarity: 'Uncommon', flavor: 'Kissed once. It blushes embers.' },
  { name: 'Icicle Lance', type: 'Weapon', rarity: 'Uncommon', flavor: 'Melts only after the battle.' },
  // Uncommon (Spell)
  { name: 'Solar Flare', type: 'Spell', rarity: 'Uncommon', flavor: 'A sunrise, aimed.' },
  { name: 'Glacial Spike', type: 'Spell', rarity: 'Uncommon', flavor: 'Winter draws a spear.' },
  { name: 'Tempest Call', type: 'Spell', rarity: 'Uncommon', flavor: 'The sky picks up.' },
  { name: 'Boulder Toss', type: 'Spell', rarity: 'Uncommon', flavor: 'Incoming geology.' },
  { name: 'Mist Veil', type: 'Spell', rarity: 'Uncommon', flavor: 'Now you are weathering, not standing.' },
  { name: 'Acid Splash', type: 'Spell', rarity: 'Uncommon', flavor: 'Mind the boots.' },
  { name: 'Static Field', type: 'Spell', rarity: 'Uncommon', flavor: 'Hair stands at attention.' },
  { name: 'Wildfire Seed', type: 'Spell', rarity: 'Uncommon', flavor: 'Plant now, regret at harvest.' },
  { name: 'Healing Rain', type: 'Spell', rarity: 'Uncommon', flavor: 'Every drop carries thanks.' },
  { name: 'Shadow Step', type: 'Spell', rarity: 'Uncommon', flavor: 'Sideways through the dark.' },
  // Uncommon (Item)
  { name: 'Caltrop Sack', type: 'Item', rarity: 'Uncommon', flavor: 'Barefoot diplomacy ends.' },
  { name: 'Decoy Dummy', type: 'Item', rarity: 'Uncommon', flavor: 'Takes hits, holds grudges.' },
  { name: 'Slippery Oil', type: 'Item', rarity: 'Uncommon', flavor: 'Escape, bottled.' },
  { name: 'Firecrackers', type: 'Item', rarity: 'Uncommon', flavor: 'Negotiation, loudly.' },
  { name: 'Bear Trap', type: 'Item', rarity: 'Uncommon', flavor: 'Snap decisions.' },
  { name: 'Climbing Spikes', type: 'Item', rarity: 'Uncommon', flavor: 'The mountain accepts.' },
  { name: 'Signal Flare', type: 'Item', rarity: 'Uncommon', flavor: 'A comet with a job.' },
  { name: 'Stink Bomb', type: 'Item', rarity: 'Uncommon', flavor: 'Worse than any guards.' },
  { name: 'Venom Vial', type: 'Item', rarity: 'Uncommon', flavor: 'Handle like a rumor.' },
  // Uncommon (Artifact)
  { name: 'Amber Eye', type: 'Artifact', rarity: 'Uncommon', flavor: 'Something ancient watches from inside.' },
  { name: 'Coral Charm', type: 'Artifact', rarity: 'Uncommon', flavor: 'It hums with the tide.' },
  { name: 'Obsidian Idol', type: 'Artifact', rarity: 'Uncommon', flavor: 'The volcano dreams through it.' },
  { name: 'Sunfire Opal', type: 'Artifact', rarity: 'Uncommon', flavor: 'Catches noon in a stone.' },
  { name: 'Moonlit Pearl', type: 'Artifact', rarity: 'Uncommon', flavor: 'Born from a full moon tide.' },
  { name: 'Stormglass Orb', type: 'Artifact', rarity: 'Uncommon', flavor: 'Weather swirls, trapped and patient.' },
  { name: 'Heart Ember', type: 'Artifact', rarity: 'Uncommon', flavor: 'Beats when danger nears.' },
  { name: 'Tidecaller Conch', type: 'Artifact', rarity: 'Uncommon', flavor: 'Blow softly. Waters listen.' },
  { name: 'Zephyr Feather', type: 'Artifact', rarity: 'Uncommon', flavor: 'It drifts toward freedom.' },

  // Rare (Character)
  { name: 'Nightblade Dancer', type: 'Character', rarity: 'Rare', flavor: 'Her duels are performances.' },
  { name: 'Runebard', type: 'Character', rarity: 'Rare', flavor: 'Every song carves a glyph.' },
  { name: 'Thornwarden', type: 'Character', rarity: 'Rare', flavor: 'The briar king courts his favor.' },
  { name: 'Gale Captain', type: 'Character', rarity: 'Rare', flavor: 'Sails where the wind fears going.' },
  { name: 'Prism Sorcerer', type: 'Character', rarity: 'Rare', flavor: 'Splits light, and arguments.' },
  // Rare (Weapon)
  { name: 'Soulrender', type: 'Weapon', rarity: 'Rare', flavor: 'It cuts more than flesh.' },
  { name: 'Umbral Bow', type: 'Weapon', rarity: 'Rare', flavor: 'Shoots shadows straight.' },
  { name: 'Stormquench Trident', type: 'Weapon', rarity: 'Rare', flavor: 'The sea calms where it points.' },
  { name: 'Gilded Rapier', type: 'Weapon', rarity: 'Rare', flavor: 'Deadly, and extremely smug.' },
  { name: 'Earthshaker Maul', type: 'Weapon', rarity: 'Rare', flavor: 'The ground files a complaint.' },
  // Rare (Spell)
  { name: 'Astral Barrage', type: 'Spell', rarity: 'Rare', flavor: 'The stars take turns firing.' },
  { name: 'Void Lance', type: 'Spell', rarity: 'Rare', flavor: 'A spear of nothing at all.' },
  { name: 'Phoenix Rebirth', type: 'Spell', rarity: 'Rare', flavor: 'Ashes, then applause.' },
  { name: 'Tidekeeper Wrath', type: 'Spell', rarity: 'Rare', flavor: 'The ocean pushes back.' },
  { name: 'Chrono Snare', type: 'Spell', rarity: 'Rare', flavor: 'It catches you mid-blink.' },
  // Rare (Item)
  { name: 'Elixir of Renewal', type: 'Item', rarity: 'Rare', flavor: 'Un-drinks the damage.' },
  { name: 'Mistcloak', type: 'Item', rarity: 'Rare', flavor: 'Wearing weather itself.' },
  { name: 'Dragonscale Aegis', type: 'Item', rarity: 'Rare', flavor: 'The dragon approves, from a distance.' },
  { name: 'Bottled Lightning', type: 'Item', rarity: 'Rare', flavor: 'Shake gently. Or do not.' },
  // Rare (Artifact)
  { name: 'Starfall Pendant', type: 'Artifact', rarity: 'Rare', flavor: 'A piece of the sky, kept.' },
  { name: 'Winterheart Gem', type: 'Artifact', rarity: 'Rare', flavor: 'Cold enough to stop a heart. Kindly.' },
  { name: 'Soul Lantern', type: 'Artifact', rarity: 'Rare', flavor: 'It lights the way out of anywhere.' },
  { name: 'Crown of Embers', type: 'Artifact', rarity: 'Rare', flavor: 'Warm rule, hot temper.' },
  { name: 'Eye of the Abyss', type: 'Artifact', rarity: 'Rare', flavor: 'The deep looks back, politely.' },

  // Epic (Character)
  { name: 'Blizzard Duchess', type: 'Character', rarity: 'Epic', flavor: 'Her court holds in the whiteout.' },
  { name: 'Sunforged Champion', type: 'Character', rarity: 'Epic', flavor: 'Tempered at noon, daily.' },
  { name: 'Nightmare Weaver', type: 'Character', rarity: 'Epic', flavor: 'She stitches your bad dreams shut.' },
  // Epic (Weapon)
  { name: 'Godslayer Spear', type: 'Weapon', rarity: 'Epic', flavor: 'One thrust, one very bad day.' },
  { name: 'Phoenixbrand Blade', type: 'Weapon', rarity: 'Epic', flavor: 'Every scar shines like new feathers.' },
  { name: 'Doomhammer', type: 'Weapon', rarity: 'Epic', flavor: 'Doom, with a handle.' },
  // Epic (Spell)
  { name: 'Meteorfall', type: 'Spell', rarity: 'Epic', flavor: 'The sky keeps dropping gifts.' },
  { name: 'Second Dawn', type: 'Spell', rarity: 'Epic', flavor: 'One redo, written in light.' },
  // Epic (Item)
  { name: 'Elixir of Immortality', type: 'Item', rarity: 'Epic', flavor: 'Sip once. Argue with death later.' },
  { name: 'Cloak of Eternity', type: 'Item', rarity: 'Epic', flavor: 'Time slides off it.' },
  // Epic (Artifact)
  { name: 'Prism of Eternity', type: 'Artifact', rarity: 'Epic', flavor: 'All moments, one rainbow.' },
  { name: 'Crown of the Void', type: 'Artifact', rarity: 'Epic', flavor: 'An empty throne, worn proudly.' },

  // Legendary
  { name: 'The Starforged King', type: 'Character', rarity: 'Legendary', flavor: 'His crown predates the first sunrise.' },
  { name: 'Dawnhunger', type: 'Weapon', rarity: 'Legendary', flavor: 'It eats darkness for breakfast.' },
  { name: 'Song of Creation', type: 'Spell', rarity: 'Legendary', flavor: 'Sing it, and the world hums along.' },
  { name: 'Grailspring Chalice', type: 'Item', rarity: 'Legendary', flavor: 'Its water remembers Eden.' },
  { name: 'Heart of the Cosmos', type: 'Artifact', rarity: 'Legendary', flavor: 'Galaxies beat in its pulse.' },

  // Mythic
  { name: 'Mother of Stars', type: 'Character', rarity: 'Mythic', flavor: 'Every light in the sky is hers.' }
];

let TOTAL_UNIQUE_CARDS = CARD_DB.length;

// Card pool (admin-managed). Defaults to the built-in CARD_DB until an admin
// saves changes; stored globally in localStorage.
let cardPool = null;
function activePool() { return cardPool && cardPool.length ? cardPool : CARD_DB; }
function loadPool() {
  try {
    const raw = localStorage.getItem(POOL_KEY);
    if (raw) { const p = JSON.parse(raw); if (Array.isArray(p)) cardPool = p; }
  } catch (e) { /* keep default */ }
  if (!cardPool) cardPool = CARD_DB.map(c => ({ ...c, id: 'builtin:' + c.name }));
  // Merge in any built-in cards missing from a saved pool (e.g. the 100 new
  // cards) without touching admin-added/deleted cards: a card the admin
  // deleted has no 'builtin:' entry left only if it was custom; built-ins
  // deleted via the dashboard still have their id recorded as removed below.
  try {
    const removed = new Set(JSON.parse(localStorage.getItem(POOL_REMOVED_KEY) || '[]'));
    const ids = new Set(cardPool.map(c => c.id));
    const names = new Set(cardPool.map(c => c.name));
    let added = 0;
    for (const c of CARD_DB) {
      const id = 'builtin:' + c.name;
      if (!ids.has(id) && !names.has(c.name) && !removed.has(id)) {
        cardPool.push({ ...c, id });
        added++;
      }
    }
    if (added > 0) persistPool();
  } catch (e) { /* keep pool as loaded */ }
  refreshPoolTotals();
}
function persistPool() {
  try { localStorage.setItem(POOL_KEY, JSON.stringify(cardPool)); } catch (e) { /* quota/unavailable */ }
  refreshPoolTotals();
}
function refreshPoolTotals() { TOTAL_UNIQUE_CARDS = activePool().length; }
function poolCountByRarity() {
  const counts = {};
  for (const c of activePool()) counts[c.rarity] = (counts[c.rarity] || 0) + 1;
  return counts;
}

/* ---------- State ---------- */
let state = {
  gems: STARTER_GEMS,
  collection: [], // array of { name, type, rarity, flavor }
  lastTick: Date.now(),
  bulkQty: 5,     // current bulk-open pack quantity
  lastDailyLogin: '', // YYYY-MM-DD
  lastDailyPack: '',  // YYYY-MM-DD
  dailyStreak: 0,     // consecutive daily-login days (capped at DAILY_STREAK_CAP)
  favourites: [],     // favourited card keys: 'name||editionKey' (from the card detail star)
  currentPackIndex: 0, // index into PACKS array
  discord: '',         // linked Discord username (local-only label, not verified)
};
let bulkQty = state.bulkQty;
let bulkControlsVisible = false;

/* ---------- DOM helpers ---------- */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

// Effective rarity weights for a pack: its own rarityRates map if it has one
// (Boosted packs), otherwise the global RARITIES weights. Missing/0 = never.
function packRarityWeights(pack) {
  const weights = {};
  for (const name of Object.keys(RARITIES)) {
    const w = pack && pack.rarityRates && typeof pack.rarityRates[name] === 'number'
      ? pack.rarityRates[name]
      : (pack && pack.rarityRates ? 0 : RARITIES[name].weight);
    weights[name] = w > 0 ? w : 0;
  }
  return weights;
}

function weightedPick(weights) {
  const table = weights || packRarityWeights(null);
  const entries = Object.entries(table).filter(([, w]) => w > 0);
  if (!entries.length) return 'Common';
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let roll = Math.random() * total;
  for (const [name, w] of entries) {
    roll -= w;
    if (roll <= 0) return name;
  }
  return entries[entries.length - 1][0];
}

// Guaranteed Rare-or-better slot: pick among Rare/Epic/Legendary/Mythic
// PROPORTIONALLY to the pack's own weights for those rarities (i.e. the
// pack's normal odds conditioned on "Rare or better"). This keeps the
// guarantee without inflating Legendary/Mythic: with global weights
// (Rare 16 / Epic 5 / Legendary 0.6 / Mythic 0.015) the slot is ~74.0%
// Rare, ~23.1% Epic, ~2.78% Legendary, ~0.07% Mythic. Falls back to a
// normal roll if the pack has no Rare+ weight at all.
function guaranteedRarePlus(weights) {
  const rarePlus = {};
  for (const name of ['Rare', 'Epic', 'Legendary', 'Mythic']) {
    if (weights && weights[name] > 0) rarePlus[name] = weights[name];
  }
  if (Object.keys(rarePlus).length) return weightedPick(rarePlus);
  return weightedPick(weights);
}

function pickCardForRarity(rarity) {
  let pool = activePool().filter(c => c.rarity === rarity);
  if (!pool.length) pool = CARD_DB.filter(c => c.rarity === rarity); // fallback if a rarity was emptied
  const card = { ...pool[Math.floor(Math.random() * pool.length)] };
  card.editions = rollEditions();
  return card;
}

// Resolve a pack's card list from the active card pool by id (null pool = all cards).
function resolvePackPool(pack) {
  const all = activePool();
  if (!pack || !pack.pool) return all;
  const byId = new Map(all.map(c => [c.id, c]));
  const resolved = pack.pool.map(id => byId.get(id)).filter(Boolean);
  return resolved.length ? resolved : all;
}

function pickFromPool(poolCards, rarity) {
  let pool = poolCards.filter(c => c.rarity === rarity);
  if (!pool.length) pool = poolCards; // rarity absent in this pack: fall back to any card in it
  const card = { ...pool[Math.floor(Math.random() * pool.length)] };
  card.editions = rollEditions();
  return card;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function rarityClass(rarity) { return `r-${rarity.toLowerCase()}`; }

function lastPulledIndex(name) {
  for (let i = state.collection.length - 1; i >= 0; i--) {
    if (state.collection[i].name === name) return i;
  }
  return -1;
}

/* ---------- Rendering ---------- */
// Rarest first for default order
const RARITY_RANK = { Mythic: 0, Legendary: 1, Epic: 2, Rare: 3, Uncommon: 4, Common: 5 };
const EDITION_RANK = { Signed: 0, Golden: 1, Holo: 2, FullArt: 3, Foil: 4 }; // no edition = 5
// Rank of a card's best (rarest) edition; 5 = Standard.
function bestEditionRank(card) {
  let best = 5;
  for (const e of editionsOf(card)) best = Math.min(best, EDITION_RANK[e] ?? 5);
  return best;
}
// "Foil + Golden" style label for a card's edition set ("Standard" if none).
function editionsLabel(card) {
  const list = editionsOf(card);
  return list.length ? list.join(' + ') : 'Standard';
}
let currentSort = 'rarity';
let currentPage = 0;

// Search matching: every word in the query must appear (case-insensitive) in
// the card's name/type/rarity/edition/flavor. Empty query matches everything.
function matchesCollectionSearch(card, query) {
  const terms = (query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystack = [card.name, card.type, card.rarity, editionsLabel(card), card.flavor || '']
    .join(' ').toLowerCase();
  return terms.every(t => haystack.includes(t));
}

/* ---------- Favourites ---------- */
function favKey(card) { return card.name + '||' + editionsKey(card); }
function isFavourited(card) { return Array.isArray(state.favourites) && state.favourites.includes(favKey(card)); }
function toggleFavourite(card) {
  if (!Array.isArray(state.favourites)) state.favourites = [];
  const k = favKey(card);
  const i = state.favourites.indexOf(k);
  if (i >= 0) state.favourites.splice(i, 1); else state.favourites.push(k);
  save();
  return i < 0; // true when it was just added
}

function renderCollection(filter) {
  if (filter === undefined) filter = 'all';
  const grid = $('#collection-grid');
  const empty = $('#empty-collection');
  grid.innerHTML = '';

  // Rarity filter + edition filter + own-filter combine (all must match).
  // Edition filter: 'all' = any, 'standard' = no edition, otherwise exact edition.
  // Own filter: 'all' = owned + missing, 'owned' = collection only,
  // 'missing' = pool cards not yet obtained (any owned edition counts as owned),
  // 'favourited' = starred only.
  const editionFilter = (typeof activeEditionFilter !== 'undefined' && activeEditionFilter) || 'all';
  const searchQuery = (typeof collectionSearch !== 'undefined' && collectionSearch) || '';
  const ownFilter = (typeof activeOwnFilter !== 'undefined' && activeOwnFilter) || 'all';
  const matchesMeta = c => {
    if (filter !== 'all' && c.rarity !== filter) return false;
    if (editionFilter === 'standard') { if (editionsOf(c).length) return false; }
    else if (editionFilter !== 'all' && !editionsOf(c).includes(editionFilter)) return false;
    return matchesCollectionSearch(c, searchQuery);
  };
  const filtered = state.collection.filter(matchesMeta);

  // One entry per unique card+edition-set, with a count badge (edition variants are separate)
  const entries = [];
  const byName = new Map();
  for (const c of filtered) {
    const key = c.name + '||' + editionsKey(c);
    if (!byName.has(key)) byName.set(key, { card: c, count: 0 });
    byName.get(key).count++;
  }
  for (const { card, count } of byName.values()) entries.push({ card, count });

  if (ownFilter === 'favourited') {
    for (let i = entries.length - 1; i >= 0; i--) if (!isFavourited(entries[i].card)) entries.splice(i, 1);
  } else if (ownFilter === 'missing' || ownFilter === 'all') {
    // Missing = pool cards the player has no copy of; owning ANY edition
    // (e.g. a Foil copy) counts as owning the card.
    const ownedNames = new Set(state.collection.map(c => c.name));
    const seenMissing = new Set();
    const missingEntries = [];
    for (const c of activePool()) {
      if (ownedNames.has(c.name) || seenMissing.has(c.name)) continue;
      if (!matchesMeta({ ...c, editions: [] })) continue;
      seenMissing.add(c.name);
      missingEntries.push({ card: { ...c, editions: [] }, count: 0, missing: true });
    }
    if (ownFilter === 'missing') entries.length = 0;
    entries.push(...missingEntries);
  }

  // Apply sort
  switch (currentSort) {
    case 'az':
      entries.sort((a, b) => a.card.name.localeCompare(b.card.name));
      break;
    case 'recent':
      // Newest pulled first (last acquired card goes to top)
      entries.sort((a, b) => lastPulledIndex(b.card.name) - lastPulledIndex(a.card.name));
      break;
    case 'mostcopies':
      entries.sort((a, b) => b.count - a.count
        || (RARITY_RANK[a.card.rarity] ?? 99) - (RARITY_RANK[b.card.rarity] ?? 99));
      break;
    case 'edition':
      entries.sort((a, b) =>
        (bestEditionRank(a.card) - bestEditionRank(b.card))
        || (RARITY_RANK[a.card.rarity] ?? 99) - (RARITY_RANK[b.card.rarity] ?? 99)
        || a.card.name.localeCompare(b.card.name));
      break;
    case 'rarity':
    default:
      entries.sort((a, b) => (RARITY_RANK[a.card.rarity] ?? 99) - (RARITY_RANK[b.card.rarity] ?? 99)
        || a.card.name.localeCompare(b.card.name));
      break;
  }

  if (entries.length === 0) {
    empty.style.display = 'block';
    empty.textContent = searchQuery.trim()
      ? `No cards match "${searchQuery.trim()}". Try a different search.`
      : (ownFilter === 'missing'
        ? 'Nothing missing - you own every card!'
        : (ownFilter === 'favourited'
          ? 'No favourites yet. Click a card, then the star, to favourite it.'
          : (state.collection.length === 0
            ? 'Your collection is empty. Open some packs!'
            : 'No cards match your filters. Try widening them.')));
    $('#pagination-controls').style.display = 'none';
  } else {
    empty.style.display = 'none';
    // Pagination: show only the current page's slice (PAGE_SIZE cards per page)
    const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
    if (currentPage >= totalPages) currentPage = totalPages - 1;
    const start = currentPage * PAGE_SIZE;
    const pageEntries = entries.slice(start, start + PAGE_SIZE);
    for (const { card, count, missing } of pageEntries) {
      const item = document.createElement('div');
      item.className = `collection-card ${rarityClass(card.rarity)}${missing ? ' collection-card-missing' : ''}`;
      item.style.borderColor = (RARITIES[card.rarity] || { color: '#404040' }).color;
      item.innerHTML = `
        ${cardArtHtml(card.rarity, card.type, card.img)}
        ${editionBadgeHtml(editionsOf(card))}
        ${isFavourited(card) ? '<div class="fav-badge" title="Favourited">&#9733;</div>' : ''}
        ${missing ? '<div class="missing-badge">MISSING</div>' : ''}
        <div class="card-name">${escapeHtml(card.name)}</div>
        <div class="card-type">${card.type} <span style="opacity:0.7;">x${count}</span></div>
      `;
      if (!missing) item.addEventListener('click', () => openCardDetail(card, count));
      grid.appendChild(item);
    }
    const pagEl = $('#pagination-controls');
    const indicator = $('#page-indicator');
    const leftBtn = $('#page-left');
    const rightBtn = $('#page-right');
    pagEl.style.display = 'flex';
    if (indicator) indicator.textContent = `Page ${currentPage + 1} of ${totalPages}`;
    if (leftBtn) leftBtn.disabled = currentPage <= 0;
    if (rightBtn) rightBtn.disabled = currentPage >= totalPages - 1;
  }
  checkAchievements(); // silent: unlocks anything the current collection/balance now satisfies
  renderRecentPulls(); // keep the main-menu Recent Pulls list in sync
  renderSignedMenu(); // keep the Signed showcase counts in sync (claims decrement)
}

/* ---------- Recent pulls (main menu, under the pack menu) ---------- */
const RECENT_PULLS_LIMIT = 10;

function timeAgoLabel(ts) {
  if (!ts || isNaN(ts)) return '-';
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
}

function renderRecentPulls() {
  const list = $('#recent-pulls-list');
  if (!list) return;
  const recent = [...state.collection]
    .sort((a, b) => (b.pulledAt || 0) - (a.pulledAt || 0))
    .slice(0, RECENT_PULLS_LIMIT);
  if (!recent.length) {
    list.innerHTML = '<p class="account-note">No pulls yet - open a pack!</p>';
    return;
  }
  list.innerHTML = recent.map(c => {
    const edHtml = editionsOf(c).length
      ? editionsOf(c).map(e => `<span class="recent-edition ed-${e.toLowerCase()}">${escapeHtml(e)}</span>`).join('')
      : '<span class="recent-edition recent-edition-standard">Standard</span>';
    return `
    <div class="recent-pull-row">
      <span class="recent-pull-name">${escapeHtml(c.name)}</span>
      <span class="recent-pull-rarity ${rarityClass(c.rarity)}">${escapeHtml(c.rarity)}</span>
      <span class="recent-pull-editions">${edHtml}</span>
      <span class="recent-pull-time">${timeAgoLabel(c.pulledAt)}</span>
    </div>`;
  }).join('');
}

/* ---------- Signed showcase (main menu, between packs and recent pulls) ----------
   Shows one card at a time that still has Signed stock > 0 on the server,
   with < > to browse. Stock comes from the same signedStockCache the
   Admin page uses; refreshSignedMenu() re-fetches it from the backend. */
let signedMenuIndex = 0;

function signedMenuEntries() {
  return cardPool
    .filter(c => (signedStockCache[c.id] || 0) > 0)
    .map(c => ({ card: c, stock: signedStockCache[c.id] }))
    .sort((a, b) => (RARITY_RANK[a.card.rarity] ?? 99) - (RARITY_RANK[b.card.rarity] ?? 99)
      || a.card.name.localeCompare(b.card.name));
}

const SIGNED_PAGE_SIZE = 5; // Signed menu shows 5 cards per page

function renderSignedMenu() {
  const wrap = $('#signed-showcase-card');
  if (!wrap) return;
  const entries = signedMenuEntries();
  const pages = Math.max(1, Math.ceil(entries.length / SIGNED_PAGE_SIZE));
  const prevBtn = $('#signed-prev'), nextBtn = $('#signed-next'), counter = $('#signed-showcase-counter');
  const showNav = pages > 1;
  if (prevBtn) prevBtn.style.display = showNav ? '' : 'none';
  if (nextBtn) nextBtn.style.display = showNav ? '' : 'none';
  if (!entries.length) {
    wrap.innerHTML = '<p class="account-note">No Signed copies in stock right now. Check back later!</p>';
    if (counter) counter.textContent = '';
    signedMenuIndex = 0;
    return;
  }
  signedMenuIndex = ((signedMenuIndex % pages) + pages) % pages;
  const pageEntries = entries.slice(signedMenuIndex * SIGNED_PAGE_SIZE, (signedMenuIndex + 1) * SIGNED_PAGE_SIZE);
  wrap.innerHTML = `<div class="signed-showcase-cards">${pageEntries.map(({ card, stock }) => `
    <div class="signed-showcase-item">
      <div class="collection-card ${rarityClass(card.rarity)} signed-showcase-card" style="border-color:${RARITIES[card.rarity] ? RARITIES[card.rarity].color : ''}">
        ${cardArtHtml(card.rarity, card.type, card.img)}
        ${editionBadgeHtml('Signed')}
        <div class="card-name">${escapeHtml(card.name)}</div>
        <div class="card-type">${escapeHtml(card.type)} | ${escapeHtml(card.rarity)}</div>
      </div>
      <div class="signed-copies-left">${stock} cop${stock === 1 ? 'y' : 'ies'} left</div>
    </div>`).join('')}</div>`;
  if (counter) counter.textContent = pages > 1 ? `${signedMenuIndex + 1} / ${pages}` : '';
}

async function refreshSignedMenu() {
  const ids = cardPool.map(c => c.id).filter(Boolean);
  if (ids.length) {
    try {
      const r = await fetch(`${DISCORD_API_BASE}/api/discord/signed/stock?ids=${encodeURIComponent(ids.join(','))}`, { credentials: 'include' });
      if (r.ok) { const d = await r.json(); signedStockCache = { ...(d.stock || {}) }; }
    } catch (e) { /* server unreachable: render from whatever cache we have */ }
  }
  renderSignedMenu();
}

function stepSignedMenu(delta) {
  const pages = Math.max(1, Math.ceil(signedMenuEntries().length / SIGNED_PAGE_SIZE));
  if (pages <= 1) return;
  signedMenuIndex = ((signedMenuIndex + delta) % pages + pages) % pages;
  renderSignedMenu();
}

/* ---------- Card detail popup ---------- */
function formatPct(n) {
  if (n == null || isNaN(n)) return '-';
  if (n === 0) return '0%';
  // >= 0.1%: 2 decimal places. Smaller: 2 significant figures, so tiny
  // chances (e.g. a specific Mythic at ~0.00033%) don't round away to 0%.
  const decimals = n >= 0.1 ? 2 : Math.max(0, Math.ceil(-Math.log10(n)) + 1);
  const s = n.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '');
  return s + '%';
}
function formatPulledDate(ts) {
  if (!ts) return 'Before tracking';
  const d = new Date(ts);
  return isNaN(d) ? 'Before tracking' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    + ' | ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
function rarityChanceLabel(card) {
  const r = RARITIES[card.rarity];
  return r ? formatPct(r.weight) : '-';
}
function editionChanceLabel(editionOrList) {
  // Accepts a list of editions (new multi-edition cards) or a single
  // edition string (legacy).
  const list = Array.isArray(editionOrList) ? editionOrList
    : (editionOrList ? [editionOrList] : []);
  if (!list.length) return 'None';
  return list.map(e => {
    const ed = EDITIONS[e];
    return ed ? `${e} (${formatPct(ed.weight)})` : e;
  }).join(' + ');
}
// Chance of pulling THIS specific card (per single card draw):
//   (rarity chance / number of cards of that rarity in the pool) x edition chance
// No edition = (100 - total edition %) chance.
function specificCardChance(card, pack) {
  const r = RARITIES[card.rarity];
  if (!r) return null;
  // Per-pack odds if given (Boosted packs), else the global rarity weights.
  // (The guaranteed Rare+ last card isn't factored in, same as before.)
  const weight = pack ? (packRarityWeights(pack)[card.rarity] || 0) : r.weight;
  if (weight <= 0) return null;
  const sameRarity = activePool().filter(c => c.rarity === card.rarity).length || 1;
  let per = (weight / sameRarity);
  const editionList = editionsOf(card);
  if (editionList.length) {
    for (const e of editionList) {
      const ed = EDITIONS[e];
      if (ed) per *= (ed.weight / 100);
    }
  } else {
    const totalEd = Object.values(EDITIONS).reduce((s, x) => s + x.weight, 0);
    per *= (100 - totalEd) / 100;
  }
  return per;
}

let detailCard = null; // card currently shown in the detail popup (for Sell)

function openCardDetail(card, count) {
  detailCard = card;
  const modal = $('#card-detail-modal');
  const artEl = $('#card-detail-art');
  const infoEl = $('#card-detail-info');
  if (!modal || !artEl || !infoEl) return;
  const r = RARITIES[card.rarity] || { color: '#94a3b8' };
  const fav = isFavourited(card);
  artEl.innerHTML = `
    <div class="detail-card-face ${rarityClass(card.rarity)}" style="border-color:${r.color};">
      ${cardArtHtml(card.rarity, card.type, card.img)}
      ${editionBadgeHtml(editionsOf(card))}
      <div class="rarity-badge ${rarityClass(card.rarity)}">${card.rarity}</div>
      <div class="card-name">${escapeHtml(card.name)}</div>
      <div class="card-type">${card.type}</div>
      <div class="card-flavor">${escapeHtml(card.flavor || '')}</div>
    </div>
    <button class="detail-fav-btn${fav ? ' favourited' : ''}" id="detail-fav-btn" title="${fav ? 'Remove from favourites' : 'Favourite this card'}">&#9733; <span class="detail-fav-label">${fav ? 'Favourited' : 'Favourite'}</span></button>`;
  const copies = [];
  let first = null, last = null;
  for (const c of state.collection) {
    if (c.name === card.name && editionsKey(c) === editionsKey(card)) {
      copies.push(c);
      if (c.pulledAt) { if (!first || c.pulledAt < first) first = c.pulledAt; if (!last || c.pulledAt > last) last = c.pulledAt; }
    }
  }
  const n = typeof count === 'number' ? count : copies.length;
  const dateText = first && last && first !== last
    ? `${formatPulledDate(first)} -> ${formatPulledDate(last)}`
    : formatPulledDate(last);
  infoEl.innerHTML = `
    <h2 class="detail-name">${escapeHtml(card.name)}</h2>
    <div class="detail-sub">${card.type} | ${card.rarity} | Owns x${n}</div>
    <dl class="detail-list">
      <dt>Rarity</dt><dd><span style="color:${r.color};font-weight:800;">${card.rarity}</span> - ${formatPct(specificCardChance(card))} chance per card</dd>
      <dt>Edition</dt><dd>${editionChanceLabel(editionsOf(card))}</dd>
      <dt>Flavor</dt><dd class="detail-flavor">${escapeHtml(card.flavor || '-')}</dd>
      <dt>Date pulled</dt><dd>${dateText}</dd>
      <dt>Sell value</dt><dd>${sellValue(card)} ${GEM_ICON}</dd>
    </dl>
    <div class="detail-sell-row">
      <button class="btn sell-btn" id="detail-sell-btn">Sell 1 copy | +${sellValue(card)} ${GEM_ICON}</button>
      <span class="detail-sell-value">Selling removes one copy from your collection. ${n > 1 ? `You own x${n}.` : 'This is your only copy!'}</span>
    </div>`;
  const favBtn = $('#detail-fav-btn');
  if (favBtn) favBtn.addEventListener('click', () => {
    const added = toggleFavourite(card);
    favBtn.classList.toggle('favourited', added);
    favBtn.title = added ? 'Remove from favourites' : 'Favourite this card';
    const label = favBtn.querySelector('.detail-fav-label');
    if (label) label.textContent = added ? 'Favourited' : 'Favourite';
    renderCollection(activeFilter);
    showToast(added ? 'Added to favourites' : 'Removed from favourites', 'info');
  });
  modal.style.display = 'flex';
}

function closeCardDetail() {
  const modal = $('#card-detail-modal');
  if (modal) modal.style.display = 'none';
  detailCard = null;
}

// Sell ONE copy of the card shown in the detail popup: removes the most
// recently pulled matching copy (same name + edition) and pays out gems.
function sellCardFromDetail() {
  const card = detailCard;
  if (!card) return;
  let idx = -1;
  for (let i = state.collection.length - 1; i >= 0; i--) {
    const c = state.collection[i];
    if (c.name === card.name && editionsKey(c) === editionsKey(card)) { idx = i; break; }
  }
  if (idx === -1) { showToast('You no longer own that card', 'warn'); closeCardDetail(); return; }
  const value = sellValue(card);
  state.collection.splice(idx, 1);
  state.gems += value;
  state.totalCardsSold = (state.totalCardsSold || 0) + 1;
  state.totalGemsFromSelling = (state.totalGemsFromSelling || 0) + value;
  save(); // persists + re-renders header (gems / pack buttons)
  renderCollection(activeFilter);
  showToast(`Sold ${card.name}${editionsOf(card).length ? ' (' + editionsLabel(card) + ')' : ''} for +${value} {gem}`, 'success');
  // A copy may still remain - reopen the popup so the count/value refresh;
  // if that was the last copy, just close.
  const remaining = state.collection.filter(c => c.name === card.name && editionsKey(c) === editionsKey(card)).length;
  if (remaining > 0) openCardDetail(card, remaining);
  else closeCardDetail();
}

// Sell ALL duplicates of standard (no-edition) cards: keeps the first copy
// of each standard card and sells every extra copy at its sell value.
// Edition cards (Foil/Holo/FullArt/Golden/Signed) are never sold here.
function sellAllDuplicates() {
  const seen = new Set(); // standard card names already kept (1 copy)
  const kept = [];
  let soldCount = 0;
  let total = 0;
  for (const c of state.collection) {
    if (!editionsOf(c).length) { // standard (no edition) only
      if (seen.has(c.name)) {
        soldCount++;
        total += sellValue(c);
        continue; // duplicate -> sold, not kept
      }
      seen.add(c.name);
    }
    kept.push(c);
  }
  if (soldCount === 0) {
    showToast('No duplicate standard cards to sell', 'warn'); // (no gem wording needed)
    return;
  }
  // Ask via the centered pop-up (not the browser's top-of-screen confirm)
  if (state.hideSellDuplicatesConfirm || (state.settings && state.settings.suppressSellWarnings)) {
    // "Do not show this again" was ticked earlier: sell straight away.
    state.collection = kept;
    state.gems += total;
    state.totalCardsSold = (state.totalCardsSold || 0) + soldCount;
    state.totalGemsFromSelling = (state.totalGemsFromSelling || 0) + total;
    save(); // persists + re-renders header (gems / pack buttons)
    renderCollection(activeFilter);
    showToast(`Sold ${soldCount} duplicate${soldCount === 1 ? '' : 's'} for +${total} {gem}`, 'success');
    return;
  }
  pendingSellAll = { kept, soldCount, total };
  $('#sell-confirm-message').innerHTML =
    `Sell <strong>${soldCount} duplicate standard card${soldCount === 1 ? '' : 's'}</strong> for <strong>+${total} ${GEM_ICON}</strong>?` +
    `<br><br>One copy of each card is kept. Edition cards are not sold.`;
  sellConfirmAction = null; // the pop-up's OK button runs the duplicates sale
  const dontShowDup = $('#sell-confirm-dont-show');
  if (dontShowDup) dontShowDup.checked = false;
  $('#sell-confirm-ok-btn').textContent = 'Sell Duplicates';
  $('#sell-confirm-modal').style.display = 'flex';
}

let pendingSellAll = null; // { kept, soldCount, total } awaiting confirmation
let sellConfirmAction = null; // custom OK action for the confirm pop-up (e.g. sell just-drawn cards); null = Sell All Duplicates

function closeSellConfirm() {
  $('#sell-confirm-modal').style.display = 'none';
  pendingSellAll = null;
  sellConfirmAction = null;
}

function confirmSellConfirm() {
  const dontShowEl = $('#sell-confirm-dont-show');
  const suppress = !!(dontShowEl && dontShowEl.checked);
  if (sellConfirmAction) {
    const action = sellConfirmAction;
    sellConfirmAction = null;
    if (suppress) { state.hideSellAllConfirm = true; save(); }
    action();
    return;
  }
  if (suppress) { state.hideSellDuplicatesConfirm = true; save(); }
  confirmSellAllDuplicates();
}

function confirmSellAllDuplicates() {
  if (!pendingSellAll) { closeSellConfirm(); return; }
  const { kept, soldCount, total } = pendingSellAll;
  pendingSellAll = null;
  $('#sell-confirm-modal').style.display = 'none';
  state.collection = kept;
  state.gems += total;
  state.totalCardsSold = (state.totalCardsSold || 0) + soldCount;
  state.totalGemsFromSelling = (state.totalGemsFromSelling || 0) + total;
  save(); // persists + re-renders header (gems / pack buttons)
  renderCollection(activeFilter);
  showToast(`Sold ${soldCount} duplicate${soldCount === 1 ? '' : 's'} for +${total} {gem}`, 'success');
}

function renderHeader() {
  $('#gems').textContent = state.gems;
  renderDailyLoginDropdown();
  // My Collection progress: % complete + unique cards owned / total cards in pool
  // (cards with multiple editions count as ONE card)
  const unique = new Set(state.collection.map(c => c.name)).size;
  const totalCards = TOTAL_UNIQUE_CARDS || 0;
  const pct = totalCards > 0 ? (unique / totalCards) * 100 : 0;
  const pctText = `${Math.round(pct * 10) / 10}%`;
  const progressText = $('#collection-progress-text');
  if (progressText) progressText.textContent = `${pctText} | ${unique} of ${totalCards} cards`;
  const progressFill = $('#collection-progress-fill');
  if (progressFill) progressFill.style.width = `${Math.min(100, pct)}%`;
  const progressBar = $('#collection-progress-bar');
  if (progressBar) progressBar.setAttribute('aria-valuenow', String(Math.round(pct)));
  const pack = packs[state.currentPackIndex];
  if (pack) {
    if (state.gems < pack.cost) {
      $('#pack-disabled').style.display = 'block';
      $('#pull-btn').disabled = true;
    } else {
      $('#pack-disabled').style.display = 'none';
      $('#pull-btn').disabled = false;
    }
  }
  updatePackDisplay();
  updateBulkLabel();
}

// Editions shown in the pack menu odds row. Standard (no edition), Golden and
// Signed are hidden from the pack menu - Golden/Signed are secret editions.
const PACK_MENU_EDITIONS = ['Foil', 'Holo', 'FullArt'];

// Pack card odds: one row of rarity chances (rarity color + %), next row of
// edition chances (edition color + %), straight from RARITIES / EDITIONS.
function renderPackChances(pack) {
  const rarityRow = $('#pack-rarity-chances');
  const editionRow = $('#pack-edition-chances');
  if (rarityRow) {
    const weights = packRarityWeights(pack);
    const items = RARITY_ORDER.map(name => {
      const r = RARITIES[name];
      const w = weights[name] || 0;
      if (w <= 0) return ''; // 0% rarities (e.g. Common in Boosted Pack II) are hidden
      return `<span class="chance-item"><span class="chance-dot" style="background:${r.color};"></span><span style="color:${r.color};font-weight:700;">${name}</span> ${formatPct(w)}</span>`;
    }).join('');
    rarityRow.innerHTML = `<span class="chance-label">Rarity</span>${items}`;
  }
  if (editionRow) {
    const items = PACK_MENU_EDITIONS.map(name => {
      const e = EDITIONS[name];
      const color = EDITION_COLORS[name] || '#94a3b8';
      return `<span class="chance-item"><span class="chance-dot" style="background:${color};"></span><span style="color:${color};font-weight:700;">${name}</span> ${formatPct(e.weight)}</span>`;
    }).join('');
    editionRow.innerHTML = `<span class="chance-label">Edition</span>${items}`;
  }
}

function updatePackDisplay() {
  const pack = packs[state.currentPackIndex];
  if (!pack) return;
  const titleEl = $('#pack-title');
  const nameEl = $('#pack-display-name');
  const costEl = $('#pack-display-cost');
  if (titleEl) titleEl.textContent = pack.name;
  if (nameEl) nameEl.textContent = pack.name;
  if (costEl) costEl.innerHTML = `${pack.cost} ${GEM_ICON}`;
  const descEl = $('#pack-desc');
  if (descEl) descEl.textContent = pack.desc || `Contains ${pack.size || PACK_SIZE} random cards.`;
  renderPackArt(pack);
  renderPackChances(pack);
  // Disable nav buttons at boundaries
  const prevBtn = $('#pack-prev');
  const nextBtn = $('#pack-next');
  if (prevBtn) prevBtn.disabled = state.currentPackIndex <= 0;
  if (nextBtn) nextBtn.disabled = state.currentPackIndex >= packs.length - 1;

  // Daily pack: FREE when available, "claimed" message when already taken today
  const pullBtn = $('#pull-btn');
  const bulkBtn = $('#bulk-btn');
  const disabledEl = $('#pack-disabled');
  const bulkControls = $('#bulk-controls');
  if (pack.isDaily) {
    if (costEl) costEl.textContent = 'FREE';
    if (pullBtn) pullBtn.textContent = 'Open Daily Pack';
    if (bulkBtn) bulkBtn.style.display = 'none';
    if (bulkControls) bulkControls.style.display = 'none';
    bulkControlsVisible = false;
    if (!dailyPackAvailable()) {
      if (pullBtn) {
        pullBtn.disabled = true;
        pullBtn.textContent = 'You already claimed this!';
      }
      if (disabledEl) {
        disabledEl.style.display = 'block';
        disabledEl.textContent = 'You already claimed this!';
      }
    } else {
      if (pullBtn) pullBtn.disabled = false;
      if (disabledEl) {
        disabledEl.style.display = 'none';
        disabledEl.innerHTML = `Not enough ${GEM_ICON}`;
      }
    }
  } else {
    if (pullBtn) pullBtn.textContent = 'Open Pack';
    if (bulkBtn) bulkBtn.style.display = '';
    if (bulkControls && !bulkControlsVisible) bulkControls.style.display = 'none';
    if (disabledEl) disabledEl.innerHTML = `Not enough ${GEM_ICON}`;
    if (state.gems < pack.cost) {
      if (disabledEl) disabledEl.style.display = 'block';
      if (pullBtn) pullBtn.disabled = true;
    } else {
      if (disabledEl) disabledEl.style.display = 'none';
      if (pullBtn) pullBtn.disabled = false;
    }
  }
}

/* ---------- Pack loot pool (See All Cards button in the pack menu) ---------- */

// Per-card chance to appear in a pack: a draw first rolls a rarity
// (pack weight / 100), then picks one of the cards of that rarity in the
// pack's pool (1 / count of that rarity). The card appears regardless of
// which editions roll with it (Standard or any rolled edition).
function packCardChance(pack, card) {
  if (!pack) return 0;
  const weights = packRarityWeights(pack);
  const rarityW = weights[card.rarity] || 0;
  if (rarityW <= 0) return 0;
  const pool = resolvePackPool(pack);
  let n = 0;
  for (const c of pool) if (c.rarity === card.rarity) n++;
  if (n <= 0) return 0;
  return (rarityW * 100) / (100 * n);
}

// Open the pack's loot pool popup: every card the pack can draw from
// (the pack's resolved pool), sorted by rarity rank, with name, rarity,
// edition and this card's chance to appear in that pack.
function openPackPoolModal(pack) {
  const modal = $('#pack-pool-modal');
  if (!modal) return;
  const list = $('#pack-pool-list');
  if (!list) return;
  const target = pack || currentPack();
  const cards = resolvePackPool(target);
  const sorted = cards.slice().sort((a, b) =>
    ((RARITY_RANK[a.rarity] ?? 99) - (RARITY_RANK[b.rarity] ?? 99)) || a.name.localeCompare(b.name));
  let html = '';
  for (const c of sorted) {
    const chance = packCardChance(target, c);
    const color = (RARITIES[c.rarity] && RARITIES[c.rarity].color) || '#a3a3a3';
    html += `<div class="pack-pool-card ${rarityClass(c.rarity)}" style="border-color:${color}">
      ${cardArtHtml(c.rarity, c.type, c.img)}
      ${editionBadgeHtml(editionsOf(c))}
      <div class="card-name">${escapeHtml(c.name)}</div>
      <div class="card-type">${escapeHtml(c.type || '')}${editionsOf(c).length ? ' | ' + escapeHtml(editionsLabel(c)) : ''}</div>
      <div class="pack-pool-chance">${chance > 0 ? formatPct(chance) : '-'}</div>
    </div>`;
  }
  const titleEl = $('#pack-pool-title');
  if (titleEl) titleEl.textContent = `${target && target.name ? target.name : 'Pack'} Loot Pool`;
  const noteEl = $('#pack-pool-note');
  if (noteEl) noteEl.textContent = `${cards.length} card${cards.length === 1 ? '' : 's'} in this pack's loot pool`;
  list.innerHTML = html || '<p class="account-note">No cards in the pool.</p>';
  modal.style.display = 'flex';
}

function closePackPoolModal() {
  const modal = $('#pack-pool-modal');
  if (modal) modal.style.display = 'none';
}

// Pack artwork: the pack's own image (admin-set URL) if present, otherwise a
// built-in placeholder booster illustration (replace by setting pack.img later).
function packArtHtml(pack) {
  if (pack.img) {
    return `<img src="${escapeHtml(pack.img)}" alt="${escapeHtml(pack.name)} pack art" referrerpolicy="no-referrer" onerror="this.remove()" />`;
  }
  return `
      <svg class="pack-art-svg" viewBox="0 0 200 150" role="img" aria-label="Pack art placeholder">
        <rect x="55" y="25" width="90" height="110" rx="6" fill="#262626" stroke="#a3a3a3" stroke-width="2"/>
        <rect x="55" y="25" width="90" height="22" rx="6" fill="#404040"/>
        <path d="M100 62 L112 90 L100 84 L88 90 Z" fill="#e5e5e5"/>
        <rect x="72" y="100" width="56" height="8" rx="4" fill="#737373"/>
        <rect x="80" y="114" width="40" height="8" rx="4" fill="#595959"/>
        <text x="100" y="145" text-anchor="middle" font-size="9" fill="#a3a3a3">PACK ART</text>
      </svg>`;
}

function renderPackArt(pack) {
  const artEl = $('#pack-art');
  if (artEl) artEl.innerHTML = packArtHtml(pack);
}

function cardArtHtml(rarity, type, img) {
  const r = RARITIES[rarity];
  const icon = TYPE_ICONS[type] || TYPE_ICONS.Item;
  const inner = img
    ? `<img class="card-img" src="${escapeHtml(img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />`
    : icon;
  return `
    <div class="card-art ${rarityClass(rarity)}" style="border-color:${r.color}; background:${r.color}22;">
      ${inner}
    </div>
  `;
}

function editionBadgeHtml(editionOrEditions) {
  const list = Array.isArray(editionOrEditions) ? editionOrEditions : (editionOrEditions ? [editionOrEditions] : []);
  if (!list.length) return '';
  const inner = list.map(e => `<div class="edition-badge ed-${e.toLowerCase()}">${escapeHtml(e)}</div>`).join('');
  // Wrapped so multiple editions stack vertically at top-right instead of overlapping.
  return `<div class="edition-badges">${inner}</div>`;
}
// Render one edition badge per edition in a joined key ("Foil+Golden" -> Foil badge + Golden badge).
function editionBadgesHtmlFor(key) {
  if (!key) return '';
  return key.split('+').map(e => `<span class="trade-edition-badge ed-${e.toLowerCase()}">${escapeHtml(e)}</span>`).join('');
}

function renderCardFront(card) {
  const r = RARITIES[card.rarity];
  return `
    <div class="card-face front ${rarityClass(card.rarity)}" style="border-color:${r.color};">
      ${cardArtHtml(card.rarity, card.type, card.img)}
      ${editionBadgeHtml(editionsOf(card))}
      <div class="rarity-badge ${rarityClass(card.rarity)}">${card.rarity}</div>
      <div class="card-name">${escapeHtml(card.name)}</div>
      <div class="card-type">${card.type}</div>
      <div class="card-flavor">${escapeHtml(card.flavor)}</div>
    </div>
  `;
}

function renderCardBack() {
  return `<div class="card-face back">?</div>`;
}

function makeFlipCard(card) {
  const el = document.createElement('div');
  el.className = 'card';
  el.innerHTML = `
    <div class="card-inner">
      ${renderCardBack()}
      ${renderCardFront(card)}
    </div>
  `;
  return el;
}

/* ---------- Toasts ---------- */
function showToast(message, kind) {
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.innerHTML = escapeHtml(message).split('{gem}').join(GEM_ICON);
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, 2200);
}

/* ---------- Persistence & gem regeneration ---------- */
// Save store shape (single silent profile - the old multi-account UI was
// removed; Discord linking is the only account feature now):
//   { activeId, accounts: [ { id, name, state: { ...game state } } ] }
let accountsStore = null;

function defaultGameState() {
  return {
    gems: STARTER_GEMS,
    collection: [],
    lastTick: Date.now(),
    bulkQty: BULK_DEFAULT,
    lastDailyLogin: '',
    lastDailyPack: '',
    dailyStreak: 0,
    dailyLoginCount: 0,
    favourites: [],
    currentPackIndex: 0,
    discord: '',
    discordAvatar: '',
    totalPacksOpened: 0, // profile-menu stat (counts from this update on)
    playTimeMs: 0,       // profile-menu stat (accumulated session stretches)
    unlockedAchievements: {}, // { achievementId: unlockTimestamp } - permanent once earned
    equippedAchievements: [], // 1 tag id shown on profile/leaderboard (MAX_EQUIPPED_ACHIEVEMENTS)
    packsOpenedById: {}, // { packId: count } - per-pack open counters (achievements)
    totalCardsSold: 0, // cards sold by the player (achievements)
    totalGemsFromSelling: 0, // lifetime gems earned from selling (achievements)
    totalInvitesRewarded: 0, // invite rewards claimed (500 gems each) (achievements)
    tradesPosted: 0, // trade listings posted (trading achievements)
    leaderboardJoined: false, // stats successfully submitted to the global board (achievements)
    bestLeaderboardRank: 0, // best (smallest) rank ever seen on the global board; 0 = unranked (achievements)
    hideSellAllConfirm: false, // "do not show this again" for Sell All after opening cards
    hideSellDuplicatesConfirm: false, // "do not show this again" for Sell All Duplicates
    settings: { music: true, sfx: true, suppressSellWarnings: false },
  };
}

function loadAccountsStore() {
  // Existing accounts store
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.accounts)) return parsed;
    }
  } catch (e) { /* fall through to migration */ }
  // Migrate a legacy single-account save, if any
  let migratedState = defaultGameState();
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) migratedState = { ...defaultGameState(), ...JSON.parse(legacy) };
  } catch (e) { /* keep defaults */ }
  const acct = { id: 'acc_' + Math.random().toString(36).slice(2, 10), name: 'Player 1', state: migratedState };
  return { activeId: acct.id, accounts: [acct] };
}

function persistAccountsStore() {
  try { localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accountsStore)); } catch (e) { /* storage unavailable */ }
}

function activeAccount() {
  return accountsStore.accounts.find(a => a.id === accountsStore.activeId) || accountsStore.accounts[0];
}

function save() {
  const acct = activeAccount();
  if (acct) acct.state = state;
  persistAccountsStore();
  renderHeader();
}

/* ---------- Single local profile (Discord-linked identity only) ----------
   The save itself still lives in this browser (localStorage); Discord is
   used purely to verify/link identity via OAuth (see below). */
function applyStateToUI() {
  bulkQty = Math.max(BULK_MIN, Math.min(BULK_MAX, state.bulkQty || BULK_DEFAULT));
  bulkControlsVisible = false;
  $('#bulk-controls').style.display = 'none';
  showView('main'); // leave any reveal/accounts/admin page behind
  currentPage = 0;
  regenerateGems();
  renderHeader();
  renderCollection(activeFilter);
  updateBulkLabel();
  updateRegenTimer();
}

function linkDiscord(username) {
  const u = (username || '').trim().replace(/^@/, '');
  state.discord = u;
  if (!u) state.discordAvatar = '';
  save();
  if (u) showToast(`Linked Discord: @${u}`, 'success');
  else showToast('Discord link removed', 'info');
  renderAccountManager();
}

/* ---------- Discord OAuth (real login, via the optional backend) ----------
   Real Discord sign-in MUST go through a server: the OAuth client secret
   exchanges the authorization code for an access token and can never live
   in this page. The included discord-server.js serves this game plus:
     GET  /api/discord/me      -> { user } or 401 (also: 404 = no backend)
     GET  /api/discord/login   -> redirects to Discord consent
     POST /api/discord/logout  -> clears the session cookie
   When no backend answers (static/file:// hosting), linking falls back to
   the old behaviour: typing a username just labels the local profile. */
/* Backend base URL (config.js): '' = same origin; otherwise the hosted
   backend origin, e.g. 'https://uu-gacha-discord.onrender.com'. The login
   redirect must be a TOP-LEVEL navigation to the backend origin (cookies
   are first-party there), while the JSON calls use fetch with credentials. */
const DISCORD_API_BASE = (((window.UU_GACHA_CONFIG || {}).DISCORD_BACKEND) || '').replace(/\/+$/, '');

let discordOAuthAvailable = null; // null=unknown, true/false after probing /api/discord/me
let discordOAuthUser = null;      // { id, username, avatar } when signed in
let lastProbedDiscordUserId = null; // restore this player's leaderboard spot once per login session

async function probeDiscordOAuth() {
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return false;
  try {
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/me`, { credentials: 'include' });
    if (r.status === 404) { discordOAuthAvailable = false; return false; }
    discordOAuthAvailable = true;
    discordOAuthUser = r.ok ? (await r.json()).user || null : null;
    return true;
  } catch (e) {
    discordOAuthAvailable = false;
    return false;
  }
}

async function refreshDiscordOAuth(state) {
  const available = await probeDiscordOAuth();
  if (available && discordOAuthUser && discordOAuthUser.username) {
    const avatar = discordOAuthUser.avatar || '';
    if (state.discord !== discordOAuthUser.username || state.discordAvatar !== avatar) {
      state.discord = discordOAuthUser.username; // persist the verified username + avatar
      state.discordAvatar = avatar;
      save();
    }
    // Re-submit my spot on the global board the first time a Discord login
    // is detected this session. This restores my entry after the Render
    // free tier (ephemeral disk) wiped leaderboard.json on a redeploy -
    // the profile/leaderboard pages would re-submit anyway, but this makes
    // the board repopulate as soon as the player loads any page.
    if (discordOAuthUser.id !== lastProbedDiscordUserId) {
      lastProbedDiscordUserId = discordOAuthUser.id;
      submitLeaderboardStats(); // fire-and-forget
    }
  }
  // Always re-render: the header pod/status must reflect both the signed-in
  // user AND the "server not reachable" case.
  renderAccountManager();
  renderProfileSection(); // fill the profile page too (its nav happens after refreshDiscordOAuth)
  handlePendingInviteLink(); // stash an invite inviter (if arriving via #invite=) for the callback
  // Stash any pending friend-link id even when not signed in yet; the function
  // completes the add automatically once Discord sign-in is detected below.
  handlePendingFriendLink();
  if (available && discordOAuthUser) {
    checkInviteJoinedToast();  // "You joined via @X's invite!" after a first-ever sign-in
  }
}

function startDiscordLogin() {
  location.hash = 'accounts'; // return to the Accounts tab after the round-trip
  location.href = `${DISCORD_API_BASE}/api/discord/login`;
}

async function unlinkDiscord() {
  if (discordOAuthAvailable && discordOAuthUser) {
    try { await fetch(`${DISCORD_API_BASE}/api/discord/logout`, { method: 'POST', credentials: 'include' }); } catch (e) { /* local unlink below anyway */ }
    discordOAuthUser = null;
  }
  linkDiscord('');
}

/* Header button becomes a Discord "pod" (avatar + @username) once linked;
   before that it reads "Discord" and opens the Discord page. */
function updateDiscordPod() {
  const btn = $('#accounts-btn');
  if (!btn) return;
  const name = discordOAuthUser ? discordOAuthUser.username : ((state && state.discord) || '');
  const avatar = discordOAuthUser ? (discordOAuthUser.avatar || '') : ((state && state.discordAvatar) || '');
  if (name) {
    btn.classList.add('discord-pod');
    btn.classList.remove('btn-outline');
    btn.innerHTML = avatar
      ? `<img class="discord-pod-avatar" src="${escapeHtml(avatar)}" alt="" onerror="this.remove()" /><span class="discord-pod-name">@${escapeHtml(name)}</span>`
      : `<span class="discord-pod-avatar discord-pod-avatar--fallback">?</span><span class="discord-pod-name">@${escapeHtml(name)}</span>`;
  } else {
    btn.classList.remove('discord-pod');
    btn.classList.add('btn-outline');
    btn.textContent = 'Sign In';
  }
}

function renderAccountManager() {
  updateDiscordPod();
  const status = $('#discord-status');
  const profile = $('#discord-profile');
  const linkBtn = $('#discord-link-btn');
  const unlinkBtn = $('#discord-unlink-btn');
  const user = discordOAuthUser;
  const d = (state && state.discord) || '';
  const avatar = user ? (user.avatar || '') : ((state && state.discordAvatar) || '');
  if (profile) {
    if (user) {
      profile.innerHTML = `<div class="discord-profile-pod"><img class="discord-profile-avatar" src="${escapeHtml(avatar)}" alt="" onerror="this.remove()" /><div><div class="discord-profile-name">@${escapeHtml(user.username)}</div><div class="discord-profile-sub">Linked &amp; verified</div></div></div>`;
    } else if (d) {
      profile.innerHTML = `<div class="discord-profile-pod"><span class="discord-profile-avatar discord-profile-avatar--fallback">?</span><div><div class="discord-profile-name">@${escapeHtml(d)}</div><div class="discord-profile-sub">Linked (not verified - sign in to verify)</div></div></div>`;
    } else {
      profile.innerHTML = '';
    }
  }
  if (status) {
    if (user) {
      status.textContent = 'Signed in with Discord - this profile is verified.';
    } else if (d) {
      status.textContent = discordOAuthAvailable === false
        ? `Linked: @${d} (Discord server not reachable right now).`
        : `Linked previously as @${d} but not signed in right now - use "Link with Discord" to re-verify.`;
    } else if (discordOAuthAvailable === false) {
      status.textContent = 'Discord server is not reachable. Start it with: node discord-server.js (see DISCORD_SETUP.md), then reload this page.';
    } else {
      status.textContent = 'Not linked yet - click "Link with Discord" to sign in and verify ownership.';
    }
  }
  if (linkBtn) linkBtn.style.display = user ? 'none' : '';
  if (unlinkBtn) unlinkBtn.style.display = (user || d) ? '' : 'none';
  renderFriends();
  if (user) { loadFriends(true); loadInviteBalance(true); } // force-refresh: balance/friendships may have changed while closed
  else updateInviteButton();
}

/* ---------- Friends (Discord-verified only) ----------
   Friendships live server-side (friends.json on the backend), keyed by
   Discord user ID, and are mutual. A friend link is /#friend=<discord id>;
   opening it while signed in adds the two players to each other. If the
   visitor isn't signed in yet, the link's id is stashed in localStorage
   and completed right after they finish Discord sign-in. */
let discordFriends = null; // null = not loaded yet
let friendsToastShownFor = '';
const PENDING_FRIEND_KEY = 'gacha_pending_friend_v1';

// fetch wrapper for idempotent Discord API calls with a few retries. The
// hosted backend (Render free tier) sleeps when idle; the first request only
// wakes it and can fail. Retrying a couple of times makes friends, invites,
// trades and the leaderboard appear instead of silently coming back empty.
async function discordFetch(url, init, attempts) {
  const tries = attempts || 3;
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, init);
      if (r.ok) return r;
      last = r;
    } catch (e) { last = e; }
    if (i < tries - 1) await new Promise(res => setTimeout(res, 1200 * (i + 1)));
  }
  throw (last instanceof Error) ? last : new Error('discord request failed (status ' + (last && last.status ? last.status : '?') + ')');
}

async function loadFriends(force) {
  if (!discordOAuthUser) { discordFriends = null; renderFriends(); return; }
  if (discordFriends !== null && !force) return;
  try {
    const r = await discordFetch(`${DISCORD_API_BASE}/api/discord/friends`, { credentials: 'include' });
    discordFriends = r.ok ? (await r.json()).friends || [] : null;
  } catch (e) { discordFriends = null; }
  if (Array.isArray(discordFriends) && typeof checkAchievements === 'function') checkAchievements(); // friend-count achievements
  renderFriends();
}

function renderFriends() {
  const locked = $('#friends-locked');
  const content = $('#friends-content');
  if (!locked || !content) return;
  const user = discordOAuthUser;
  if (!user) {
    locked.style.display = '';
    locked.textContent = discordOAuthAvailable === false
      ? 'Friends need the Discord server running (node discord-server.js) and a linked Discord account.'
      : 'Link your Discord account to use friends - then you can send a friend link and build your list.';
    content.style.display = 'none';
    return;
  }
  locked.style.display = 'none';
  content.style.display = '';
  const linkInput = $('#friend-link-input');
  if (linkInput) linkInput.value = `${location.href.split('#')[0]}#friend=${user.id}`;
  const inviteInput = $('#invite-link-input');
  if (inviteInput) inviteInput.value = `${location.href.split('#')[0]}#invite=${user.id}`;
  const list = $('#friends-list');
  if (!list) return;
  if (discordFriends === null) { list.innerHTML = '<p class="account-note">Loading friends...</p>'; return; }
  if (!discordFriends.length) { list.innerHTML = '<p class="account-note">No friends yet - send your link above!</p>'; return; }
  list.innerHTML = '';
  discordFriends.forEach(f => {
    const row = document.createElement('div');
    row.className = 'friend-row';
    const avatarHtml = f.avatar
      ? `<img class="friend-row-avatar" src="${escapeHtml(f.avatar)}" alt="" onerror="this.remove()" />`
      : `<span class="friend-row-avatar friend-row-avatar--fallback">?</span>`;
    row.innerHTML = `${avatarHtml}<span class="friend-row-name">@${escapeHtml(f.username)}</span>`;
    const btn = document.createElement('button');
    btn.className = 'btn btn-danger friend-remove-btn';
    btn.textContent = 'Remove';
    btn.addEventListener('click', (e) => { e.stopPropagation(); removeFriend(f.id); });
    row.title = 'View profile';
    row.addEventListener('click', () => openPlayerProfile(f.id));
    row.appendChild(btn);
    list.appendChild(row);
  });
}

async function addFriendById(friendId, announce) {
  try {
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/friends/add`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ friendId }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return data;
    discordFriends = null;
    await loadFriends(true);
    if (announce && data.friend && friendsToastShownFor !== data.friend.id) {
      friendsToastShownFor = data.friend.id;
      showToast(data.already ? `You and @${data.friend.username} are already friends!` : `Added @${data.friend.username} as a friend!`, 'success');
    }
    return data;
  } catch (e) { return { error: 'network' }; }
}

async function removeFriend(friendId) {
  const target = (discordFriends || []).find(f => f.id === friendId);
  try {
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/friends/remove`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ friendId }),
    });
    if (!r.ok) { showToast('Could not remove that friend (server error).', 'warn'); return; }
  } catch (e) { showToast('Could not reach the Discord server.', 'warn'); return; }
  discordFriends = discordFriends ? discordFriends.filter(f => f.id !== friendId) : null;
  renderFriends();
  showToast(`Removed @${target ? target.username : 'friend'} from your friends`, 'info');
}

function clearPendingFriend() {
  try { localStorage.removeItem(PENDING_FRIEND_KEY); } catch (e) { /* ignore */ }
}

async function handlePendingFriendLink() {
  // Arriving via a friend link? Remember the target Discord ID.
  const m = location.hash.match(/^#friend=(\d{17,20})$/);
  if (m) {
    try { localStorage.setItem(PENDING_FRIEND_KEY, m[1]); } catch (e) { /* ignore */ }
    if (discordOAuthUser && m[1] === discordOAuthUser.id) {
      clearPendingFriend();
      showToast('That is your own friend link!', 'info');
      return;
    }
    history.replaceState(null, '', location.pathname + '#accounts');
  }
  if (!discordOAuthUser) return; // not linked yet - pending id stays for after sign-in
  let friendId = '';
  try { friendId = ((localStorage.getItem(PENDING_FRIEND_KEY) || '')).trim(); } catch (e) { /* ignore */ }
  if (!/^\d{17,20}$/.test(friendId)) return;
  if (friendId === discordOAuthUser.id) { clearPendingFriend(); return; }
  await loadFriends(true);
  if (discordFriends && discordFriends.some(f => f.id === friendId)) { clearPendingFriend(); return; }
  const data = await addFriendById(friendId, true);
  if (data && data.ok) {
    clearPendingFriend();
  } else if (data && data.error === 'unknown_user') {
    clearPendingFriend();
    showToast('That friend link is not recognized yet - the sender needs to open their own link once, then it will work.', 'warn');
  }
  // other errors (network etc.): keep the pending id and retry next page load
}

/* ---------- Invites (500 gems for the inviter per new player) ----------
   Invite link: /#invite=<inviter discord id>. Opening it tells the server
   to remember the inviter (pending_invite cookie, 30 min). If that visitor
   is a BRAND-NEW Discord user (first-ever login on this server) and links
   Discord inside that window, the server registers the claim once and
   credits the inviter's pending balance. The inviter then claims the gems
   with the gold Invite button in the top bar. */
let inviteBalance = 0;
let inviteBalanceLoaded = false;

async function handlePendingInviteLink() {
  const m = location.hash.match(/^#invite=(\d{17,20})$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + '#accounts');
  if (discordOAuthUser && m[1] === discordOAuthUser.id) {
    showToast('That is your own invite link!', 'info');
    return;
  }
  try {
    await discordFetch(`${DISCORD_API_BASE}/api/discord/invite/pending?inviter=${m[1]}`, { credentials: 'include' });
  } catch (e) { /* server unreachable - nothing to register */ }
}

async function checkInviteJoinedToast() {
  // Hosted backend (backend on another domain): the server passes the
  // inviter id as ?invite_joined=... because the game origin can't read
  // cookies set on the backend domain. Local same-origin play uses the
  // readable cookie instead.
  const param = new URLSearchParams(location.search).get('invite_joined');
  const m = param && /^\d{17,20}$/.test(param)
    ? [param, param]
    : document.cookie.match(/(?:^|;\s*)invite_joined=(\d{17,20})/);
  if (!m) return;
  document.cookie = 'invite_joined=; Path=/; Max-Age=0; SameSite=Lax';
  if (param) history.replaceState(null, '', location.pathname + location.hash);
  let name = '';
  try {
    const r = await discordFetch(`${DISCORD_API_BASE}/api/discord/user/${m[1]}`, { credentials: 'include' });
    if (r.ok) name = (await r.json()).user.username;
  } catch (e) { /* fall through to generic message */ }
  showToast(name ? `Welcome! You joined via @${name}'s invite link` : 'Welcome! You joined via an invite link', 'success');
}

async function loadInviteBalance(force) {
  if (!discordOAuthUser) { inviteBalance = 0; inviteBalanceLoaded = false; updateInviteButton(); return; }
  if (inviteBalanceLoaded && !force) return;
  try {
    const r = await discordFetch(`${DISCORD_API_BASE}/api/discord/invite/balance`, { credentials: 'include' });
    inviteBalance = r.ok ? (await r.json()).balance || 0 : 0;
    inviteBalanceLoaded = true;
  } catch (e) { inviteBalance = 0; }
  updateInviteButton();
}

function updateInviteButton() {
  const btn = $('#invite-claim-btn');
  if (!btn) return;
  if (discordOAuthUser && inviteBalance > 0) {
    btn.style.display = '';
    btn.innerHTML = `Invite +${inviteBalance} <img class="gem-icon" src="assets/diamond.png" alt="Gems" />`;
  } else {
    btn.style.display = 'none';
  }
}

async function claimInviteReward() {
  if (!discordOAuthUser) return;
  let amount = 0;
  try {
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/invite/claim`, { method: 'POST', credentials: 'include' });
    amount = r.ok ? (await r.json()).claimed || 0 : 0;
  } catch (e) { showToast('Could not reach the Discord server.', 'warn'); return; }
  inviteBalance = 0;
  inviteBalanceLoaded = true;
  updateInviteButton();
  if (amount > 0) {
    state.gems += amount;
    state.totalInvitesRewarded = (state.totalInvitesRewarded || 0) + Math.max(1, Math.round(amount / 500));
    save();
    updateRegenTimer();
    if (typeof checkAchievements === 'function') checkAchievements(); // invite achievements
    showToast(`Invite reward claimed: +${amount} {gem}!`, 'success');
  } else {
    showToast('No invite gems waiting right now.', 'info');
  }
}

function showView(name) {
  const views = { main: '#main-view', admin: '#admin-page', reveal: '#reveal-page', collection: '#collection-page', profile: '#profile-page', leaderboard: '#leaderboard-page', achievements: '#achievements-page', trades: '#trades-page' };
  Object.entries(views).forEach(([k, sel]) => {
    const el = $(sel);
    if (el) el.style.display = (k === name) ? '' : 'none';
  });
  // Hide the top bar while opening packs (body.reveal-active in CSS)
  document.body.classList.toggle('reveal-active', name === 'reveal');
  window.scrollTo({ top: 0 });
}

/* ---------- Profile section (top of the Discord page, when logged in) ---------- */
let profileBestIndex = 0;
let playSessionStart = Date.now();

function accumulatePlayTime() {
  const now = Date.now();
  const elapsed = now - playSessionStart;
  if (elapsed > 0) {
    state.playTimeMs = (state.playTimeMs || 0) + elapsed;
    playSessionStart = now;
    save();
  }
}

function formatPlayTime(ms) {
  const totalSec = Math.floor((ms || 0) / 1000);
  const m = Math.floor(totalSec / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d > 0) return `${d}d ${h % 24}h`;
  if (h > 0) return `${h}h ${m % 60}m`;
  if (m > 0) return `${m}m`;
  return `${totalSec}s`;
}

// Top pulls: rarest rarity first, then best edition, then most recent.
function bestPulls() {
  const byKey = new Map();
  for (const c of state.collection) {
    const key = c.name + '||' + editionsKey(c);
    const prev = byKey.get(key);
    if (!prev) byKey.set(key, { card: c, count: 1 });
    else { prev.count++; if ((c.pulledAt || 0) > (prev.card.pulledAt || 0)) prev.card = c; }
  }
  return [...byKey.values()].sort((a, b) =>
    ((RARITY_RANK[a.card.rarity] ?? 99) - (RARITY_RANK[b.card.rarity] ?? 99))
    || (bestEditionRank(a.card) - bestEditionRank(b.card))
    || ((b.card.pulledAt || 0) - (a.card.pulledAt || 0))
  ).slice(0, 10);
}

const BEST_PAGE_SIZE = 5; // Best Pulls shows 5 cards per page

function renderBestPulls() {
  const wrap = $('#profile-best-card');
  if (!wrap) return;
  const entries = bestPulls();
  const pages = Math.max(1, Math.ceil(entries.length / BEST_PAGE_SIZE));
  const prevBtn = $('#profile-best-prev'), nextBtn = $('#profile-best-next'), counter = $('#profile-best-counter');
  const showNav = pages > 1;
  if (prevBtn) prevBtn.style.display = showNav ? '' : 'none';
  if (nextBtn) nextBtn.style.display = showNav ? '' : 'none';
  if (!entries.length) {
    wrap.innerHTML = '<p class="account-note">No pulls yet - open a pack!</p>';
    if (counter) counter.textContent = '';
    profileBestIndex = 0;
    return;
  }
  profileBestIndex = ((profileBestIndex % pages) + pages) % pages;
  const pageEntries = entries.slice(profileBestIndex * BEST_PAGE_SIZE, (profileBestIndex + 1) * BEST_PAGE_SIZE);
  wrap.innerHTML = pageEntries.map(({ card, count }, i) => `
    <div class="collection-card ${rarityClass(card.rarity)} profile-best-card" data-i="${i}" style="border-color:${RARITIES[card.rarity] ? RARITIES[card.rarity].color : ''}" title="View card details">
      ${cardArtHtml(card.rarity, card.type, card.img)}
      ${editionBadgeHtml(editionsOf(card))}
      <div class="card-name">${escapeHtml(card.name)}</div>
      <div class="card-type">${escapeHtml(card.type)} | ${escapeHtml(card.rarity)} <span style="opacity:0.7;">x${count}</span></div>
    </div>`).join('');
  wrap.querySelectorAll('.profile-best-card').forEach(el => {
    el.addEventListener('click', () => {
      const picked = pageEntries[Number(el.dataset.i)];
      if (picked) openCardDetail(picked.card, picked.count);
    });
  });
  if (counter) counter.textContent = pages > 1 ? `${profileBestIndex + 1} / ${pages}` : '';
}

function stepBestPulls(delta) {
  const pages = Math.max(1, Math.ceil(bestPulls().length / BEST_PAGE_SIZE));
  if (pages <= 1) return;
  profileBestIndex = ((profileBestIndex + delta) % pages + pages) % pages;
  renderBestPulls();
}

// Profile page content (visible when logged in with Discord).
// Called from refreshDiscordOAuth, after the login probe completes.
function renderProfileSection() {
  const menu = $('#profile-menu');
  if (!menu) return;
  if (!discordOAuthUser) { menu.style.display = 'none'; return; }
  accumulatePlayTime(); // fold the current session stretch into Time Played
  let avatarUrl = discordOAuthUser.avatar || '';
  if (avatarUrl && !/^https?:\/\//.test(avatarUrl)) {
    avatarUrl = `https://cdn.discordapp.com/avatars/${discordOAuthUser.id}/${avatarUrl}.png?size=128`;
  }
  const avatarEl = $('#profile-menu-avatar');
  if (avatarEl) { avatarEl.src = avatarUrl; avatarEl.style.display = avatarUrl ? '' : 'none'; }
  const nameEl = $('#profile-menu-name');
  if (nameEl) nameEl.textContent = '@' + discordOAuthUser.username;
  const packsEl = $('#profile-stat-packs');
  if (packsEl) packsEl.textContent = String(state.totalPacksOpened || 0);
  const timeEl = $('#profile-stat-time');
  if (timeEl) timeEl.textContent = formatPlayTime(state.playTimeMs || 0);
  const valueEl = $('#profile-stat-value');
  if (valueEl) valueEl.textContent = accountValue().toLocaleString();
  const achEl = $('#profile-achievements');
  if (achEl) achEl.innerHTML = achievementTagsHtml(equippedAchievementIds());
  profileBestIndex = 0;
  renderBestPulls();
  menu.style.display = '';
}

async function openProfilePage() {
  showView('profile');
  history.replaceState(null, '', location.pathname + location.search + '#profile');
  window.scrollTo(0, 0);
  await refreshDiscordOAuth(state); // probe login (and re-render) first
  renderProfileSection(); // hides the profile info when not signed in; Discord/Friends below stays visible
  submitLeaderboardStats(); // keep the leaderboard snapshot fresh (no-op when logged out)
}

function closeProfilePage() {
  showView('main');
  history.replaceState(null, '', location.pathname + location.search);
}

/* ---------- Achievements ----------
   Unlocks are permanent: once the progress condition is met the achievement
   stays unlocked (with its timestamp) even if the stat later drops (e.g.
   spending gems or selling cards). One unlocked achievement can be equipped
   as a tag at a time (equipping another replaces it), shown on the profile
   page and the leaderboard row. Harder achievements carry a rarity tier
   (Common..Mythic) shown in that rarity's color. */
const MAX_EQUIPPED_ACHIEVEMENTS = 1;
const ACHIEVEMENTS = [
  { id: 'first-pack', name: 'First Steps', desc: 'Open your first pack.', tier: 'Common', target: 1, stat: s => s.packs },
  { id: 'packs-25', name: 'Getting Hooked', desc: 'Open 25 packs.', tier: 'Uncommon', target: 25, stat: s => s.packs },
  { id: 'packs-100', name: 'Pack Enthusiast', desc: 'Open 100 packs.', tier: 'Rare', target: 100, stat: s => s.packs },
  { id: 'packs-500', name: 'Pack Machine', desc: 'Open 500 packs.', tier: 'Epic', target: 500, stat: s => s.packs },
  { id: 'basic-50', name: 'Basic Route', desc: 'Open 50 Basic Packs.', tier: 'Uncommon', target: 50, stat: s => s.packsById.basic || 0 },
  { id: 'boosted1-25', name: 'Boosted Up', desc: 'Open 25 Boosted Pack I.', tier: 'Rare', target: 25, stat: s => s.packsById.silver || 0 },
  { id: 'boosted2-10', name: 'Double Boosted', desc: 'Open 10 Boosted Pack II.', tier: 'Epic', target: 10, stat: s => s.packsById.gold || 0 },
  { id: 'daily-7', name: 'Daily Devotion', desc: 'Claim the Daily Pack 7 times.', tier: 'Rare', target: 7, stat: s => s.packsById.daily || 0 },
  { id: 'cards-50', name: 'Starter Collection', desc: 'Own 50 cards.', tier: 'Common', target: 50, stat: s => s.cards },
  { id: 'cards-250', name: 'Big Collection', desc: 'Own 250 cards.', tier: 'Uncommon', target: 250, stat: s => s.cards },
  { id: 'cards-1000', name: 'Hoarder', desc: 'Own 1,000 cards.', tier: 'Rare', target: 1000, stat: s => s.cards },
  { id: 'distinct-30', name: 'Variety', desc: 'Own 30 different cards.', tier: 'Uncommon', target: 30, stat: s => s.distinctCards },
  { id: 'distinct-100', name: 'Completionist', desc: 'Own 100 different cards.', tier: 'Rare', target: 100, stat: s => s.distinctCards },
  { id: 'distinct-250', name: 'Archivist', desc: 'Own 250 different cards.', tier: 'Epic', target: 250, stat: s => s.distinctCards },
  { id: 'distinct-common-25', name: 'Common Ground', desc: 'Own 25 different Common cards.', tier: 'Uncommon', target: 25, stat: s => s.distinctByRarity.Common || 0 },
  { id: 'distinct-rare-10', name: 'Rare Collection', desc: 'Own 10 different Rare cards.', tier: 'Rare', target: 10, stat: s => s.distinctByRarity.Rare || 0 },
  { id: 'distinct-epic-5', name: 'Epic Vault', desc: 'Own 5 different Epic cards.', tier: 'Epic', target: 5, stat: s => s.distinctByRarity.Epic || 0 },
  { id: 'distinct-legendary-3', name: 'Legendary Shelf', desc: 'Own 3 different Legendary cards.', tier: 'Legendary', target: 3, stat: s => s.distinctByRarity.Legendary || 0 },
  { id: 'rareplus-100', name: 'Above Rare', desc: 'Own 100 Rare-or-better cards.', tier: 'Epic', target: 100, stat: s => s.rarePlusCopies },
  { id: 'pool-50pct', name: 'Halfway There', desc: 'Own 50% of all cards in the pool.', tier: 'Epic', target: 50, stat: s => s.poolPct },
  { id: 'pool-90pct', name: 'Almost Complete', desc: 'Own 90% of all cards in the pool.', tier: 'Legendary', target: 90, stat: s => s.poolPct },
  { id: 'value-1000', name: 'Rising Value', desc: 'Reach 1,000 Account Value.', tier: 'Common', target: 1000, stat: s => s.value },
  { id: 'value-10000', name: 'Wealthy', desc: 'Reach 10,000 Account Value.', tier: 'Uncommon', target: 10000, stat: s => s.value },
  { id: 'value-50000', name: 'Tycoon', desc: 'Reach 50,000 Account Value.', tier: 'Legendary', target: 50000, stat: s => s.value },
  { id: 'epic-pull', name: 'Epic Pull', desc: 'Pull an Epic or better card.', tier: 'Rare', target: 1, stat: s => (s.bestRarityRank <= 2 ? 1 : 0) },
  { id: 'legendary-pull', name: 'Legendary Pull', desc: 'Pull a Legendary or better card.', tier: 'Epic', target: 1, stat: s => (s.bestRarityRank <= 1 ? 1 : 0) },
  { id: 'mythic-pull', name: 'Mythic Pull', desc: 'Pull a Mythic card.', tier: 'Legendary', target: 1, stat: s => (s.bestRarityRank <= 0 ? 1 : 0) },
  { id: 'foil-10', name: 'Shiny', desc: 'Own 10 Foil cards.', tier: 'Uncommon', target: 10, stat: s => s.editionCounts.Foil || 0 },
  { id: 'foil-distinct-5', name: 'Different Shines', desc: 'Own 5 different Foil cards.', tier: 'Rare', target: 5, stat: s => s.distinctByEdition.Foil || 0 },
  { id: 'fullart-1', name: 'Art Enthusiast', desc: 'Own a FullArt card.', tier: 'Rare', target: 1, stat: s => s.editionCounts.FullArt || 0 },
  { id: 'fullart-5', name: 'Art Appreciator', desc: 'Own 5 FullArt cards.', tier: 'Epic', target: 5, stat: s => s.editionCounts.FullArt || 0 },
  { id: 'holo-5', name: 'Rainbow Shimmer', desc: 'Own 5 Holo cards.', tier: 'Rare', target: 5, stat: s => s.editionCounts.Holo || 0 },
  { id: 'golden-1', name: 'Golden Touch', desc: 'Own a Golden card.', tier: 'Epic', target: 1, stat: s => s.editionCounts.Golden || 0 },
  { id: 'signed-1', name: 'Signed, Sealed', desc: 'Own a Signed card.', tier: 'Mythic', target: 1, stat: s => s.editionCounts.Signed || 0 },
  { id: 'duplicates-50', name: 'Duplicate Magnet', desc: 'Have 50 duplicate copies.', tier: 'Uncommon', target: 50, stat: s => s.duplicates },
  { id: 'maxcopies-10', name: 'Superfan', desc: 'Own 10 copies of the same card.', tier: 'Rare', target: 10, stat: s => s.maxCopies },
  { id: 'sell-1', name: 'First Sale', desc: 'Sell a card.', tier: 'Common', target: 1, stat: s => s.sold },
  { id: 'sell-100', name: 'Vendor', desc: 'Sell 100 cards.', tier: 'Rare', target: 100, stat: s => s.sold },
  { id: 'sell-earnings-10000', name: 'Merchant', desc: 'Earn 10,000 gems from selling cards.', tier: 'Epic', target: 10000, stat: s => s.sellEarnings },
  { id: 'rich-1000', name: 'Saver', desc: 'Hold 1,000 gems at once.', tier: 'Common', target: 1000, stat: s => s.gems },
  { id: 'rich-5000', name: 'Gem Hoarder', desc: 'Hold 5,000 gems at once.', tier: 'Epic', target: 5000, stat: s => s.gems },
  { id: 'play-1h', name: 'Time Spent', desc: 'Play for 1 hour.', tier: 'Uncommon', target: 60, stat: s => s.playMinutes },
  { id: 'play-10h', name: 'Dedicated', desc: 'Play for 10 hours.', tier: 'Epic', target: 600, stat: s => s.playMinutes },
  { id: 'value-100', name: 'First Points', desc: 'Reach 100 Account Value.', tier: 'Common', target: 100, stat: s => s.value },
  { id: 'value-500', name: 'Getting Started', desc: 'Reach 500 Account Value.', tier: 'Common', target: 500, stat: s => s.value },
  { id: 'value-25000', name: 'Prosperous', desc: 'Reach 25,000 Account Value.', tier: 'Rare', target: 25000, stat: s => s.value },
  { id: 'value-100000', name: 'Untouchable', desc: 'Reach 100,000 Account Value.', tier: 'Mythic', target: 100000, stat: s => s.value },
  { id: 'rich-2500', name: 'Well Off', desc: 'Hold 2,500 gems at once.', tier: 'Rare', target: 2500, stat: s => s.gems },
  { id: 'rich-10000', name: 'Vault Keeper', desc: 'Hold 10,000 gems at once.', tier: 'Legendary', target: 10000, stat: s => s.gems },
  { id: 'play-15m', name: 'Warming Up', desc: 'Play for 15 minutes.', tier: 'Common', target: 15, stat: s => s.playMinutes },
  { id: 'play-24h', name: 'No Life', desc: 'Play for 24 hours.', tier: 'Legendary', target: 1440, stat: s => s.playMinutes },
  { id: 'friend-1', name: 'Making Friends', desc: 'Add your first friend.', tier: 'Common', target: 1, stat: s => s.friends },
  { id: 'friend-5', name: 'Social', desc: 'Add 5 friends.', tier: 'Uncommon', target: 5, stat: s => s.friends },
  { id: 'friend-10', name: 'Popular', desc: 'Add 10 friends.', tier: 'Rare', target: 10, stat: s => s.friends },
  { id: 'invite-1', name: 'Recruiter', desc: 'Claim an invite reward.', tier: 'Uncommon', target: 1, stat: s => s.invites },
  { id: 'invite-5', name: 'Influencer', desc: 'Claim 5 invite rewards.', tier: 'Epic', target: 5, stat: s => s.invites },
  { id: 'board-join', name: 'On the Board', desc: 'Join the global leaderboard.', tier: 'Common', target: 1, stat: s => s.boardJoined },
  { id: 'board-top10', name: 'Top Ten', desc: 'Reach the top 10 on the global leaderboard.', tier: 'Rare', target: 1, stat: s => (s.boardRank && s.boardRank <= 10) ? 1 : 0 },
  { id: 'board-top3', name: 'Podium Finisher', desc: 'Reach the top 3 on the global leaderboard.', tier: 'Epic', target: 1, stat: s => (s.boardRank && s.boardRank <= 3) ? 1 : 0 },
  { id: 'board-champion', name: 'Champion', desc: 'Reach #1 on the global leaderboard.', tier: 'Legendary', target: 1, stat: s => (s.boardRank === 1) ? 1 : 0 },
  // Daily login (claimed daily gem rewards from the gem-pod dropdown)
  { id: 'daily-login-1', name: 'Daily Reward', desc: 'Claim your daily login reward once.', tier: 'Common', target: 1, stat: s => s.dailyLoginClaims },
  { id: 'daily-login-7', name: 'Daily Habit', desc: 'Claim your daily login reward 7 times.', tier: 'Uncommon', target: 7, stat: s => s.dailyLoginClaims },
  { id: 'daily-login-30', name: 'Daily Legend', desc: 'Claim your daily login reward 30 times.', tier: 'Rare', target: 30, stat: s => s.dailyLoginClaims },
  { id: 'streak-7', name: 'Streak Master', desc: 'Reach a 7-day daily login streak.', tier: 'Epic', target: 7, stat: s => s.dailyStreak },
  { id: 'streak-14', name: 'Streak Champion', desc: 'Reach the max 14-day daily login streak.', tier: 'Legendary', target: 14, stat: s => s.dailyStreak },
  // Trading (posted trade listings)
  { id: 'trade-1', name: 'First Listing', desc: 'Post your first trade listing.', tier: 'Common', target: 1, stat: s => s.tradesPosted },
  { id: 'trade-5', name: 'Active Trader', desc: 'Post 5 trade listings.', tier: 'Uncommon', target: 5, stat: s => s.tradesPosted },
  { id: 'trade-25', name: 'Market Veteran', desc: 'Post 25 trade listings.', tier: 'Rare', target: 25, stat: s => s.tradesPosted },
  // Leaderboard
  { id: 'board-50', name: 'Top Fifty', desc: 'Reach the top 50 on the global leaderboard.', tier: 'Uncommon', target: 1, stat: s => (s.boardRank && s.boardRank <= 50) ? 1 : 0 },
  // Pack opening
  { id: 'packs-1000', name: 'Pack Legend', desc: 'Open 1,000 packs.', tier: 'Epic', target: 1000, stat: s => s.packs },
  // Complete collection
  { id: 'complete-collection', name: 'Full Collection', desc: 'Own every card in the pool.', tier: 'Mythic', target: 1, stat: s => (s.distinctCards >= s.totalPool && s.totalPool > 0) ? 1 : 0 },
  // Obtaining multiple editions of the same card
  { id: 'multi-edition-1', name: 'Edition Collector', desc: 'Own one card in 2 or more editions.', tier: 'Rare', target: 1, stat: s => s.multiEditionCards },
  { id: 'multi-edition-5', name: 'Edition Hoarder', desc: 'Own 5 cards in 2 or more editions.', tier: 'Epic', target: 5, stat: s => s.multiEditionCards },
  { id: 'multi-edition-15', name: 'Every Shade', desc: 'Own 15 cards in 2 or more editions.', tier: 'Legendary', target: 15, stat: s => s.multiEditionCards },
  { id: 'editions-all-5', name: 'All Editions', desc: 'Own cards in all five special editions.', tier: 'Mythic', target: 5, stat: s => Object.keys(s.editionCounts || {}).filter(e => EDITION_ORDER.includes(e)).length },
];

function achievementById(id) {
  return ACHIEVEMENTS.find(a => a.id === id) || null;
}

function achievementTierColor(ach) {
  return (ach && RARITIES[ach.tier]) ? RARITIES[ach.tier].color : RARITIES.Common.color;
}

function getAchievementStats() {
  const s = {
    packs: state.totalPacksOpened || 0,
    packsById: state.packsOpenedById || {},
    cards: state.collection.length,
    distinctCards: 0,
    distinctVariants: 0,
    duplicates: 0,
    value: accountValue(),
    gems: state.gems || 0,
    bestRarityRank: 99,
    editionCounts: {},
    distinctByRarity: {},
    distinctByEdition: {},
    rarePlusCopies: 0,
    maxCopies: 0,
    sold: state.totalCardsSold || 0,
    sellEarnings: state.totalGemsFromSelling || 0,
    playMinutes: Math.floor((state.playTimeMs || 0) / 60000),
    poolPct: 0,
    friends: (typeof discordFriends !== 'undefined' && Array.isArray(discordFriends)) ? discordFriends.length : 0,
    invites: state.totalInvitesRewarded || 0,
    boardRank: state.bestLeaderboardRank || 0,
    boardJoined: (state.bestLeaderboardRank > 0 || state.leaderboardJoined) ? 1 : 0,
    dailyLoginClaims: state.dailyLoginCount || 0,
    dailyStreak: state.dailyStreak || 0,
    tradesPosted: state.tradesPosted || 0,
    multiEditionCards: 0, // card names owned in 2+ different editions
    totalPool: 0,
  };
  const names = new Set();
  const variants = new Set();
  const rarityNames = {}; // rarity -> Set of card names
  const editionNames = {}; // edition -> Set of card names
  const variantCounts = new Map(); // name|edition -> copies
  for (const c of state.collection) {
    names.add(c.name);
    const variantKey = c.name + '|' + editionsKey(c);
    variants.add(variantKey);
    variantCounts.set(variantKey, (variantCounts.get(variantKey) || 0) + 1);
    const rank = RARITY_RANK[c.rarity] ?? 99;
    if (rank < s.bestRarityRank) s.bestRarityRank = rank;
    if (rank <= 3) s.rarePlusCopies++;
    (rarityNames[c.rarity] = rarityNames[c.rarity] || new Set()).add(c.name);
    for (const e of editionsOf(c)) {
      s.editionCounts[e] = (s.editionCounts[e] || 0) + 1;
      (editionNames[e] = editionNames[e] || new Set()).add(c.name);
    }
  }
  s.distinctCards = names.size;
  s.distinctVariants = variants.size;
  s.duplicates = Math.max(0, s.cards - variants.size);
  for (const [r, set] of Object.entries(rarityNames)) s.distinctByRarity[r] = set.size;
  for (const [e, set] of Object.entries(editionNames)) s.distinctByEdition[e] = set.size;
  for (const n of variantCounts.values()) if (n > s.maxCopies) s.maxCopies = n;
  const totalPool = (typeof activePool === 'function' && activePool().length) || CARD_DB.length;
  s.totalPool = totalPool;
  // Card names owned in 2+ different editions (multiple-edition achievements)
  const nameEditions = new Map();
  for (const c of state.collection) {
    if (!editionsOf(c).length) continue;
    const set = nameEditions.get(c.name) || new Set();
    for (const e of editionsOf(c)) set.add(e);
    nameEditions.set(c.name, set);
  }
  s.multiEditionCards = [...nameEditions.values()].filter(set => set.size >= 2).length;
  s.poolPct = totalPool ? Math.floor(s.distinctCards / totalPool * 100) : 0;
  return s;
}

function achievementProgress(ach, stats) {
  const raw = Math.max(0, Math.floor(Number(ach.stat(stats)) || 0));
  return {
    current: Math.min(raw, ach.target),
    target: ach.target,
    pct: Math.min(100, Math.floor(raw / ach.target * 100)),
    done: raw >= ach.target,
  };
}

// Unlocks anything whose condition is currently met. Returns the newly
// unlocked achievement definitions (usually empty).
function checkAchievements() {
  accumulatePlayTime(); // keep the play-time achievements current
  if (!state.unlockedAchievements || typeof state.unlockedAchievements !== 'object') state.unlockedAchievements = {};
  const stats = getAchievementStats();
  const newly = [];
  for (const ach of ACHIEVEMENTS) {
    if (!state.unlockedAchievements[ach.id] && achievementProgress(ach, stats).done) {
      state.unlockedAchievements[ach.id] = Date.now();
      newly.push(ach);
    }
  }
  if (newly.length) save(); // persists + re-renders header (no re-entry into check here)
  return newly;
}

function equippedAchievementIds() {
  const unlocked = state.unlockedAchievements || {};
  return (Array.isArray(state.equippedAchievements) ? state.equippedAchievements : [])
    .filter(id => achievementById(id) && unlocked[id])
    .slice(0, MAX_EQUIPPED_ACHIEVEMENTS);
}

function achievementTagsHtml(ids) {
  return (Array.isArray(ids) ? ids : [])
    .map(id => achievementById(id))
    .filter(Boolean)
    .map(a => {
      const color = achievementTierColor(a);
      return `<span class="achievement-tag" style="border-color:${color};color:${color}">${escapeHtml(a.name)}</span>`;
    })
    .join('');
}

function toggleEquipAchievement(id) {
  const ach = achievementById(id);
  if (!ach) return;
  if (!state.unlockedAchievements || !state.unlockedAchievements[id]) return;
  const equipped = equippedAchievementIds();
  const at = equipped.indexOf(id);
  if (at >= 0) {
    equipped.splice(at, 1);
  } else {
    // Only one tag at a time: equipping replaces whatever was equipped.
    equipped.length = 0;
    equipped.push(id);
  }
  state.equippedAchievements = equipped;
  save();
  renderAchievements();
  renderProfileSection(); // refresh the tags on the profile in case it is open later
}

function renderAchievements() {
  const list = $('#achievements-list');
  if (!list) return;
  checkAchievements();
  const stats = getAchievementStats();
  const unlocked = state.unlockedAchievements || {};
  const equipped = equippedAchievementIds();
  const unlockedCount = ACHIEVEMENTS.filter(a => unlocked[a.id]).length;
  const pct = ACHIEVEMENTS.length ? Math.floor(unlockedCount / ACHIEVEMENTS.length * 100) : 0;
  const textEl = $('#achievements-progress-text');
  if (textEl) textEl.textContent = `${unlockedCount} / ${ACHIEVEMENTS.length} achievements (${pct}%)`;
  const fillEl = $('#achievements-progress-fill');
  if (fillEl) fillEl.style.width = pct + '%';
  list.innerHTML = ACHIEVEMENTS.map(ach => {
    const p = achievementProgress(ach, stats);
    const isUnlocked = !!unlocked[ach.id];
    const isEquipped = equipped.includes(ach.id);
    const status = isUnlocked
      ? `Unlocked ${new Date(unlocked[ach.id]).toLocaleDateString()}`
      : `${p.current.toLocaleString()} / ${p.target.toLocaleString()} (${p.pct}%)`;
    const btn = isUnlocked
      ? `<button type="button" class="btn btn-outline achievement-equip-btn${isEquipped ? ' equipped' : ''}" data-ach-equip="${escapeHtml(ach.id)}">${isEquipped ? 'Equipped' : 'Equip tag'}</button>`
      : '<span>Locked</span>';
    const tierColor = achievementTierColor(ach);
    return `
      <div class="achievement-card${isUnlocked ? ' achievement-unlocked' : ''}"${isUnlocked ? ` style="border-color:${tierColor}"` : ''}>
        <div class="achievement-tier" style="color:${tierColor}">${escapeHtml(ach.tier)}</div>
        <div class="achievement-name">${escapeHtml(ach.name)}</div>
        <div class="achievement-desc">${escapeHtml(ach.desc)}</div>
        <div class="achievement-progress-bar"><div class="achievement-progress-fill" style="width:${p.pct}%;background:${tierColor}"></div></div>
        <div class="achievement-meta"><span>${status}</span>${btn}</div>
      </div>`;
  }).join('');
  list.querySelectorAll('[data-ach-equip]').forEach(btn => {
    btn.addEventListener('click', () => toggleEquipAchievement(btn.dataset.achEquip));
  });
}

function openAchievementsPage() {
  showView('achievements');
  history.replaceState(null, '', location.pathname + location.search + '#achievements');
  window.scrollTo(0, 0);
  renderAchievements();
}

function closeAchievementsPage() {
  showView('main');
  history.replaceState(null, '', location.pathname + location.search);
}

/* ---------- Trading (server-stored listings, local card swap) ---------- */
function openTradesPage() {
  showView('trades');
  history.replaceState(null, '', location.pathname + location.search + '#trades');
  window.scrollTo(0, 0);
  tradesTab = 'browse';
  syncTradesTabs();
  fetchTrades();
}

function closeTradesPage() {
  showView('main');
  history.replaceState(null, '', location.pathname + location.search);
  closeTradeRespondModal();
  closeTradePostModal();
  closeTradeCardPicker();
}

let tradesTab = 'browse';
let trades = [];
let myCollectionCards = []; // snapshot of own collection for card picking
let respondingTradeId = null;

function syncTradesTabs() {
  document.querySelectorAll('.trades-tab').forEach(b => {
    b.classList.toggle('trades-tab-active', b.dataset.tab === tradesTab);
  });
}

/* ---------- Trading helpers ---------- */
function getOwnedVariants() {
  const map = new Map();
  for (const c of state.collection) {
    const key = c.name + '|' + editionsKey(c);
    if (!map.has(key)) map.set(key, { name: c.name, edition: editionsKey(c), rarity: c.rarity, type: c.type, img: c.img, count: 0 });
    map.get(key).count++;
  }
  return Array.from(map.values()).sort((a, b) => {
    const ra = (RARITY_RANK[a.rarity] ?? 99) - (RARITY_RANK[b.rarity] ?? 99);
    if (ra) return ra;
    return a.name.localeCompare(b.name);
  });
}

let tradeOffering = [], tradeWanting = [];
let tradeRespondSel = [];

/* ---------- Card picker popup (centered, collection-style cards) ---------- */
let tradePickerMode = ''; // 'offering' | 'wanting' | 'respond'
let tradePickerSel = {};  // 'name|edition' key -> count selected

function tradePickerSideCards() {
  if (tradePickerMode === 'offering') return tradeOffering;
  if (tradePickerMode === 'wanting') return tradeWanting;
  if (tradePickerMode === 'respond') return tradeRespondSel;
  return [];
}

// All pool cards x every edition (Standard, Foil, Holo, FullArt, Golden, Signed) -
// used when picking cards the player WANTS to receive (not cards they own).
function tradePoolVariants() {
  const out = [];
  for (const c of activePool()) {
    const base = { name: c.name, rarity: c.rarity, type: c.type || '', img: c.img || '' };
    for (const e of ['', ...EDITION_ORDER]) {
      out.push({ ...base, edition: e });
    }
  }
  return out.sort((a, b) => (RARITY_RANK[a.rarity] ?? 99) - (RARITY_RANK[b.rarity] ?? 99) || a.name.localeCompare(b.name));
}

function openTradeCardPicker(mode) {
  tradePickerMode = mode;
  tradePickerSel = {};
  for (const c of tradePickerSideCards()) {
    const k = c.name + '|' + (c.edition || '');
    tradePickerSel[k] = (tradePickerSel[k] || 0) + 1;
  }
  const search = $('#trade-picker-search');
  if (search) search.value = '';
  const rf = $('#trade-picker-rarity-filter');
  if (rf) rf.value = 'all';
  const ef = $('#trade-picker-edition-filter');
  if (ef) ef.value = 'all';
  const modal = $('#trade-card-picker-modal');
  if (modal) modal.style.display = 'flex';
  renderTradeCardPicker();
}

function closeTradeCardPicker() {
  const modal = $('#trade-card-picker-modal');
  if (modal) modal.style.display = 'none';
  tradePickerMode = '';
}

function renderTradeCardPicker() {
  const grid = $('#trade-picker-grid');
  if (!grid) return;
  const search = (($('#trade-picker-search') && $('#trade-picker-search').value) || '').trim().toLowerCase();
  const rf = ($('#trade-picker-rarity-filter') && $('#trade-picker-rarity-filter').value) || 'all';
  const ef = ($('#trade-picker-edition-filter') && $('#trade-picker-edition-filter').value) || 'all';
  const variants = (tradePickerMode === 'wanting' ? tradePoolVariants() : getOwnedVariants()).filter(v => {
    if (rf !== 'all' && v.rarity !== rf) return false;
    if (ef === 'standard') { if (v.edition) return false; }
    else if (ef !== 'all') { if (!v.edition || !v.edition.split('+').includes(ef)) return false; }
    if (search) {
      const hay = (v.name + ' ' + v.rarity + ' ' + (v.type || '') + ' ' + (v.edition || '')).toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
  if (!variants.length) {
    grid.innerHTML = '<p class="trade-picker-empty">No cards match.</p>';
    return;
  }
  grid.innerHTML = variants.map(v => {
    const key = v.name + '|' + (v.edition || '');
    const sel = tradePickerSel[key] || 0;
    const rarityColor = RARITIES[v.rarity] ? RARITIES[v.rarity].color : '';
    return `<div class="collection-card picker-card${sel > 0 ? ' selected' : ''}" data-key="${escapeHtml(key)}" style="border-color:${rarityColor}">
      ${cardArtHtml(v.rarity, v.type, v.img)}
      ${editionBadgeHtml(v.edition ? v.edition.split('+') : [])}
      ${tradePickerMode !== 'wanting' ? `<div class="picker-card-count">x${v.count}</div>` : ''}
      ${sel > 0 ? `<div class="picker-card-sel">${sel}</div>` : ''}
      <div class="card-name">${escapeHtml(v.name)}</div>
      <div class="card-type">${escapeHtml(v.type || '')}</div>
    </div>`;
  }).join('');
  grid.querySelectorAll('.picker-card').forEach(el => {
    el.addEventListener('click', () => {
      const key = el.dataset.key;
      const v = variants.find(x => (x.name + '|' + (x.edition || '')) === key);
      if (!v) return;
      const cur = tradePickerSel[key] || 0;
      const max = tradePickerMode === 'wanting' ? 9 : (v.count || 0);
      // click cycles: add one copy up to max, then back to 0
      const next = cur >= max ? 0 : cur + 1;
      if (next === 0) delete tradePickerSel[key]; else tradePickerSel[key] = next;
      renderTradeCardPicker();
    });
  });
}

function confirmTradeCardPicker() {
  const mode = tradePickerMode;
  const picked = [];
  for (const [key, count] of Object.entries(tradePickerSel)) {
    const pool = tradePickerMode === 'wanting' ? tradePoolVariants() : getOwnedVariants();
    const v = pool.find(x => (x.name + '|' + (x.edition || '')) === key);
    if (!v) continue;
    const n = tradePickerMode === 'wanting' ? count : Math.min(count, v.count || 0);
    for (let i = 0; i < n; i++) picked.push({ name: v.name, edition: v.edition || '', rarity: v.rarity, type: v.type, img: v.img });
  }
  if (mode === 'offering') tradeOffering = picked;
  else if (mode === 'wanting') tradeWanting = picked;
  else if (mode === 'respond') tradeRespondSel = picked;
  closeTradeCardPicker();
  if (mode === 'respond') renderTradeRespondModal();
  else renderTradePostModal();
}

function removeTradeChip(side, name, edition) {
  const arr = side === 'offering' ? tradeOffering : side === 'wanting' ? tradeWanting : tradeRespondSel;
  const i = arr.findIndex(c => c.name === name && (c.edition || '') === (edition || ''));
  if (i >= 0) arr.splice(i, 1);
  if (side === 'respond') renderTradeRespondModal(); else renderTradePostModal();
}

function tradeChipsHtml(cards, side) {
  if (!cards.length) return '<span class="trade-empty">none</span>';
  return cards.map(c => `<span class="trade-chip">${escapeHtml(c.name)}${c.edition ? ' (' + escapeHtml(c.edition) + ')' : ''} <button class="trade-chip-rem" data-side="${side}" data-name="${escapeHtml(c.name)}" data-edition="${escapeHtml(c.edition || '')}">x</button></span>`).join('');
}

function wireTradeChipRemovers(root) {
  if (!root) return;
  root.querySelectorAll('.trade-chip-rem').forEach(b => {
    b.addEventListener('click', () => removeTradeChip(b.dataset.side, b.dataset.name, b.dataset.edition));
  });
}

// True if `sel` contains at least one copy of every card in `needed` (name+edition).
function coversNeeded(sel, needed) {
  const counts = {};
  for (const c of sel) { const k = c.name + '|' + (c.edition || ''); counts[k] = (counts[k] || 0) + 1; }
  return needed.every(c => (counts[c.name + '|' + (c.edition || '')] || 0) >= 1);
}

/* ---------- Post-listing modal (centered) ---------- */
function openTradePostModal() {
  const kind = $('#trade-post-kind');
  if (kind) kind.value = 'offer';
  renderTradePostModal();
  const modal = $('#trade-post-modal');
  if (modal) modal.style.display = 'flex';
}

function closeTradePostModal() {
  const modal = $('#trade-post-modal');
  if (modal) modal.style.display = 'none';
  $('#trade-post-note').textContent = '';
}

function renderTradePostModal() {
  const offEl = $('#trade-post-offering-selected');
  const wantEl = $('#trade-post-wanting-selected');
  if (offEl) offEl.innerHTML = tradeChipsHtml(tradeOffering, 'offering');
  if (wantEl) wantEl.innerHTML = tradeChipsHtml(tradeWanting, 'wanting');
  wireTradeChipRemovers(offEl);
  wireTradeChipRemovers(wantEl);
}

async function postTrade() {
  const kind = $('#trade-post-kind').value;
  const offering = tradeOffering.map(c => ({ name: c.name, rarity: c.rarity, edition: c.edition, type: c.type, img: c.img }));
  const wanting = tradeWanting.map(c => ({ name: c.name, rarity: c.rarity, edition: c.edition, type: c.type, img: c.img }));
  if (!offering.length && !wanting.length) { showToast('Add at least one card to offer or want.', 'warn'); return; }
  try {
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/trades/create`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, offering, wanting }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(d.error || 'Could not post listing.', 'warn'); return; }
    state.tradesPosted = (state.tradesPosted || 0) + 1;
    tradeOffering = []; tradeWanting = [];
    renderTradePostModal();
    closeTradePostModal();
    fetchTrades();
    showToast('Trade listing posted.', 'success');
    if (typeof checkAchievements === 'function') checkAchievements(); // trading achievements
  } catch (e) { showToast('Could not reach the trading server.', 'warn'); }
}

/* ---------- Respond-to-trade modal (centered) ---------- */
function renderTradeRespondModal() {
  const t = trades.find(x => x.id === respondingTradeId);
  const content = $('#trade-respond-content');
  if (!t || !content) return;
  const wanted = t.wanting || [];
  const wantedChips = wanted.length ? `<div class="trade-respond-required">They want: ${tradeChipsHtml(wanted, 'wanting')}</div>` : '';
  const chips = tradeChipsHtml(tradeRespondSel, 'respond');
  const canCover = coversNeeded(tradeRespondSel, wanted);
  content.innerHTML = `
    <div class="trade-respond-header">
      <div class="trade-respond-poster">From @${escapeHtml(t.posterName || 'player')}</div>
      <div class="trade-respond-kind">${t.kind === 'want' ? 'Want to Buy' : 'Trade Offer'}</div>
    </div>
    ${wantedChips}
    <div class="trade-sides">
      <div class="trade-side"><div class="trade-side-label">They Offer</div>${(t.offering || []).map(c => `<div class="trade-card-small ${rarityClass(c.rarity)}" style="border-color:${RARITIES[c.rarity] ? RARITIES[c.rarity].color : ''}">${tradeCardImg(c)}${editionBadgesHtmlFor(c.edition)}<div class="trade-card-name">${escapeHtml(c.name)}</div></div>`).join('') || '<span class="trade-empty">none</span>'}</div>
      <div class="trade-arrow"><-></div>
      <div class="trade-side"><div class="trade-side-label">They Want</div>${(t.wanting || []).map(c => `<div class="trade-card-small ${rarityClass(c.rarity)}" style="border-color:${RARITIES[c.rarity] ? RARITIES[c.rarity].color : ''}">${tradeCardImg(c)}${editionBadgesHtmlFor(c.edition)}<div class="trade-card-name">${escapeHtml(c.name)}</div></div>`).join('') || '<span class="trade-empty">none</span>'}</div>
    </div>
    <div class="trade-respond-pick">
      <div class="trade-respond-pick-label">Your cards to offer in return</div>
      <div class="trade-selected">${chips}</div>
      <button class="btn btn-outline" id="trade-respond-choose-btn">+ Choose cards from my collection</button>
    </div>
    <div class="trade-respond-actions">
      <button class="btn btn-outline" id="trade-respond-cancel-btn">Cancel</button>
      <button class="btn" id="trade-respond-propose-btn" ${canCover ? '' : 'disabled'}>Propose Trade</button>
    </div>
  `;
  wireTradeChipRemovers(content);
  const chooseBtn = $('#trade-respond-choose-btn');
  if (chooseBtn) chooseBtn.onclick = () => openTradeCardPicker('respond');
  const cancelBtn = $('#trade-respond-cancel-btn');
  if (cancelBtn) cancelBtn.onclick = closeTradeRespondModal;
  const proposeBtn = $('#trade-respond-propose-btn');
  if (proposeBtn) proposeBtn.onclick = async () => {
    if (!coversNeeded(tradeRespondSel, wanted)) { showToast('You must include the cards they want in your offer.', 'warn'); return; }
    const offering = tradeRespondSel.map(c => ({ name: c.name, rarity: c.rarity, edition: c.edition, type: c.type, img: c.img }));
    try {
      const r = await fetch(`${DISCORD_API_BASE}/api/discord/trades/${encodeURIComponent(respondingTradeId)}/respond`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offering }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(d.error || 'Could not propose trade.', 'warn'); return; }
      closeTradeRespondModal();
      showToast('Trade proposed - waiting for them to confirm.', 'success');
      fetchTrades();
      if (typeof checkAchievements === 'function') checkAchievements(); // trading achievements
    } catch (e) { showToast('Could not reach the trading server.', 'warn'); }
  };
}

async function openTradeRespond(tradeId) {
  const t = trades.find(x => x.id === tradeId);
  if (!t) return;
  // Other players can only respond (accept) if they own the cards the poster wants.
  const ownedKeys = new Set(getOwnedVariants().map(v => v.name + '|' + v.edition));
  const missing = (t.wanting || []).filter(c => !ownedKeys.has(c.name + '|' + (c.edition || '')));
  if (missing.length) {
    showToast('You do not own the cards they want: ' + missing.map(c => `${c.name} (${c.edition || 'Standard'})`).join(', '), 'warn');
    return;
  }
  respondingTradeId = tradeId;
  tradeRespondSel = [];
  renderTradeRespondModal();
  const modal = $('#trade-respond-modal');
  if (modal) modal.style.display = 'flex';
}

function closeTradeRespondModal() {
  const modal = $('#trade-respond-modal');
  if (modal) modal.style.display = 'none';
  respondingTradeId = null;
  tradeRespondSel = [];
}

async function fetchTrades() {
  const list = $('#trades-list');
  if (!list) return;
  try {
    const url = tradesTab === 'mine' ? '/api/discord/trades?mine=1' : tradesTab === 'pending' ? '/api/discord/trades?pending=1' : '/api/discord/trades';
    const r = await discordFetch(`${DISCORD_API_BASE}${url}`, { credentials: 'include' });
    if (!r.ok) throw new Error('bad status');
    trades = (await r.json()).trades || [];
  } catch (e) {
    trades = [];
    list.innerHTML = '<p class="account-note">Could not reach the trading server right now - try again in a bit.</p>';
    return;
  }
  renderTrades();
}

function rarityClass(rarity) { return 'r-' + (rarity || 'common').toLowerCase(); }

function tradeCardImg(card) {
  if (card.img) return `<img class="trade-card-img" src="${escapeHtml(card.img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />`;
  return cardArtHtml(card.rarity || 'Common', card.type || '', card.img || '');
}

function renderTrades() {
  const list = $('#trades-list');
  const title = $('#trades-list-title');
  if (!list) return;
  const me = discordOAuthUser ? discordOAuthUser.id : '';
  const ownedVariants = new Set(getOwnedVariants().map(v => v.name + '|' + v.edition));
  let filtered = trades.slice();
  const search = ($('#trade-search').value || '').toLowerCase();
  const filterHave = $('#trade-filter-have') && $('#trade-filter-have').checked;
  const filterWant = $('#trade-filter-want') && $('#trade-filter-want').checked;
  if (search) filtered = filtered.filter(t => (t.posterName || '').toLowerCase().includes(search) || t.offering.some(c => c.name.toLowerCase().includes(search)) || t.wanting.some(c => c.name.toLowerCase().includes(search)));
  if (filterHave) filtered = filtered.filter(t => t.wanting.some(c => ownedVariants.has(c.name + '|' + c.edition)));
  if (filterWant) filtered = filtered.filter(t => t.offering.some(c => ownedVariants.has(c.name + '|' + c.edition)));
  if (title) title.textContent = tradesTab === 'mine' ? 'My Listings' : (tradesTab === 'pending' ? 'Awaiting My Confirm' : 'Available Listings');
  if (!filtered.length) {
    list.innerHTML = '<p class="account-note">No listings match.</p>';
    return;
  }
  list.innerHTML = filtered.map(t => {
    const isMine = t.posterId === me;
    const isPendingMine = t.status === 'pending' && t.posterId === me;
    const canRespond = t.status === 'open' && t.posterId !== me;
    const daysLeft = Math.max(0, Math.ceil((t.expiresAt - Date.now()) / 86400000));
    const kindLabel = t.kind === 'want' ? 'Want to Buy' : 'Trade Offer';
    const statusChip = t.status === 'open' ? `<span class="trade-status trade-status-open">Open</span>` : t.status === 'pending' ? `<span class="trade-status trade-status-pending">Pending</span>` : t.status === 'expired' ? `<span class="trade-status trade-status-expired">Expired</span>` : `<span class="trade-status trade-status-cancelled">Cancelled</span>`;
    const cardsHtml = side => (t[side] || []).map(c => `<div class="trade-card-small ${rarityClass(c.rarity)}" style="border-color:${RARITIES[c.rarity] ? RARITIES[c.rarity].color : ''}">${tradeCardImg(c)}${editionBadgesHtmlFor(c.edition)}<div class="trade-card-name">${escapeHtml(c.name)}</div></div>`).join('') || '<span class="trade-empty">none</span>';
    let actions = '';
    if (canRespond) actions = `<button class="btn btn-outline trade-respond-btn" data-id="${escapeHtml(t.id)}">Propose Trade</button>`;
    else if (isPendingMine) actions = `<button class="btn btn-outline trade-confirm-btn" data-id="${escapeHtml(t.id)}">Confirm Trade</button> <button class="btn btn-outline trade-decline-btn" data-id="${escapeHtml(t.id)}">Decline</button>`;
    else if (isMine && t.status === 'open') actions = `<button class="btn btn-outline trade-cancel-btn" data-id="${escapeHtml(t.id)}">Cancel Listing</button>`;
    return `<div class="trade-listing ${isMine ? 'trade-mine' : ''} ${isPendingMine ? 'trade-pending-mine' : ''}">
      <div class="trade-header">
        <div class="trade-poster">${escapeHtml(t.posterName || 'player')}</div>
        <div class="trade-kind">${kindLabel}</div>
        ${statusChip}<div class="trade-expires">Expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}</div>
      </div>
      <div class="trade-sides">
        <div class="trade-side"><div class="trade-side-label">Offering</div>${cardsHtml('offering')}</div>
        <div class="trade-arrow"><-></div>
        <div class="trade-side"><div class="trade-side-label">Wanting</div>${cardsHtml('wanting')}</div>
      </div>
      <div class="trade-actions">${actions}</div>
    </div>`;
  }).join('');
  list.querySelectorAll('.trade-respond-btn').forEach(b => b.addEventListener('click', () => openTradeRespond(b.dataset.id)));
  list.querySelectorAll('.trade-confirm-btn').forEach(b => b.addEventListener('click', () => respondTrade(b.dataset.id, 'confirm')));
  list.querySelectorAll('.trade-decline-btn').forEach(b => b.addEventListener('click', () => respondTrade(b.dataset.id, 'decline')));
  list.querySelectorAll('.trade-cancel-btn').forEach(b => b.addEventListener('click', () => respondTrade(b.dataset.id, 'cancel')));
}

async function respondTrade(tradeId, action) {
  try {
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/trades/${encodeURIComponent(tradeId)}/${action}`, { method: 'POST', credentials: 'include' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(d.error || 'Could not ' + action + ' trade.', 'warn'); return; }
    showToast(action === 'cancel' ? 'Listing cancelled.' : (action === 'decline' ? 'Trade declined.' : 'Trade completed!'), 'success');
    fetchTrades();
    if (action === 'confirm') {
      // apply the swap locally: give responderOffer to poster, give poster's offering+wanting to responder
      applyTradeLocally(tradeId);
    }
  } catch (e) { showToast('Could not reach the trading server.', 'warn'); }
}

function applyTradeLocally(tradeId) {
  const t = trades.find(x => x.id === tradeId);
  if (!t) return;
  const me = discordOAuthUser ? discordOAuthUser.id : '';
  const isPoster = t.posterId === me;
  // cards I give = responderOffer (if I'm responder) or offering (if I'm poster)
  const iGive = isPoster ? (t.offering || []) : (t.responderOffer || []);
  const iGet = isPoster ? (t.responderOffer || []) : (t.offering || []);
  // remove iGive from collection (by name+edition set), add iGet
  const giveCounts = {};
  for (const c of iGive) { const k = c.name + '|' + (c.edition || ''); giveCounts[k] = (giveCounts[k] || 0) + 1; }
  const remaining = [];
  for (const c of state.collection) {
    const k = c.name + '|' + editionsKey(c);
    if (giveCounts[k] > 0) { giveCounts[k]--; }
    else remaining.push(c);
  }
  state.collection = remaining;
  for (const c of iGet) state.collection.push({ ...c, pulledAt: Date.now() });
  save();
  renderCollection();
  showToast('Trade completed - cards swapped!', 'success');
}

/* wire trades UI */
function initTradesUI() {
  const back = $('#trades-back-btn');
  if (back) back.addEventListener('click', closeTradesPage);
  document.querySelectorAll('.trades-tab').forEach(b => {
    b.addEventListener('click', () => { tradesTab = b.dataset.tab; syncTradesTabs(); fetchTrades(); });
  });
  const postOpen = $('#trade-post-open-btn');
  if (postOpen) postOpen.addEventListener('click', openTradePostModal);
  const postClose = $('#trade-post-close-btn');
  if (postClose) postClose.addEventListener('click', closeTradePostModal);
  const postSubmit = $('#trade-post-submit-btn');
  if (postSubmit) postSubmit.addEventListener('click', postTrade);
  const kindSel = $('#trade-post-kind');
  if (kindSel) kindSel.addEventListener('change', renderTradePostModal);
  $('#trade-post-add-offering')?.addEventListener('click', () => openTradeCardPicker('offering'));
  $('#trade-post-add-wanting')?.addEventListener('click', () => openTradeCardPicker('wanting'));
  const postModal = $('#trade-post-modal');
  if (postModal) postModal.addEventListener('click', (e) => { if (e.target === postModal) closeTradePostModal(); });
  $('#trade-picker-search')?.addEventListener('input', () => renderTradeCardPicker());
  $('#trade-picker-rarity-filter')?.addEventListener('change', () => renderTradeCardPicker());
  $('#trade-picker-edition-filter')?.addEventListener('change', () => renderTradeCardPicker());
  $('#trade-picker-exit-btn')?.addEventListener('click', closeTradeCardPicker);
  $('#trade-picker-close-btn')?.addEventListener('click', closeTradeCardPicker);
  $('#trade-picker-confirm-btn')?.addEventListener('click', confirmTradeCardPicker);
  const pickerModal = $('#trade-card-picker-modal');
  if (pickerModal) pickerModal.addEventListener('click', (e) => { if (e.target === pickerModal) closeTradeCardPicker(); });
  $('#trade-search')?.addEventListener('input', () => renderTrades());
  $('#trade-filter-have')?.addEventListener('change', () => renderTrades());
  $('#trade-filter-want')?.addEventListener('change', () => renderTrades());
  const respondClose = $('#trade-respond-close-btn');
  if (respondClose) respondClose.addEventListener('click', closeTradeRespondModal);
  const respondModal = $('#trade-respond-modal');
  if (respondModal) respondModal.addEventListener('click', (e) => { if (e.target === respondModal) closeTradeRespondModal(); });
}

/* ---------- Leaderboard (ranked by Account Value, server-stored) ----------
   Opening the leaderboard (or profile) page while Discord-linked sends a
   snapshot of this player's Account Value / total rolls / time played /
   best pull to the backend, which stores it keyed by Discord ID. */
async function submitLeaderboardStats() {
  if (!discordOAuthUser) return false;
  accumulatePlayTime();
  const top = bestPulls()[0];
  const best = top ? {
    name: top.card.name,
    rarity: top.card.rarity,
    edition: editionsKey(top.card),
    type: top.card.type || '',
    img: top.card.img || '',
  } : null;
  try {
    const r = await discordFetch(`${DISCORD_API_BASE}/api/discord/leaderboard/report`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        value: accountValue(),
        rolls: state.totalPacksOpened || 0,
        timeMs: state.playTimeMs || 0,
        best,
        achievements: equippedAchievementIds(),
      }),
    });
    if (r.ok && !state.leaderboardJoined) {
      state.leaderboardJoined = true;
      save();
      if (typeof checkAchievements === 'function') checkAchievements(); // board-join achievement
    }
    return r.ok;
  } catch (e) { return false; }
}

async function renderLeaderboard() {
  const list = $('#leaderboard-list');
  if (!list) return;
  // Make sure the friends list is loaded so rows can be flagged (friend).
  if (typeof loadFriends === 'function' && discordOAuthUser && discordFriends === null) loadFriends();
  let entries = [];
  try {
    const r = await discordFetch(`${DISCORD_API_BASE}/api/discord/leaderboard`, { credentials: 'include' });
    if (!r.ok) throw new Error('bad status');
    entries = ((await r.json()).leaderboard) || [];
  } catch (e) {
    list.innerHTML = '<p class="account-note">Could not reach the Discord server right now - try again in a bit (it wakes up on first request).</p>';
    return;
  }
  if (!entries.length) {
    list.innerHTML = '<p class="account-note">No players ranked yet - link Discord and open this page to claim the first spot!</p>';
    return;
  }
  const myId = discordOAuthUser ? discordOAuthUser.id : '';
  if (myId) {
    const myIndex = entries.findIndex(e => e.id === myId);
    const myRank = myIndex + 1; // 0 when not found
    if (myRank > 0 && (!state.bestLeaderboardRank || myRank < state.bestLeaderboardRank)) {
      state.bestLeaderboardRank = myRank;
      state.leaderboardJoined = true;
      save();
    }
    if (typeof checkAchievements === 'function') checkAchievements(); // board rank achievements (join/top 10/top 3/#1)
  }
  list.innerHTML = entries.map((e, i) => {
    const rank = i + 1;
    const medal = `#${rank}`;
    const isFriend = Array.isArray(discordFriends) && discordFriends.some(f => f.id === e.id);
    const rawAvatar = e.avatar || '';
    const avatarUrl = rawAvatar && !/^https?:\/\//.test(rawAvatar)
      ? `https://cdn.discordapp.com/avatars/${e.id}/${rawAvatar}.png?size=128` : rawAvatar;
    const avatarHtml = avatarUrl
      ? `<img class="leaderboard-avatar" src="${escapeHtml(avatarUrl)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />`
      : '<span class="leaderboard-avatar leaderboard-avatar-fallback">?</span>';
    const bestHtml = e.best ? `
      <div class="collection-card ${rarityClass(e.best.rarity)} leaderboard-best-card" style="border-color:${RARITIES[e.best.rarity] ? RARITIES[e.best.rarity].color : ''}">
        ${cardArtHtml(e.best.rarity, e.best.type, e.best.img)}
        ${editionBadgesHtmlFor(e.best.edition)}
      </div>
      <div class="leaderboard-best-name">${escapeHtml(e.best.name)}</div>
      <div class="leaderboard-best-sub">${escapeHtml(e.best.rarity)}${e.best.edition ? ' | ' + escapeHtml(e.best.edition.split('+').join(' + ')) : ''}</div>`
      : '<div class="leaderboard-best-none">No pulls yet</div>';
    const tagsRaw = achievementTagsHtml(e.achievements);
    const tagsHtml = tagsRaw ? `<div class="leaderboard-tags">${tagsRaw}</div>` : '';
    return `
    <div class="leaderboard-row${e.id === myId ? ' leaderboard-me' : ''}${isFriend ? ' leaderboard-friend' : ''}" data-player-id="${escapeHtml(e.id)}" title="View profile">
      <div class="leaderboard-rank${rank <= 3 ? ' leaderboard-rank-' + rank : ''}">${medal}</div>
      ${avatarHtml}
      <div class="leaderboard-main">
        <div class="leaderboard-name">@${escapeHtml(e.username)}${e.id === myId ? ' <span class="leaderboard-you">(you)</span>' : ''}${isFriend ? ' <span class="leaderboard-you">(friend)</span>' : ''}</div>
        ${tagsHtml}
        <div class="leaderboard-stats">
          <span>Account Value <strong>${Number(e.value || 0).toLocaleString()}</strong></span>
          <span><strong>${Number(e.rolls || 0).toLocaleString()}</strong> rolls</span>
          <span>Time played <strong>${formatPlayTime(e.timeMs || 0)}</strong></span>
        </div>
      </div>
      <div class="leaderboard-best">${bestHtml}</div>
    </div>`;
  }).join('');
}

async function openLeaderboard() {
  showView('leaderboard');
  history.replaceState(null, '', location.pathname + location.search + '#leaderboard');
  window.scrollTo(0, 0);
  const list = $('#leaderboard-list');
  if (list) list.innerHTML = '<p class="account-note">Loading...</p>';
  await refreshDiscordOAuth(state); // know who's signed in (and sync the pod)
  if (discordOAuthUser) await submitLeaderboardStats(); // claim/update my spot first
  await renderLeaderboard();
}

function closeLeaderboard() {
  showView('main');
  history.replaceState(null, '', location.pathname + location.search);
}

/* ---------- Other players' public profiles ----------
   Clicking a leaderboard row or a friend opens this popup: avatar, name,
   equipped achievement tag, and the same stats as your own profile
   (packs opened / time played / Account Value) plus their best pull.
   Data comes from the server leaderboard snapshot for that Discord ID.
   The popup also has an Add Friend button (same mutual add as the friend
   link) when the viewer is signed in and it's not their own profile. */
let currentPlayerProfile = null; // profile currently shown in the popup (friend-button refresh)

function renderPlayerProfile(p) {
  const content = $('#player-profile-content');
  if (!content) return;
  currentPlayerProfile = p;
  const rawAvatar = p.avatar || '';
  const avatarUrl = rawAvatar && !/^https?:\/\//.test(rawAvatar)
    ? `https://cdn.discordapp.com/avatars/${p.id}/${rawAvatar}.png?size=128` : rawAvatar;
  const avatarHtml = avatarUrl
    ? `<img class="player-profile-avatar" src="${escapeHtml(avatarUrl)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />`
    : '<span class="player-profile-avatar player-profile-avatar-fallback">?</span>';
  const tagsRaw = achievementTagsHtml(p.achievements);
  const bestHtml = p.best ? `
      <div class="player-profile-best">
        <div class="collection-card ${rarityClass(p.best.rarity)}" style="border-color:${RARITIES[p.best.rarity] ? RARITIES[p.best.rarity].color : ''}">
          ${cardArtHtml(p.best.rarity, p.best.type, p.best.img)}
          ${editionBadgesHtmlFor(p.best.edition)}
          <div class="card-name">${escapeHtml(p.best.name)}</div>
          <div class="card-type">${escapeHtml(p.best.type || '')} | ${escapeHtml(p.best.rarity)}</div>
        </div>
      </div>`
    : '<p class="player-profile-best-none">No pulls yet</p>';
  const viewer = discordOAuthUser;
  const isSelf = !!(viewer && viewer.id === p.id);
  const isFriend = Array.isArray(discordFriends) && discordFriends.some(f => f.id === p.id);
  let friendActionHtml = '';
  if (!isSelf) {
    if (!viewer) {
      friendActionHtml = `<div class="player-profile-friend-action"><button type="button" class="btn player-profile-add-friend-btn" disabled>Link Discord to Add Friend</button></div>`;
    } else if (isFriend) {
      friendActionHtml = `<div class="player-profile-friend-action"><button type="button" class="btn player-profile-add-friend-btn" disabled>Friends</button></div>`;
    } else {
      friendActionHtml = `<div class="player-profile-friend-action"><button type="button" class="btn player-profile-add-friend-btn" id="player-profile-add-friend-btn">Add Friend</button></div>`;
    }
  }
  content.innerHTML = `
    <div class="player-profile-header">
      ${avatarHtml}
      <div>
        <div class="player-profile-name">@${escapeHtml(p.username || 'player')}</div>
        <div class="player-profile-sub">Discord</div>
        ${tagsRaw ? `<div class="equipped-tags">${tagsRaw}</div>` : ''}
      </div>
    </div>
    ${friendActionHtml}
    <div class="profile-stats">
      <div class="profile-stat"><div class="profile-stat-value">${Number(p.rolls || 0).toLocaleString()}</div><div class="profile-stat-label">Total Packs Opened</div></div>
      <div class="profile-stat"><div class="profile-stat-value">${formatPlayTime(p.timeMs || 0)}</div><div class="profile-stat-label">Time Played</div></div>
      <div class="profile-stat"><div class="profile-stat-value">${Number(p.value || 0).toLocaleString()}</div><div class="profile-stat-label">Account Value</div></div>
    </div>
    <div class="player-profile-best-title">Best Pull</div>
    ${bestHtml}`;

  const addFriendBtn = content.querySelector('#player-profile-add-friend-btn');
  if (addFriendBtn && viewer && !isSelf && !isFriend) {
    addFriendBtn.addEventListener('click', async () => {
      addFriendBtn.disabled = true;
      addFriendBtn.textContent = 'Adding...';
      const data = await addFriendById(p.id, true); // announces via toast; refreshes the friends list + achievements
      if (data && data.friend) {
        renderPlayerProfile(p); // now shows the disabled "Friends" state
      } else {
        addFriendBtn.disabled = false;
        addFriendBtn.textContent = 'Add Friend';
        const err = (data && data.error) || '';
        showToast(err === 'not_signed_in' ? 'Link Discord first to add friends.'
          : err === 'unknown_user' ? 'That player could not be found on the server.'
          : err === 'network' ? 'Could not reach the Discord server right now - try again in a bit.'
          : 'Could not add that friend.', 'warn');
      }
    });
  }
  if (viewer && !isSelf && !Array.isArray(discordFriends)) {
    // Friends list not loaded yet - fetch it, then re-render so the button
    // shows the correct Add Friend / Friends state.
    loadFriends().then(() => {
      const modal = $('#player-profile-modal');
      if (Array.isArray(discordFriends) && currentPlayerProfile === p && modal && modal.style.display !== 'none') {
        renderPlayerProfile(p);
      }
    });
  }
}

async function openPlayerProfile(userId) {
  const modal = $('#player-profile-modal');
  const content = $('#player-profile-content');
  if (!modal || !content || !userId) return;
  modal.style.display = 'flex';
  content.innerHTML = '<p class="account-note">Loading...</p>';
  let profile = null;
  try {
    const r = await discordFetch(`${DISCORD_API_BASE}/api/discord/profile/${encodeURIComponent(userId)}`, { credentials: 'include' });
    if (r.ok) profile = (await r.json()).profile;
  } catch (e) { /* fall through to the error message below */ }
  if (!profile) {
    content.innerHTML = '<p class="account-note">Could not load that profile right now - the Discord server may be waking up, try again in a bit.</p>';
    return;
  }
  renderPlayerProfile(profile);
}

function closePlayerProfile() {
  const modal = $('#player-profile-modal');
  if (modal) modal.style.display = 'none';
}

function openAccountManager() {
  // Discord/Friends now lives below the profile info on the profile page.
  renderAccountManager();
  showView('profile');
  const panel = document.querySelector('.profile-discord');
  if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  refreshDiscordOAuth(state); // pick up a completed Discord sign-in, if any
}

function closeAccountManager() {
  showView('main');
}

function openCollection() {
  renderCollection(activeFilter);
  showView('collection');
  refreshDiscordOAuth(state); // keep the Discord pod/status in sync, like openAccountManager
  history.replaceState(null, '', location.pathname + location.search + '#collection');
}

function closeCollection() {
  showView('main');
  history.replaceState(null, '', location.pathname + location.search);
}

/* ---------- Admin dashboard (SERVER-side admin key gate) ----------
   The key lives only in the backend's ADMIN_KEYS env var. Unlocking posts
   the key to /api/discord/admin/verify; on a match the server sets a signed
   httpOnly `admin` cookie (30 days). Nothing admin-related is stored in
   this browser anymore - the old local password/hash is gone. */
let serverAdmin = false;

async function checkServerAdmin() {
  try {
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/admin/me`, { credentials: 'include' });
    if (!r.ok) { serverAdmin = false; return false; }
    const d = await r.json();
    serverAdmin = !!d.admin;
    return serverAdmin;
  } catch (e) { serverAdmin = false; return false; }
}

function showAdminDash() {
  $('#admin-pw-section').style.display = 'none';
  $('#admin-dash-section').style.display = '';
  renderAdminList();
  renderAdminPackList();
  resetPackForm();
  renderAdminGrantCardPicker();
}

async function openAdmin() {
  const pwSection = $('#admin-pw-section');
  const dashSection = $('#admin-dash-section');
  if (!pwSection || !dashSection) return;
  showView('admin');
  const hint = $('#admin-pw-hint');
  if (hint && !serverAdmin) hint.textContent = 'Checking with the server...';
  // The server decides: a valid admin cookie from an earlier unlock passes.
  if (await checkServerAdmin()) { showAdminDash(); return; }
  pwSection.style.display = '';
  dashSection.style.display = 'none';
  if (hint) hint.textContent = 'Enter a server admin key (configured via ADMIN_KEYS on the backend - see DISCORD_SETUP.md).';
}
function closeAdmin() {
  showView('main');
}
async function lockAdmin() {
  serverAdmin = false;
  try { await fetch(`${DISCORD_API_BASE}/api/discord/admin/logout`, { method: 'POST', credentials: 'include' }); } catch (e) { /* cookie expires anyway */ }
  closeAdmin();
  showToast('Admin locked', 'info');
}

async function adminAuthSubmit() {
  const key = $('#admin-pw-input').value;
  if (!key) { showToast('Enter an admin key', 'warn'); return; }
  try {
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/admin/verify`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.ok) {
      serverAdmin = true;
      $('#admin-pw-input').value = '';
      showToast('Welcome, Admin', 'success');
      showAdminDash();
      return;
    }
    if (r.status === 503) showToast('Server has no ADMIN_KEYS set - add your key on the backend (Render env / .env), then retry.', 'warn');
    else if (r.status === 401) showToast('Incorrect admin key', 'warn');
    else showToast(`Could not verify with the server (error ${r.status})`, 'warn');
  } catch (e) {
    showToast('Discord server not reachable - admin unlock is verified server-side. Deploy/start the backend first.', 'warn');
  }
}

function adminCardRowHtml(card) {
  const thumb = card.img
    ? `<img class="admin-thumb" src="${escapeHtml(card.img)}" alt="" referrerpolicy="no-referrer" onerror="this.style.display='none'" />`
    : `<span class="admin-thumb-icon">${TYPE_ICONS[card.type] || TYPE_ICONS.Item}</span>`;
  return `
    <div class="admin-row" data-card-id="${escapeHtml(card.id || '')}">
      ${thumb}
      <div class="admin-row-info">
        <div class="admin-row-name">${escapeHtml(card.name)}</div>
        <div class="admin-row-meta">${card.type} | ${card.rarity}${card.img ? ' | image' : ''}</div>
      </div>
      <div class="signed-stock-controls" title="Server-side Signed edition stock for this card (0 = no Signed copies can be pulled)">
        <label>Signed stock: <span class="signed-stock-val" data-signed-val="${escapeHtml(card.id || '')}">...</span></label>
        <input type="number" min="0" step="1" class="signed-stock-input" data-signed-input="${escapeHtml(card.id || '')}" placeholder="0" aria-label="New Signed stock for ${escapeHtml(card.name)}" />
        <button type="button" class="btn btn-outline admin-signed-set-btn" data-signed-set="${escapeHtml(card.id || '')}">Set</button>
      </div>
      <button class="btn btn-danger admin-del-btn" data-card-id="${escapeHtml(card.id || '')}">Delete</button>
    </div>`;
}

/* ---------- Admin: grant gems / cards to the active account ---------- */
function adminGrantAccountName() {
  const acct = activeAccount();
  return (acct && acct.name) || 'current account';
}

// Fill the "add card to collection" picker with every card in the pool
// (rarest first). Called whenever the dashboard opens and after pool changes.
function renderAdminGrantCardPicker() {
  const sel = $('#admin-grant-card-select');
  if (!sel) return;
  const prev = sel.value;
  const sorted = [...activePool()].sort((a, b) =>
    ((RARITY_RANK[a.rarity] ?? 99) - (RARITY_RANK[b.rarity] ?? 99))
    || a.name.localeCompare(b.name));
  sel.innerHTML = sorted.length
    ? sorted.map(c => `<option value="${escapeHtml(c.id || '')}">[${c.rarity}] ${escapeHtml(c.name)} (${c.type})</option>`).join('')
    : '<option value="">(card pool is empty)</option>';
  if (prev && sorted.some(c => c.id === prev)) sel.value = prev;
  const nameEl = $('#admin-active-account-name');
  if (nameEl) nameEl.textContent = adminGrantAccountName();
}

function grantGemsToActiveAccount() {
  const input = $('#admin-grant-gems-input');
  const amount = parseInt(input ? input.value : '', 10);
  if (isNaN(amount) || amount <= 0) { showToast('Enter a {gem} amount greater than 0', 'warn'); return; }
  state.gems += amount; // admin grant: may exceed the regen cap, like selling/daily bonuses
  save(); // persists to the active account + re-renders the header
  if (input) input.value = '';
  renderAdminGrantCardPicker();
  showToast(`Added ${amount} {gem} to "${adminGrantAccountName()}" (now ${state.gems})`, 'success');
}

function grantCardToActiveAccount() {
  const sel = $('#admin-grant-card-select');
  const id = sel ? sel.value : '';
  const card = activePool().find(c => c.id === id);
  if (!card) { showToast('Pick a card from the pool first', 'warn'); return; }
  const editionSel = $('#admin-grant-edition-select');
  const edition = editionSel && editionSel.value ? editionSel.value : null;
  if (edition && !EDITIONS[edition]) { showToast('Unknown edition', 'warn'); return; }
  const copiesInput = $('#admin-grant-copies-input');
  let copies = parseInt(copiesInput ? copiesInput.value : '1', 10);
  if (isNaN(copies) || copies < 1) copies = 1;
  copies = Math.min(999, copies);
  const ts = Date.now();
  for (let i = 0; i < copies; i++) {
    state.collection.push({ ...card, editions: edition ? [edition] : [], edition: edition || '', pulledAt: ts });
  }
  save();
  renderCollection(activeFilter);
  renderAdminGrantCardPicker();
  showToast(`Added ${copies}x "${card.name}"${edition ? ' (' + edition + ')' : ''} to "${adminGrantAccountName()}"`, 'success');
}

function renderAdminList() {
  const list = $('#admin-card-list');
  if (!list) return;
  const counts = poolCountByRarity();
  const summary = $('#admin-pool-summary');
  if (summary) {
    summary.textContent = `Pool: ${TOTAL_UNIQUE_CARDS} cards - ` + Object.keys(RARITIES).map(r => `${r}: ${counts[r] || 0}`).join(' | ');
  }
  const filterR = ($('#admin-list-filter') || {}).value || 'all';
  const pool = activePool().filter(c => filterR === 'all' || c.rarity === filterR);
  list.innerHTML = pool.length ? pool.map(adminCardRowHtml).join('') : '<p class="account-note">No cards in this rarity.</p>';
  list.querySelectorAll('.admin-del-btn').forEach(btn => {
    btn.addEventListener('click', () => deleteCardById(btn.dataset.cardId));
  });
  list.querySelectorAll('[data-signed-set]').forEach(btn => {
    btn.addEventListener('click', () => adminSetSignedStock(btn));
  });
  list.querySelectorAll('.signed-stock-input').forEach(inp => {
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        const row = inp.closest('.admin-row');
        const b = row && row.querySelector('[data-signed-set]');
        if (b) adminSetSignedStock(b);
      }
    });
  });
  loadSignedStockValues(pool.map(c => c.id).filter(Boolean));
}

/* ---------- Admin: server-side Signed stock per card ---------- */
let signedStockCache = {};

async function loadSignedStockValues(ids) {
  if (!ids.length) return;
  try {
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/signed/stock?ids=${encodeURIComponent(ids.join(','))}`, { credentials: 'include' });
    if (!r.ok) return;
    const d = await r.json();
    signedStockCache = { ...(d.stock || {}) };
    document.querySelectorAll('[data-signed-val]').forEach(el => {
      const v = signedStockCache[el.dataset.signedVal];
      if (v !== undefined) el.textContent = String(v);
    });
  } catch (e) { /* server unreachable: stock labels stay "..." */ }
}

// Takes the clicked Set button and works within its row - no attribute
// selector lookups by card ID (IDs contain ':' and spaces). Shows progress
// on the button and times out so a sleeping free-tier server can't hang it.
async function adminSetSignedStock(btn) {
  const cardId = btn.dataset.signedSet;
  const row = btn.closest('.admin-row');
  const input = row ? row.querySelector('.signed-stock-input') : null;
  const span = row ? row.querySelector('.signed-stock-val') : null;
  const count = parseInt(input ? input.value : '', 10);
  if (!Number.isInteger(count) || count < 0) {
    showToast('Enter a whole number of Signed copies (0 or more).', 'warn');
    if (input) input.focus();
    return;
  }
  const card = cardPool.find(c => c.id === cardId);
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Setting...';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const r = await fetch(`${DISCORD_API_BASE}/api/discord/signed/admin-set`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardId, count }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 401) showToast('Unlock Admin with a server key (or sign in with Discord) first, then set Signed stock.', 'warn');
      else if (r.status === 403 && d.error === 'admin_not_configured') showToast('Server has no admin configured - set ADMIN_KEYS (or ADMIN_DISCORD_IDS) on the Render backend. See DISCORD_SETUP.md.', 'warn');
      else if (r.status === 403) showToast('Not authorized to set Signed stock - unlock Admin with the server admin key first.', 'warn');
      else if (r.status === 404) showToast('The server does not have the Signed-stock endpoint yet - redeploy the latest discord-server.js on Render (uu-gacha-backend repo).', 'warn');
      else showToast(`Could not set Signed stock (server error ${r.status}).`, 'warn');
      return;
    }
    signedStockCache[cardId] = d.remaining;
    if (span) span.textContent = String(d.remaining);
    renderSignedMenu(); // reflect the new stock in the main-menu showcase too
    showToast(`Signed stock for "${card ? card.name : cardId}" set to ${d.remaining}.`, 'success');
  } catch (e) {
    clearTimeout(timer);
    showToast(ctrl.signal.aborted
      ? 'The server is waking up (free tier sleeps when idle) - wait a few seconds and click Set again.'
      : 'Discord server not reachable - Signed stock is managed server-side; check that Render is up.', 'warn');
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

function deleteCardById(id) {
  if (!id) return;
  const card = cardPool.find(c => c.id === id);
  if (!card) return;
  if (!confirm(`Delete "${card.name}" (${card.rarity}) from the pool?`)) return;
  cardPool = cardPool.filter(c => c.id !== id);
  renderAdminGrantCardPicker();
  // Remember built-in deletions so loadPool()'s merge doesn't bring them back
  try {
    const removed = new Set(JSON.parse(localStorage.getItem(POOL_REMOVED_KEY) || '[]'));
    removed.add(id);
    localStorage.setItem(POOL_REMOVED_KEY, JSON.stringify(Array.from(removed)));
  } catch (e) { /* storage unavailable */ }
  persistPool();
  renderAdminList();
  renderCollection(activeFilter);
  showToast(`Deleted "${card.name}"`, 'success');
}

/* ---------- Admin: pack management ---------- */
let adminEditingPackId = null;

function adminPackCheckboxHtml(card, checked) {
  return `<label class="pack-pick"><input type="checkbox" class="admin-pack-card-check" value="${escapeHtml(card.id || '')}"${checked ? ' checked' : ''} /> ${escapeHtml(card.name)} <span class="pack-pick-rarity">${card.rarity}</span></label>`;
}

function renderAdminPackCardPicker(selectedIds) {
  const box = $('#admin-pack-cards-box');
  if (!box) return;
  const sel = new Set(selectedIds || []);
  const pool = activePool();
  // Unchecked = pack uses the whole pool; show all cards (unchecked first-run state)
  box.innerHTML = pool.length
    ? pool.map(c => adminPackCheckboxHtml(c, sel.has(c.id))).join('')
    : '<p class="account-note">No cards in the pool yet.</p>';
  const countEl = $('#admin-pack-cards-count');
  if (countEl) countEl.textContent = sel.size ? `${sel.size} selected` : 'All cards (none selected)';
}

function adminPackRowHtml(pack) {
  const poolLabel = pack.pool ? `${pack.pool.length} cards` : 'all cards';
  const dailyTag = pack.isDaily ? ' | Daily' : '';
  const cost = pack.isDaily ? 'FREE' : `${pack.cost} gems`;
  return `
    <div class="admin-row" data-pack-id="${escapeHtml(pack.id)}">
      <div class="admin-row-info">
        <div class="admin-row-name">${escapeHtml(pack.name)}</div>
        <div class="admin-row-meta">${cost} | ${pack.size || PACK_SIZE} cards/pack | ${poolLabel}${dailyTag}</div>
      </div>
      <button class="btn btn-outline admin-pack-edit-btn" data-pack-id="${escapeHtml(pack.id)}">Edit</button>
      <button class="btn btn-danger admin-pack-del-btn" data-pack-id="${escapeHtml(pack.id)}">Delete</button>
    </div>`;
}

function renderAdminPackList() {
  const list = $('#admin-pack-list');
  if (!list) return;
  list.innerHTML = packs.length ? packs.map(adminPackRowHtml).join('') : '<p class="account-note">No packs.</p>';
  list.querySelectorAll('.admin-pack-edit-btn').forEach(b => b.addEventListener('click', () => startEditPack(b.dataset.packId)));
  list.querySelectorAll('.admin-pack-del-btn').forEach(b => b.addEventListener('click', () => deletePackById(b.dataset.packId)));
}

// Admin pack form: per-rarity % inputs (blank = global odds, 0 = never).
const ADMIN_PACK_RATE_IDS = { Common: 'admin-pack-rate-common', Uncommon: 'admin-pack-rate-uncommon', Rare: 'admin-pack-rate-rare', Epic: 'admin-pack-rate-epic', Legendary: 'admin-pack-rate-legendary', Mythic: 'admin-pack-rate-mythic' };

function setAdminPackRateInputs(pack) {
  const hasRates = !!(pack && pack.rarityRates);
  const weights = packRarityWeights(pack);
  for (const name of Object.keys(ADMIN_PACK_RATE_IDS)) {
    const el = document.getElementById(ADMIN_PACK_RATE_IDS[name]);
    if (el) el.value = hasRates ? weights[name] : '';
  }
}

// Returns null (use global odds), a rates map, or undefined if invalid (total <= 0).
function readAdminPackRates() {
  const rates = {};
  let anyFilled = false;
  let total = 0;
  for (const name of Object.keys(ADMIN_PACK_RATE_IDS)) {
    const el = document.getElementById(ADMIN_PACK_RATE_IDS[name]);
    const raw = el ? String(el.value).trim() : '';
    if (raw === '') { rates[name] = 0; continue; }
    anyFilled = true;
    const v = parseFloat(raw);
    rates[name] = isNaN(v) || v < 0 ? 0 : v;
    total += rates[name];
  }
  if (!anyFilled) return null;
  if (total <= 0) { showToast('Rarity % must add up to more than 0 (or leave all blank for global odds)', 'warn'); return undefined; }
  return rates;
}

function resetPackForm() {
  adminEditingPackId = null;
  $('#admin-pack-name').value = '';
  $('#admin-pack-cost').value = 100;
  $('#admin-pack-size').value = 5;
  $('#admin-pack-desc').value = '';
  $('#admin-pack-img').value = '';
  setAdminPackRateInputs(null);
  const title = $('#admin-pack-form-title');
  if (title) title.textContent = 'Add a pack';
  renderAdminPackCardPicker([]);
}

function startEditPack(id) {
  const pack = packs.find(p => p.id === id);
  if (!pack) return;
  adminEditingPackId = id;
  $('#admin-pack-name').value = pack.name || '';
  $('#admin-pack-cost').value = pack.cost;
  $('#admin-pack-size').value = pack.size || PACK_SIZE;
  $('#admin-pack-desc').value = pack.desc || '';
  $('#admin-pack-img').value = pack.img || '';
  setAdminPackRateInputs(pack);
  const title = $('#admin-pack-form-title');
  if (title) title.textContent = 'Edit pack: ' + pack.name;
  renderAdminPackCardPicker(Array.isArray(pack.pool) ? pack.pool : []);
  // Scroll the form into view within the dialog
  const form = $('#admin-pack-form-title');
  if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function savePackFromDashboard() {
  const name = ($('#admin-pack-name').value || '').trim();
  if (!name) { showToast('Please enter a pack name', 'warn'); return; }
  const cost = Math.max(0, parseInt($('#admin-pack-cost').value, 10) || 0);
  const size = Math.min(20, Math.max(1, parseInt($('#admin-pack-size').value, 10) || PACK_SIZE));
  const desc = ($('#admin-pack-desc').value || '').trim();
  const img = ($('#admin-pack-img').value || '').trim();
  const checked = Array.from(document.querySelectorAll('.admin-pack-card-check:checked')).map(i => i.value).filter(Boolean);
  const pool = checked.length ? checked : null;
  const rarityRates = readAdminPackRates();
  if (rarityRates === undefined) return; // invalid % (warned already)
  if (adminEditingPackId) {
    const pack = packs.find(p => p.id === adminEditingPackId);
    if (!pack) return;
    pack.name = name; pack.cost = cost; pack.size = size; pack.desc = desc; pack.pool = pool;
    if (img) pack.img = img; else delete pack.img;
    if (rarityRates) pack.rarityRates = rarityRates; else delete pack.rarityRates;
    persistPacks();
    showToast(`Pack "${name}" updated`, 'success');
  } else {
    const pack = {
      id: 'pack_' + Math.random().toString(36).slice(2, 10),
      name, cost, size, ...(img ? { img } : {}), pool, desc: desc || `Contains ${size} random cards.`,
    };
    if (rarityRates) pack.rarityRates = rarityRates;
    packs.push(pack);
    persistPacks();
    showToast(`Pack "${name}" created`, 'success');
  }
  clampPackIndex();
  resetPackForm();
  renderAdminPackList();
  renderAdminList();
  renderHeader();
}

function deletePackById(id) {
  const pack = packs.find(p => p.id === id);
  if (!pack) return;
  if (pack.isDaily) { showToast('The Daily Pack cannot be deleted', 'warn'); return; }
  if (packs.length <= 1) { showToast('You need at least one pack', 'warn'); return; }
  if (!confirm(`Delete pack "${pack.name}"? This cannot be undone.`)) return;
  packs = packs.filter(p => p.id !== id);
  if (adminEditingPackId === id) resetPackForm();
  clampPackIndex();
  persistPacks();
  renderAdminPackList();
  renderHeader();
  showToast(`Deleted pack "${pack.name}"`, 'success');
}

function addCardFromDashboard() {
  const name = ($('#admin-card-name').value || '').trim();
  const rarity = ($('#admin-card-rarity').value || 'Common');
  const type = ($('#admin-card-type').value || 'Character').trim() || 'Character';
  const flavor = ($('#admin-card-flavor').value || '').trim();
  const img = ($('#admin-card-img').value || '').trim() || pendingAdminImage || '';
  if (!name) { showToast('Please enter a card name', 'warn'); return; }
  if (activePool().some(c => c.name.toLowerCase() === name.toLowerCase())) {
    showToast('A card with that name already exists', 'warn'); return;
  }
  const card = {
    id: 'custom:' + Math.random().toString(36).slice(2, 10),
    name, rarity, type, flavor: flavor || 'A mysterious new card.', ...(img ? { img } : {}),
  };
  cardPool.push(card);
  persistPool();
  $('#admin-card-name').value = '';
  $('#admin-card-flavor').value = '';
  $('#admin-card-img').value = '';
  pendingAdminImage = '';
  const prev = $('#admin-img-preview');
  if (prev) { prev.innerHTML = ''; prev.style.display = 'none'; }
  renderAdminList();
  renderAdminGrantCardPicker();
  renderCollection(activeFilter);
  showToast(`Added "${name}" (${rarity})`, 'success');
}

let pendingAdminImage = '';
function handleAdminImageFile(file) {
  if (!file) return;
  if (!/^image\//.test(file.type)) { showToast('Please choose an image file', 'warn'); return; }
  if (file.size > 1024 * 1024) { showToast('Image too large - please use under 1 MB', 'warn'); return; }
  const reader = new FileReader();
  reader.onload = () => {
    pendingAdminImage = String(reader.result || '');
    const prev = $('#admin-img-preview');
    if (prev) {
      prev.innerHTML = `<img src="${pendingAdminImage}" alt="preview" />`;
      prev.style.display = '';
    }
    showToast('Image ready - it will be used when you add the card', 'success');
  };
  reader.readAsDataURL(file);
}

function regenerateGems() {
  const now = Date.now();
  const elapsed = now - state.lastTick;
  if (elapsed >= REGEN_INTERVAL_MS) {
    const earned = Math.floor(elapsed / REGEN_INTERVAL_MS);
    const gained = Math.min(earned, Math.max(0, GEM_CAP - state.gems));
    if (gained > 0) {
      state.gems += gained;
      // At 1 gem / 10s the tick fires often while playing; only announce
      // bigger catch-ups (e.g. returning after time away).
      if (gained >= 10) showToast(`+${gained} {gem} regenerated while away`, 'info');
    }
    // Keep the sub-interval remainder so partial progress isn't lost
    state.lastTick = now - (elapsed % REGEN_INTERVAL_MS);
    save();
  }
}

function updateRegenTimer() {
  const el = $('#regen-timer');
  if (!el) return;
  if (state.gems >= GEM_CAP) {
    el.innerHTML = `MAX ${GEM_ICON}`;
    return;
  }
  const remaining = REGEN_INTERVAL_MS - (Date.now() - state.lastTick);
  const secs = Math.max(0, Math.ceil(remaining / 1000));
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  el.innerHTML = `Next ${GEM_ICON} in ${m}:${s.toString().padStart(2, '0')}`;
}

/* ---------- Save codes (offline-friendly data saving) ---------- */
function encodeSave() {
  return btoa(encodeURIComponent(JSON.stringify(state)));
}

function decodeSave(code) {
  return JSON.parse(decodeURIComponent(atob(code.trim())));
}

function exportSave() {
  const code = encodeSave();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(code).then(
      () => showToast('Save code copied to clipboard!', 'success'),
      () => prompt('Copy your save code:', code)
    );
  } else {
    prompt('Copy your save code:', code);
  }
}

function importSave() {
  const code = prompt('Paste your save code:');
  if (!code) return;
  try {
    const data = decodeSave(code);
    if (typeof data.gems !== 'number' || !Array.isArray(data.collection)) {
      throw new Error('Invalid save');
    }
    Object.assign(state, data);
    bulkQty = Math.max(BULK_MIN, Math.min(BULK_MAX, state.bulkQty || BULK_DEFAULT));
    save();
    renderCollection();
    updateBulkLabel();
    updateRegenTimer();
    showToast('Save imported successfully!', 'success');
  } catch (e) {
    showToast('Invalid save code!', 'warn');
  }
}

/* ---------- Game flow ---------- */
function drawCardsForPack(pack) {
  const poolCards = resolvePackPool(pack);
  const size = Math.max(1, parseInt(pack && pack.size, 10) || PACK_SIZE);
  const weights = packRarityWeights(pack); // Boosted packs roll with their own odds
  // Restrict rolls to rarities actually present in this pack's card pool, so
  // a missing rarity re-rolls proportionally among the present ones instead
  // of falling back to a uniform pick over every card in the pool.
  const present = new Set(poolCards.map(c => c.rarity));
  const effWeights = {};
  for (const [name, w] of Object.entries(weights)) {
    if (w > 0 && present.has(name)) effWeights[name] = w;
  }
  const drawn = [];
  for (let i = 0; i < size; i++) {
    let rarity;
    if (i === size - 1) {
      // Last card is always Rare or better (when the pack has any)
      rarity = guaranteedRarePlus(effWeights);
    } else {
      rarity = weightedPick(effWeights);
    }
    drawn.push(pickFromPool(poolCards, rarity));
  }
  return drawn;
}

/* ---------- Interrupted-open recovery ----------
   Drawn cards are saved to localStorage the moment they're dealt. If the
   player refreshes (or the tab closes) while on the reveal page, the saved
   cards are auto-collected on the next load instead of being lost. The save
   is cleared as soon as the cards are collected or sold. */
const PENDING_DRAWN_KEY = 'gacha_pending_drawn_v1';

function savePendingDrawnCards(cards) {
  try { localStorage.setItem(PENDING_DRAWN_KEY, JSON.stringify(cards)); } catch (e) { /* storage full/unavailable: recovery just won't apply */ }
}

function clearPendingDrawnCards() {
  try { localStorage.removeItem(PENDING_DRAWN_KEY); } catch (e) { /* nothing to clear */ }
}

function loadPendingDrawnCards() {
  try {
    const raw = localStorage.getItem(PENDING_DRAWN_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter(c => c && typeof c.name === 'string' && typeof c.rarity === 'string') : [];
  } catch (e) { return []; }
}

function recoverPendingDrawnCards() {
  const saved = loadPendingDrawnCards();
  if (!saved.length) return;
  const added = addDrawnToCollection(saved); // also clears the saved pending cards
  if (added) showToast(`Refreshed mid-open - automatically collected ${added} card${added === 1 ? '' : 's'} into your collection!`, 'success');
}

async function openPacks(packCount, free = false) {
  lastPackCount = packCount;
  const pack = packs[state.currentPackIndex];
  // The Daily Pack is free (once per day), regardless of the passed flag
  const isDailyOpen = !!pack.isDaily;
  if (isDailyOpen) {
    if (!dailyPackAvailable()) {
      showToast('You already claimed this!', 'warn');
      return;
    }
    free = true;
    packCount = 1;
  }
  // Hard cap on bulk opens: never more than BULK_MAX packs at once.
  if (packCount > BULK_MAX) packCount = BULK_MAX;
  lastOpenFree = free;
  const cost = free ? 0 : packCount * pack.cost;
  if (state.gems < cost) {
    showToast('Not enough {gem}!', 'warn');
    return;
  }
  if (!free && packDisabled()) return;

  if (isDailyOpen) {
    state.lastDailyPack = todayKey();
  }
  if (!free) {
    state.gems -= cost;
  }
  state.totalPacksOpened = (state.totalPacksOpened || 0) + packCount;
  if (!state.packsOpenedById || typeof state.packsOpenedById !== 'object') state.packsOpenedById = {};
  state.packsOpenedById[pack.id] = (state.packsOpenedById[pack.id] || 0) + packCount;
  save();
  updatePackDisplay();

  // Draw cards: one pack set per requested pack
  const drawn = [];
  for (let p = 0; p < packCount; p++) {
    drawn.push(...drawCardsForPack(pack));
  }
  if (packCount > 1) {
    // Bulk/multi-pack opens: show all cards sorted rarest first
    drawn.sort((a, b) => (RARITY_RANK[a.rarity] ?? 99) - (RARITY_RANK[b.rarity] ?? 99));
  }

  // Save the drawn cards right away so a refresh mid-open can recover them
  // (saved again after Signed claims below, in case any editions changed).
  savePendingDrawnCards(drawn);

  // Hide the previous reveal's buttons right away: while Signed claims below
  // are in flight, the old page must not be clickable (no double-opens and
  // no accidentally collecting the previous cards).
  $('#collect-btn').style.display = 'none';
  $('#sell-all-btn').style.display = 'none';
  $('#reopen-btn').style.display = 'none';
  $('#flip-all-btn').style.display = 'none';

  // Signed rolls must claim a copy from the server-side stock; when a card's
  // stock is out, that card becomes Golden instead (see claimSignedCopy).
  // This happens silently - the player is not notified.
  const signedDraws = drawn.filter(c => editionsOf(c).includes('Signed'));
  if (signedDraws.length) {
    const results = await Promise.all(signedDraws.map(c => claimSignedCopy(c.id)));
    signedDraws.forEach((c, i) => {
      if (!results[i]) {
        const list = editionsOf(c).filter(e => e !== 'Signed');
        if (!list.includes('Golden')) list.push('Golden');
        c.editions = list;
      }
    });
  }

  // Go to the pack-opening page (its own view, like Accounts/Admin)
  showView('reveal');
  finishPackIntro(); // cancel any intro still running from the previous open
  $('#card-grid').innerHTML = '';
  $('#collect-btn').style.display = 'none';
  $('#sell-all-btn').style.display = 'none';
  $('#reopen-btn').style.display = 'none';
  $('#flip-all-btn').style.display = 'none';

  // Render all cards face-down (hidden for now - the pack intro flies them
  // out into their slots); player clicks each to reveal
  pendingCards = drawn;
  savePendingDrawnCards(drawn); // refresh recovery (post Signed-claim editions)
  totalCards = drawn.length;
  revealedCount = 0;
  $('#reveal-title').textContent = `Click each card to reveal (0/${totalCards})`;

  const grid = $('#card-grid');
  const cardEls = [];
  drawn.forEach((card) => {
    const el = makeFlipCard(card);
    el.classList.add('reveal-card');
    el.style.visibility = 'hidden';
    el.addEventListener('click', () => revealCard(el, card));
    grid.appendChild(el);
    cardEls.push(el);
  });

  // Pack intro: pack pops in center-screen, then cards burst out and assemble
  playPackIntro(pack, cardEls, packCount > 1);
}

/* ---------- Pack-open intro animation ----------
   Single pack: pack pops in -> wobbles -> bursts away while the cards fly
   up from behind it into their grid slots. Bulk: pack pops in, vanishes,
   and the cards cascade-assemble from the center. Clicking skips it. */
let packIntroTimer = null;
let packIntroSkip = null;

function finishPackIntro() {
  if (packIntroTimer) { clearTimeout(packIntroTimer); packIntroTimer = null; }
  if (packIntroSkip) { const skip = packIntroSkip; packIntroSkip = null; skip(); }
}

function playPackIntro(pack, cardEls, isBulk) {
  const intro = $('#pack-intro');
  const art = $('#pack-intro-art');
  const showCardsPlain = () => {
    cardEls.forEach(el => { el.style.visibility = ''; });
    $('#flip-all-btn').style.display = 'inline-block';
    $('#flip-all-btn').onclick = flipAllCards;
  };
  if (!intro || !art || !cardEls.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    showCardsPlain();
    return;
  }
  art.innerHTML = packArtHtml(pack);
  art.className = '';
  intro.style.display = 'flex';

  const startBurst = () => {
    // Flip All becomes usable once the cards start flying
    $('#flip-all-btn').style.display = 'inline-block';
    $('#flip-all-btn').onclick = flipAllCards;

    // Cards fly from the pack's center spot out into their grid slots.
    // rects are measured while the cards are in the DOM but still hidden,
    // so each card's final slot position is known.
    const ic = art.getBoundingClientRect();
    const cx = ic.left + ic.width / 2, cy = ic.top + ic.height / 2;
    const baseDelay = cardEls.length > 40 ? 16 : (isBulk ? 90 : 55);
    cardEls.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const dx = cx - (r.left + r.width / 2);
      const dy = cy - (r.top + r.height / 2);
      el.style.visibility = '';
      el.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(0.35) rotate(${(i % 2 ? -1 : 1) * 7}deg)`, opacity: 0 },
        { transform: `translate(${dx * 0.18}px, ${dy * 0.18 - 26}px) scale(1.04) rotate(0deg)`, opacity: 1, offset: 0.72 },
        { transform: 'translate(0px, 0px) scale(1) rotate(0deg)', opacity: 1 },
      ], { duration: isBulk ? 420 : 520, delay: Math.min(i * baseDelay, 1400), easing: 'cubic-bezier(.22,.9,.32,1)', fill: 'backwards' });
    });

    art.classList.remove('intro-pop', 'intro-wobble');
    art.classList.add(isBulk ? 'intro-vanish' : 'intro-burst');
    packIntroTimer = setTimeout(() => {
      intro.style.display = 'none';
      art.innerHTML = '';
      art.className = '';
      packIntroTimer = null;
      packIntroSkip = null;
    }, isBulk ? 300 : 330);
  };

  let skipped = false;
  const skip = () => {
    if (skipped) return;
    skipped = true;
    if (packIntroTimer) { clearTimeout(packIntroTimer); packIntroTimer = null; }
    packIntroSkip = null;
    intro.onclick = null;
    intro.style.display = 'none';
    art.innerHTML = '';
    art.className = '';
    cardEls.forEach(el => {
      if (el.getAnimations) el.getAnimations().forEach(a => a.cancel());
      el.style.visibility = '';
    });
    $('#flip-all-btn').style.display = 'inline-block';
    $('#flip-all-btn').onclick = flipAllCards;
  };
  packIntroSkip = skip;
  intro.onclick = skip;

  void art.offsetWidth; // restart the CSS animation cleanly
  art.classList.add('intro-pop');
  if (isBulk) {
    packIntroTimer = setTimeout(startBurst, 450);
  } else {
    packIntroTimer = setTimeout(() => {
      art.classList.remove('intro-pop');
      void art.offsetWidth;
      art.classList.add('intro-wobble');
      packIntroTimer = setTimeout(startBurst, 520);
    }, 480);
  }
}

let pendingCards = [];
let totalCards = 0;
let revealedCount = 0;
let activeFilter = 'all';
let activeEditionFilter = 'all'; // 'all' | 'standard' | edition name (Foil/Holo/FullArt/Golden/Signed)
let activeOwnFilter = 'all'; // 'all' | 'owned' | 'missing' | 'favourited'
let collectionSearch = ''; // My Collection search box text
let lastPackCount = 1;
let lastOpenFree = false;

function updateReopenBtnLabel() {
  const pack = packs[state.currentPackIndex];
  const btn = $('#reopen-btn');
  if (!pack || !btn) return;
  const count = Math.max(1, lastPackCount || 1);
  const total = count * (pack.cost || 0);
  btn.innerHTML = count > 1
    ? `Open Another ${count} Packs | ${total} ${GEM_ICON}`
    : `Open Another Pack | ${total} ${GEM_ICON}`;
}

function showRevealCompleteButtons() {
  const drawnSnapshot = pendingCards;
  $('#flip-all-btn').style.display = 'none';
  const sellBtn = $('#sell-all-btn');
  if (sellBtn) {
    const total = drawnSnapshot.reduce((sum, c) => sum + sellValue(c), 0);
    sellBtn.innerHTML = `Sell All | ${total} ${GEM_ICON}`;
    sellBtn.style.display = 'inline-block';
    sellBtn.onclick = sellAllDrawnCards;
  }
  const collectBtn = $('#collect-btn');
  collectBtn.style.display = 'inline-block';
  collectBtn.onclick = () => collectCards(drawnSnapshot);
  if (!lastOpenFree) {
    const reopenBtn = $('#reopen-btn');
    reopenBtn.style.display = 'inline-block';
    updateReopenBtnLabel();
    reopenBtn.onclick = keepCurrentCardsAndReopen;
  }
}

function keepCurrentCardsAndReopen() {
  // "Open Another Pack" KEEPS the current cards: they are added to the
  // collection first, then the next pack (same pack, same quantity) opens.
  const pack = packs[state.currentPackIndex];
  const count = Math.max(1, lastPackCount || 1);
  const canAfford = !!pack && state.gems >= count * (pack.cost || 0);
  const added = addDrawnToCollection(pendingCards);
  pendingCards = [];
  totalCards = 0;
  revealedCount = 0;
  $('#collect-btn').style.display = 'none';
  $('#sell-all-btn').style.display = 'none';
  $('#reopen-btn').style.display = 'none';
  if (!canAfford) {
    // Can't afford another pack: keep the cards, then head back to the menu.
    showToast(added ? `Added ${added} cards to your collection! Not enough {gem} for another pack.` : 'Not enough {gem} for another pack!', 'warn');
    closeReveal();
    return;
  }
  if (added) showToast(`Added ${added} cards to your collection!`, 'success');
  openPacks(count);
}

function revealCard(el, card) {
  if (el.classList.contains('flipped')) return;
  el.classList.add('flipped');
  revealedCount++;
  $('#reveal-title').textContent = `Click each card to reveal (${revealedCount}/${totalCards})`;
  if (revealedCount >= totalCards) showRevealCompleteButtons();
}

function flipAllCards() {
  const cards = Array.from($('#card-grid').children);
  cards.forEach((el) => {
    if (!el.classList.contains('flipped')) {
      el.classList.add('flipped');
    }
  });
  revealedCount = totalCards;
  $('#reveal-title').textContent = `Click each card to reveal (${revealedCount}/${totalCards})`;
  showRevealCompleteButtons();
}

function packDisabled() {
  const btn = $('#pull-btn');
  return !btn || btn.disabled;
}

function closeReveal() {
  showView('main');
  $('#bulk-controls').style.display = 'none';
  bulkControlsVisible = false;
  renderHeader();
}

function addDrawnToCollection(drawn) {
  if (!drawn || !drawn.length) return 0;
  // Every drawn card is added; duplicates stack and show as xcount badges
  const ts = Date.now();
  const owned = drawn.map(c => ({ ...c, pulledAt: c.pulledAt || ts }));
  state.collection.push(...owned);
  save();
  clearPendingDrawnCards(); // collected - no longer needs refresh recovery
  renderCollection();
  return owned.length;
}

function collectCards(drawn) {
  const unlockedBefore = Object.keys(state.unlockedAchievements || {}).length;
  const added = addDrawnToCollection(drawn); // its renderCollection() also runs checkAchievements()
  if (!added) return; // nothing to collect
  const unlockedAfter = Object.keys(state.unlockedAchievements || {}).length;
  if (unlockedAfter > unlockedBefore) {
    showToast('Achievement unlocked! Open the Achievements page to equip your new tag.', 'success');
  } else {
    showToast(`Added ${added} cards to your collection!`, 'success');
  }
  closeReveal(); // return to the main menu; reveal section is hidden
}

function sellAllDrawnCards() {
  // Sell every just-drawn card instead of adding them to the collection.
  const drawn = pendingCards;
  if (!drawn || !drawn.length) return;
  const total = drawn.reduce((sum, c) => sum + sellValue(c), 0);
  if (state.hideSellAllConfirm || (state.settings && state.settings.suppressSellWarnings)) {
    // "Do not show this again" was ticked earlier: sell straight away.
    const count = drawn.length;
    state.gems += total;
    state.totalCardsSold = (state.totalCardsSold || 0) + count;
    state.totalGemsFromSelling = (state.totalGemsFromSelling || 0) + total;
    save(); // persists + re-renders header (gems / pack buttons)
    clearPendingDrawnCards(); // sold - no longer needs refresh recovery
    pendingCards = [];
    totalCards = 0;
    revealedCount = 0;
    showToast(`Sold ${count} card${count === 1 ? '' : 's'} for +${total} {gem}!`, 'success');
    closeReveal();
    return;
  }
  pendingSellAll = null;
  sellConfirmAction = () => {
    $('#sell-confirm-modal').style.display = 'none';
    const count = drawn.length;
    state.gems += total;
    state.totalCardsSold = (state.totalCardsSold || 0) + count;
    state.totalGemsFromSelling = (state.totalGemsFromSelling || 0) + total;
    save(); // persists + re-renders header (gems / pack buttons)
    clearPendingDrawnCards(); // sold - no longer needs refresh recovery
    pendingCards = [];
    totalCards = 0;
    revealedCount = 0;
    showToast(`Sold ${count} card${count === 1 ? '' : 's'} for +${total} {gem}!`, 'success');
    closeReveal();
  };
  $('#sell-confirm-message').innerHTML =
    `Sell <strong>all ${drawn.length} card${drawn.length === 1 ? '' : 's'}</strong> you just drew for <strong>+${total} ${GEM_ICON}</strong>?` +
    `<br><br>They will NOT be added to your collection.`;
  const dontShowAll = $('#sell-confirm-dont-show');
  if (dontShowAll) dontShowAll.checked = false;
  $('#sell-confirm-ok-btn').textContent = 'Sell All';
  $('#sell-confirm-modal').style.display = 'flex';
}

/* ---------- Boot ---------- */
function init() {
  accountsStore = loadAccountsStore();
  persistAccountsStore();
  const acct = activeAccount();
  if (acct && acct.state) {
    state = { ...defaultGameState(), ...acct.state };
    acct.state = state;
  }
  loadPool();
  loadPacks();
  clampPackIndex();
  bulkQty = Math.max(BULK_MIN, Math.min(BULK_MAX, state.bulkQty || BULK_DEFAULT));
  // Apply any gem regeneration that has elapsed
  regenerateGems();
  renderHeader();
  renderCollection();
  recoverPendingDrawnCards(); // auto-collect cards left by a refresh/closed tab mid-open

  // Single pack
  $('#pull-btn').addEventListener('click', () => openPacks(1));

  // Bulk open: first click shows the +/- controls, second click opens
  const bulkBtn = $('#bulk-btn');
  if (bulkBtn) {
    bulkBtn.addEventListener('click', () => {
      if (!bulkControlsVisible) {
        bulkControlsVisible = true;
        $('#bulk-controls').style.display = 'flex';
      } else {
        openPacks(bulkQty);
      }
    });
  }

  $('#qty-minus').addEventListener('click', () => changeBulkQty(-1));
  $('#qty-plus').addEventListener('click', () => changeBulkQty(1));
  const bulkAllBtn = $('#bulk-all-btn');
  if (bulkAllBtn) {
    bulkAllBtn.addEventListener('click', bulkAll);
  }
  $('#qty-input').addEventListener('input', () => {
    const val = parseInt($('#qty-input').value, 10);
    if (isNaN(val)) return;
    // Manual entry is capped at BULK_MAX and at what the player can afford
    bulkQty = Math.max(BULK_MIN, Math.min(BULK_MAX, val));
    const maxAffordable = maxAffordableBulkPacks();
    if (bulkQty > maxAffordable) bulkQty = Math.max(BULK_MIN, maxAffordable);
    state.bulkQty = bulkQty;
    save();
    updateBulkLabel();
  });

  // Logo in the top bar = home button (back to the main menu from any page)
  $('#logo-btn').addEventListener('click', () => {
    showView('main');
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    window.scrollTo(0, 0);
  });

  // Header Collection counter -> collection page (also at #collection)
  $('#collection-btn').addEventListener('click', openCollection);
  $('#collection-back-btn').addEventListener('click', closeCollection);
  $('#leaderboard-btn').addEventListener('click', openLeaderboard);
  $('#leaderboard-back-btn').addEventListener('click', closeLeaderboard);
  // Clicking any leaderboard row opens that player's public profile
  $('#leaderboard-list').addEventListener('click', (e) => {
    const row = e.target.closest('[data-player-id]');
    if (row) openPlayerProfile(row.dataset.playerId);
  });
  const playerProfileCloseBtn = $('#player-profile-close-btn');
  if (playerProfileCloseBtn) playerProfileCloseBtn.addEventListener('click', closePlayerProfile);
  const playerProfileModal = $('#player-profile-modal');
  if (playerProfileModal) playerProfileModal.addEventListener('click', (e) => { if (e.target === playerProfileModal) closePlayerProfile(); });
  $('#achievements-btn').addEventListener('click', openAchievementsPage);
  $('#achievements-back-btn').addEventListener('click', closeAchievementsPage);
  $('#trading-btn').addEventListener('click', openTradesPage);

  // Discord linking (the only account feature - no local multi-accounts).
  // Logged in -> header pod opens the profile page; logged out -> Discord page.
  $('#accounts-btn').addEventListener('click', () => {
    if (discordOAuthUser) openProfilePage();
    else openAccountManager();
  });
  $('#profile-back-btn').addEventListener('click', closeProfilePage);

  // Profile page: play-time tracking + Best Pulls browsing
  setInterval(accumulatePlayTime, 30000);
  window.addEventListener('beforeunload', accumulatePlayTime);
  $('#profile-best-prev').addEventListener('click', () => stepBestPulls(-1));
  $('#profile-best-next').addEventListener('click', () => stepBestPulls(1));
  $('#discord-link-btn').addEventListener('click', async () => {
    if (discordOAuthAvailable === null) await probeDiscordOAuth(); // first click may need the probe
    if (discordOAuthAvailable) startDiscordLogin(); // backend present -> real Discord OAuth
    else showToast('Discord server is not reachable - start it with: node discord-server.js (see DISCORD_SETUP.md)', 'warn');
  });
  $('#discord-unlink-btn').addEventListener('click', unlinkDiscord);

  // Settings popup (opened from the profile page): music / sound effects /
  // suppress sell-all warnings / sign out. Persisted to your account's state.
  const settingsBtn = $('#profile-settings-btn');
  const settingsModal = $('#settings-modal');
  function renderSettingsPanel() {
    const st = state.settings || {};
    const music = $('#settings-music');
    if (music) music.checked = st.music !== false;
    const sfx = $('#settings-sfx');
    if (sfx) sfx.checked = st.sfx !== false;
    const warn = $('#settings-suppress-warnings');
    if (warn) warn.checked = !!st.suppressSellWarnings;
  }
  function closeSettingsModal() {
    if (settingsModal) settingsModal.style.display = 'none';
  }
  if (settingsBtn && settingsModal) {
    settingsBtn.addEventListener('click', () => {
      renderSettingsPanel();
      settingsModal.style.display = 'flex';
    });
  }
  const settingsCloseBtn = $('#settings-close-btn');
  if (settingsCloseBtn) settingsCloseBtn.addEventListener('click', closeSettingsModal);
  if (settingsModal) settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) closeSettingsModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && settingsModal && settingsModal.style.display !== 'none') closeSettingsModal();
  });
  const settingsMusic = $('#settings-music');
  if (settingsMusic) settingsMusic.addEventListener('change', () => {
    if (!state.settings) state.settings = {};
    state.settings.music = settingsMusic.checked;
    save();
  });
  const settingsSfx = $('#settings-sfx');
  if (settingsSfx) settingsSfx.addEventListener('change', () => {
    if (!state.settings) state.settings = {};
    state.settings.sfx = settingsSfx.checked;
    save();
  });
  const settingsWarn = $('#settings-suppress-warnings');
  if (settingsWarn) settingsWarn.addEventListener('change', () => {
    if (!state.settings) state.settings = {};
    state.settings.suppressSellWarnings = settingsWarn.checked;
    save();
  });
  const signoutBtn = $('#settings-signout-btn');
  if (signoutBtn) signoutBtn.addEventListener('click', async () => {
    await unlinkDiscord();
    closeSettingsModal();
    closeProfilePage();
    showToast('Signed out.', 'info');
  });
  $('#invite-claim-btn').addEventListener('click', claimInviteReward);
  $('#invite-copy-btn').addEventListener('click', async () => {
    const input = $('#invite-link-input');
    if (!input || !input.value) return;
    try { await navigator.clipboard.writeText(input.value); }
    catch (e) { input.focus(); input.select(); document.execCommand('copy'); }
    showToast('Invite link copied!', 'success');
  });
  $('#friend-copy-btn').addEventListener('click', async () => {
    const input = $('#friend-link-input');
    if (!input || !input.value) return;
    try {
      await navigator.clipboard.writeText(input.value);
      showToast('Friend link copied!', 'success');
    } catch (e) {
      input.focus(); input.select();
      document.execCommand('copy');
      showToast('Friend link copied!', 'success');
    }
  });

  // Card detail popup (click a collection card)
  $('#card-detail-close-btn').addEventListener('click', closeCardDetail);
  document.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'detail-sell-btn') sellCardFromDetail();
  });
  const detailModal = $('#card-detail-modal');
  if (detailModal) detailModal.addEventListener('click', (e) => { if (e.target === detailModal) closeCardDetail(); });

  // Admin dashboard (server-side admin key gate)
  $('#admin-btn').addEventListener('click', openAdmin);
  $('#admin-back-btn').addEventListener('click', closeAdmin);
  $('#admin-auth-btn').addEventListener('click', adminAuthSubmit);
  $('#admin-pw-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') adminAuthSubmit(); });
  $('#admin-lock-btn').addEventListener('click', lockAdmin);
  $('#admin-add-btn').addEventListener('click', addCardFromDashboard);
  $('#admin-grant-gems-btn').addEventListener('click', grantGemsToActiveAccount);
  $('#admin-grant-gems-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') grantGemsToActiveAccount(); });
  $('#admin-grant-card-btn').addEventListener('click', grantCardToActiveAccount);
  $('#admin-img-file').addEventListener('change', (e) => handleAdminImageFile(e.target.files && e.target.files[0]));
  $('#admin-list-filter').addEventListener('change', renderAdminList);
  $('#admin-pack-save-btn').addEventListener('click', savePackFromDashboard);
  $('#admin-pack-cancel-btn').addEventListener('click', () => { resetPackForm(); });
  $('#admin-pack-cards-box').addEventListener('change', (e) => {
    if (e.target.classList.contains('admin-pack-card-check')) {
      const checked = Array.from(document.querySelectorAll('.admin-pack-card-check:checked')).length;
      const countEl = $('#admin-pack-cards-count');
      if (countEl) countEl.textContent = checked ? `${checked} selected` : 'All cards (none selected)';
    }
  });

  // Daily login: gem-pod dropdown (top bar)
  const gemPod = $('#gem-pod');
  const gemDropdown = $('#gem-dropdown');
  if (gemPod && gemDropdown) {
    gemPod.addEventListener('click', (e) => {
      e.stopPropagation();
      gemDropdown.classList.toggle('open');
      gemPod.setAttribute('aria-expanded', gemDropdown.classList.contains('open') ? 'true' : 'false');
    });
    document.addEventListener('click', (e) => {
      if (!gemPod.contains(e.target) && !gemDropdown.contains(e.target)) {
        gemDropdown.classList.remove('open');
        gemPod.setAttribute('aria-expanded', 'false');
      }
    });
  }
  const claimDailyBtn = $('#claim-daily-gems-btn');
  if (claimDailyBtn) claimDailyBtn.addEventListener('click', () => {
    claimDailyLogin();
    if (gemDropdown) gemDropdown.classList.remove('open');
    if (gemPod) gemPod.setAttribute('aria-expanded', 'false');
  });
  // Auto-open the daily login dropdown on load when today's reward is unclaimed.
  if (gemPod && gemDropdown && dailyLoginAvailable()) {
    gemDropdown.classList.add('open');
    gemPod.setAttribute('aria-expanded', 'true');
  }

  // Pack navigation: switch between packs with the < > buttons, with a
  // smooth swipe - the old pack slides out, then the new one slides in
  // from the opposite side. Rapid clicks just queue to the latest target.
  let packSwipeBusy = false;
  let packSwipeTimer = null;
  function switchPack(delta) {
    const target = Math.min(packs.length - 1, Math.max(0, state.currentPackIndex + delta));
    if (target === state.currentPackIndex && !packSwipeBusy) return;
    const packCardEl = $('#pack-card');
    const dir = delta > 0 ? 'left' : 'right'; // moving forward = content swipes left
    if (packSwipeTimer) { clearTimeout(packSwipeTimer); packSwipeTimer = null; }
    if (!packSwipeBusy) {
      packCardEl.classList.remove('pack-swipe-in-left', 'pack-swipe-in-right');
      packCardEl.classList.add(`pack-swipe-out-${dir}`);
      packSwipeBusy = true;
    }
    state.currentPackIndex = target;
    packSwipeTimer = setTimeout(() => {
      packSwipeTimer = null;
      save(); // re-renders pack display with the new pack
      packCardEl.classList.remove('pack-swipe-out-left', 'pack-swipe-out-right');
      packCardEl.classList.add(`pack-swipe-in-${dir}`);
      packSwipeBusy = false;
      setTimeout(() => packCardEl.classList.remove('pack-swipe-in-left', 'pack-swipe-in-right'), 260);
    }, 165);
  }
  $('#pack-prev').addEventListener('click', () => switchPack(-1));
  $('#pack-next').addEventListener('click', () => switchPack(1));

  // See All Cards in the pack menu -> this pack's loot pool popup
  $('#pack-see-all-btn').addEventListener('click', () => openPackPoolModal(currentPack()));
  const packPoolClose = $('#pack-pool-close-btn');
  if (packPoolClose) packPoolClose.addEventListener('click', closePackPoolModal);
  const packPoolModal = $('#pack-pool-modal');
  if (packPoolModal) packPoolModal.addEventListener('click', (e) => { if (e.target === packPoolModal) closePackPoolModal(); });

  // Passive gem regeneration: 1 gem every 10 seconds (works online & offline)
  setInterval(regenerateGems, REGEN_INTERVAL_MS);
  setInterval(updateRegenTimer, 1000);
  updateRegenTimer();

  // Rarity filter row (separate from the edition filter row below)
  $$('.rarity-filters .filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.rarity-filters .filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeFilter = btn.dataset.filter;
      currentPage = 0;
      renderCollection(activeFilter);
    });
  });

  // Edition filter row: All Editions / Standard (no edition) / Foil / Holo / FullArt / Golden / Signed
  $$('.edition-filters .filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.edition-filters .filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeEditionFilter = btn.dataset.editionFilter;
      currentPage = 0;
      renderCollection(activeFilter);
    });
  });

  // Own filter row: Owned / Missing (pool cards not yet obtained) / All / Favourited
  $$('.own-filters .filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.own-filters .filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeOwnFilter = btn.dataset.ownFilter;
      currentPage = 0;
      renderCollection(activeFilter);
    });
  });

  // Collection search bar (combines with rarity + edition filters)
  const searchInput = $('#collection-search');
  const searchClearBtn = $('#collection-search-clear');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      collectionSearch = searchInput.value;
      if (searchClearBtn) searchClearBtn.style.display = collectionSearch.trim() ? '' : 'none';
      currentPage = 0;
      renderCollection(activeFilter);
    });
  }
  if (searchClearBtn) {
    searchClearBtn.addEventListener('click', () => {
      collectionSearch = '';
      if (searchInput) { searchInput.value = ''; searchInput.focus(); }
      searchClearBtn.style.display = 'none';
      currentPage = 0;
      renderCollection(activeFilter);
    });
  }

  $('#sell-duplicates-btn').addEventListener('click', sellAllDuplicates);

  // Sell All Duplicates pop-up buttons / backdrop / Esc
  $('#sell-confirm-ok-btn').addEventListener('click', confirmSellConfirm);
  $('#sell-confirm-cancel-btn').addEventListener('click', closeSellConfirm);
  $('#sell-confirm-modal').addEventListener('click', (e) => {
    if (e.target.id === 'sell-confirm-modal') closeSellConfirm();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('#sell-confirm-modal').style.display !== 'none') closeSellConfirm();
    else if (e.key === 'Escape' && $('#player-profile-modal').style.display !== 'none') closePlayerProfile();
    else if (e.key === 'Escape' && $('#pack-pool-modal').style.display !== 'none') closePackPoolModal();
  });

  const sortSelect = $('#sort-select');
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      currentSort = sortSelect.value;
      currentPage = 0;
      renderCollection(activeFilter);
    });
  }

  // Collection pagination
  $('#page-left').addEventListener('click', () => {
    if (currentPage > 0) {
      currentPage--;
      renderCollection(activeFilter);
    }
  });
  $('#page-right').addEventListener('click', () => {
    currentPage++;
    renderCollection(activeFilter);
  });

  updateBulkLabel();
  renderRecentPulls(); // first paint of the main-menu Recent Pulls list
  refreshSignedMenu(); // first paint of the Signed showcase (fetches server stock)
  $('#signed-prev').addEventListener('click', () => stepSignedMenu(-1));
  $('#signed-next').addEventListener('click', () => stepSignedMenu(1));

  initTradesUI();

  // Returning from the Discord OAuth round-trip lands back on Accounts
  if (/^#(?:friend|invite)=\d{17,20}$/.test(location.hash)) {
    openAccountManager(); // probe running inside will complete the friend/invite flow after sign-in (or now, if already linked)
  }
  else if (new URLSearchParams(location.search).get('discord_error')) {
    openAccountManager();
    showToast('Discord sign-in failed - check the server window (PowerShell) for the [discord] error line, then try again.', 'warn');
    history.replaceState(null, '', location.pathname + '#accounts');
  }
  else if (location.hash === '#achievements') openAchievementsPage();
  else if (location.hash === '#leaderboard') openLeaderboard();
  else if (location.hash === '#profile') openProfilePage();
  else if (location.hash === '#trades') openTradesPage();
  else if (location.hash === '#collection') openCollection();
  else if (location.hash === '#accounts') openAccountManager();
  else refreshDiscordOAuth(state); // sync a verified Discord username if signed in
}

// Most bulk packs the player can currently afford for the selected pack
// (Infinity for free packs; callers clamp the actual quantity to BULK_MAX).
function maxAffordableBulkPacks() {
  const pack = currentPack();
  if (!pack || !pack.cost) return Infinity;
  return Math.floor(state.gems / pack.cost);
}

// Bulk All: set the bulk quantity to as many packs as the player can afford,
// capped at BULK_MAX. It only sets the number; the player still presses Bulk
// Open to actually open them. Recomputed at click time.
function bulkAll() {
  const affordable = maxAffordableBulkPacks();
  if (!isFinite(affordable)) return; // free pack: "all" is meaningless, button is hidden
  if (affordable < 1) {
    showToast('Not enough {gem} for even one pack!', 'warn');
    updateBulkLabel();
    return;
  }
  const count = Math.min(BULK_MAX, affordable);
  if (affordable > BULK_MAX) showToast(`Bulk open is limited to ${BULK_MAX} packs.`, 'info');
  bulkQty = count;
  state.bulkQty = bulkQty;
  save();
  updateBulkLabel();
}

function changeBulkQty(delta) {
  const next = bulkQty + delta;
  if (delta > 0 && next > BULK_MAX) {
    showToast(`Bulk open is limited to ${BULK_MAX} packs!`, 'warn');
    updateBulkLabel();
    return;
  }
  if (delta > 0 && next > maxAffordableBulkPacks()) {
    showToast('Not enough {gem} for that many packs!', 'warn');
    updateBulkLabel();
    return;
  }
  bulkQty = Math.max(BULK_MIN, next);
  state.bulkQty = bulkQty;
  save();
  updateBulkLabel();
}

function updateBulkLabel() {
  const qtyValueEl = $('#qty-value');
  if (!qtyValueEl) return;
  // Clamp the quantity to what is currently affordable (e.g. after switching
  // to a pricier pack or spending gems), but never below BULK_MIN.
  const maxAfford = maxAffordableBulkPacks();
  if (bulkQty > maxAfford || bulkQty > BULK_MAX) {
    bulkQty = Math.max(BULK_MIN, Math.min(BULK_MAX, maxAfford));
    state.bulkQty = bulkQty;
  }
  qtyValueEl.textContent = bulkQty;
  const qtyInput = $('#qty-input');
  if (qtyInput) qtyInput.value = bulkQty;
  const costEl = $('#qty-cost');
  const packCost = (currentPack() && currentPack().cost) || 0;
  const totalCost = bulkQty * packCost;
  if (costEl) costEl.innerHTML = `${bulkQty} packs | ${totalCost} ${GEM_ICON}`;
  // "+" is disabled when one more pack would cost more gems than the player has
  const plusBtn = $('#qty-plus');
  if (plusBtn) plusBtn.disabled = bulkQty >= BULK_MAX || (packCost > 0 && (bulkQty + 1) * packCost > state.gems);
  const minusBtn = $('#qty-minus');
  if (minusBtn) minusBtn.disabled = bulkQty <= BULK_MIN;
  // Bulk All button: shows how many packs the whole balance affords.
  // Hidden for free packs, where "all" would be infinite.
  const bulkAllBtn = $('#bulk-all-btn');
  if (bulkAllBtn) {
    if (packCost > 0 && isFinite(maxAfford)) {
      const allCount = Math.min(BULK_MAX, maxAfford);
      const allCost = allCount * packCost;
      bulkAllBtn.innerHTML = maxAfford >= 1
        ? `Bulk All | ${allCount} pack${allCount === 1 ? '' : 's'} | ${allCost} ${GEM_ICON}`
        : 'Bulk All';
      bulkAllBtn.disabled = maxAfford < 1;
      bulkAllBtn.style.display = '';
    } else {
      bulkAllBtn.textContent = 'Bulk All';
      bulkAllBtn.disabled = true;
      bulkAllBtn.style.display = 'none';
    }
  }
  const bulkBtn = $('#bulk-btn');
  if (bulkBtn) {
    bulkBtn.textContent = 'Bulk Open';
    bulkBtn.disabled = totalCost > state.gems;
  }
}

/* ---------- Daily rewards ---------- */
function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function yesterdayKey() {
  const d = new Date(Date.now() - 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Reward for the next daily-login claim: base + 100 per consecutive day (capped).
function nextDailyReward() {
  return BASE_DAILY_REWARD + Math.min((state.dailyStreak || 0) + 1, DAILY_STREAK_CAP) * 100;
}

function dailyLoginAvailable() {
  return state.lastDailyLogin !== todayKey();
}

// Keep the gem-pod dropdown (amount, claim button, streak) in sync.
function renderDailyLoginDropdown() {
  const amountEl = $('#daily-gems-amount');
  if (amountEl) amountEl.innerHTML = dailyLoginAvailable() ? `+${nextDailyReward()} ${GEM_ICON}` : 'Claimed today';
  const claimBtn = $('#claim-daily-gems-btn');
  if (claimBtn) claimBtn.style.display = dailyLoginAvailable() ? '' : 'none';
}

function claimDailyLogin() {
  if (!dailyLoginAvailable()) return;
  // Consecutive-day streak: +1 when claimed yesterday, reset otherwise.
  state.dailyStreak = (state.lastDailyLogin === yesterdayKey() ? (state.dailyStreak || 0) : 0) + 1;
  if (state.dailyStreak > DAILY_STREAK_CAP) state.dailyStreak = DAILY_STREAK_CAP;
  const reward = BASE_DAILY_REWARD + state.dailyStreak * 100;
  state.lastDailyLogin = todayKey();
  state.dailyLoginCount = (state.dailyLoginCount || 0) + 1;
  state.gems += reward;
  save();
  renderHeader();
  updateRegenTimer();
  showToast(`Daily login (day ${state.dailyStreak}): +${reward} {gem}!`, 'success');
  if (typeof checkAchievements === 'function') checkAchievements(); // daily login achievements
}

function dailyPackAvailable() {
  return state.lastDailyPack !== todayKey();
}

init();
