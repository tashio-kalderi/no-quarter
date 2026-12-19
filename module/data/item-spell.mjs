import NoQuarterItemBase from './base-item.mjs';
import { NOQUARTER } from '../helpers/config.mjs';

/**
 * A spell: one of the options an ability such as Alter Form or Hedge Magic
 * unlocks. It's rolled as its ability, with the ability's stat, rank and
 * stamina cost, and the spell's own description under the roll. Characters
 * get their spells from their abilities' ranks (see helpers/spells.mjs).
 */
export default class NoQuarterSpell extends NoQuarterItemBase {
  static defineSchema() {
    const fields = foundry.data.fields;
    const schema = super.defineSchema();

    // The ability rank the spell unlocks at. A spell without one, such as
    // Hedge Magic's, which are picked instead, is rank 0.
    schema.rank = new fields.NumberField({
      required: true,
      nullable: false,
      integer: true,
      initial: 0,
      min: 0,
      max: NOQUARTER.successRules.maxRank,
    });
    // The name of the ability the spell comes from, which finds it in the
    // compendium and on a character that doesn't have it linked yet.
    schema.ability = new fields.StringField({ required: true, blank: true, initial: '' });
    // On a character: the id of the ability that gave it the spell.
    schema.abilityId = new fields.StringField({ required: true, blank: true, initial: '' });
    // A cost of its own, in place of the ability's. Empty uses the ability's.
    schema.staminaCost = new fields.NumberField({ required: true, nullable: true, integer: true, initial: null, min: 0 });
    // How long it lasts at each degree of success, such as "10 minutes".
    // Empty reads it from the description (see helpers/spells.mjs).
    const duration = () => new fields.StringField({ required: true, blank: true, initial: '' });
    schema.duration = new fields.SchemaField({ regular: duration(), greater: duration(), extreme: duration() });

    return schema;
  }

  /**
   * Spells used to have a level from 0 to 9.
   * @override
   */
  static migrateData(source, options) {
    if (!options?.partial && source.rank === undefined && typeof source.spellLevel === 'number') {
      source.rank = Math.clamp(source.spellLevel, 0, NOQUARTER.successRules.maxRank);
    }
    return super.migrateData(source, options);
  }

  /**
   * The ability on the owning character the spell comes from: the one that
   * gave it, or else one with the spell's ability name.
   * @type {Item|null}
   */
  get sourceAbility() {
    const actor = this.parent?.actor;
    if (!actor) return null;
    const linked = this.abilityId ? actor.items.get(this.abilityId) : null;
    if (linked?.type === 'ability') return linked;
    const name = this.ability.trim().toLowerCase();
    if (!name) return null;
    return actor.items.find((i) => i.type === 'ability' && i.name.toLowerCase() === name) ?? null;
  }

  /**
   * The stamina the spell costs: its own cost, or else its ability's.
   * @type {number}
   */
  get cost() {
    return this.staminaCost ?? this.sourceAbility?.system.staminaCost ?? 0;
  }

  /**
   * Whether the character can cast the spell: its ability is usable and at
   * least the spell's rank (rank 1 for a rank 0 spell).
   * @type {boolean}
   */
  get available() {
    const ability = this.sourceAbility;
    if (!ability || ability.system.disabled) return false;
    return ability.system.effectiveRank >= Math.max(1, this.rank);
  }

  /**
   * The success chances the spell is cast at: its ability's.
   * @type {{regular: number, greater: number, extreme: number}|null}
   */
  get chances() {
    return this.available ? this.sourceAbility.system.chances : null;
  }
}
