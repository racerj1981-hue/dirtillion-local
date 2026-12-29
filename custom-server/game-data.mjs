// Game data copied from the public game client (main.js) on 2026-12-29.
// Pure data and rules only: no Node imports and no side effects.

export const PACK_COSTS = [14, 50, 160, 430, 1100, 5500, 17000, 70000, 300000, 1500000, 6000000, 20000000, 78000000, 260000000, 1100000000, 3500000000];
export const LIFE_TIERS = [0, 280, 1000, 3100, 8500, 21000, 110000, 330000, 1400000, 5900000, 29000000, 120000000, 390000000, 1500000000, 6500000000, 25000000000];
export const PACK_MULT = { tool: 1, cloth: 1.5, pet: 2.5 };
export const PACK_TIER_COUNT = 16;
export const RARITY_COUNT = 19; // Item rarity 0 (Trash) through 18 (Unobtainable).

// Every standard item in the client's three pack tables. The value is the pack rarity (item.r).
// Limited and unknown items are not in packs and are excluded.
export const ITEMS = {
  tool: {
    t_spoon: 0, t_stick: 0, t_rock: 0, t_woodpick: 1, t_trowel: 1, t_stonepick: 2, t_shovel: 2, t_drill: 3,
    t_boomerang: 3, t_glitchspoon: 3, t_dynamite: 4, t_zaprod: 4, t_gamablade: 4, t_voidspear: 4, t_claw: 5,
    t_bouncyhalo: 5, t_moledrill: 5, t_prospick: 5, t_laser: 6, t_meteor: 6, t_telekinesis: 7, t_worm: 7,
    t_shuriken: 7, t_thor: 8, t_starcannon: 8, t_comet: 9, t_ricochethalo: 9, t_blackhole: 9, t_eraser: 10,
    t_mirrorpick: 10, t_grandmaster: 10, t_scythe: 11, t_fractal: 11, t_titancannon: 11, t_endless: 12,
    t_halosaw: 12, t_glitchpick: 13, t_meteorhalo: 13, t_nebulasaw: 13, t_bigbang: 14, t_lantern: 14,
    t_dragonbreath: 14, t_sunkatana: 8, t_plasmasaber: 10, t_busterslab: 12, t_frostgrave: 13, t_moonfang: 13,
    t_hellking: 14, t_yoru: 14, t_sealblade: 14, t_deletekey: 15, t_wildcard: 15, t_justice: 16,
    t_hollowblue: 16, t_apogee: 17, t_nikafruit: 17, t_devshovel: 18, t_excalibur: 18, t_worldeater: 18,
    t_baguette: 11, t_dragonblade: 12, t_mikubeam: 9, t_soulreaper: 13, t_dirtdestiny: 13, t_steak: 6,
    t_skewer: 6, t_goldsledge: 7, t_shattered: 11, t_stik: 12, t_wishstar: 10, t_lavaspear: 7, t_ghosticle: 8,
    t_darksword: 9, t_dracostaff: 10, t_hopeharp: 12, t_voidsword: 12, t_klewang: 6, t_holyspoon: 7,
    t_sundrawn: 7, t_typhoon: 8, t_nukepowder: 9, t_dragonhead: 9, t_voidbreaker: 16, t_universe: 10,
    t_codecutter: 15, t_earthblade: 11, t_secretblade: 17, t_mandate: 12, t_decree: 12, t_deathbringer: 17,
    t_infblade: 13, t_worldslash: 16
  },
  cloth: {
    c_paperhat: 0, c_sock: 0, c_petrock: 0, c_minercap: 1, c_workgloves: 1, c_sneakers: 1, c_prospecthat: 1,
    c_goggles: 2, c_springboots: 2, c_petwhistle: 2, c_pocketportal: 2, c_canary: 2, c_buddyband: 3,
    c_goldgloves: 3, c_overalls: 3, c_paperwings: 3, c_goldvest: 3, c_echo: 4, c_petbell: 4, c_gecko: 4,
    c_blinkband: 4, c_goldpan: 4, c_tabi: 4, c_pawnboots: 4, c_neighbor: 5, c_glider: 5, c_dashers: 5,
    c_shinobimask: 5, c_mirrormask: 6, c_petpack: 6, c_thunderboots: 6, c_riftscarf: 6, c_shinobigarb: 6,
    c_knighthelm: 6, c_halo: 7, c_domino: 7, c_jetpack: 7, c_bishopstole: 7, c_seraph: 8, c_twinsocks: 8,
    c_kennel: 8, c_warpvisor: 8, c_shadowcloak: 8, c_starcrown: 9, c_orbit: 9, c_cometboots: 9, c_rookplate: 9,
    c_titanvisor: 9, c_voidvisor: 10, c_nebulacloak: 10, c_gravbelt: 10, c_starstep: 10, c_titangauntlets: 10,
    c_dragonboots: 10, c_omnigloves: 11, c_kaleido: 11, c_aurorawings: 11, c_queenmantle: 11, c_dragonclaws: 11,
    c_crimsonblade: 12, c_hourglass: 12, c_phoenix: 12, c_arkcloak: 12, c_phaseboots: 12, c_reactorcore: 12,
    c_whitevow: 13, c_dragonarmor: 12, c_kiss: 8, c_godcape: 8, c_napoleon: 8, c_fallencrown: 9, c_goldboots: 7,
    c_bloofgaze: 12, c_mobius: 13, c_infinitylens: 13, c_infinityboots: 13, c_titanjets: 13, c_dragonwings: 13,
    c_paradoxhat: 14, c_glitchshoes: 14, c_paradoxsuit: 14, c_glitchkey: 14, c_zeroday: 15, c_noclip: 15,
    c_shattercrown: 16, c_hollowred: 16, c_fruit: 17, c_aurorablades: 17, c_devhoodie: 18, c_trillioncrown: 18,
    c_trillionwings: 18, c_pocketuniverse: 18, c_ratcrown: 5
  },
  pet: {
    p_dustbunny: 0, p_grub: 0, p_snail: 1, p_mouse: 1, p_mole: 2, p_beetle: 2, p_badger: 3, p_ferret: 3,
    p_armadillo: 4, p_hamster: 4, p_golem: 5, p_fox: 5, p_dragon: 6, p_sloth: 6, p_angelbunny: 7, p_holycow: 7,
    p_thunderbird: 8, p_moleking: 8, p_starwhale: 9, p_mooncat: 9, p_nebulajelly: 10, p_voidkitten: 10,
    p_prismfox: 11, p_astralstag: 11, p_timeturtle: 12, p_wyrm: 12, p_fiona: 12, p_beanstalk: 7, p_cutie: 8,
    p_meat: 9, p_blackhole: 10, p_ouroboros: 13, p_fractalfly: 13, p_paradoxpenguin: 14, p_glitchcat: 14,
    p_trojan: 15, p_daemon: 15, p_bug: 16, p_kintsugi: 16, p_cerberus: 17, p_blacksun: 17, p_dirtgod: 18,
    p_trillionmole: 18
  },
};

// Worn clothes slots, luck, and pack discount, and the luck trait of active pets.
export const CLOTH_SLOTS = {
    c_paperhat: 'head', c_sock: 'feet', c_petrock: 'neck', c_minercap: 'head', c_workgloves: 'hands',
    c_sneakers: 'feet', c_prospecthat: 'head', c_goggles: 'face', c_springboots: 'feet', c_petwhistle: 'neck',
    c_pocketportal: 'neck', c_canary: 'neck', c_buddyband: 'hands', c_goldgloves: 'hands', c_overalls: 'body',
    c_paperwings: 'back', c_goldvest: 'body', c_echo: 'face', c_petbell: 'neck', c_gecko: 'hands',
    c_blinkband: 'hands', c_goldpan: 'back', c_tabi: 'feet', c_pawnboots: 'feet', c_neighbor: 'hands',
    c_glider: 'back', c_dashers: 'feet', c_shinobimask: 'face', c_mirrormask: 'face', c_petpack: 'back',
    c_thunderboots: 'feet', c_riftscarf: 'neck', c_shinobigarb: 'body', c_knighthelm: 'head', c_halo: 'head',
    c_domino: 'neck', c_jetpack: 'back', c_bishopstole: 'neck', c_seraph: 'back', c_twinsocks: 'feet',
    c_kennel: 'body', c_warpvisor: 'face', c_shadowcloak: 'back', c_starcrown: 'head', c_orbit: 'hands',
    c_cometboots: 'feet', c_rookplate: 'body', c_titanvisor: 'face', c_voidvisor: 'face', c_nebulacloak: 'back',
    c_gravbelt: 'body', c_starstep: 'back', c_titangauntlets: 'hands', c_dragonboots: 'feet',
    c_omnigloves: 'hands', c_kaleido: 'head', c_aurorawings: 'back', c_queenmantle: 'back',
    c_dragonclaws: 'hands', c_crimsonblade: 'hands', c_hourglass: 'neck', c_phoenix: 'feet', c_arkcloak: 'body',
    c_phaseboots: 'feet', c_reactorcore: 'body', c_whitevow: 'face', c_dragonarmor: 'body', c_kiss: 'face',
    c_godcape: 'back', c_napoleon: 'head', c_fallencrown: 'head', c_goldboots: 'feet', c_bloofgaze: 'head',
    c_mobius: 'neck', c_infinitylens: 'face', c_infinityboots: 'feet', c_titanjets: 'back',
    c_dragonwings: 'back', c_paradoxhat: 'head', c_glitchshoes: 'feet', c_paradoxsuit: 'body',
    c_glitchkey: 'hands', c_zeroday: 'face', c_noclip: 'feet', c_shattercrown: 'head', c_hollowred: 'hands',
    c_fruit: 'neck', c_aurorablades: 'back', c_devhoodie: 'body', c_trillioncrown: 'head',
    c_trillionwings: 'back', c_pocketuniverse: 'neck', c_ratcrown: 'head'
};
export const CLOTH_LUCK = {
    c_canary: 0.05, c_overalls: 0.1, c_goldvest: 0.06, c_goldpan: 0.1, c_kennel: 0.1, c_rookplate: 0.1,
    c_gravbelt: 0.15, c_arkcloak: 0.2, c_reactorcore: 0.25, c_dragonarmor: 0.2, c_godcape: 0.1,
    c_paradoxhat: 0.5, c_paradoxsuit: 0.5, c_shattercrown: 0.5, c_devhoodie: 0.5, c_trillioncrown: 0.5
};
export const CLOTH_DISCOUNT = {
    c_overalls: 0.05, c_goldvest: 0.03, c_kennel: 0.05, c_rookplate: 0.05, c_gravbelt: 0.1, c_arkcloak: 0.1,
    c_reactorcore: 0.12, c_paradoxsuit: 0.3, c_devhoodie: 0.5
};
export const PET_LUCK = {
    p_fox: 0.05, p_mooncat: 0.1
};

// Three items have a lower scrap rarity than their pack rarity (item.keepR).
const SCRAP_RARITY_OVERRIDE = {
    t_hellking: 13, c_crimsonblade: 11, c_whitevow: 12
};

const SCRAP_BASE = [14, 50, 160, 430, 1100, 5500, 17000, 70000, 300000, 1500000, 6000000, 20000000, 78000000];
const SCRAP_MULT = [0.25, 0.25, 0.25, 0.16, 0.16, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15];
const SCRAP_HIGH_BASE = 58_500_000;
const SCRAP_HIGH_RARITY = 13;

// Packs pick by rarity first, then pick a random item of that rarity in the category.
export const PACK_POOLS = { tool: [], cloth: [], pet: [] };
export const ITEM_SCRAP_RARITY = {};

for (const [category, list] of Object.entries(ITEMS)) {
  const pools = PACK_POOLS[category] = Array.from({ length: RARITY_COUNT }, () => []);
  for (const [id, rarity] of Object.entries(list)) {
    pools[rarity].push(id);
    ITEM_SCRAP_RARITY[id] = SCRAP_RARITY_OVERRIDE[id] ?? rarity;
  }
}

export function roundCost(value) {
  if (value < 100) return Math.round(value);
  const step = 10 ** (Math.floor(Math.log10(value)) - 1);
  return Math.round(value / step) * step;
}

export function packCost(type, tier, discount = 0) {
  const index = Math.max(0, Math.min(PACK_TIER_COUNT - 1, tier));
  const cut = Math.min(0.5, Math.max(0, discount));
  return roundCost(PACK_COSTS[index] * PACK_MULT[type] * (1 - cut));
}

export function tierFromLife(life) {
  let tier = 0;
  while (tier + 1 < LIFE_TIERS.length && life >= LIFE_TIERS[tier + 1]) tier++;
  return tier;
}

export function scrapValue(id) {
  const rarity = ITEM_SCRAP_RARITY[id];
  if (rarity === undefined) return 0;
  if (rarity >= SCRAP_HIGH_RARITY) return SCRAP_HIGH_BASE * 3 ** (rarity - SCRAP_HIGH_RARITY);
  return Math.max(1, Math.floor(SCRAP_BASE[rarity] * SCRAP_MULT[rarity]));
}

export function packDiscount(worn) {
  let total = 0;
  if (worn) for (const id of Object.values(worn)) total += CLOTH_DISCOUNT[id] || 0;
  return Math.min(0.5, Math.max(0, total));
}

export function packLuck(worn, active = []) {
  let luck = 0;
  if (worn) for (const id of Object.values(worn)) luck += CLOTH_LUCK[id] || 0;
  if (active) for (const id of active) luck += PET_LUCK[id] || 0;
  return luck;
}

// Rarity odds used by the client (its packRoll / Fh function).
// luck is the total luck bonus, where 0.1 is +10%.
const RELATIVE_ODDS = { '-1': 25, 0: 55, 1: 15, 2: 4, 3: 1.1, 4: 0.3, 5: 0.07, 6: 0.015 };
const HIGH_RARITY_SCALE = { 12: 0.6, 13: 0.25, 14: 0.04 };
const SPECIAL_RATE = 56e-6;
const SPECIAL_SPLIT = [10, 72, 432];
const FIXED_ODDS = {
  13: { 12: 2.4, 13: 0, 14: 32, 15: 330, 16: 7800, 17: 48_000, 18: 290_000 },
  14: { 13: 2.4, 14: 0, 15: 21, 16: 530, 17: 11_500, 18: 73_000 },
  15: { 14: 2.4, 15: 0, 16: 42, 17: 960, 18: 21_000 },
};

function normalizeOdds(odds) {
  const total = odds.reduce((sum, value) => sum + value, 0);
  return odds.map((value) => value / total);
}

export function packOdds(tier, luck = 0) {
  const odds = new Array(RARITY_COUNT).fill(0);
  const bonus = 1 + Math.max(0, Number.isFinite(luck) ? luck : 0);
  const fixed = FIXED_ODDS[tier];
  if (fixed) {
    let rest = 1;
    for (const [key, oneIn] of Object.entries(fixed)) {
      if (oneIn) {
        odds[Number(key)] = 1 / oneIn;
        rest -= odds[Number(key)];
      }
    }
    for (const [key, oneIn] of Object.entries(fixed)) {
      const rarity = Number(key);
      if (!oneIn) odds[rarity] = rest;
      odds[rarity] *= bonus ** Math.max(0, Math.min(3, rarity - tier));
    }
    return normalizeOdds(odds);
  }
  for (let rarity = 0; rarity <= 14; rarity++) {
    const relative = rarity - tier;
    const weight = RELATIVE_ODDS[relative];
    if (weight === undefined) continue;
    let luckFactor = 1;
    if (relative > 0) {
      if (tier >= 12) luckFactor = bonus ** Math.min(3, relative);
      else if (relative === 1) luckFactor = bonus;
    }
    odds[rarity] = weight * (HIGH_RARITY_SCALE[rarity] ?? 1) * luckFactor;
  }
  const specialRelative = 15 - tier;
  if (tier >= 9 && RELATIVE_ODDS[specialRelative] !== undefined) {
    const luckFactor = tier >= 12 ? bonus ** Math.min(3, specialRelative) : 1;
    const spread = RELATIVE_ODDS[14 - tier] * HIGH_RARITY_SCALE[14];
    SPECIAL_SPLIT.forEach((divisor, index) => {
      odds[15 + index] = (spread / divisor) * luckFactor;
    });
    odds[RARITY_COUNT - 1] = RELATIVE_ODDS[specialRelative] * SPECIAL_RATE * luckFactor;
  }
  return normalizeOdds(odds);
}

export function rollPackItem(type, tier, luck = 0, random = Math.random) {
  const pools = PACK_POOLS[type];
  if (!pools) return null;
  const odds = packOdds(tier, luck);
  let total = 0;
  let lastRarity = -1;
  for (let rarity = 0; rarity < RARITY_COUNT; rarity++) {
    if (!pools[rarity].length) continue;
    total += odds[rarity];
    lastRarity = rarity;
  }
  if (lastRarity < 0) return null;
  const pick = (rarity) => {
    const pool = pools[rarity];
    return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  };
  let roll = random() * total;
  for (let rarity = 0; rarity < RARITY_COUNT; rarity++) {
    if (!pools[rarity].length) continue;
    roll -= odds[rarity];
    if (roll < 0) return pick(rarity);
  }
  return pick(lastRarity);
}
