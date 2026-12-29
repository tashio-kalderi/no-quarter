export const NOQUARTER = {};

/** How many seconds a round of combat takes. */
NOQUARTER.roundSeconds = 6;

/**
 * The set of Stats used within the system.
 * @type {Object}
 */
NOQUARTER.stats = {
  might: 'NOQUARTER.Stat.Might.long',
  mind: 'NOQUARTER.Stat.Mind.long',
  agility: 'NOQUARTER.Stat.Agility.long',
  personality: 'NOQUARTER.Stat.Personality.long',
};

NOQUARTER.statAbbreviations = {
  might: 'NOQUARTER.Stat.Might.abbr',
  mind: 'NOQUARTER.Stat.Mind.abbr',
  agility: 'NOQUARTER.Stat.Agility.abbr',
  personality: 'NOQUARTER.Stat.Personality.abbr',
};

/**
 * How common an item is, from most to least. The SRD compendium groups its
 * items in a folder for each.
 * @type {Object}
 */
NOQUARTER.rarities = {
  common: 'NOQUARTER.Rarity.common',
  uncommon: 'NOQUARTER.Rarity.uncommon',
  rare: 'NOQUARTER.Rarity.rare',
  veryRare: 'NOQUARTER.Rarity.veryRare',
  legendary: 'NOQUARTER.Rarity.legendary',
};

/**
 * Success chance rules. Rolls are d100 and succeed on a result equal to or
 * lower than the chance. Regular is `base + step` per rank; Greater is half
 * of Regular and Extreme is half of Greater, once the required rank is reached.
 * For stats the rank is the stat's rank; for abilities it is the ability's rank.
 * @type {Object}
 */
NOQUARTER.successRules = {
  maxRank: 5,
  base: 30,
  step: 10,
  greaterRank: 3,
  extremeRank: 5,
};

NOQUARTER.successDegrees = {
  criticalSuccess: 'NOQUARTER.Success.CriticalSuccess',
  extreme: 'NOQUARTER.Success.Extreme',
  greater: 'NOQUARTER.Success.Greater',
  regular: 'NOQUARTER.Success.Regular',
  failure: 'NOQUARTER.Success.Failure',
  criticalFailure: 'NOQUARTER.Success.CriticalFailure',
};

/**
 * Extra damage added on top of an ability's damage for each degree of success.
 * A degree missing from this list (a failure) deals no damage.
 * @type {Object}
 */
NOQUARTER.damageBonus = {
  regular: 0,
  greater: 1,
  extreme: 2,
  criticalSuccess: 5,
};

/**
 * The extra stacks a full action's condition gets for a better success, when
 * the ability's success adds stacks (see NoQuarterAbility#actionConditions). A
 * critical success adds its number on top of the best tier the roll could
 * reach, so with Regular and Greater unlocked it gives 1 + 2.
 * @type {Object}
 */
NOQUARTER.successStackBonus = {
  regular: 0,
  greater: 1,
  extreme: 2,
  criticalSuccess: 2,
};

/**
 * How a character's ability is used, in the order the sections appear on the
 * sheet. Full actions take the character's turn and are rolled; supplemental
 * abilities are added onto a full action; passive abilities are always on.
 * @type {Object}
 */
NOQUARTER.actionTypes = {
  full: { label: 'NOQUARTER.ActionType.full.label', section: 'NOQUARTER.ActionType.full.section' },
  supplemental: { label: 'NOQUARTER.ActionType.supplemental.label', section: 'NOQUARTER.ActionType.supplemental.section' },
  passive: { label: 'NOQUARTER.ActionType.passive.label', section: 'NOQUARTER.ActionType.passive.section' },
};

/**
 * Abilities every character has. Listed in display order, at the top of the
 * Abilities list.
 * @type {Object}
 */
NOQUARTER.basicAbilities = {
  melee: { name: 'NOQUARTER.BasicAbility.Melee', stats: ['might'], img: 'systems/no-quarter/assets/icons/basic_melee_attack.png' },
  ranged: { name: 'NOQUARTER.BasicAbility.Ranged', stats: ['agility'], img: 'systems/no-quarter/assets/icons/basic_ranged_attack.png' },
  magic: { name: 'NOQUARTER.BasicAbility.Magic', stats: ['mind'], img: 'systems/no-quarter/assets/icons/basic_magic_attack.png' },
};

/**
 * Short names for the basic attacks, used when an ability says which of them
 * it works with (`system.basicAttacks`).
 * @type {Object}
 */
/**
 * How often an ability's scaling value goes up by its step (see
 * NoQuarterAbility#scaledValue).
 * @type {Object}
 */
NOQUARTER.scalingModes = {
  perRank: 'NOQUARTER.Scaling.perRank',
  everyOtherRank: 'NOQUARTER.Scaling.everyOtherRank',
  fixed: 'NOQUARTER.Scaling.fixed',
};

/**
 * What the system does with an ability's scaling value by itself. "damage"
 * adds it to the damage of the basic attacks the ability is tied to; "pdr"
 * and "mdr" add it to the character's damage reduction. The others are for
 * supplemental abilities added onto an attack in the attack box (see
 * helpers/attack-builder.mjs): "ignoreDr" lets the hit ignore that much of the
 * target's damage reduction, "condition" inflicts the ability's condition
 * (that many stacks when it stacks; a full action inflicts it on a success, see
 * `scalingTarget`), "advantage" gives the attack advantage,
 * and "extraAttacks" adds that many attacks.
 * @type {Object}
 */
NOQUARTER.abilityAutomations = {
  damage: 'NOQUARTER.Automation.damage',
  pdr: 'NOQUARTER.Automation.pdr',
  mdr: 'NOQUARTER.Automation.mdr',
  ignoreDr: 'NOQUARTER.Automation.ignoreDr',
  condition: 'NOQUARTER.Automation.condition',
  advantage: 'NOQUARTER.Automation.advantage',
  extraAttacks: 'NOQUARTER.Automation.extraAttacks',
};

/**
 * How an ability gives a character its spells (see helpers/spells.mjs):
 * "rank" adds every spell of the ability up to its rank (Alter Form), and
 * "choice" lets the player pick one of its spells per rank (Hedge Magic).
 * Blank for an ability without spells.
 * @type {Object}
 */
NOQUARTER.spellModes = {
  '': 'NOQUARTER.SpellMode.none',
  rank: 'NOQUARTER.SpellMode.rank',
  choice: 'NOQUARTER.SpellMode.choice',
};

/**
 * What the scaling value of an ability that inflicts a condition counts: the
 * condition's stacks (Lacerate), or for a full action, how many targets it
 * can be given to (Skill Boost), which then get 1 stack before any success bonus.
 * @type {Object}
 */
NOQUARTER.scalingTargets = {
  stacks: 'NOQUARTER.Scaling.targetStacks',
  targets: 'NOQUARTER.Scaling.targetTargets',
};

/**
 * Whether a better success adds stacks to a full action's condition (see
 * NOQUARTER.successStackBonus). Blank follows the condition: stacks if it
 * stacks, none for an on/off condition.
 * @type {Object}
 */
NOQUARTER.successStacksModes = {
  '': 'NOQUARTER.SuccessStacks.auto',
  yes: 'NOQUARTER.SuccessStacks.yes',
  no: 'NOQUARTER.SuccessStacks.no',
};

/**
 * How often a supplemental ability can be added onto attacks. "perTurn" means
 * as many attacks per turn as its scaling value (Feint); "oneHit" means until
 * it lands on one hit, so only one target gets it; "firstAttack" means it can
 * only be picked on the first attack, then carries over until it lands a hit
 * (Immobilize). Other limited abilities are chosen again for each attack.
 * @type {Object}
 */
NOQUARTER.attackLimits = {
  perTurn: 'NOQUARTER.AttackLimit.perTurn',
  oneHit: 'NOQUARTER.AttackLimit.oneHit',
  firstAttack: 'NOQUARTER.AttackLimit.firstAttack',
};

NOQUARTER.basicAttacks = {
  melee: 'NOQUARTER.BasicAttack.Melee',
  ranged: 'NOQUARTER.BasicAttack.Ranged',
  magic: 'NOQUARTER.BasicAttack.Magic',
};

/**
 * Forms of vision a racial skill can grant, and how far each reaches in feet.
 * See helpers/vision.mjs for how they are applied to tokens.
 * @type {Object}
 */
NOQUARTER.visionTypes = {
  darkvision: { label: 'NOQUARTER.Vision.darkvision', range: 60 },
  earthsense: { label: 'NOQUARTER.Vision.earthsense', range: 60 },
  echolocation: { label: 'NOQUARTER.Vision.echolocation', range: 60 },
};

/**
 * What a racial skill can ask the player to pick when it is dropped onto a
 * character (see NoQuarterActorSheet#_onDropItem).
 * @type {Object}
 */
NOQUARTER.racialSkillChoices = {
  stat: 'NOQUARTER.RacialSkill.Choice.stat',
  skill: 'NOQUARTER.RacialSkill.Choice.skill',
  ability: 'NOQUARTER.RacialSkill.Choice.ability',
};

/**
 * The id of the Ability racial skill in the compendium, so copies taken
 * before it had the `ability` choice still count as a free ability rank (see
 * helpers/progression.mjs).
 * @type {string}
 */
NOQUARTER.racialAbilityId = 'toHT9UiZg7aSIyC4';

/**
 * The highest level a character can reach. What each level gives is set in
 * the Character Progression settings (see helpers/progression.mjs).
 * @type {number}
 */
NOQUARTER.maxLevel = 10;

/** How many racial skills a character can have. */
NOQUARTER.maxRacialSkills = 3;

/**
 * The kinds of damage a monster ability can deal. Monsters reduce them with
 * their PDR (physical) and MDR (magical).
 * @type {Object}
 */
NOQUARTER.damageTypes = {
  physical: 'NOQUARTER.DamageType.Physical',
  magic: 'NOQUARTER.DamageType.Magic',
};

/**
 * A boss with the Wounds boon dies when it has this many wounds. (A character
 * dies when its wounds reach its maximum health.)
 * @type {number}
 */
NOQUARTER.monsterMaxWounds = 3;

/**
 * The chance, in percent, of a wandering encounter on the first breather, and
 * how much each breather since adds to it (see helpers/breather.mjs).
 * @type {number}
 */
NOQUARTER.wanderingEncounterChance = 10;

/**
 * How many minutes of game time the party's breather takes.
 * @type {number}
 */
NOQUARTER.breatherMinutes = 10;

/**
 * Monster sizes and the token size (in grid squares) each one sets, as in
 * D&D and Pathfinder 2e.
 * @type {Object}
 */
NOQUARTER.sizes = {
  tiny: { label: 'NOQUARTER.Size.Tiny', token: 0.5 },
  sm: { label: 'NOQUARTER.Size.Small', token: 1 },
  med: { label: 'NOQUARTER.Size.Medium', token: 1 },
  lg: { label: 'NOQUARTER.Size.Large', token: 2 },
  huge: { label: 'NOQUARTER.Size.Huge', token: 3 },
  grg: { label: 'NOQUARTER.Size.Gargantuan', token: 4 },
};

/**
 * The two kinds of trap.
 * @type {Object}
 */
NOQUARTER.trapCategories = {
  simple: 'NOQUARTER.Trap.Category.simple',
  complex: 'NOQUARTER.Trap.Category.complex',
};

/**
 * How hard a trap is, and what each result of the check against it costs:
 * the trap's damage divided by `divisor`, or a number of wounds. A result
 * that isn't listed costs nothing.
 * @type {Object}
 */
NOQUARTER.trapDifficulties = {
  easy: { label: 'NOQUARTER.Trap.Difficulty.easy', results: { failure: { divisor: 1 } } },
  medium: {
    label: 'NOQUARTER.Trap.Difficulty.medium',
    results: { failure: { divisor: 1 }, regular: { divisor: 2 } },
  },
  hard: {
    label: 'NOQUARTER.Trap.Difficulty.hard',
    results: { failure: { wounds: 1 }, regular: { divisor: 1 }, greater: { divisor: 2 } },
  },
};

/**
 * How a roll can be made. Advantage rolls twice and keeps the lower result
 * (lower is better); disadvantage rolls twice and keeps the higher.
 * @type {Object}
 */
NOQUARTER.rollModes = {
  normal: 'NOQUARTER.RollMode.Normal',
  advantage: 'NOQUARTER.RollMode.Advantage',
  disadvantage: 'NOQUARTER.RollMode.Disadvantage',
};
