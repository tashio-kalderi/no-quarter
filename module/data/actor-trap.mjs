/**
 * A trap. It has no health or abilities: a character makes a stat check when
 * it goes off, and the trap's difficulty decides what each result costs them
 * (see NOQUARTER.trapDifficulties).
 */
export default class NoQuarterTrap extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const fields = foundry.data.fields;
    const requiredInteger = { required: true, nullable: false, integer: true };
    const choice = (key, initial) =>
      new fields.StringField({ required: true, initial, choices: () => Object.keys(CONFIG.NOQUARTER[key]) });

    return {
      level: new fields.NumberField({ ...requiredInteger, initial: 1, min: 0 }),
      category: choice('trapCategories', 'simple'),
      difficulty: choice('trapDifficulties', 'easy'),
      // The stats the check can be made with; any one of them when there are several.
      checkStats: new fields.SetField(
        new fields.StringField({ required: true, blank: false, choices: () => Object.keys(CONFIG.NOQUARTER.stats) })
      ),
      // The full damage for the trap's level and difficulty. 0 for a trap that deals none.
      damage: new fields.NumberField({ ...requiredInteger, initial: 0, min: 0 }),
      damageType: choice('damageTypes', 'physical'),
      // Notes shown when the check is failed. Conditions named in it, such as
      // "Poisoned for 1d4 turns", are applied then too (see helpers/traps.mjs).
      effect: new fields.StringField({ required: true, blank: true }),
      biography: new fields.StringField({ required: true, blank: true }),
    };
  }

  /**
   * What each result of the check costs the character, worst first. Part
   * damage is rounded down. A trap that deals no damage costs no wounds either.
   * @type {{degree: string, damage: number, wounds: number}[]}
   */
  get outcomes() {
    const results = CONFIG.NOQUARTER.trapDifficulties[this.difficulty].results;
    return ['failure', 'regular', 'greater', 'extreme'].map((degree) => {
      const { divisor = 0, wounds = 0 } = results[degree] ?? {};
      return { degree, damage: divisor ? Math.floor(this.damage / divisor) : 0, wounds: this.damage ? wounds : 0 };
    });
  }

  getRollData() {
    return { lvl: this.level, damage: this.damage };
  }
}
