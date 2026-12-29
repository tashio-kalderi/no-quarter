import { NOQUARTER } from './config.mjs';
import { applyRollCosts, applyRollPenalty, endStatus, lowerStacks, stackCount } from './conditions.mjs';
import { statusList } from './damage.mjs';
import { askRollMode, rollSuccess } from './success.mjs';
import { TURN_STATES } from './turns.mjs';

/**
 * Ending a condition with a check. Most conditions last until the afflicted
 * creature, or another creature, uses an action to make a stat check: a
 * success ends the condition (Bleeding instead drops by 1, 2 or 3).
 *
 * The check can be started in two places:
 * - the Effects tab of the afflicted creature's sheet, where it makes the
 *   check itself;
 * - a chat card listing the creature's conditions, posted at the start of its
 *   turn or from its sheet. Anyone can click a check on the card, and it is
 *   made by the token they have selected, or else by their own character.
 *
 * A user can only change the actors they own, so a condition on anyone else
 * is ended by the GM's client.
 */

const SCOPE = 'no-quarter';
const SOCKET = `system.${SCOPE}`;
/** The message flag holding the uuid of the actor a check card is for. */
const CARD_FLAG = 'conditionChecks';

/**
 * The stats a check can be made with to end each condition. A condition that
 * isn't listed has no check: it is ended by hand or by its source.
 * @type {Object<string, string[]>}
 */
const REMOVAL_CHECKS = {
  blind: ['mind'],
  bleeding: ['mind'],
  burning: ['agility'],
  poison: ['might', 'mind'],
  restrain: ['might', 'agility'],
  slowed: ['agility', 'mind'],
  staggered: ['might', 'personality'],
  vulnerable: ['personality'],
};

/**
 * How much a check lowers the Bleeding value by for each degree of success.
 * A critical success counts as an Extreme one.
 * @type {Object<string, number>}
 */
const BLEEDING_TREATED = { regular: 1, greater: 2, extreme: 3, criticalSuccess: 3 };

/**
 * @param {string} id
 * @returns {string} A status effect's name.
 */
function conditionName(id) {
  const status = statusList().find((s) => s.id === id);
  return status ? game.i18n.localize(status.name) : id;
}

/**
 * The conditions an actor has that a check can end, in the order of
 * REMOVAL_CHECKS.
 * @param {Actor} actor
 * @returns {{id: string, name: string, value: number|null, stats: {key: string, label: string}[]}[]}
 *   `value` is the stacks of a condition that stacks, such as Bleeding, and null for the rest
 */
export function conditionChecks(actor) {
  if (!actor) return [];
  return Object.entries(REMOVAL_CHECKS)
    .filter(([id]) => actor.statuses.has(id))
    .map(([id, stats]) => ({
      id,
      name: conditionName(id),
      value: statusList().find((s) => s.id === id)?.stackable ? stackCount(actor, id) : null,
      stats: stats.map((key) => ({ key, label: game.i18n.localize(NOQUARTER.stats[key]) })),
    }));
}

/**
 * End a condition on an actor, or lower its stacks by an amount.
 * @param {Actor} actor
 * @param {string} statusId
 * @param {number|null} amount   Stacks to take off, or null to end the condition
 * @returns {Promise<void>}
 */
async function applyEnd(actor, statusId, amount) {
  if (amount) await lowerStacks(actor, statusId, amount);
  else await endStatus(actor, statusId);
}

/**
 * The actor making a check from the chat card: the user's selected token, or
 * else their own character.
 * @returns {Actor|null}
 */
export function checkingActor() {
  return canvas.tokens?.controlled[0]?.actor ?? game.user.character ?? null;
}

/**
 * Make a check to end one of an actor's conditions, and end it (or, for
 * Bleeding, lower it) on a success. The roll and the result are posted to chat.
 * @param {Actor} roller   The creature making the check
 * @param {Actor} target   The creature with the condition
 * @param {string} statusId
 * @param {string} statKey   A key of NOQUARTER.stats
 * @returns {Promise<void>}
 */
export async function rollConditionCheck(roller, target, statusId, statKey) {
  const condition = conditionName(statusId);
  if (!target.statuses.has(statusId)) {
    return ui.notifications.info(game.i18n.format('NOQUARTER.ConditionCheck.Gone', { name: target.name, condition }));
  }
  if (!target.isOwner && !game.users.activeGM) {
    return ui.notifications.warn(game.i18n.format('NOQUARTER.Hit.NoGM', { name: target.name }));
  }
  // A monster has a single set of chances instead of individual stats.
  const chances = roller.type === 'npc' ? roller.system.chances : roller.system.stats?.[statKey]?.target;
  if (!chances) return;

  const bleeding = statusId === 'bleeding';
  const label = game.i18n.format(bleeding ? 'NOQUARTER.ConditionCheck.LabelLower' : 'NOQUARTER.ConditionCheck.Label', {
    stat: game.i18n.localize(NOQUARTER.stats[statKey]),
    condition,
    name: target.name,
  });
  const asked = await askRollMode({ label, chances, actor: roller });
  if (!asked) return;
  await applyRollCosts(roller, asked);
  const { degrees } = await rollSuccess({
    actor: roller,
    label,
    chances: applyRollPenalty(chances, asked.penalty),
    mode: asked.mode,
  });
  const degree = degrees[0];
  if (!(degree in NOQUARTER.damageBonus)) return;

  // It may have ended while the check was being made.
  if (!target.statuses.has(statusId)) return;
  const amount = bleeding ? BLEEDING_TREATED[degree] : null;
  const left = amount ? Math.max(0, stackCount(target, statusId) - amount) : 0;
  if (target.isOwner) await applyEnd(target, statusId, amount);
  else game.socket.emit(SOCKET, { action: 'endCondition', actorUuid: target.uuid, statusId, amount });

  const text = left
    ? game.i18n.format('NOQUARTER.ConditionCheck.Lowered', { name: target.name, condition, value: left })
    : game.i18n.format('NOQUARTER.ConditionCheck.Ended', { name: target.name, condition });
  await ChatMessage.create(
    {
      speaker: ChatMessage.getSpeaker({ actor: roller }),
      content: `<div class="no-quarter-roll no-quarter-hit-result"><div>${foundry.utils.escapeHTML(text)}</div></div>`,
    },
    { messageMode: game.settings.get('core', 'messageMode') }
  );
}

/**
 * Post a card listing an actor's conditions that a check can end, with a
 * button for each stat. Does nothing if it has none.
 * @param {Actor} actor
 * @returns {Promise<ChatMessage|undefined>}
 */
export async function postConditionChecks(actor) {
  const checks = conditionChecks(actor);
  if (!checks.length) return;
  const esc = foundry.utils.escapeHTML;
  const rows = checks
    .map(({ id, name, value, stats }) => {
      const shown = value === null ? name : `${name} ${value}`;
      const buttons = stats
        .map(
          ({ key, label }) =>
            `<button type="button" class="nq-condition-check-button" data-status="${id}" data-stat="${key}">${esc(label)}</button>`
        )
        .join('');
      return `<div class="nq-condition-check"><span class="nq-condition-check-name">${esc(shown)}</span>${buttons}</div>`;
    })
    .join('');
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="no-quarter-roll no-quarter-condition-checks">
      <div class="roll-title"><strong>${esc(game.i18n.format('NOQUARTER.ConditionCheck.CardTitle', { name: actor.name }))}</strong></div>
      <div class="roll-detail">${esc(game.i18n.localize('NOQUARTER.ConditionCheck.CardHint'))}</div>
      ${rows}
    </div>`,
    flags: { [SCOPE]: { [CARD_FLAG]: actor.uuid } },
  });
}

/**
 * Wire up the check buttons on a rendered condition card.
 * @param {ChatMessage} message
 * @param {HTMLElement} html
 */
function activateCard(message, html) {
  const uuid = message.getFlag(SCOPE, CARD_FLAG);
  if (!uuid) return;
  for (const button of html.querySelectorAll('.nq-condition-check-button')) {
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      const target = await fromUuid(uuid);
      if (!target) return;
      const roller = checkingActor();
      if (!roller) return ui.notifications.warn('NOQUARTER.ConditionCheck.NoRoller', { localize: true });
      await rollConditionCheck(roller, target, button.dataset.status, button.dataset.stat);
    });
  }
}

/**
 * Register the condition card's buttons, the card posted at the start of a
 * combatant's turn, and the GM's side of ending conditions for other users.
 */
export function registerConditionChecks() {
  Hooks.on('renderChatMessageHTML', activateCard);

  Hooks.on('updateCombatant', (combatant, changed) => {
    if (!game.users.activeGM?.isSelf) return;
    if (changed.flags?.[SCOPE]?.turnState !== TURN_STATES.ACTIVE) return;
    if (combatant.actor) postConditionChecks(combatant.actor);
  });

  Hooks.once('ready', () => {
    game.socket.on(SOCKET, async ({ action, actorUuid, statusId, amount } = {}) => {
      if (action !== 'endCondition' || !game.users.activeGM?.isSelf) return;
      const actor = await fromUuid(actorUuid);
      if (actor) await applyEnd(actor, statusId, amount ?? null);
    });
  });
}
