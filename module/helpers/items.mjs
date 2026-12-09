/**
 * Charged items, such as the healing inscriptions: each use takes an action
 * and spends one of the item's uses. When the last one is spent, one of the
 * item is used up: the next in the stack starts with full uses, and the last
 * is removed.
 */

const SCOPE = 'no-quarter';
const SOCKET = `system.${SCOPE}`;

/**
 * The creatures an item can be used on: the user's own character first, then
 * the tokens they have targeted.
 * @param {Actor} actor   The item's owner
 * @returns {Actor[]}
 */
function itemTargets(actor) {
  const actors = [actor];
  for (const token of game.user.targets) {
    if (token.actor && !actors.includes(token.actor)) actors.push(token.actor);
  }
  return actors;
}

/**
 * Ask which creature the item is used on. Targeted tokens come first, so a
 * player who targeted someone only has to confirm.
 * @param {Item} item
 * @returns {Promise<Actor|null>}   Null if the dialog was closed
 */
async function chooseTarget(item) {
  const actors = itemTargets(item.actor);
  const esc = foundry.utils.escapeHTML;
  const selected = actors.length > 1 ? 1 : 0;
  const options = actors.map((a, i) => {
    const label = a === item.actor ? game.i18n.format('NOQUARTER.ItemUse.Self', { name: a.name }) : a.name;
    return `<option value="${i}" ${i === selected ? 'selected' : ''}>${esc(label)}</option>`;
  });
  const index = await foundry.applications.api.DialogV2.prompt({
    window: { title: item.name, icon: 'fa-solid fa-hand-sparkles' },
    content: `<p>${esc(game.i18n.format('NOQUARTER.ItemUse.Choose', { name: item.name }))}</p>
      <select name="target" autofocus>${options.join('')}</select>
      <p class="hint">${esc(game.i18n.localize('NOQUARTER.ItemUse.TargetHint'))}</p>`,
    ok: { label: 'NOQUARTER.ItemUse.Use', callback: (event, button) => button.form.elements.target.value },
    rejectClose: false,
  });
  return index == null ? null : actors[Number(index)];
}

/**
 * Remove wounds from an actor. Run by its owner, or by the GM for another's.
 * @param {Actor} actor
 * @param {number} amount
 */
async function applyHealing(actor, amount) {
  const wounds = actor.system.wounds ?? 0;
  await actor.update({ 'system.wounds': Math.max(0, wounds - amount) });
}

/**
 * Use a charged item: choose who it's used on, spend a use and apply its
 * effect, then post the result. An item whose effect wouldn't do anything
 * (such as healing a creature with no wounds) isn't spent.
 * @param {Item} item
 * @returns {Promise<ChatMessage|void>}
 */
export async function useItem(item) {
  const { uses, healWounds } = item.system;
  const actor = item.actor;
  if (!actor) return;
  if (uses.value <= 0) {
    return ui.notifications.warn(game.i18n.format('NOQUARTER.ItemUse.NoUses', { name: item.name }));
  }

  const target = await chooseTarget(item);
  if (!target) return;

  const lines = [];
  const esc = foundry.utils.escapeHTML;
  if (healWounds) {
    if (!target.usesWounds) {
      return ui.notifications.warn(game.i18n.format('NOQUARTER.ItemUse.NoWounds', { name: target.name }));
    }
    const before = target.system.wounds ?? 0;
    if (!before) {
      return ui.notifications.warn(game.i18n.format('NOQUARTER.ItemUse.Unwounded', { name: target.name }));
    }
    const after = Math.max(0, before - healWounds);
    if (target.isOwner) await applyHealing(target, healWounds);
    else game.socket.emit(SOCKET, { action: 'healWounds', actorUuid: target.uuid, amount: healWounds });
    const removed = before - after;
    lines.push(
      game.i18n.format(removed === 1 ? 'NOQUARTER.ItemUse.HealedOne' : 'NOQUARTER.ItemUse.HealedMany', {
        name: target.name,
        count: removed,
        before,
        after,
      })
    );
  }

  // Spend the use. The last use of the last one removes the item.
  const left = uses.value - 1;
  if (left > 0) {
    await item.update({ 'system.uses.value': left });
    lines.push(game.i18n.format(left === 1 ? 'NOQUARTER.ItemUse.UsesLeftOne' : 'NOQUARTER.ItemUse.UsesLeftMany', { count: left }));
  } else if (item.system.quantity > 1) {
    const quantity = item.system.quantity - 1;
    await item.update({ 'system.uses.value': uses.max, 'system.quantity': quantity });
    lines.push(game.i18n.format('NOQUARTER.ItemUse.UsedUpMore', { name: item.name, count: quantity }));
  } else {
    await item.delete();
    lines.push(game.i18n.format('NOQUARTER.ItemUse.UsedUp', { name: item.name }));
  }

  const rarity = item.system.rarityLabel;
  return ChatMessage.create(
    {
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="no-quarter-roll">
        <div class="roll-title"><strong>${esc(item.name)}</strong>${rarity ? ` <span class="roll-chances">(${esc(rarity)})</span>` : ''}</div>
        ${lines.map((line) => `<div>${esc(line)}</div>`).join('')}
      </div>`,
    },
    { messageMode: game.settings.get('core', 'messageMode') }
  );
}

/** Let the GM apply an item's effect to a creature its user doesn't own. */
export function registerItemUse() {
  Hooks.once('ready', () => {
    game.socket.on(SOCKET, async ({ action, actorUuid, amount } = {}) => {
      if (action !== 'healWounds' || !game.users.activeGM?.isSelf) return;
      const actor = await fromUuid(actorUuid);
      if (actor) await applyHealing(actor, amount);
    });
  });
}
