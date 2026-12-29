import { isBeneficial, raiseStacks, removeStack, stackCount } from './conditions.mjs';
import { durationText } from './durations.mjs';

/**
 * Applying a hit from its chat card. Every attack that hits shows its damage
 * and the conditions it inflicts in a block that can be dragged onto a token
 * or an actor sheet. Dropping it takes the target's PDR or MDR off the damage
 * (less any the hit ignores, from an ability such as Bludgeon),
 * rolls any condition's stacks for that target (so each target of an area
 * attack gets their own duration) and applies the result. A spell that lasts is
 * dragged the same way, and puts its name and duration on the target's Effects
 * tab.
 *
 * A user can only change the actors they own, so a hit dropped on anyone else
 * is passed to the GM's client to apply.
 */

const SCOPE = 'no-quarter';
const SOCKET = `system.${SCOPE}`;
/** The `type` of a hit's drag data. */
const DRAG_TYPE = 'NoQuarterHit';

/** The damage reduction field for each damage type. */
const REDUCTIONS = {
  physical: { field: 'effectivePdr', label: 'PDR' },
  magic: { field: 'effectiveMdr', label: 'MDR' },
};

/**
 * Status effects that are never read out of an ability's effect text, either
 * because they aren't conditions (Dead, the targeting and shield markers) or
 * because the word is too common to mean the condition (Fly).
 */
const NOT_INFLICTED = new Set([
  'dead', 'target', 'eye', 'upgrade', 'downgrade', 'fly', 'hover', 'burrow', 'invisible',
  'regen', 'degen', 'fireShield', 'coldShield', 'magicShield', 'holyShield',
  'ablativeArmor',
]);

/** The degrees of success that get through Ablative Armor, and wear it down. */
const PIERCES_ARMOR = new Set(['greater', 'extreme', 'criticalSuccess']);

/** A number or a dice formula such as 1d4 or 2d6+1. */
const FORMULA = /^(?:\d+d\d+(?:[+-]\d+)?|\d+)$/i;

/** How many words after a condition its stacks can be written, as in "Poisoned for 1d4 turns". */
const FORMULA_REACH = 3;

/* -------------------------------------------- */
/*  Reading conditions from effect text          */
/* -------------------------------------------- */

/** @returns {object[]} Every status effect. */
export function statusList() {
  return Array.isArray(CONFIG.statusEffects) ? CONFIG.statusEffects : Object.values(CONFIG.statusEffects);
}

/**
 * The forms a word is matched by: itself, and without an -ed or -ing ending,
 * so that "Poisoned" matches Poison and "Stunned" matches Stun.
 * @param {string} word
 * @returns {Set<string>}
 */
function wordForms(word) {
  const lower = word.toLowerCase();
  const forms = new Set([lower]);
  for (const suffix of ['ing', 'ed']) {
    if (!lower.endsWith(suffix) || lower.length < suffix.length + 3) continue;
    const stem = lower.slice(0, -suffix.length);
    forms.add(stem);
    if (stem.at(-1) === stem.at(-2)) forms.add(stem.slice(0, -1));
  }
  return forms;
}

/**
 * Map every form of every single-word status name (and id) to its status id.
 * @returns {Map<string, string>}
 */
function conditionLookup() {
  const lookup = new Map();
  for (const status of statusList()) {
    if (!status.id || NOT_INFLICTED.has(status.id)) continue;
    for (const name of [status.id, game.i18n.localize(status.name ?? '')]) {
      if (!/^[a-z]+$/i.test(name)) continue;
      for (const form of wordForms(name)) if (!lookup.has(form)) lookup.set(form, status.id);
    }
  }
  return lookup;
}

/**
 * @param {string} id
 * @returns {boolean} Whether a status stacks (see conditions.mjs).
 */
function isStackable(id) {
  return !!statusList().find((s) => s.id === id)?.stackable;
}

/**
 * The conditions a monster ability's effect text inflicts, such as "Poisoned
 * for 1d4 turns" or "2 stacks of Bleeding". A stacking condition takes the
 * number or dice formula written just after it, or one followed by "stacks"
 * just before it, and 1 when there is none. Other conditions are just on.
 * @param {string} text
 * @returns {{id: string, formula: string|null}[]}  `formula` is null for a condition that doesn't stack
 */
export function parseConditions(text) {
  if (!text) return [];
  const lookup = conditionLookup();
  const found = new Map();
  for (const sentence of text.split(/[.;\n]/)) {
    const words = sentence.replace(/\s*([+-])\s*/g, '$1').match(/\d+d\d+(?:[+-]\d+)?|\d+|[a-z]+/gi) ?? [];
    // The condition a following formula belongs to, and where it was named.
    let current = null;
    let currentAt = -1;
    // A formula followed by "stacks", waiting for the condition it's for.
    let pending = null;
    words.forEach((word, i) => {
      if (FORMULA.test(word)) {
        if (current && !current.formula && i - currentAt <= FORMULA_REACH) current.formula = word;
        else if (/^stacks?$/i.test(words[i + 1] ?? '')) pending = word;
        return;
      }
      const id = [...wordForms(word)].map((form) => lookup.get(form)).find(Boolean);
      if (!id) return;
      current = found.get(id) ?? { id, formula: null };
      currentAt = i;
      if (pending && !current.formula) current.formula = pending;
      pending = null;
      found.set(id, current);
    });
  }
  return [...found.values()].map(({ id, formula }) => ({ id, formula: isStackable(id) ? (formula ?? '1') : null }));
}

/**
 * The damage type of a character's basic attack: Melee and Ranged are
 * physical, Magic is magical.
 * @param {string} basicKey
 * @returns {string}  A key of NOQUARTER.damageTypes, or '' for none
 */
export function basicDamageType(basicKey) {
  if (!basicKey) return '';
  return basicKey === 'magic' ? 'magic' : 'physical';
}

/* -------------------------------------------- */
/*  Chat card                                    */
/* -------------------------------------------- */

/**
 * @param {string} id
 * @returns {string} A status effect's name.
 */
export function conditionName(id) {
  const status = statusList().find((s) => s.id === id);
  return status ? game.i18n.localize(status.name) : id;
}

/**
 * The lines under a hit's damage listing the conditions it gives: "Grants" for
 * buffs such as Blessed and "Inflicts" for the rest (see isBeneficial).
 * @param {{id: string, formula: string|null}[]} conditions
 * @returns {string}
 */
export function conditionsHtml(conditions) {
  if (!conditions?.length) return '';
  const line = (list, key) => {
    if (!list.length) return '';
    const names = list
      .map(({ id, formula }) => (formula && formula !== '1' ? `${conditionName(id)} (${formula})` : conditionName(id)))
      .join(', ');
    return `<div class="roll-inflicts">${game.i18n.localize(key)}: ${foundry.utils.escapeHTML(names)}</div>`;
  };
  const buffs = conditions.filter(({ id }) => isBeneficial(id));
  const debuffs = conditions.filter(({ id }) => !isBeneficial(id));
  return line(buffs, 'NOQUARTER.Hit.Grants') + line(debuffs, 'NOQUARTER.Hit.Inflicts');
}

/**
 * The line for a spell that lasts, such as "Flight, lasts 10 minutes".
 * @param {{name: string, duration: {value: number, units: string}}|null} effect
 * @returns {string}
 */
export function effectHtml(effect) {
  if (!effect) return '';
  const text = game.i18n.format('NOQUARTER.Hit.Lasts', { name: effect.name, duration: durationText(effect.duration) });
  return `<div class="roll-lasts">${foundry.utils.escapeHTML(text)}</div>`;
}

/**
 * Make the hits in a rendered roll card draggable. Their data is kept in the
 * message's flags (see rollSuccess), indexed by each block's `data-hit`.
 * @param {ChatMessage} message
 * @param {HTMLElement} html
 */
function makeHitsDraggable(message, html) {
  const hits = message.getFlag(SCOPE, 'hits');
  if (!hits) return;
  for (const element of html.querySelectorAll('.roll-hit[data-hit]')) {
    const hit = hits[element.dataset.hit];
    if (!hit) continue;
    element.draggable = true;
    element.dataset.tooltip = game.i18n.localize('NOQUARTER.Hit.DragHint');
    element.addEventListener('dragstart', (event) => {
      event.stopPropagation();
      event.dataTransfer.setData('text/plain', JSON.stringify({ type: DRAG_TYPE, ...hit }));
    });
  }
}

/* -------------------------------------------- */
/*  Applying a hit                               */
/* -------------------------------------------- */

/**
 * Ask whether damage with no type of its own is physical or magical.
 * @returns {Promise<string|null>}  Null if the dialog is closed.
 */
function askDamageType() {
  const types = CONFIG.NOQUARTER.damageTypes;
  return foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.localize('NOQUARTER.Hit.AskType') },
    content: `<p>${game.i18n.localize('NOQUARTER.Hit.AskTypePrompt')}</p>`,
    buttons: Object.entries(types).map(([action, label], i) => ({
      action,
      label: game.i18n.localize(label),
      default: i === 0,
    })),
    rejectClose: false,
  });
}

/**
 * Apply a hit to an actor: its damage less the actor's damage reduction, and
 * its conditions, with their stacks rolled for this actor. The result is posted
 * to chat.
 *
 * Ablative Armor (a boss boon) negates a plain success that would harm the
 * actor, and loses one of its hits to each better one, which applies in full.
 * A trap (see helpers/traps.mjs) can also give wounds outright, add lines of
 * its own to the message, and put flags on it.
 * @param {Actor} actor
 * @param {{degree?: string, damage: number|null, damageType: string, conditions: {id: string, formula: string|null}[], ignoreDr?: number, effect?: object|null, wounds?: number, notes?: string[], flags?: object, label: string}} hit
 */
export async function applyHit(actor, hit) {
  if (!actor) return;
  // A trap has no health.
  if (!actor.system.health) {
    return ui.notifications.warn(game.i18n.format('NOQUARTER.Hit.NoHealth', { name: actor.name }));
  }
  if (!actor.isOwner && !game.users.activeGM) {
    return ui.notifications.warn(game.i18n.format('NOQUARTER.Hit.NoGM', { name: actor.name }));
  }

  let damage = 0;
  const lines = [];
  const esc = foundry.utils.escapeHTML;

  // Only a hit that does harm meets the armor, not a buff from an ally. One
  // from a card made before hits kept their degree applies as usual.
  const harmful = hit.damage > 0 || !!hit.conditions?.some(({ id }) => !isBeneficial(id));
  const armored = harmful && actor.statuses.has('ablativeArmor');
  const wearsArmor = armored && PIERCES_ARMOR.has(hit.degree);
  if (armored && hit.degree === 'regular') {
    hit = { ...hit, damage: 0, conditions: [], effect: null };
    lines.push(esc(game.i18n.localize('NOQUARTER.AblativeArmor.Negated')));
  }

  // Damage reduction takes off the damage, never below 0.
  if (hit.damage > 0) {
    const damageType = hit.damageType || (await askDamageType());
    if (!damageType) return;
    const reduction = REDUCTIONS[damageType];
    // An ability such as Bludgeon ignores some of it, never below 0.
    const fullDr = Number(actor.system[reduction?.field]) || 0;
    const ignored = Math.min(fullDr, Math.max(0, Number(hit.ignoreDr) || 0));
    const dr = fullDr - ignored;
    damage = Math.max(0, hit.damage - dr);
    // Vulnerability adds its value to any hit that deals damage, after and
    // ignoring damage reduction, so it applies even when DR takes the rest to 0.
    const vulnerability = stackCount(actor, 'vulnerable');
    damage += vulnerability;
    const type = game.i18n.localize(CONFIG.NOQUARTER.damageTypes[damageType]);
    const ignoredNote = ignored
      ? `, ${game.i18n.format('NOQUARTER.Hit.DrIgnored', { value: ignored, label: reduction.label })}`
      : '';
    const steps = [];
    if (fullDr) steps.push(` − ${dr} ${reduction.label}${ignoredNote}`);
    // Show where DR stopped at 0, so "2 − 3 PDR + 2 Vulnerability" doesn't read as 1.
    if (vulnerability && hit.damage < dr) steps.push(' = 0');
    if (vulnerability) {
      steps.push(` + ${game.i18n.format('NOQUARTER.Hit.VulnerabilityAdded', { value: vulnerability })}`);
    }
    const breakdown = steps.length ? ` (${hit.damage}${steps.join('')})` : '';
    lines.push(`${esc(game.i18n.format('NOQUARTER.Hit.Damage', { damage, type }))}${esc(breakdown)}`);
  }

  // Wounds given outright skip health and damage reduction. A monster that
  // doesn't use wounds has none to gain, so that's left to the GM.
  const wounds = actor.usesWounds ? (hit.wounds ?? 0) : 0;
  if (hit.wounds) {
    const key = wounds ? 'NOQUARTER.Hit.TakesWounds' : 'NOQUARTER.Hit.NoWounds';
    lines.push(esc(game.i18n.format(key, { count: hit.wounds })));
  }

  // Each target rolls its own stacks. They don't add to the stacks it already
  // has: the larger number applies (see raiseStacks).
  const rolls = [];
  const stacks = [];
  for (const { id, formula } of hit.conditions ?? []) {
    let count = null;
    const rolled = /d/i.test(formula ?? '');
    if (formula) {
      const roll = await new Roll(formula).evaluate();
      if (rolled) rolls.push(roll);
      count = Math.max(0, roll.total);
      if (!count) continue;
    }
    stacks.push({ id, count });
    const name = conditionName(id);
    const shown = count === null ? name : `${name} ×${count}${rolled ? ` (${formula})` : ''}`;
    // A condition that doesn't stack is either already on or not.
    const current = count === null ? 0 : stackCount(actor, id);
    let key;
    if (count === null) key = actor.statuses.has(id) ? 'NOQUARTER.Hit.AlreadyHas' : 'NOQUARTER.Hit.Gains';
    else key = current >= count ? 'NOQUARTER.Hit.Stays' : current ? 'NOQUARTER.Hit.Raised' : 'NOQUARTER.Hit.Gains';
    lines.push(esc(game.i18n.format(key, { condition: shown, current })));
  }
  if (hit.effect) {
    const { name, duration } = hit.effect;
    lines.push(esc(game.i18n.format('NOQUARTER.Hit.GainsSpell', { name, duration: durationText(duration) })));
  }
  if (wearsArmor) {
    const left = stackCount(actor, 'ablativeArmor') - 1;
    const key = left <= 0 ? 'Broken' : left === 1 ? 'WornOne' : 'WornMany';
    lines.push(esc(game.i18n.format(`NOQUARTER.AblativeArmor.${key}`, { count: left })));
  }
  for (const note of hit.notes ?? []) lines.push(esc(note));
  if (!lines.length) return;

  const changes = { damage, stacks, effect: hit.effect ?? null, wearsArmor, wounds };
  if (actor.isOwner) await applyChanges(actor, changes);
  else game.socket.emit(SOCKET, { action: 'applyHit', actorUuid: actor.uuid, changes });

  await ChatMessage.create(
    {
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="no-quarter-roll no-quarter-hit-result">
        <div class="roll-title"><strong>${esc(actor.name)}</strong> <span class="roll-chances">(${esc(hit.label ?? '')})</span></div>
        ${lines.map((line) => `<div>${line}</div>`).join('')}
      </div>`,
      rolls,
      flags: hit.flags ?? {},
      sound: rolls.length ? CONFIG.sounds.dice : undefined,
    },
    { messageMode: game.settings.get('core', 'messageMode') }
  );
}

/**
 * Change an actor for a hit whose damage and stacks are already worked out.
 * Health is changed directly, so that the wound rules carry any damage beyond
 * 0 over (see NoQuarterActor#_preUpdate).
 * @param {Actor} actor
 * @param {{damage: number, stacks: {id: string, count: number|null}[], effect?: object|null, wearsArmor?: boolean, wounds?: number}} changes
 */
async function applyChanges(actor, { damage, stacks, effect, wearsArmor, wounds = 0 }) {
  if (damage > 0) await actor.update({ 'system.health.value': actor.system.health.value - damage });
  if (wounds > 0) await actor.update({ 'system.wounds': actor.system.wounds + wounds });
  for (const { id, count } of stacks) {
    if (count === null) await actor.toggleStatusEffect(id, { active: true });
    else await raiseStacks(actor, id, count);
  }
  if (effect) await applySpellEffect(actor, effect);
  if (wearsArmor) await removeStack(actor, 'ablativeArmor');
}

/**
 * Put a spell on an actor as a temporary effect. Casting it on them again
 * replaces it, so its time starts over. The time left is counted in world
 * time, or in rounds for a spell that lasts rounds.
 * @param {Actor} actor
 * @param {{name: string, img: string, origin: string|null, duration: {value: number, units: string}}} effect
 */
async function applySpellEffect(actor, { name, img, origin, duration }) {
  const previous = actor.effects.filter((e) => e.getFlag(SCOPE, 'spell') === name).map((e) => e.id);
  await actor.createEmbeddedDocuments('ActiveEffect', [
    {
      name,
      img,
      origin,
      // Without an expiry event it ends when its time is up, not at a turn's start.
      duration: { value: duration.value, units: duration.units, expiry: null },
      flags: { [SCOPE]: { spell: name } },
    },
  ]);
  if (previous.length) await actor.deleteEmbeddedDocuments('ActiveEffect', previous);
}

/**
 * When a spell's time is up, take it off the creature and say so in chat.
 * Foundry marks effects as expired as the world clock moves on; this runs on
 * the GM's client, and leaves effects that aren't spells alone.
 * @param {ActiveEffect} effect
 * @param {object} changed
 */
async function removeExpiredSpell(effect, changed) {
  if (!game.users.activeGM?.isSelf || !changed.duration?.expired || !effect.getFlag(SCOPE, 'spell')) return;
  const actor = effect.parent;
  if (!actor?.effects.has(effect.id)) return;
  await effect.delete();
  const esc = foundry.utils.escapeHTML;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="no-quarter-roll no-quarter-hit-result">
      <div class="roll-title"><strong>${esc(actor.name)}</strong></div>
      <div>${esc(game.i18n.format('NOQUARTER.Spell.Expired', { name: effect.name }))}</div>
    </div>`,
  });
}

/**
 * The token under a point on the canvas, the top one where several overlap.
 * @param {number} x
 * @param {number} y
 * @returns {Token|undefined}
 */
function tokenAt(x, y) {
  return canvas.tokens.placeables
    .filter((t) => t.visible && t.bounds.contains(x, y))
    .sort((a, b) => a.document.elevation - b.document.elevation || a.document.sort - b.document.sort)
    .at(-1);
}

/**
 * Pick the fields of a hit out of dropped data.
 * @param {object} data
 */
function hitFromDrop(data) {
  return {
    degree: data.degree ?? '',
    damage: Number(data.damage) || 0,
    damageType: data.damageType ?? '',
    conditions: Array.isArray(data.conditions) ? data.conditions : [],
    ignoreDr: Number(data.ignoreDr) || 0,
    effect: data.effect?.name && data.effect.duration ? data.effect : null,
    label: data.label ?? '',
  };
}

/**
 * Register the hooks that make hits draggable and apply them where they are
 * dropped, and the GM's side of applying hits for other users.
 */
export function registerHits() {
  Hooks.on('renderChatMessageHTML', makeHitsDraggable);
  Hooks.on('updateActiveEffect', removeExpiredSpell);

  Hooks.on('dropCanvasData', (canvas, data) => {
    if (data.type !== DRAG_TYPE) return;
    const token = tokenAt(data.x, data.y);
    if (token) applyHit(token.actor, hitFromDrop(data));
    else ui.notifications.warn('NOQUARTER.Hit.NoToken', { localize: true });
    return false;
  });

  Hooks.on('dropActorSheetData', (actor, sheet, data) => {
    if (data.type !== DRAG_TYPE) return;
    applyHit(actor, hitFromDrop(data));
    return false;
  });

  Hooks.once('ready', () => {
    game.socket.on(SOCKET, async ({ action, actorUuid, changes } = {}) => {
      if (action !== 'applyHit' || !game.users.activeGM?.isSelf) return;
      const actor = await fromUuid(actorUuid);
      if (actor) await applyChanges(actor, changes);
    });
  });
}
