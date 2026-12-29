import { endStatus, lowerStacks, raiseStacks, stackCount } from './conditions.mjs';

/**
 * Boss boons that act on their own, beyond the settings the actor checks
 * directly (wounds and advantage; see NoQuarterActor).
 */

/**
 * The status effect for Ablative Armor. Its stacks are the Greater or better
 * hits it has left; the status is what negates hits (see applyHit in
 * damage.mjs), so it can also be adjusted by hand from the Token HUD.
 */
const ABLATIVE_ARMOR = 'ablativeArmor';

/**
 * Put a boss's Ablative Armor at a number of hits, or take it off at 0.
 * @param {Actor} actor
 * @param {number} hits
 * @returns {Promise<void>}
 */
export async function setAblativeArmor(actor, hits) {
  if (!(hits > 0)) return endStatus(actor, ABLATIVE_ARMOR);
  await raiseStacks(actor, ABLATIVE_ARMOR, hits);
  await lowerStacks(actor, ABLATIVE_ARMOR, stackCount(actor, ABLATIVE_ARMOR) - hits);
}

// One recharge at a time for each boss, so that several hits in a row each
// get their own choice, made against the uses left after the one before.
const queues = new Map();

/**
 * A boss with a boon that recharges abilities (Invigorate) took damage: give
 * back one use of one of its limited-use abilities. With several spent, the GM
 * picks which; with none spent, nothing happens. Run on the active GM's client.
 * @param {Actor} actor   The boss
 * @param {Item} boon     The boon that recharges
 */
export function invigorate(actor, boon) {
  const key = actor.uuid;
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.then(() => rechargeOne(actor, boon)).catch((err) => console.error(err));
  queues.set(key, next);
  next.then(() => {
    if (queues.get(key) === next) queues.delete(key);
  });
}

/**
 * The boss's limited-use abilities with at least one use spent.
 * @param {Actor} actor
 * @returns {Item[]}
 */
function spentAbilities(actor) {
  const spent = actor.items.filter((i) => i.type === 'ability' && i.system.uses && i.system.remaining < i.system.uses);
  // Abilities that share their uses are one choice: the first of them stands for the group.
  return spent.filter((i) => !i.system.sharedWith.some((other) => spent.indexOf(other) > -1 && spent.indexOf(other) < spent.indexOf(i)));
}

/**
 * An ability's name, with the others that share its uses: "Claw/Spit".
 * @param {Item} ability
 * @returns {string}
 */
function groupName(ability) {
  return [ability, ...ability.system.sharedWith].map((a) => a.name).join('/');
}

/**
 * @param {Actor} actor
 * @param {Item} boon
 */
async function rechargeOne(actor, boon) {
  const spent = spentAbilities(actor);
  if (!spent.length) return;
  const ability = spent.length === 1 ? spent[0] : await chooseAbility(actor, boon, spent);
  // The choice may have taken a while: check it still has a use to give back.
  if (!ability || !spentAbilities(actor).includes(ability)) return;

  const { uses, used } = ability.system;
  // `used` can be above `uses` if the maximum was lowered; count from the maximum.
  await ability.setUsesSpent({ 'system.used': Math.min(used, uses) - 1 });

  const esc = foundry.utils.escapeHTML;
  const text = game.i18n.format('NOQUARTER.Invigorate.Regained', {
    name: actor.name,
    ability: groupName(ability),
    remaining: ability.system.remaining,
    uses,
  });
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="no-quarter-roll">
      <div class="roll-title"><strong>${esc(boon.name)}</strong></div>
      <div>${esc(text)}</div>
    </div>`,
    whisper: ChatMessage.getWhisperRecipients('GM'),
  });
}

/**
 * Ask the GM which spent ability regains a use.
 * @param {Actor} actor
 * @param {Item} boon
 * @param {Item[]} spent
 * @returns {Promise<Item|null>}   Null if the dialog was closed
 */
async function chooseAbility(actor, boon, spent) {
  const esc = foundry.utils.escapeHTML;
  const options = spent.map((a) => {
    const label = `${groupName(a)} (${a.system.remaining}/${a.system.uses})`;
    return `<option value="${a.id}">${esc(label)}</option>`;
  });
  const id = await foundry.applications.api.DialogV2.prompt({
    window: { title: `${boon.name}: ${actor.name}`, icon: 'fa-solid fa-battery-half' },
    content: `<p>${esc(game.i18n.format('NOQUARTER.Invigorate.Choose', { name: actor.name }))}</p>
      <select name="ability" autofocus>${options.join('')}</select>`,
    ok: { label: 'NOQUARTER.Invigorate.Recharge', callback: (event, button) => button.form.elements.ability.value },
    rejectClose: false,
  });
  return id ? actor.items.get(id) ?? null : null;
}
