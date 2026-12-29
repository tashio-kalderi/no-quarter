/**
 * Reading monster stat blocks pasted as text, such as:
 *
 *   Couatle            Level 2
 *   Good celestial
 *   Health. 12 (PDR 0, MDR 0) Stats. 60/0/0
 *   Bite. Physical 5 ft. 3 damage.
 *   Constrict (1x). Physical 5 ft. 4 damage and Restrained.
 *
 * Several stat blocks can be pasted at once: each one starts at a line ending
 * in "Level N". The parser has no Foundry calls, so it can be tested on its
 * own; importMonsters (at the bottom) turns its results into actors.
 */

/** A stat block's first line: the name, then "Level N" (tabs or spaces between). */
const HEADER = /^(.+?)\s+(?:Level|Lvl\.?)\s*(\d+)\s*(boss)?\s*$/i;

/** Words that make up an alignment, such as "Lawful good" or "Unaligned". */
const ALIGNMENT_WORDS = new Set(['good', 'evil', 'neutral', 'lawful', 'chaotic', 'unaligned', 'any']);

/** Size words and the NOQUARTER.sizes key each one sets. */
const SIZE_WORDS = {
  tiny: 'tiny',
  small: 'sm',
  medium: 'med',
  large: 'lg',
  huge: 'huge',
  gargantuan: 'grg',
};

/** Labels of the stat lines, which can share one line ("Health. 12 ... Stats. 60/0/0"). */
const STAT_LABELS = ['Health', 'HP', 'Stats', 'Speed', 'PDR', 'MDR'];
const STAT_LABEL = new RegExp(`(?:^|\\s)(${STAT_LABELS.join('|')})\\s*[.:]`, 'gi');
const STAT_LINE = new RegExp(`^(?:${STAT_LABELS.join('|')})\\s*[.:]`, 'i');

/** Damage types and the NOQUARTER.damageTypes key each one sets. */
const DAMAGE_TYPES = { physical: 'physical', magic: 'magic', magical: 'magic' };

/**
 * An ability line: "Name. ..." or "Name (1x). ...". The name is a few words
 * that start with a capital, so a sentence that merely continues the line
 * above (see parseStatBlocks) isn't taken for a new ability.
 */
const ABILITY = /^([A-Z][\w'’\-/&, ]{0,40}?)\s*(?:\(([^)]*)\))?\s*[.:]\s+(.*)$/;

/**
 * A heading inside a stat block. "Boss Boons" makes the monster a boss, and
 * the lines under it are its boons; "Abilities" or "Actions" goes back to abilities.
 */
const BOONS_HEADING = /^(?:boss\s+)?boons?\s*:?$/i;
const ABILITIES_HEADING = /^(?:abilities|actions|attacks)\s*:?$/i;

/** One range, such as "30 ft.", "Self" or "Touch". */
const RANGE_PART = '(?:\\d+\\s*(?:ft|feet|foot)\\.?|self|touch|melee|aura)';
/** A range, or several for an ability that can be used both ways: "5 ft./60 ft.". */
const RANGE = new RegExp(`^(${RANGE_PART}(?:\\s*/\\s*${RANGE_PART})*)(?:\\s*\\.)?\\s*`, 'i');

/** "(level 6+)" after a boon's name: the lowest level it's meant for. */
const BOON_LEVEL = /\(\s*level\s*(\d+)\s*\+?\s*\)/i;

/** "1x", "2/combat" or "1 per combat" in the brackets after an ability's name. */
const USES = /^(\d+)\s*(?:x|×|\/\s*combat|per combat|times?)$/i;

/** "2 attacks" or "x2" in the brackets after an ability's name. */
const ATTACKS = /^(?:(\d+)\s*attacks?|[x×]\s*(\d+))$/i;

/**
 * Turn pasted text into one entry per stat block, with any lines it couldn't
 * read as warnings.
 * @param {string} text
 * @returns {ParsedMonster[]}
 */
export function parseStatBlocks(text) {
  const monsters = [];
  let monster = null;
  // The abilities or boon the next line continues, if it wrapped.
  let lastAbility = null;
  // Whether the lines are under a Boss Boons heading.
  let inBoons = false;

  const lines = String(text ?? '')
    .split(/\r?\n/)
    // Bold and italics from a pasted document, and a bullet in front of an ability.
    .map((line) => line.replace(/[*_]+/g, '').replace(/^\s*[-•]\s+/, '').replace(/\s+$/, ''));

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      lastAbility = null;
      continue;
    }

    const header = line.match(HEADER);
    if (header && !line.includes('. ')) {
      monster = newMonster(header[1].trim(), Number(header[2]));
      if (header[3]) monster.isBoss = true;
      monsters.push(monster);
      lastAbility = null;
      inBoons = false;
      continue;
    }

    if (!monster) {
      // Text before the first stat block, such as a page heading.
      continue;
    }

    // The line right after the header describes the creature.
    if (!monster.describedLine) {
      monster.describedLine = true;
      if (!STAT_LINE.test(line) && !ABILITY.test(line)) {
        readDescription(monster, line);
        continue;
      }
    }

    if (BOONS_HEADING.test(line) || ABILITIES_HEADING.test(line)) {
      inBoons = BOONS_HEADING.test(line);
      if (inBoons) monster.isBoss = true;
      lastAbility = null;
      continue;
    }

    if (readStats(monster, line)) {
      lastAbility = null;
      continue;
    }

    if (inBoons) {
      const boon = readBoon(line);
      if (boon) {
        monster.boons.push(boon);
        lastAbility = [boon];
        continue;
      }
    } else {
      const ability = readAbility(line);
      if (ability) {
        const parts = splitAbility(ability);
        monster.abilities.push(...parts);
        lastAbility = parts;
        continue;
      }
    }

    // A line that wrapped: it continues the ability or boon above it.
    if (lastAbility) {
      for (const entry of lastAbility) {
        const key = 'effect' in entry ? 'effect' : 'description';
        entry[key] = [entry[key], line].filter(Boolean).join(' ');
      }
      continue;
    }

    monster.notes.push(line);
    monster.warnings.push(`Couldn't read "${line}"; it was put in the biography.`);
  }

  for (const m of monsters) finishMonster(m);
  return monsters;
}

/**
 * @typedef {object} ParsedAbility
 * @property {string} name
 * @property {string} damageType     A key of NOQUARTER.damageTypes, or ''
 * @property {string} range          Such as "5 ft."
 * @property {number|null} uses      Times per combat, null for unlimited
 * @property {string} sharedUses     The group whose uses it shares, see NoQuarterAbility#sharedUses
 * @property {number} attacks
 * @property {number|null} damage
 * @property {string} effect
 */

/**
 * @typedef {object} ParsedBoon
 * @property {string} name           As written, such as "Ablative Armor (level 6+)"
 * @property {number|null} minLevel  From "(level 6+)" in the name
 * @property {string} description
 */

/**
 * @typedef {object} ParsedMonster
 * @property {string} name
 * @property {number} level
 * @property {string} alignment
 * @property {string} creatureType
 * @property {string} size           A key of NOQUARTER.sizes
 * @property {number|null} health
 * @property {number} pdr
 * @property {number} mdr
 * @property {number|null} speed     Null keeps the default
 * @property {{regular: number, greater: number, extreme: number}|null} chances
 * @property {boolean} isBoss
 * @property {ParsedAbility[]} abilities
 * @property {ParsedBoon[]} boons
 * @property {string[]} notes        Lines that went to the biography
 * @property {string[]} warnings
 */

function newMonster(name, level) {
  return {
    name,
    level,
    alignment: '',
    creatureType: '',
    size: 'med',
    health: null,
    pdr: 0,
    mdr: 0,
    speed: null,
    chances: null,
    isBoss: false,
    abilities: [],
    boons: [],
    notes: [],
    warnings: [],
    describedLine: false,
  };
}

/**
 * The description line, such as "Good celestial" or "Large chaotic evil
 * fiend (boss)": its size, its alignment (the alignment words it starts
 * with) and its creature type (the rest).
 */
function readDescription(monster, line) {
  const words = line.replace(/[(),]/g, ' ').split(/\s+/).filter(Boolean);
  const rest = [];
  const alignment = [];
  for (const word of words) {
    const lower = word.toLowerCase();
    if (SIZE_WORDS[lower] && !alignment.length && !rest.length) monster.size = SIZE_WORDS[lower];
    else if (lower === 'boss') monster.isBoss = true;
    else if (ALIGNMENT_WORDS.has(lower) && !rest.length) alignment.push(word);
    else rest.push(word);
  }
  monster.alignment = capitalize(alignment.join(' '));
  monster.creatureType = capitalize(rest.join(' '));
}

/**
 * Read the stat labels on a line ("Health. 12 (PDR 0, MDR 0) Stats. 60/0/0").
 * @returns {boolean} Whether the line was a stat line
 */
function readStats(monster, line) {
  const marks = [...line.matchAll(STAT_LABEL)];
  if (!marks.length || marks[0].index > 0) return false;
  marks.forEach((mark, i) => {
    const start = mark.index + mark[0].length;
    const end = marks[i + 1]?.index ?? line.length;
    const value = line.slice(start, end).trim();
    const label = mark[1].toLowerCase();
    if (label === 'health' || label === 'hp') readHealth(monster, value);
    else if (label === 'stats') readChances(monster, value);
    else if (label === 'speed') monster.speed = firstNumber(value);
    else if (label === 'pdr') monster.pdr = firstNumber(value) ?? 0;
    else if (label === 'mdr') monster.mdr = firstNumber(value) ?? 0;
  });
  return true;
}

/** "12 (PDR 0, MDR 0)" */
function readHealth(monster, value) {
  monster.health = firstNumber(value);
  const pdr = value.match(/PDR\s*(\d+)/i);
  const mdr = value.match(/MDR\s*(\d+)/i);
  if (pdr) monster.pdr = Number(pdr[1]);
  if (mdr) monster.mdr = Number(mdr[1]);
}

/** "60/0/0": the Regular, Greater and Extreme success chances. */
function readChances(monster, value) {
  const numbers = value.match(/\d+/g)?.map(Number) ?? [];
  if (!numbers.length) {
    monster.warnings.push(`Couldn't read the Stats "${value}".`);
    return;
  }
  const [regular, greater = 0, extreme = 0] = numbers;
  monster.chances = { regular, greater, extreme };
}

/**
 * An ability line: "Constrict (1x). Physical 5 ft. 4 damage and Restrained."
 * After the name come the damage type and the range, then what a hit does:
 * "N damage" goes in the damage box and the rest is the effect, which is
 * where the system reads conditions from when the ability is rolled.
 * @returns {ParsedAbility|null}
 */
function readAbility(line) {
  const match = line.match(ABILITY);
  if (!match) return null;
  const [, name, brackets = '', body] = match;
  const ability = {
    name: name.trim(),
    damageType: '',
    range: '',
    uses: null,
    sharedUses: '',
    attacks: 1,
    damage: null,
    effect: '',
  };

  // "(1x)", "(2 attacks)" or both, "(1x, 2 attacks)".
  const extra = [];
  for (const part of brackets.split(/[,;]/).map((p) => p.trim()).filter(Boolean)) {
    const uses = part.match(USES);
    const attacks = part.match(ATTACKS);
    if (uses) ability.uses = Number(uses[1]);
    else if (attacks) ability.attacks = Number(attacks[1] ?? attacks[2]);
    else extra.push(part);
  }
  // Brackets that weren't uses or attacks are part of the name, such as "Breath (Fire)".
  if (extra.length) ability.name += ` (${extra.join(', ')})`;

  let rest = body.trim();
  const type = rest.match(/^(Physical|Magical|Magic)\b\s*/i);
  if (type) {
    ability.damageType = DAMAGE_TYPES[type[1].toLowerCase()];
    rest = rest.slice(type[0].length);
  }
  const range = rest.match(RANGE);
  if (range) {
    ability.range = range[1].split('/').map((r) => normalizeRange(r.trim())).join('/');
    rest = rest.slice(range[0].length);
  }

  // "3 damage", "3 damage x2", "2 attacks of 3 damage" and "3 damage each".
  const attacks = rest.match(/\b(\d+)\s*attacks?\b(?:\s*(?:of|,|:|each|dealing))*\s*/i);
  if (attacks) {
    ability.attacks = Number(attacks[1]);
    rest = rest.replace(attacks[0], '');
  }
  const damage = rest.match(/\b(\d+)\s*(?:physical\s+|magic(?:al)?\s+)?damage\b(?:\s*[x×]\s*(\d+))?(?:\s*each)?/i);
  if (damage) {
    ability.damage = Number(damage[1]);
    if (damage[2]) ability.attacks = Number(damage[2]);
    rest = rest.replace(damage[0], '');
  }

  ability.effect = cleanEffect(rest);
  return ability;
}

/**
 * An ability written as two in one, such as "Spear/Longbow. Physical 5 ft./60
 * ft. 4 damage.", becomes one ability for each name, each with its own range
 * (Spear 5 ft., Longbow 60 ft.). With a single range, each gets that range;
 * everything else is the same. A limited one, such as "Claw/Spit (1x)",
 * shares its uses: using either spends the one use.
 * @param {ParsedAbility} ability
 * @returns {ParsedAbility[]}
 */
function splitAbility(ability) {
  // A bracketed part of the name, such as "Breath (Fire/Cold)", isn't split.
  const bracket = ability.name.indexOf(' (');
  const base = bracket < 0 ? ability.name : ability.name.slice(0, bracket);
  const suffix = bracket < 0 ? '' : ability.name.slice(bracket);
  const names = base.split('/').map((n) => n.trim()).filter(Boolean);
  if (names.length < 2) return [ability];
  const ranges = ability.range.split('/').map((r) => r.trim());
  return names.map((name, i) => ({
    ...ability,
    name: name + suffix,
    range: ranges.length === names.length ? ranges[i] : ability.range,
    sharedUses: ability.uses ? base : '',
  }));
}

/**
 * A line under the Boss Boons heading: "Wounds (level 6+). The boss takes...".
 * @returns {ParsedBoon|null}
 */
function readBoon(line) {
  const match = line.match(/^([A-Z][^.:]{0,60}?)\s*[.:]\s+(.*)$/);
  if (!match) return null;
  const level = match[1].match(BOON_LEVEL);
  return { name: match[1].trim(), minLevel: level ? Number(level[1]) : null, description: match[2].trim() };
}

/** "5 ft" → "5 ft.", "self" → "Self". */
function normalizeRange(range) {
  const feet = range.match(/^(\d+)/);
  if (feet) return `${feet[1]} ft.`;
  return capitalize(range.toLowerCase());
}

/**
 * What's left of an ability once its damage is taken out, such as " and
 * Restrained." → "Restrained.": joining words and stray punctuation at the
 * ends are dropped.
 */
function cleanEffect(text) {
  let effect = text.replace(/\s+/g, ' ').trim();
  effect = effect.replace(/^(?:[.,;:]\s*|and\s+|plus\s+|then\s+|,\s*)+/i, '');
  effect = effect.replace(/\s+([.,;])/g, '$1');
  if (/^[.,;:\s]*$/.test(effect)) return '';
  return capitalize(effect);
}

/** Check what's missing once a stat block has been read. */
function finishMonster(monster) {
  delete monster.describedLine;
  if (monster.health === null) monster.warnings.push('No Health line; health was left at the default.');
  if (!monster.chances) monster.warnings.push('No Stats line; the success chances were left at the default.');
  if (!monster.abilities.length) monster.warnings.push('No abilities were found.');
}

function firstNumber(text) {
  const match = String(text).match(/\d+/);
  return match ? Number(match[0]) : null;
}

function capitalize(text) {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/* -------------------------------------------- */
/*  Creating the actors                          */
/* -------------------------------------------- */

/**
 * The SRD boss boons by name (see boonKey), so a stat block's boon can bring
 * in the boon itself, with its automation.
 * @returns {Promise<Map<string, Item>>}
 */
export async function srdBoons() {
  const pack = game.packs.get('no-quarter.srd-monsters');
  if (!pack) return new Map();
  const docs = await pack.getDocuments({ type: 'boon' });
  return new Map(docs.map((d) => [boonKey(d.name), d]));
}

/** A boon's name in lower case, without a level note such as "(level 6+)". */
function boonKey(name) {
  return name.replace(BOON_LEVEL, '').trim().toLowerCase();
}

/** Text reduced to its letters and digits, to compare a pasted boon with the SRD's. */
function plainText(html) {
  return String(html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/**
 * Sort out a monster's boons: those under its Boss Boons heading, and any
 * ability line named after an SRD boon (such as "Wounds."), which is a boon
 * too. Each one is matched to the SRD boon of that name when there is one.
 * @param {ParsedMonster} monster
 * @param {Map<string, Item>} srd   From srdBoons
 * @returns {{abilities: ParsedAbility[], boons: ResolvedBoon[], isBoss: boolean}}
 */
export function resolveBoons(monster, srd = new Map()) {
  const abilities = [];
  const listed = [...monster.boons];
  for (const ability of monster.abilities) {
    if (srd.has(boonKey(ability.name))) listed.push({ name: ability.name, minLevel: null, description: ability.effect });
    else abilities.push(ability);
  }
  const boons = listed.map((boon) => {
    const source = srd.get(boonKey(boon.name)) ?? null;
    const differs = !!source && !!boon.description && plainText(source.system.description) !== plainText(boon.description);
    return { ...boon, source, differs };
  });
  return { abilities, boons, isBoss: monster.isBoss || boons.length > 0 };
}

/**
 * @typedef {ParsedBoon & {source: Item|null, differs: boolean}} ResolvedBoon
 * `source` is the SRD boon it was matched to; `differs` is true when the pasted
 * text isn't the same as that boon's.
 */

/**
 * The data for a monster actor and its items. A boon that matches an SRD
 * boon is a copy of it, so its automation works (the SRD text is kept); any
 * other boon is a new one with the pasted text.
 * @param {ParsedMonster} monster
 * @param {Map<string, Item>} srd   From srdBoons
 * @returns {object}
 */
export function monsterActorData(monster, srd = new Map()) {
  const { abilities, boons, isBoss } = resolveBoons(monster, srd);
  const esc = foundry.utils.escapeHTML;

  const items = abilities.map((ability, index) => ({
    name: ability.name,
    type: 'ability',
    sort: (index + 1) * 10,
    system: {
      actionType: 'full',
      damageType: ability.damageType,
      range: ability.range,
      uses: ability.uses,
      sharedUses: ability.sharedUses,
      attacks: ability.attacks,
      damage: ability.damage,
      effect: ability.effect,
    },
  }));

  boons.forEach((boon, index) => {
    const sort = (index + 1) * 10;
    if (boon.source) {
      const data = boon.source.toObject();
      delete data._id;
      data.sort = sort;
      data._stats = { ...data._stats, compendiumSource: boon.source.uuid };
      items.push(data);
      return;
    }
    items.push({
      name: boon.name,
      type: 'boon',
      sort,
      system: { description: boon.description ? `<p>${esc(boon.description)}</p>` : '', minLevel: boon.minLevel },
    });
  });

  const system = {
    level: monster.level,
    alignment: monster.alignment,
    creatureType: monster.creatureType,
    size: monster.size,
    pdr: monster.pdr,
    mdr: monster.mdr,
    isBoss,
  };
  if (monster.health !== null) system.health = { value: monster.health, max: monster.health };
  if (monster.speed !== null) system.speed = monster.speed;
  if (monster.chances) system.chances = monster.chances;
  if (monster.notes.length) system.biography = monster.notes.map((n) => `<p>${esc(n)}</p>`).join('');

  return { name: monster.name, type: 'npc', system, items };
}

/**
 * Create an actor for each parsed stat block.
 * @param {ParsedMonster[]} monsters
 * @param {{folder?: string|null}} [options]  The id of the folder to put them in
 * @returns {Promise<Actor[]>}
 */
export async function importMonsters(monsters, { folder = null } = {}) {
  const srd = await srdBoons();
  const data = monsters.map((m) => ({ ...monsterActorData(m, srd), folder }));
  return getDocumentClass('Actor').createDocuments(data);
}
