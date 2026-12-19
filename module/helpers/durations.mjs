/**
 * How long a spell lasts, read from text such as "10 minutes" or from a
 * spell's description, and written back out.
 */

/** The units a duration can be in, by the forms they're written in. Values are Active Effect duration units. */
const UNITS = { round: 'rounds', minute: 'minutes', min: 'minutes', hour: 'hours', hr: 'hours', day: 'days' };
const UNIT_PATTERN = '(round|minute|min|hour|hr|day)s?\\b';

/** The whole of a typed duration, such as "10 minutes" or "1 hr". */
const TYPED = new RegExp(`^(\\d+|an?|one)\\s*${UNIT_PATTERN}\\.?$`, 'i');

/** A duration within a description, such as "lasts 10 minutes" or "for the next minute". */
const DESCRIBED = new RegExp(`\\b(?:lasts?|for)\\s+(?:up to\\s+)?(?:the next\\s+)?(?:(\\d+|an?|one)\\s+)?${UNIT_PATTERN}`, 'i');

/** What a description says for one degree of success, up to the next ";" or sentence. */
const TIER = /\b([Rr]egular|[Gg]reater|[Ee]xtreme) success:\s*(.*?)(?=;|\.\s+[A-Z]|\.?\s*$)/gs;

/**
 * @param {RegExpMatchArray|null} match
 * @returns {{value: number, units: string}|null}
 */
function fromMatch(match) {
  if (!match) return null;
  const value = /^\d+$/.test(match[1] ?? '') ? Number(match[1]) : 1;
  return value > 0 ? { value, units: UNITS[match[2].toLowerCase()] } : null;
}

/**
 * Read a typed duration.
 * @param {string} text
 * @returns {{value: number, units: string}|null}   Null if it isn't one
 */
export function parseDuration(text) {
  return fromMatch(String(text ?? '').trim().match(TYPED));
}

/**
 * Read how long a spell lasts at each degree of success from its description.
 * A degree that doesn't say lasts as long as the one below it, and a Regular
 * success that doesn't say takes the duration given for the whole spell.
 * @param {string} text   The description as plain text
 * @returns {{regular: object|null, greater: object|null, extreme: object|null}}
 */
export function describedDurations(text) {
  const tiers = {};
  for (const [, tier, says] of text.matchAll(TIER)) tiers[tier.toLowerCase()] = fromMatch(says.match(DESCRIBED));
  const regular = tiers.regular ?? fromMatch(text.replace(TIER, '').match(DESCRIBED));
  const greater = tiers.greater ?? regular;
  return { regular, greater, extreme: tiers.extreme ?? greater };
}

/**
 * A duration as text, such as "10 minutes".
 * @param {{value: number, units: string}|null} duration
 * @returns {string}
 */
export function durationText(duration) {
  if (!duration) return '';
  const key = `NOQUARTER.Duration.${duration.units}.${duration.value === 1 ? 'one' : 'many'}`;
  return game.i18n.format(key, { value: duration.value });
}
