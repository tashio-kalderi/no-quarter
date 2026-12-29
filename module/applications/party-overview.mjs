import {
  BREATHER_PHASES,
  answerBreather,
  breatherBlocker,
  breatherCount,
  breatherVote,
  cancelBreather,
  encounterChance,
  giveBreather,
  registerBreather,
  requestBreather,
  resolveEncounter,
  sceneCharacters,
  setBreatherCount,
  voteActors,
} from '../helpers/breather.mjs';
import { CLOCK_STEPS, advanceClock, clockTime, setClock } from '../helpers/clock.mjs';
import { effectStackCount, isBeneficial } from '../helpers/conditions.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const TEMPLATES = 'systems/no-quarter/templates/overview';

/**
 * The party overview: the active characters in the scene being viewed, with
 * their health, stamina, wounds and conditions, the game clock (see
 * helpers/clock.mjs) and the breather controls (see helpers/breather.mjs).
 * Everyone can open it; only the GM can change the clock, and sees the
 * encounter chance and the controls that change it.
 */
export class PartyOverview extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'no-quarter-party-overview',
    classes: ['no-quarter', 'party-overview', 'themed', 'theme-light'],
    window: { title: 'NOQUARTER.Overview.Title', icon: 'fa-solid fa-people-group' },
    position: { width: 560, height: 'auto' },
    actions: {
      openSheet: PartyOverview.#onOpenSheet,
      giveBreather: PartyOverview.#onGiveBreather,
      requestBreather: () => requestBreather(),
      agree: () => answerBreather(true),
      decline: () => answerBreather(false),
      cancel: () => cancelBreather(),
      interrupt: () => resolveEncounter(true),
      encounterLater: () => resolveEncounter(false),
      countDown: () => setBreatherCount(breatherCount() - 1),
      countUp: () => setBreatherCount(breatherCount() + 1),
      countReset: () => setBreatherCount(0),
      advanceClock: (event, target) => advanceClock(Number(target.dataset.seconds)),
      setClock: () => setClock(),
    },
  };

  static PARTS = {
    clock: { template: `${TEMPLATES}/clock.hbs` },
    roster: { template: `${TEMPLATES}/roster.hbs`, scrollable: [''] },
    breather: { template: `${TEMPLATES}/breather.hbs` },
  };

  /** @override */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    context.isGM = game.user.isGM;
    if (partId === 'roster') context.characters = sceneCharacters().map((actor) => this._prepareCharacter(actor));
    else if (partId === 'clock') {
      Object.assign(context, clockTime());
      context.steps = CLOCK_STEPS.map(({ seconds, label }) => ({ seconds, label: game.i18n.localize(label) }));
    } else if (partId === 'breather') Object.assign(context, await this._prepareBreather());
    return context;
  }

  /**
   * @param {Actor} actor
   * @returns {object}
   * @protected
   */
  _prepareCharacter(actor) {
    const { health, stamina, wounds } = actor.system;
    const bar = ({ value, max }) => ({ value, max, pct: max > 0 ? Math.clamp((value / max) * 100, 0, 100) : 0 });
    let state = 'Healthy';
    if (actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED)) state = 'Dead';
    else if (wounds > 0) state = 'Wounded';
    else if (health.value < health.max) state = 'Hurt';
    return {
      uuid: actor.uuid,
      name: actor.name,
      img: actor.img,
      state: state.toLowerCase(),
      stateLabel: game.i18n.localize(`NOQUARTER.Overview.State.${state}`),
      health: bar(health),
      stamina: bar(stamina),
      wounds,
      maxWounds: actor.maxWounds,
      canOpen: actor.testUserPermission(game.user, 'LIMITED'),
      players: game.users
        .filter((u) => !u.isGM && actor.testUserPermission(u, 'OWNER'))
        .map((u) => u.name)
        .join(', '),
      effects: this._prepareEffects(actor),
    };
  }

  /**
   * The conditions and other temporary effects on a character. Lasting ones,
   * such as those from its items, are left to its sheet.
   * @param {Actor} actor
   * @returns {object[]}
   * @protected
   */
  _prepareEffects(actor) {
    return actor.appliedEffects
      .filter((e) => (e.statuses.size || e.isTemporary) && !e.statuses.has(CONFIG.specialStatusEffects.DEFEATED))
      .map((e) => {
        const statuses = [...e.statuses];
        let kind = '';
        if (statuses.length) kind = statuses.every(isBeneficial) ? 'buff' : 'debuff';
        return { name: e.name, img: e.img, kind, stacks: effectStackCount(e) };
      });
  }

  /**
   * The vote or encounter under way, or whether a breather can be asked for.
   * @returns {Promise<object>}
   * @protected
   */
  async _prepareBreather() {
    const isGM = game.user.isGM;
    const context = { vote: null, count: breatherCount(), chance: encounterChance() };
    const vote = breatherVote();
    if (!vote) {
      const blocker = breatherBlocker(sceneCharacters());
      context.blocked = !!blocker;
      context.startHint = game.i18n.localize(blocker ?? 'NOQUARTER.Breather.Hint');
      return context;
    }

    const encounter = vote.phase === BREATHER_PHASES.ENCOUNTER;
    const actors = await voteActors(vote);
    context.vote = {
      encounter: encounter && isGM,
      // Players aren't told why the GM is taking a moment.
      waiting: encounter && !isGM,
      title: game.i18n.format('NOQUARTER.Breather.Asked', { name: game.users.get(vote.userId)?.name ?? '?' }),
      names: actors.map((a) => a.name).join(', '),
      voters: Object.entries(vote.votes).map(([id, agreed]) => {
        const user = game.users.get(id);
        return { name: user?.name ?? '?', agreed, offline: !user?.active };
      }),
      canAnswer: !encounter && vote.votes[game.user.id] === false,
      canCancel: !encounter && (isGM || vote.userId === game.user.id),
      roll: vote.roll,
      chance: vote.chance,
    };
    return context;
  }

  /** @override */
  _attachPartListeners(partId, htmlElement, options) {
    super._attachPartListeners(partId, htmlElement, options);
    if (partId !== 'breather') return;
    htmlElement.querySelector('[name="breatherCount"]')?.addEventListener('change', (event) => {
      setBreatherCount(event.currentTarget.valueAsNumber);
    });
  }

  /* -------------------------------------------- */
  /*  Event Handlers                              */
  /* -------------------------------------------- */

  /**
   * The character whose row an element is in.
   * @param {HTMLElement} target
   * @returns {Promise<Actor|null>}
   */
  static #getActor(target) {
    return fromUuid(target.closest('[data-actor-uuid]').dataset.actorUuid);
  }

  /**
   * @this {PartyOverview}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onOpenSheet(event, target) {
    const actor = await PartyOverview.#getActor(target);
    actor?.sheet.render({ force: true });
  }

  /**
   * @this {PartyOverview}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async #onGiveBreather(event, target) {
    const actor = await PartyOverview.#getActor(target);
    if (actor) await giveBreather(actor);
  }
}

/* -------------------------------------------- */
/*  Opening and redrawing                        */
/* -------------------------------------------- */

/** @type {PartyOverview|null} */
let overview = null;

// The vote and phase this user was last alerted to, so that other players'
// answers don't keep reopening a window they closed.
let alerted = null;

/** Open the party overview, or bring it to the front. */
export function openPartyOverview() {
  overview ??= new PartyOverview();
  return overview.render({ force: true });
}

/**
 * Show the overview to a user whose answer is needed, and tell the GM when a
 * player asks for a breather.
 */
function alertUser() {
  const vote = breatherVote();
  const key = vote ? `${vote.id}.${vote.phase}` : null;
  if (key === alerted) return;
  alerted = key;
  if (!vote) return;

  const isGM = game.user.isGM;
  const needed = vote.phase === BREATHER_PHASES.ENCOUNTER ? isGM : vote.votes[game.user.id] === false;
  if (needed) openPartyOverview();
  else if (isGM && vote.userId !== game.user.id) {
    const name = game.users.get(vote.userId)?.name ?? '?';
    ui.notifications.info(game.i18n.format('NOQUARTER.Breather.Asked', { name }));
  }
}

/**
 * Register the overview's button in the token controls, everything that
 * redraws it, and the breather it runs.
 */
export function registerPartyOverview() {
  // Several changes often arrive together, such as a whole party recovering.
  const redraw = (parts) =>
    foundry.utils.debounce(() => {
      if (overview?.rendered) overview.render({ parts });
    }, 50);
  const redrawRoster = redraw(['roster']);
  const redrawAll = redraw(['roster', 'breather']);
  Hooks.on('updateWorldTime', redraw(['clock']));

  registerBreather(() => {
    redrawAll();
    alertUser();
  });
  // A vote may have been waiting since before this user connected or reloaded.
  Hooks.once('ready', alertUser);

  Hooks.on('getSceneControlButtons', (controls) => {
    if (!controls.tokens) return;
    controls.tokens.tools.partyOverview = {
      name: 'partyOverview',
      title: 'NOQUARTER.Overview.Title',
      icon: 'fa-solid fa-people-group',
      order: 100,
      button: true,
      onChange: () => openPartyOverview(),
    };
  });

  // The characters' own numbers and effects, including those from their items.
  for (const hook of [
    'updateActor', 'createItem', 'updateItem', 'deleteItem',
    'createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect',
  ]) {
    Hooks.on(hook, () => redrawRoster());
  }

  // Who is in the scene, who is connected, and whether there's a fight.
  for (const hook of [
    'canvasReady', 'createToken', 'deleteToken', 'deleteActor', 'userConnected',
    'updateCombat', 'deleteCombat', 'createCombatant', 'deleteCombatant',
  ]) {
    Hooks.on(hook, () => redrawAll());
  }
  // Moving a token doesn't change anything shown here.
  Hooks.on('updateToken', (token, changed) => {
    if ('hidden' in changed || 'delta' in changed || 'actorId' in changed) redrawAll();
  });
}
