import NoQuarterItemBase from './base-item.mjs';

export default class NoQuarterItem extends NoQuarterItemBase {
  static defineSchema() {
    const fields = foundry.data.fields;
    const requiredInteger = { required: true, nullable: false, integer: true };
    const schema = super.defineSchema();

    schema.quantity = new fields.NumberField({ ...requiredInteger, initial: 1, min: 0 });
    schema.weight = new fields.NumberField({ required: true, nullable: false, initial: 0, min: 0 });
    schema.formula = new fields.StringField({ blank: true, initial: '' });

    // How common the item is (see CONFIG.NOQUARTER.rarities).
    schema.rarity = new fields.StringField({ required: true, blank: true, initial: '' });

    // A charged item has uses; a maximum of 0 means it isn't charged. Each use
    // takes an action. When the last use is spent, one of the item is used up.
    schema.uses = new fields.SchemaField({
      value: new fields.NumberField({ ...requiredInteger, initial: 0, min: 0 }),
      max: new fields.NumberField({ ...requiredInteger, initial: 0, min: 0 }),
    });

    // Wounds removed from the creature it's used on.
    schema.healWounds = new fields.NumberField({ ...requiredInteger, initial: 0, min: 0 });

    return schema;
  }

  /** Whether the item has uses that are spent when it's used. */
  get charged() {
    return this.uses.max > 0;
  }

  /** The localized rarity, or an empty string. */
  get rarityLabel() {
    const key = CONFIG.NOQUARTER.rarities[this.rarity];
    return key ? game.i18n.localize(key) : '';
  }
}
