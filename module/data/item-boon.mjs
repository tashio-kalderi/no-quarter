import NoQuarterItemBase from './base-item.mjs';

/**
 * A boon: an extra feature a boss monster gets. A name and a description, and
 * for some, the lowest level of monster it's designed for. Most are applied by
 * hand; one that grants wounds (Wounds) or advantage (Powerhouse), recharges
 * abilities when the boss takes damage (Invigorate), or negates plain successes
 * (Ablative Armor) is applied automatically. How many a boss gets depends on its level (see NoQuarterNPC#boonCount).
 */
export default class NoQuarterBoon extends NoQuarterItemBase {
  static defineSchema() {
    const fields = foundry.data.fields;
    const schema = super.defineSchema();

    // Adding the boon to a lower level monster only warns; it isn't blocked.
    schema.minLevel = new fields.NumberField({ required: true, nullable: true, integer: true, min: 1, initial: null });
    // The boss uses the wound rules (see NoQuarterActor#usesWounds).
    schema.grantsWounds = new fields.BooleanField({ required: true, initial: false });
    // The boss makes every d100 check with advantage (see NoQuarterActor#advantageBoons).
    schema.grantsAdvantage = new fields.BooleanField({ required: true, initial: false });
    // Taking damage gives back a use of a limited-use ability (see helpers/boons.mjs).
    schema.rechargesOnDamage = new fields.BooleanField({ required: true, initial: false });
    // How many Greater or better hits the boss's Ablative Armor lasts for, 0 for
    // none. Until then plain successes do nothing to it (see helpers/boons.mjs).
    schema.ablativeHits = new fields.NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 });

    return schema;
  }
}
