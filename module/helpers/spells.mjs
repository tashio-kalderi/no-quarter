/**
 * Spells from abilities. An ability with a spell mode (see
 * NOQUARTER.spellModes) gives a character spells as it ranks up:
 *
 * - "rank": every spell of the ability up to its rank is added, and those
 *   above it are taken away when it ranks down (Alter Form).
 * - "choice": the player picks one of its spells for each rank, and picks
 *   which to give up when it ranks down (Hedge Magic).
 *
 * An ability's spells are the spell items, in any Item compendium or the
 * world, whose ability is the ability's name. Spells added this way remember
 * the ability that gave them, so a renamed copy still counts.
 */

import { describedDurations, parseDuration } from './durations.mjs';

const esc = (text) => foundry.utils.escapeHTML(text);

/**
 * Every spell an ability can give, one per name (compendiums first, then the
 * world), sorted by rank and name.
 * @param {string} abilityName
 * @returns {Promise<{uuid: string, name: string, img: string, rank: number}[]>}
 */
export async function spellPool(abilityName) {
  const target = abilityName.trim().toLowerCase();
  const byName = new Map();
  const add = (entry) => {
    if (entry.type !== 'spell') return;
    if ((entry.system?.ability ?? '').trim().toLowerCase() !== target) return;
    const key = entry.name.toLowerCase();
    if (byName.has(key)) return;
    byName.set(key, {
      uuid: entry.uuid,
      name: entry.name,
      img: entry.img || Item.implementation.DEFAULT_ICON,
      rank: entry.system?.rank ?? 0,
    });
  };
  for (const pack of game.packs.filter((p) => p.documentName === 'Item' && p.visible)) {
    const index = await pack.getIndex({ fields: ['type', 'img', 'system.ability', 'system.rank'] });
    for (const entry of index) add(entry);
  }
  for (const item of game.items) if (item.visible) add(item);
  return [...byName.values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
}

/**
 * The spells on a character that came from an ability.
 * @param {Item} ability
 * @returns {Item[]}
 */
export function abilitySpells(ability) {
  return ability.actor?.items.filter((i) => i.type === 'spell' && i.system.abilityId === ability.id) ?? [];
}

/**
 * How many spells a "choice" ability is still owed (positive) or has too
 * many of (negative) for its rank.
 * @param {Item} ability
 * @returns {number}
 */
export function spellChoicesPending(ability) {
  if (ability.system.spellMode !== 'choice') return 0;
  return (ability.system.rank ?? 0) - abilitySpells(ability).length;
}

/**
 * Give a character's ability the spells its rank calls for, and take away
 * those it no longer has the rank for. A "choice" ability asks which ones.
 * @param {Item} ability
 * @returns {Promise<void>}
 */
export async function syncSpells(ability) {
  const actor = ability.actor;
  const mode = ability.system.spellMode;
  if (actor?.type !== 'character' || !mode) return;
  const rank = ability.system.rank ?? 0;
  const owned = abilitySpells(ability);

  // Not taken (or taken down to 0): no spells.
  if (rank < 1) {
    if (owned.length) await actor.deleteEmbeddedDocuments('Item', owned.map((i) => i.id));
    return;
  }

  const pool = (await spellPool(ability.name)).filter((s) => s.rank <= rank);
  const ownedNames = new Set(owned.map((i) => i.name.toLowerCase()));

  if (mode === 'rank') {
    const remove = owned.filter((i) => i.system.rank > rank).map((i) => i.id);
    if (remove.length) await actor.deleteEmbeddedDocuments('Item', remove);
    const add = pool.filter((s) => !ownedNames.has(s.name.toLowerCase()));
    await addSpells(ability, add);
    return;
  }

  // "choice": one spell per rank. Spells above the rank go first.
  const tooHigh = owned.filter((i) => i.system.rank > rank);
  if (tooHigh.length) await actor.deleteEmbeddedDocuments('Item', tooHigh.map((i) => i.id));
  const kept = owned.filter((i) => i.system.rank <= rank);
  const pending = rank - kept.length;
  if (pending > 0) {
    const options = pool.filter((s) => !ownedNames.has(s.name.toLowerCase()));
    if (!options.length) return;
    const picked = await pickSpells(ability, options, Math.min(pending, options.length), 'add');
    if (picked?.length) await addSpells(ability, options.filter((s) => picked.includes(s.uuid)));
  } else if (pending < 0) {
    const options = kept.map((i) => ({ uuid: i.id, name: i.name, img: i.img, rank: i.system.rank }));
    const picked = await pickSpells(ability, options, -pending, 'remove');
    if (picked?.length) await actor.deleteEmbeddedDocuments('Item', picked);
  }
}

/**
 * Add spells from the pool to an ability's character, linked to the ability.
 * @param {Item} ability
 * @param {{uuid: string}[]} spells
 * @returns {Promise<void>}
 */
async function addSpells(ability, spells) {
  if (!spells.length) return;
  const data = [];
  for (const { uuid } of spells) {
    const spell = await fromUuid(uuid);
    if (!spell) continue;
    const copy = spell.inCompendium ? game.items.fromCompendium(spell, { clearFolder: true }) : spell.toObject();
    delete copy._id;
    foundry.utils.setProperty(copy, 'system.abilityId', ability.id);
    foundry.utils.setProperty(copy, 'system.ability', copy.system?.ability || ability.name);
    data.push(copy);
  }
  if (data.length) await ability.actor.createEmbeddedDocuments('Item', data);
}

/**
 * Ask which spells to take or give up. The player can tick up to `count`;
 * closing the dialog or ticking fewer leaves the rest for later, from the
 * Spells tab.
 * @param {Item} ability
 * @param {{uuid: string, name: string, img: string, rank: number}[]} options
 * @param {number} count
 * @param {'add'|'remove'} mode
 * @returns {Promise<string[]|null>}   The picked options' uuids (spell ids when removing)
 */
async function pickSpells(ability, options, count, mode) {
  const key = mode === 'add' ? 'Choose' : 'Remove';
  const rows = options
    .map(
      (s) => `<label class="checkbox spell-choice">
        <input type="checkbox" name="spell" value="${esc(s.uuid)}"/>
        <img src="${esc(s.img)}" width="24" height="24" alt=""/>
        <span>${esc(s.name)}</span>
      </label>`
    )
    .join('');
  return foundry.applications.api.DialogV2.prompt({
    window: { title: ability.name, icon: 'fa-solid fa-wand-sparkles' },
    classes: ['no-quarter', 'spell-picker'],
    content: `<p>${game.i18n.format(`NOQUARTER.Spell.${key}Prompt`, { name: esc(ability.name), count })}</p>
      <div class="spell-choices">${rows}</div>`,
    ok: {
      label: `NOQUARTER.Spell.${key}`,
      callback: (event, button) => [...button.form.querySelectorAll('input[name="spell"]:checked')].map((i) => i.value),
    },
    // No more than `count` can be ticked.
    render: (event, dialog) => {
      const boxes = [...dialog.element.querySelectorAll('input[name="spell"]')];
      const limit = () => {
        const full = boxes.filter((b) => b.checked).length >= count;
        for (const box of boxes) box.disabled = full && !box.checked;
      };
      for (const box of boxes) box.addEventListener('change', limit);
    },
    rejectClose: false,
  });
}

/**
 * The spells a character can cast with an ability, by rank and name: those it
 * gave, and any others that name it as theirs.
 * @param {Item} ability
 * @returns {Item[]}
 */
export function castableSpells(ability) {
  return (ability.actor?.items.filter((i) => i.type === 'spell' && i.system.sourceAbility === ability) ?? []).sort(
    (a, b) => a.system.rank - b.system.rank || a.name.localeCompare(b.name)
  );
}

/**
 * Ask which of an ability's spells to cast. Each is a button with its
 * description as a tooltip; one above the ability's rank can't be picked.
 * @param {Item} ability
 * @param {Item[]} spells
 * @returns {Promise<Item|null>}   Null if the dialog is closed
 */
export async function askSpell(ability, spells) {
  const id = await foundry.applications.api.DialogV2.wait({
    window: { title: ability.name, icon: 'fa-solid fa-wand-sparkles' },
    classes: ['no-quarter', 'spell-cast-picker'],
    content: `<p>${game.i18n.localize('NOQUARTER.Spell.CastPrompt')}</p>`,
    buttons: spells.map((s) => ({
      action: s.id,
      label: game.i18n.format('NOQUARTER.Spell.CastOption', { name: s.name, rank: s.system.rank, cost: s.system.cost }),
      tooltip: `${s.name}: ${spellNote(s)}`,
      disabled: !s.system.available,
    })),
    rejectClose: false,
  });
  return spells.find((s) => s.id === id) ?? null;
}

/**
 * Post a spell's description to chat without casting it.
 * @param {Item} spell
 * @returns {Promise<ChatMessage>}
 */
export async function postSpell(spell) {
  const description = await foundry.applications.ux.TextEditor.implementation.enrichHTML(spell.system.description, {
    secrets: spell.isOwner,
    rollData: spell.getRollData(),
    relativeTo: spell,
  });
  return ChatMessage.create(
    {
      speaker: ChatMessage.getSpeaker({ actor: spell.actor }),
      content: `<div class="no-quarter-roll">
        <div class="roll-title"><strong>${esc(spell.name)}</strong> <span class="roll-chances">(${esc(spellTag(spell))})</span></div>
        <div class="roll-effect">${description}</div>
      </div>`,
    },
    { messageMode: game.settings.get('core', 'messageMode') }
  );
}

/**
 * The spell's ability and rank as shown after its name, such as
 * "Alter Form, rank 2".
 * @param {Item} spell
 * @returns {string}
 */
export function spellTag(spell) {
  const ability = spell.system.sourceAbility?.name ?? spell.system.ability;
  const rank = game.i18n.format('NOQUARTER.Spell.RankTag', { rank: spell.system.rank });
  return [ability, rank].filter(Boolean).join(', ');
}

/**
 * How long a spell lasts at each degree of success: as set on the spell, or
 * else as its description says. Null for one that doesn't last, such as Teleport.
 * @param {Item} spell
 * @returns {{regular: object|null, greater: object|null, extreme: object|null}}
 */
export function spellDurations(spell) {
  const described = describedDurations(spellNote(spell));
  const set = spell.system.duration;
  const regular = parseDuration(set.regular) ?? described.regular;
  const greater = parseDuration(set.greater) ?? described.greater ?? regular;
  return { regular, greater, extreme: parseDuration(set.extreme) ?? described.extreme ?? greater };
}

/**
 * What a successful casting leaves on its target, dragged there from the chat
 * card (see helpers/damage.mjs). A critical success lasts as long as the best
 * tier the roll could reach.
 * @param {Item} spell
 * @param {string} degree   A key of NOQUARTER.successDegrees
 * @param {{regular: number, greater: number, extreme: number}} chances
 * @returns {{name: string, img: string, origin: string|null, duration: {value: number, units: string}}|null}
 *   Null on a failure, or for a spell that doesn't last
 */
export function spellEffect(spell, degree, chances) {
  const tier =
    degree === 'criticalSuccess' ? (chances.extreme ? 'extreme' : chances.greater ? 'greater' : 'regular') : degree;
  const duration = spellDurations(spell)[tier];
  if (!duration) return null;
  return { name: spell.name, img: spell.img, origin: spell.actor?.uuid ?? null, duration };
}

/**
 * A spell's description as plain text, for under its roll.
 * @param {Item} spell
 * @returns {string}
 */
export function spellNote(spell) {
  const div = document.createElement('div');
  div.innerHTML = spell.system.description ?? '';
  return div.textContent.trim();
}
