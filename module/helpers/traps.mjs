import { NOQUARTER } from './config.mjs';
import { checkingActor } from './condition-checks.mjs';
import { applyRollCosts, applyRollPenalty } from './conditions.mjs';
import { applyHit, parseConditions } from './damage.mjs';
import { askRollMode, rollSuccess } from './success.mjs';

/**
 * Setting off a trap. Its sheet posts a card with a button for each stat the
 * check can be made with. Clicking one rolls it for the token the user has
 * selected, or else their own character, and applies what the result costs.
 *
 * The card keeps its own copy of what the trap does, so changing or deleting
 * the trap doesn't change a card that has already been posted.
 */

const SCOPE = 'no-quarter';
/** The message flag holding what a posted trap does. */
const CARD_FLAG = 'trap';
/** The message flag saying which card and creature a save's result is for. */
const SAVE_FLAG = 'trapSave';

/** Saves being made on this client, so a double click doesn't roll twice. */
const saving = new Set();

/**
 * The result a degree of success counts as. A trap has nothing further for
 * criticals.
 * @param {string} degree   A key of NOQUARTER.successDegrees
 * @returns {string}
 */
export function saveDegree(degree) {
  if (degree === 'criticalSuccess') return 'extreme';
  if (degree === 'criticalFailure') return 'failure';
  return degree;
}

/**
 * Set off a trap: post its card to chat for everyone.
 * @param {Actor} trap
 * @returns {Promise<ChatMessage|undefined>}
 */
export async function triggerTrap(trap) {
  const { checkStats, outcomes, damageType, effect } = trap.system;
  if (!checkStats.size) return ui.notifications.warn('NOQUARTER.Trap.NoCheck', { localize: true });
  const esc = foundry.utils.escapeHTML;
  // In the usual order, not the order they were ticked.
  const buttons = Object.keys(NOQUARTER.stats)
    .filter((key) => checkStats.has(key))
    .map((key) => {
      const label = game.i18n.format('NOQUARTER.Trap.SaveButton', { stat: game.i18n.localize(NOQUARTER.stats[key]) });
      return `<button type="button" class="nq-trap-save" data-stat="${key}">${esc(label)}</button>`;
    })
    .join('');
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: trap }),
    content: `<div class="no-quarter-roll no-quarter-trap">
      <div class="roll-title"><strong>${esc(game.i18n.format('NOQUARTER.Trap.CardTitle', { name: trap.name }))}</strong></div>
      <div class="roll-detail">${esc(game.i18n.localize('NOQUARTER.Trap.CardHint'))}</div>
      ${buttons}
    </div>`,
    flags: { [SCOPE]: { [CARD_FLAG]: { name: trap.name, outcomes, damageType, effect } } },
  });
}

/**
 * Whether a creature has already made its save against a card.
 * @param {ChatMessage} card
 * @param {Actor} actor
 * @returns {boolean}
 */
function hasSaved(card, actor) {
  return game.messages.some((m) => {
    const save = m.getFlag(SCOPE, SAVE_FLAG);
    return save?.card === card.id && save.actor === actor.uuid;
  });
}

/**
 * Make a creature's save against a trap and apply the result. Each creature
 * saves once per card; setting the trap off again posts a new one.
 * @param {ChatMessage} card
 * @param {string} statKey   A key of NOQUARTER.stats
 * @returns {Promise<void>}
 */
async function rollTrapSave(card, statKey) {
  const trap = card.getFlag(SCOPE, CARD_FLAG);
  const actor = checkingActor();
  // A monster has a single set of chances instead of individual stats.
  const chances = actor?.type === 'npc' ? actor.system.chances : actor?.system.stats?.[statKey]?.target;
  // The trap's own token is often the one selected, and can't save.
  if (!chances) return ui.notifications.warn('NOQUARTER.Trap.NoRoller', { localize: true });
  if (!actor.isOwner && !game.users.activeGM) {
    return ui.notifications.warn(game.i18n.format('NOQUARTER.Hit.NoGM', { name: actor.name }));
  }
  const key = `${card.id}.${actor.uuid}`;
  if (saving.has(key)) return;
  if (hasSaved(card, actor)) {
    return ui.notifications.warn(game.i18n.format('NOQUARTER.Trap.AlreadySaved', { name: actor.name }));
  }

  saving.add(key);
  try {
    const label = game.i18n.format('NOQUARTER.Trap.SaveLabel', {
      stat: game.i18n.localize(NOQUARTER.stats[statKey]),
      name: trap.name,
    });
    const asked = await askRollMode({ label, chances, actor });
    if (!asked) return;
    await applyRollCosts(actor, asked);
    const { degrees } = await rollSuccess({
      actor,
      label,
      chances: applyRollPenalty(chances, asked.penalty),
      mode: asked.mode,
    });

    const degree = saveDegree(degrees[0]);
    const { damage, wounds } = trap.outcomes.find((o) => o.degree === degree);
    // Only a failure brings the trap's effect.
    const effect = degree === 'failure' ? trap.effect.trim() : '';
    const notes = effect ? [effect] : [];
    if (!damage && !wounds && !effect) notes.push(game.i18n.localize('NOQUARTER.Trap.Avoided'));
    await applyHit(actor, {
      damage,
      damageType: trap.damageType,
      wounds,
      conditions: parseConditions(effect),
      notes,
      label: trap.name,
      flags: { [SCOPE]: { [SAVE_FLAG]: { card: card.id, actor: actor.uuid } } },
    });
  } finally {
    saving.delete(key);
  }
}

/** Register the save buttons on trap cards. */
export function registerTraps() {
  Hooks.on('renderChatMessageHTML', (message, html) => {
    if (!message.getFlag(SCOPE, CARD_FLAG)) return;
    for (const button of html.querySelectorAll('.nq-trap-save')) {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        rollTrapSave(message, button.dataset.stat);
      });
    }
  });
}
