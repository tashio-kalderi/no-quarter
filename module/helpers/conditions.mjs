import { TURN_STATES } from './turns.mjs';

/**
 * Some status effects stack instead of behaving as a plain on/off toggle.
 * Left-click adds a stack (creating the effect at 1 if it isn't present),
 * right-click removes one (deleting the effect once it reaches 0). What a
 * stack *means* is up to whichever condition uses it - a value (e.g. the
 * Bleeding value) or a count of uses (e.g. Blessed) - the mechanism here is
 * identical either way. Every other status effect
 * keeps Foundry's default toggle behavior untouched.
 *
 * Bleeding, Burning and Vulnerability count their value in stacks; Blessed
 * counts its uses, and Ablative Armor the hits it has left.
 * @type {string[]}
 */
const STACKABLE_STATUS_IDS = ['bleeding', 'burning', 'vulnerable', 'bless', 'ablativeArmor'];

/**
 * No Quarter's conditions that Foundry doesn't have built in. They are added
 * to the status effects in registerStackableConditions.
 *
 * One that only comes from a boss boon names the boon's setting as `boon`. To
 * keep the Token HUD uncluttered, it's only listed there for a boss with such
 * a boon, or a creature that already has the status.
 * @type {{id: string, name: string, img: string, boon?: string}[]}
 */
const SYSTEM_STATUS_EFFECTS = [
  { id: 'slowed', name: 'NOQUARTER.Condition.Slowed', img: 'icons/svg/clockwork.svg' },
  { id: 'staggered', name: 'NOQUARTER.Condition.Staggered', img: 'icons/svg/falling.svg' },
  { id: 'vulnerable', name: 'NOQUARTER.Condition.Vulnerability', img: 'icons/svg/hazard.svg' },
  // The armor's hits are handled in boons.mjs and damage.mjs.
  {
    id: 'ablativeArmor',
    name: 'NOQUARTER.Condition.AblativeArmor',
    img: 'icons/svg/shield.svg',
    boon: 'ablativeHits',
  },
];

/**
 * Status effects that help whoever has them (buffs), such as Blessed. Every
 * other condition counts as harmful (a debuff). Foundry has no such marking of
 * its own, so it's set on these as `beneficial` (see registerStackableConditions).
 * Used to say a hit "grants" rather than "inflicts" them, and for cleansing.
 * Movement modes and markers (Fly, the targeting icons) are neither, but they
 * are never inflicted either (see damage.mjs).
 * @type {string[]}
 */
const BENEFICIAL_STATUS_IDS = [
  'bless', 'regen', 'upgrade', 'invisible', 'fireShield', 'coldShield', 'magicShield', 'holyShield',
  'ablativeArmor',
];

const FLAG_SCOPE = 'no-quarter';
const STACKS_FLAG = 'stacks';

/**
 * @param {string} statusId
 * @returns {boolean} Whether a status is a buff rather than a debuff (see BENEFICIAL_STATUS_IDS).
 */
export function isBeneficial(statusId) {
  return !!CONFIG.statusEffects[statusId]?.beneficial;
}

/* -------------------------------------------- */
/*  Stack bookkeeping                            */
/* -------------------------------------------- */

/**
 * Find the ActiveEffect embodying a status on an actor, if any.
 * @param {Actor} actor
 * @param {string} statusId
 * @returns {ActiveEffect|undefined}
 */
function findStatusEffect(actor, statusId) {
  return actor.effects.find((e) => e.statuses.size === 1 && e.statuses.has(statusId));
}

/**
 * The current stack count of a status on an actor.
 * @param {Actor} actor
 * @param {string} statusId
 * @returns {number}  0 when the actor doesn't have the status at all.
 */
export function stackCount(actor, statusId) {
  const effect = findStatusEffect(actor, statusId);
  return effect ? (effect.getFlag(FLAG_SCOPE, STACKS_FLAG) ?? 1) : 0;
}

/**
 * Add one stack of a status to an actor, creating the effect at 1 if it
 * isn't already present.
 * @param {Actor} actor
 * @param {string} statusId
 * @returns {Promise<void>}
 */
export async function addStack(actor, statusId) {
  const existing = findStatusEffect(actor, statusId);
  if (!existing) {
    const ActiveEffectCls = getDocumentClass('ActiveEffect');
    const effect = await ActiveEffectCls.fromStatusEffect(statusId, { parent: actor });
    effect.updateSource({ [`flags.${FLAG_SCOPE}.${STACKS_FLAG}`]: 1 });
    await ActiveEffectCls.create(effect.toObject(), { parent: actor, keepId: true });
    return;
  }
  await existing.setFlag(FLAG_SCOPE, STACKS_FLAG, (existing.getFlag(FLAG_SCOPE, STACKS_FLAG) ?? 1) + 1);
}

/**
 * Give an actor a number of stacks of a status, unless it already has as many
 * or more. Stacks don't add up: the largest number applies, so Bleeding 4
 * stays at 4 when 1 more is inflicted, and 2 becomes 4 when 4 is.
 * @param {Actor} actor
 * @param {string} statusId
 * @param {number} count
 * @returns {Promise<void>}
 */
export async function raiseStacks(actor, statusId, count) {
  if (count <= 0) return;
  const existing = findStatusEffect(actor, statusId);
  if (!existing) {
    const ActiveEffectCls = getDocumentClass('ActiveEffect');
    const effect = await ActiveEffectCls.fromStatusEffect(statusId, { parent: actor });
    effect.updateSource({ [`flags.${FLAG_SCOPE}.${STACKS_FLAG}`]: count });
    await ActiveEffectCls.create(effect.toObject(), { parent: actor, keepId: true });
    return;
  }
  if (count > (existing.getFlag(FLAG_SCOPE, STACKS_FLAG) ?? 1)) {
    await existing.setFlag(FLAG_SCOPE, STACKS_FLAG, count);
  }
}

/**
 * Remove one stack of a status from an actor, deleting the effect once it
 * reaches 0. Does nothing if the actor doesn't have the status.
 * @param {Actor} actor
 * @param {string} statusId
 * @returns {Promise<void>}
 */
export async function removeStack(actor, statusId) {
  const existing = findStatusEffect(actor, statusId);
  if (!existing) return;
  const stacks = (existing.getFlag(FLAG_SCOPE, STACKS_FLAG) ?? 1) - 1;
  if (stacks <= 0) await existing.delete();
  else await existing.setFlag(FLAG_SCOPE, STACKS_FLAG, stacks);
}

/**
 * Take several stacks off a status at once, deleting the effect once it
 * reaches 0 (e.g. treating Bleeding with a Greater success takes 2).
 * @param {Actor} actor
 * @param {string} statusId
 * @param {number} count
 * @returns {Promise<number>}  The stacks left
 */
export async function lowerStacks(actor, statusId, count) {
  const existing = findStatusEffect(actor, statusId);
  if (!existing || count <= 0) return stackCount(actor, statusId);
  const stacks = (existing.getFlag(FLAG_SCOPE, STACKS_FLAG) ?? 1) - count;
  if (stacks <= 0) await existing.delete();
  else await existing.setFlag(FLAG_SCOPE, STACKS_FLAG, stacks);
  return Math.max(0, stacks);
}

/**
 * Take a status off an actor, whether it stacks or not.
 * @param {Actor} actor
 * @param {string} statusId
 * @returns {Promise<void>}
 */
export async function endStatus(actor, statusId) {
  await findStatusEffect(actor, statusId)?.delete();
}

/* -------------------------------------------- */
/*  Token HUD                                    */
/* -------------------------------------------- */

/**
 * A TokenHUD subclass that makes some status effects in the palette
 * stackable. Non-stackable statuses keep core's default toggle behavior
 * (left-click on/off, right-click on+overlay) unchanged.
 */
class NoQuarterTokenHUD extends foundry.applications.hud.TokenHUD {
  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    actions: {
      // Core's #onToggleEffect is a true-private static method, so it can't
      // be called via super - the non-stackable branch is reimplemented here.
      effect: { handler: NoQuarterTokenHUD.#onClickEffect },
    },
  };

  /**
   * Status ids currently mid-toggle, so a second click on the same icon
   * before the first create/update resolves doesn't create a duplicate
   * effect.
   * @type {Set<string>}
   */
  #pendingStatusIds = new Set();

  /**
   * Leave out the statuses that come from a boon the creature doesn't have
   * (see SYSTEM_STATUS_EFFECTS). An active one always stays, so it can be
   * taken off.
   * @inheritDoc
   */
  _getStatusEffectChoices() {
    const choices = super._getStatusEffectChoices();
    for (const [id, choice] of Object.entries(choices)) {
      const boon = CONFIG.statusEffects[id]?.boon;
      if (boon && !choice.isActive && !this.actor?.bossBoons(boon).length) delete choices[id];
    }
    return choices;
  }

  /**
   * Handle a click on a status effect icon, routing stackable statuses to
   * their own increment/decrement logic.
   * @this {NoQuarterTokenHUD}
   * @param {PointerEvent} event
   * @param {HTMLImageElement} target
   * @returns {Promise<void>}
   */
  static async #onClickEffect(event, target) {
    if (!this.actor) {
      ui.notifications.warn('HUD.WarningEffectNoActor', { localize: true });
      return;
    }
    const statusId = target.dataset.statusId;
    if (!CONFIG.statusEffects[statusId]?.stackable) {
      await this.actor.toggleStatusEffect(statusId, {
        active: !target.classList.contains('active'),
        overlay: event.button === 2,
      });
      return;
    }
    await this.#onClickStackableEffect(event.button, statusId);
  }

  /**
   * Add or remove one stack of a stackable status effect.
   * @param {number} button    0 for left-click (add), 2 for right-click (remove).
   * @param {string} statusId
   * @returns {Promise<void>}
   */
  async #onClickStackableEffect(button, statusId) {
    if (this.#pendingStatusIds.has(statusId)) return;
    this.#pendingStatusIds.add(statusId);
    try {
      if (button === 2) await removeStack(this.actor, statusId);
      else await addStack(this.actor, statusId);
    } finally {
      this.#pendingStatusIds.delete(statusId);
    }
  }

  /**
   * Draw the stack-count badges on the status palette. Called from a
   * renderTokenHUD hook registered at `ready` rather than from `_onRender`,
   * so it runs after modules that restructure the palette (e.g. Monk's
   * Little Details, which only finds icons that are direct children of
   * `.status-effects`) have done so.
   */
  renderStackBadges() {
    for (const img of this.element.querySelectorAll('.status-effects .effect-control[data-status-id]')) {
      this.#renderStackBadge(img);
    }
  }

  /**
   * Show (or clear) the stack-count badge on a stackable status icon.
   * Idempotent: safe to call on every render.
   * @param {HTMLImageElement} img
   */
  #renderStackBadge(img) {
    const statusId = img.dataset.statusId;
    const parent = img.parentElement;
    // If a module has already wrapped the icon, hang the badge off its
    // wrapper; only add our own when the icon sits directly in the palette.
    const wrapper = parent.classList.contains('status-effects') ? null : parent;

    const stacks =
      CONFIG.statusEffects[statusId]?.stackable && this.actor ? stackCount(this.actor, statusId) : 0;

    if (!stacks) {
      wrapper?.querySelector(':scope > .nq-stack-badge')?.remove();
      return;
    }

    let host = wrapper;
    if (!host) {
      host = document.createElement('span');
      host.className = 'nq-effect-wrapper';
      img.replaceWith(host);
      host.append(img);
    } else if (getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
    }
    let badge = host.querySelector('.nq-stack-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'nq-stack-badge';
      host.append(badge);
    }
    badge.textContent = String(stacks);
  }
}

/* -------------------------------------------- */
/*  Token status icons                           */
/* -------------------------------------------- */

/**
 * The font size a token's stack-count badge text is drawn at before being
 * scaled down to fit the badge. Text is rasterized, so drawing it at its
 * small on-canvas size would look blurry once the canvas is zoomed in.
 * @type {number}
 */
const STACK_BADGE_FONT_SIZE = 64;

/**
 * The stack count to show with a status effect: the stack count for a stackable
 * status (1 included), or 0 for anything else.
 * @param {ActiveEffect} [effect]
 * @returns {number}
 */
export function effectStackCount(effect) {
  if (effect?.statuses.size !== 1) return 0;
  const [statusId] = effect.statuses;
  if (!CONFIG.statusEffects[statusId]?.stackable) return 0;
  return effect.getFlag(FLAG_SCOPE, STACKS_FLAG) ?? 1;
}

/**
 * Wrap the Token placeable class so the status icons drawn on a token show
 * a stack-count badge for stackable statuses, matching the one in the Token
 * HUD.
 * @param {typeof foundry.canvas.placeables.Token} BaseToken
 * @returns {typeof foundry.canvas.placeables.Token}
 */
function stackAwareToken(BaseToken) {
  return class NoQuarterToken extends BaseToken {
    /** @inheritDoc */
    async _drawEffects() {
      // Core destroys the icon sprites but not their children.
      for (const icon of this.effects?.children ?? []) icon.nqStackBadge?.destroy({ children: true });
      await super._drawEffects();

      // Core gives each icon the zIndex of its effect in this same list.
      const SHOW_ICON = CONST.ACTIVE_EFFECT_SHOW_ICON;
      const activeEffects =
        this.actor?.appliedEffects.filter(
          (e) => e.showIcon === SHOW_ICON.ALWAYS || (e.showIcon === SHOW_ICON.CONDITIONAL && e.isTemporary)
        ) ?? [];
      const Text = foundry.canvas?.containers?.PreciseText ?? PIXI.Text;
      for (const icon of this.effects.children) {
        if (icon === this.effects.bg || icon === this.effects.overlay) continue;
        const stacks = effectStackCount(activeEffects[icon.zIndex]);
        if (!stacks) continue;
        const badge = new PIXI.Container();
        badge.background = badge.addChild(new PIXI.Graphics());
        badge.label = badge.addChild(new Text(String(stacks), CONFIG.canvasTextStyle.clone()));
        badge.label.anchor.set(0.5);
        badge.label.style.fill = 0xffffff;
        badge.label.style.fontWeight = 'bold';
        badge.label.style.strokeThickness = 0;
        badge.label.style.dropShadow = false;
        badge.label.style.fontSize = STACK_BADGE_FONT_SIZE;
        badge.eventMode = 'none';
        icon.nqStackBadge = icon.addChild(badge);
      }
    }

    /** @inheritDoc */
    _refreshEffects() {
      super._refreshEffects();
      const s = canvas.dimensions.uiScale;
      const iconSize = 20 * s;
      const height = iconSize * 0.6;
      const outline = Math.max(1, s);
      for (const icon of this.effects.children) {
        const badge = icon.nqStackBadge;
        if (!badge || badge.destroyed) continue;

        // The badge is a child of the scaled icon sprite, so undo that scale
        // to size it in canvas units.
        badge.scale.set(1 / icon.scale.x, 1 / icon.scale.y);
        const labelScale = (height * 0.8) / STACK_BADGE_FONT_SIZE;
        badge.label.scale.set(labelScale);

        // A circle, widening to a pill for two-digit counts.
        const width = Math.max(height, badge.label.width + height * 0.4);
        badge.background
          .clear()
          .lineStyle(outline, 0xffffff, 1)
          .beginFill(0x8b0000, 1)
          .drawRoundedRect(-width / 2, -height / 2, width, height, height / 2)
          .endFill();

        // Centered just inside the icon's bottom right corner.
        badge.position.set(
          icon.texture.width - (width / 2 - s) / icon.scale.x,
          icon.texture.height - (height / 2 - s) / icon.scale.y
        );
      }
    }
  };
}

/**
 * Swap in the stack-aware TokenHUD and Token subclasses and mark which
 * statuses stack and which are buffs.
 */
export function registerStackableConditions() {
  for (const status of SYSTEM_STATUS_EFFECTS) {
    if (!CONFIG.statusEffects.some((s) => s.id === status.id)) CONFIG.statusEffects.push({ ...status });
  }
  CONFIG.Token.hudClass = NoQuarterTokenHUD;
  CONFIG.Token.objectClass = stackAwareToken(CONFIG.Token.objectClass);
  for (const id of STACKABLE_STATUS_IDS) {
    const status = CONFIG.statusEffects[id];
    if (status) status.stackable = true;
  }
  for (const id of BENEFICIAL_STATUS_IDS) {
    const status = CONFIG.statusEffects[id];
    if (status) status.beneficial = true;
  }
  // Registered at `ready` so it runs after every module's renderTokenHUD
  // hook (those are registered during init).
  Hooks.once('ready', () => {
    Hooks.on('renderTokenHUD', (hud) => {
      if (hud instanceof NoQuarterTokenHUD) hud.renderStackBadges();
    });
  });
}

/* -------------------------------------------- */
/*  Turn-based condition effects                 */
/* -------------------------------------------- */

/**
 * What a stackable condition does at the start and end of the afflicted
 * combatant's turn. Add an entry here for each condition that needs it; the
 * mechanism in `registerConditionTurnEffects` stays the same for all of them.
 * @type {Object<string, {
 *   onStartTurn?: (actor: Actor, stacks: number) => Promise<void>,
 *   onEndTurn?: (actor: Actor, stacks: number) => Promise<void>,
 * }>}
 */
const CONDITION_TURN_EFFECTS = {
  bleeding: {
    // Deals damage equal to the Bleeding value at the start of the bleeding
    // character's turn. Damage reduction doesn't apply.
    async onStartTurn(actor, stacks) {
      await actor.modifyTokenAttribute('health', -stacks, true, true);
    },
    // The value drops by one at the end of the character's turn.
    async onEndTurn(actor) {
      await removeStack(actor, 'bleeding');
    },
  },
  burning: {
    // Deals damage equal to the Burning value at the start of the character's
    // turn, ignoring damage reduction. It lasts until put out with a check
    // (see condition-checks.mjs).
    async onStartTurn(actor, stacks) {
      await actor.modifyTokenAttribute('health', -stacks, true, true);
    },
  },
};

/* -------------------------------------------- */
/*  Roll penalties                               */
/* -------------------------------------------- */

/**
 * Conditions that penalize a d100 roll's success chances by a flat amount
 * while active. Shown as an opt-out checkbox (checked by default) in the
 * roll-mode dialog, since most rolls are affected (a sight penalty, say,
 * applies to most abilities). `ignoreCost`, when set, is
 * self-damage taken for unchecking the box instead of just accepting the
 * penalty. No condition has one at the moment (Blind and Burning used to);
 * add an entry here for future conditions with this kind of effect.
 * @type {Object<string, {amount: number, label: string, ignoreCost?: number}>}
 */
const CONDITION_ROLL_PENALTIES = {};

/**
 * The roll penalties currently active on an actor, keyed by status id.
 * @param {Actor} [actor]
 * @returns {Object<string, {amount: number, label: string, ignoreCost?: number}>}
 */
export function activeRollPenalties(actor) {
  if (!actor) return {};
  return Object.fromEntries(
    Object.entries(CONDITION_ROLL_PENALTIES).filter(([id]) => stackCount(actor, id) > 0)
  );
}

/**
 * Subtract a flat penalty from a set of success chances. Only the Regular
 * chance is reduced directly (floored at 0); Greater and Extreme are then
 * recalculated as half of the tier before them, the same relationship they
 * have when first unlocked (see `tiers` in success.mjs) - not reduced by the
 * same flat amount themselves. A tier that was already 0 (not unlocked)
 * stays 0 rather than being "unlocked" by the recalculation.
 * @param {{regular: number, greater: number, extreme: number}} chances
 * @param {number} amount
 * @returns {{regular: number, greater: number, extreme: number}}
 */
export function applyRollPenalty(chances, amount) {
  if (!amount) return chances;
  const regular = Math.max(0, chances.regular - amount);
  const greater = chances.greater ? Math.floor(regular / 2) : 0;
  const extreme = chances.extreme ? Math.floor(greater / 2) : 0;
  return { regular, greater, extreme };
}

/**
 * Pay what a roll's conditions cost once the roll is confirmed: the
 * self-damage for ignoring a roll penalty instead of taking it (see
 * CONDITION_ROLL_PENALTIES), and one stack of
 * each condition used up by being applied to the roll (e.g. Blessed).
 * @param {Actor} actor
 * @param {{cost: number, consumed: string[]}} asked   The result of askRollMode
 * @returns {Promise<void>}
 */
export async function applyRollCosts(actor, { cost, consumed }) {
  if (cost) await actor.modifyTokenAttribute('health', -cost, true, true);
  for (const statusId of consumed) await removeStack(actor, statusId);
}

/**
 * Conditions that force rolls to be made with disadvantage while active,
 * with no opt-out - e.g. Poisoned on every roll, or Restrained (an on/off
 * status, which counts as a single stack) on ability checks only, marked
 * `abilityOnly`. Add an entry here for future conditions with the same kind
 * of effect.
 * @type {Object<string, {label: string, abilityOnly?: boolean}>}
 */
const CONDITION_FORCED_DISADVANTAGE = {
  poison: { label: 'NOQUARTER.Condition.Poisoned' },
  restrain: { label: 'EFFECT.StatusRestrained', abilityOnly: true },
};

/**
 * The conditions currently forcing disadvantage on an actor's rolls, keyed
 * by status id.
 * @param {Actor} [actor]
 * @param {object} [options]
 * @param {boolean} [options.ability]  Whether the roll is an ability check rather than a stat check
 * @returns {Object<string, {label: string}>}
 */
export function activeForcedDisadvantage(actor, { ability = false } = {}) {
  if (!actor) return {};
  return Object.fromEntries(
    Object.entries(CONDITION_FORCED_DISADVANTAGE).filter(
      ([id, condition]) => (ability || !condition.abilityOnly) && stackCount(actor, id) > 0
    )
  );
}

/**
 * Conditions that force the next roll to be made with advantage, with no
 * opt-out - e.g. Blessed. Unlike Bleeding, a stack isn't lost
 * at the end of a turn but each time it is applied to a roll (see
 * `applyRollCosts`). Against a forced disadvantage the two cancel out and the
 * roll is made normally; the stack is still used up. Add an entry here for
 * future conditions with the same kind of effect.
 * @type {Object<string, {label: string}>}
 */
const CONDITION_FORCED_ADVANTAGE = {
  bless: { label: 'NOQUARTER.Condition.Blessed' },
};

/**
 * The conditions currently forcing advantage on an actor's next roll, keyed
 * by status id.
 * @param {Actor} [actor]
 * @returns {Object<string, {label: string}>}
 */
export function activeForcedAdvantage(actor) {
  if (!actor) return {};
  return Object.fromEntries(
    Object.entries(CONDITION_FORCED_ADVANTAGE).filter(([id]) => stackCount(actor, id) > 0)
  );
}

/**
 * Whether attacks against the targets the user has picked have advantage:
 * every one of them is Blinded. With no targets picked, nothing is known
 * about them and there's no advantage.
 * @returns {boolean}
 */
export function targetsGiveAdvantage() {
  const targets = [...(game.user?.targets ?? [])];
  return targets.length > 0 && targets.every((token) => token.actor?.statuses.has('blind'));
}

/**
 * Whether an actor is Staggered, so its Greater and Extreme successes count
 * as Successes (see rollSuccess). A critical success is still critical.
 * @param {Actor} [actor]
 * @returns {boolean}
 */
export function isStaggered(actor) {
  return !!actor?.statuses.has('staggered');
}

const SNAPSHOT_FLAG = 'turnSnapshot';

/**
 * The actor fields start-of-turn effects are allowed to change, and that a
 * canceled (or interrupted) turn restores. Extend this alongside
 * `CONDITION_TURN_EFFECTS` if a future `onStartTurn` touches something else.
 * @param {Actor} actor
 * @returns {{health: number, wounds: number}}
 */
function captureHealthSnapshot(actor) {
  return { health: actor.system.health.value, wounds: actor.system.wounds };
}

/**
 * Restore an actor's health/wounds to a snapshot taken before start-of-turn
 * effects ran. A direct restore rather than a reversal, since undoing a
 * wound cascade (health dropping to 0, converting to a wound, and resetting)
 * isn't just the inverse of the damage that caused it.
 * @param {Actor} actor
 * @param {{health: number, wounds: number}} snapshot
 * @returns {Promise<void>}
 */
async function restoreHealthSnapshot(actor, snapshot) {
  await actor.update({
    'system.health.value': snapshot.health,
    'system.wounds': snapshot.wounds,
  });
}

/**
 * Apply each stackable condition's start/end-of-turn effect as a combatant's
 * turn state changes: "start of turn" is when they click Start turn, "end of
 * turn" is when they click Finish turn. Runs only on the active GM's client
 * so an effect with multiple observers isn't applied more than once.
 *
 * Before any start-of-turn effect runs, the actor's health/wounds are
 * snapshotted on the combatant. If the turn is canceled (or interrupted,
 * e.g. combat moves on before it was finished) instead of finished, that
 * snapshot is restored so effects like Bleeding damage aren't left applied
 * for a turn that didn't happen. Finishing the turn normally just discards
 * the snapshot - by then the turn's effects are meant to stick.
 */
export function registerConditionTurnEffects() {
  Hooks.on('updateCombatant', async (combatant, changed) => {
    if (!game.users.activeGM?.isSelf) return;
    const state = changed.flags?.[FLAG_SCOPE]?.turnState;
    const actor = combatant.actor;
    // A trap has no health for these to change.
    if (!actor?.system.health) return;

    if (state === TURN_STATES.ACTIVE) {
      await combatant.setFlag(FLAG_SCOPE, SNAPSHOT_FLAG, captureHealthSnapshot(actor));
      for (const [statusId, effect] of Object.entries(CONDITION_TURN_EFFECTS)) {
        const stacks = stackCount(actor, statusId);
        if (stacks) await effect.onStartTurn?.(actor, stacks);
      }
      return;
    }

    if (state === TURN_STATES.DONE) {
      for (const [statusId, effect] of Object.entries(CONDITION_TURN_EFFECTS)) {
        const stacks = stackCount(actor, statusId);
        if (stacks) await effect.onEndTurn?.(actor, stacks);
      }
      await combatant.unsetFlag(FLAG_SCOPE, SNAPSHOT_FLAG);
      return;
    }

    if (state === TURN_STATES.READY) {
      const snapshot = combatant.getFlag(FLAG_SCOPE, SNAPSHOT_FLAG);
      if (!snapshot) return;
      await restoreHealthSnapshot(actor, snapshot);
      await combatant.unsetFlag(FLAG_SCOPE, SNAPSHOT_FLAG);
    }
  });
}
