/**
 * Catching a breather together. A player or the GM asks for one from the party
 * overview (applications/party-overview.mjs), and every connected player with
 * a character in it has to agree. Then, before anyone recovers, the GM's
 * client secretly rolls for a wandering encounter: 10% for the first breather
 * and 10% more for each one since the count was last reset. If there is one,
 * the GM chooses whether it interrupts the breather or comes some time after.
 * An encounter doesn't reset the count: only the GM does, by hand.
 *
 * The vote is kept in a world setting, so every client sees the same one and it
 * survives a reload. Only the active GM's client writes it: everyone, other GMs
 * included, sends it their request or answer over the socket.
 */

const SCOPE = 'no-quarter';
const SOCKET = `system.${SCOPE}`;
const VOTE_SETTING = 'breatherVote';
const COUNT_SETTING = 'breatherCount';

/** The stages of a breather: waiting for the players, or for the GM's choice. */
export const BREATHER_PHASES = { VOTE: 'vote', ENCOUNTER: 'encounter' };

// Requests are handled one at a time, so that two answers arriving together
// don't overwrite each other.
const queue = new foundry.utils.Semaphore(1);

/* -------------------------------------------- */
/*  State                                        */
/* -------------------------------------------- */

/**
 * @typedef BreatherVote
 * @property {string} id
 * @property {string} userId                   Who asked for the breather
 * @property {string[]} actors                 Uuids of the characters taking it
 * @property {Record<string, boolean>} votes   Whether each player, by user id, has agreed yet
 * @property {string} phase                    One of BREATHER_PHASES
 * @property {number} [roll]                   The encounter roll, in the encounter phase
 * @property {number} [chance]                 The chance it was rolled against
 */

/**
 * The breather being voted on or decided, if any. Treat it as read-only.
 * @returns {BreatherVote|null}
 */
export function breatherVote() {
  const vote = game.settings.get(SCOPE, VOTE_SETTING);
  return vote?.id ? vote : null;
}

/** @returns {number} The breathers taken or tried since the count was last reset. */
export function breatherCount() {
  return game.settings.get(SCOPE, COUNT_SETTING);
}

/**
 * The chance, in percent, of a wandering encounter on the next breather.
 * @param {number} [count]   Breathers since the count was last reset
 * @returns {number}
 */
export function encounterChance(count = breatherCount()) {
  return Math.min(100, (count + 1) * CONFIG.NOQUARTER.wanderingEncounterChance);
}

/**
 * Set the number of breathers the encounter chance is worked out from. GM only.
 * @param {number} count
 */
export async function setBreatherCount(count) {
  await game.settings.set(SCOPE, COUNT_SETTING, Math.max(0, Math.trunc(count) || 0));
}

/**
 * The active characters in a scene: those with a token that isn't hidden, each
 * listed once, by name.
 * @param {Scene} [scene]   By default the scene this user is viewing
 * @returns {Actor[]}
 */
export function sceneCharacters(scene = game.scenes.viewed) {
  const actors = new Map();
  for (const token of scene?.tokens ?? []) {
    if (token.hidden || token.actor?.type !== 'character') continue;
    actors.set(token.actor.uuid, token.actor);
  }
  return [...actors.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Why a user can't ask for a breather for these characters.
 * @param {Actor[]} actors
 * @param {User} [user]
 * @returns {string|null}   A localization key, or null if they can
 */
export function breatherBlocker(actors, user = game.user) {
  if (!actors.length) return 'NOQUARTER.Breather.NoCharacters';
  if (!user.isGM && !actors.some((a) => a.testUserPermission(user, 'OWNER'))) return 'NOQUARTER.Breather.NotYours';
  if (actors.some((a) => a.inStartedCombat)) return 'NOQUARTER.Breather.InCombat';
  if (!game.users.activeGM) return 'NOQUARTER.Breather.NoGM';
  return null;
}

/* -------------------------------------------- */
/*  Requests, made by any user                   */
/* -------------------------------------------- */

/**
 * Send a request to the active GM's client, or handle it here if that's us.
 * @param {string} action   A key of HANDLERS
 * @param {object} data
 */
async function send(action, data) {
  const gm = game.users.activeGM;
  if (!gm) return ui.notifications.warn('NOQUARTER.Breather.NoGM', { localize: true });
  const message = { ...data, action, userId: game.user.id };
  if (gm.isSelf) await receive(message);
  else game.socket.emit(SOCKET, message);
}

/** Ask for a breather for the characters in the scene this user is viewing. */
export async function requestBreather() {
  const blocker = breatherBlocker(sceneCharacters());
  if (blocker) return ui.notifications.warn(blocker, { localize: true });
  await send('breatherStart', { sceneId: game.scenes.viewed.id });
}

/**
 * Answer the current vote.
 * @param {boolean} agree
 */
export async function answerBreather(agree) {
  const vote = breatherVote();
  if (vote) await send('breatherAnswer', { id: vote.id, agree });
}

/** Call the vote off. For whoever asked for the breather, and the GM. */
export async function cancelBreather() {
  const vote = breatherVote();
  if (vote) await send('breatherCancel', { id: vote.id });
}

/**
 * Choose what a wandering encounter does to the breather. GM only.
 * @param {boolean} interrupt   Whether it stops the breather, rather than coming after it
 */
export async function resolveEncounter(interrupt) {
  const vote = breatherVote();
  if (vote) await send('breatherEncounter', { id: vote.id, interrupt });
}

/**
 * Give one character a breather directly, after confirming: no vote, no
 * encounter roll, and the count and the clock stay as they are. Allowed in combat. GM only.
 * @param {Actor} actor
 */
export async function giveBreather(actor) {
  if (!game.user.isGM) return;
  const esc = foundry.utils.escapeHTML;
  const lines = [game.i18n.format('NOQUARTER.Breather.GiveConfirm', { name: actor.name })];
  if (actor.inStartedCombat) lines.push(game.i18n.format('NOQUARTER.Breather.GiveInCombat', { name: actor.name }));
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: { title: 'NOQUARTER.Breather.Give', icon: 'fa-solid fa-campground' },
    content: lines.map((line) => `<p>${esc(line)}</p>`).join(''),
    rejectClose: false,
  });
  if (confirmed) await recover([actor]);
}

/* -------------------------------------------- */
/*  Handling requests, on the active GM's client */
/* -------------------------------------------- */

/** What each request does. Each is called with the user who sent it and its data. */
const HANDLERS = {
  async breatherStart(user, { sceneId }) {
    const scene = game.scenes.get(sceneId);
    if (!scene || breatherVote()) return;
    const actors = sceneCharacters(scene);
    if (breatherBlocker(actors, user)) return;
    // Asking for a breather is agreeing to it. The GM doesn't vote.
    const voters = game.users.filter(
      (u) => u.active && !u.isGM && actors.some((a) => a.testUserPermission(u, 'OWNER'))
    );
    await proceed({
      id: foundry.utils.randomID(),
      userId: user.id,
      actors: actors.map((a) => a.uuid),
      votes: Object.fromEntries(voters.map((u) => [u.id, u.id === user.id])),
      phase: BREATHER_PHASES.VOTE,
    });
  },

  async breatherAnswer(user, { id, agree }) {
    const vote = breatherVote();
    if (vote?.id !== id || vote.phase !== BREATHER_PHASES.VOTE || !(user.id in vote.votes)) return;
    if (!agree) {
      await saveVote(null);
      await post('NOQUARTER.Breather.Declined', { name: user.name });
      return;
    }
    await proceed({ ...vote, votes: { ...vote.votes, [user.id]: true } });
  },

  async breatherCancel(user, { id }) {
    const vote = breatherVote();
    if (vote?.id !== id || vote.phase !== BREATHER_PHASES.VOTE) return;
    if (!user.isGM && user.id !== vote.userId) return;
    await saveVote(null);
    await post('NOQUARTER.Breather.CalledOff', { name: user.name });
  },

  async breatherEncounter(user, { id, interrupt }) {
    const vote = breatherVote();
    if (!user.isGM || vote?.id !== id || vote.phase !== BREATHER_PHASES.ENCOUNTER) return;
    await saveVote(null);
    await setBreatherCount(breatherCount() + 1);
    if (interrupt) {
      await post('NOQUARTER.Breather.Interrupted');
      return;
    }
    await completeBreather(await voteActors(vote));
    await post('NOQUARTER.Breather.EncounterLater', {}, { gmOnly: true });
  },
};

/**
 * Handle a request from any user, in turn.
 * @param {object} message   See send
 */
async function receive({ action, userId, ...data } = {}) {
  if (!Object.hasOwn(HANDLERS, action) || !game.users.activeGM?.isSelf) return;
  const user = game.users.get(userId);
  if (user) await queue.add(HANDLERS[action], user, data);
}

/**
 * Save a vote, or go on to the encounter roll if everyone has agreed. With no
 * players to ask, that's right away.
 * @param {BreatherVote} vote
 */
async function proceed(vote) {
  if (!Object.values(vote.votes).every(Boolean)) return saveVote(vote);

  // A fight may have started while the players were deciding.
  const actors = await voteActors(vote);
  if (actors.some((a) => a.inStartedCombat)) {
    await saveVote(null);
    await post('NOQUARTER.Breather.CombatStarted');
    return;
  }

  const count = breatherCount();
  const chance = encounterChance(count);
  const { total: roll } = await new Roll('1d100').evaluate();
  if (roll <= chance) {
    // The GM decides what happens next, in the overview.
    return saveVote({ ...vote, phase: BREATHER_PHASES.ENCOUNTER, roll, chance });
  }
  await saveVote(null);
  await setBreatherCount(count + 1);
  await completeBreather(actors);
  // A plain message rather than a roll: players are shown that a whispered
  // roll was made, and this one is secret.
  await post('NOQUARTER.Breather.NoEncounter', { roll, chance, next: encounterChance(count + 1) }, { gmOnly: true });
}

/**
 * @param {BreatherVote|null} vote   Null when there is no longer one
 */
async function saveVote(vote) {
  await game.settings.set(SCOPE, VOTE_SETTING, vote ?? {});
}

/**
 * The characters taking part in a breather that still exist.
 * @param {BreatherVote} vote
 * @returns {Promise<Actor[]>}
 */
export async function voteActors(vote) {
  const actors = await Promise.all(vote.actors.map((uuid) => fromUuid(uuid)));
  return actors.filter(Boolean);
}

/**
 * Finish the party's breather: everyone recovers and the time it takes passes.
 * @param {Actor[]} actors
 */
async function completeBreather(actors) {
  if (!actors.length) return;
  await recover(actors);
  await game.time.advance(CONFIG.NOQUARTER.breatherMinutes * 60);
}

/**
 * Give characters the benefits of a breather and say so in chat.
 * @param {Actor[]} actors
 */
async function recover(actors) {
  if (!actors.length) return;
  for (const actor of actors) await actor.takeBreather();
  const names = game.i18n.getListFormatter().format(actors.map((a) => a.name));
  await post(actors.length === 1 ? 'NOQUARTER.Breather.TakenOne' : 'NOQUARTER.Breather.TakenMany', { names });
}

/**
 * Post a line about the breather to chat.
 * @param {string} key      A localization key
 * @param {object} [data]   Its values
 * @param {object} [options]
 * @param {boolean} [options.gmOnly]   Whisper it to the GMs
 */
async function post(key, data = {}, { gmOnly = false } = {}) {
  const esc = foundry.utils.escapeHTML;
  await ChatMessage.create({
    speaker: { alias: game.i18n.localize('NOQUARTER.Breather.Label') },
    content: `<div class="no-quarter-roll">${esc(game.i18n.format(key, data))}</div>`,
    whisper: gmOnly ? ChatMessage.getWhisperRecipients('GM') : [],
  });
}

/**
 * Register the breather's settings and the GM's side of it.
 * @param {() => void} onChange   Called on every client when the vote or count changes
 */
export function registerBreather(onChange) {
  game.settings.register(SCOPE, VOTE_SETTING, {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
    onChange: () => onChange(),
  });
  game.settings.register(SCOPE, COUNT_SETTING, {
    scope: 'world',
    config: false,
    type: Number,
    default: 0,
    onChange: () => onChange(),
  });
  Hooks.once('ready', () => game.socket.on(SOCKET, (message) => receive(message)));
}
