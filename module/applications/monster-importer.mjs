import { importMonsters, parseStatBlocks, resolveBoons, srdBoons } from '../helpers/monster-import.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const TEMPLATES = 'systems/no-quarter/templates/importer';

/**
 * The monster importer: paste one or more stat blocks as text, check what was
 * read in the preview, then create a monster actor for each one (see
 * helpers/monster-import.mjs). Opened from the button in the Actors sidebar.
 */
export class MonsterImporter extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'no-quarter-monster-importer',
    classes: ['no-quarter', 'monster-importer', 'themed', 'theme-light'],
    window: { title: 'NOQUARTER.Importer.Title', icon: 'fa-solid fa-file-import', resizable: true },
    position: { width: 860, height: 600 },
    actions: {
      import: MonsterImporter.#onImport,
    },
  };

  static PARTS = {
    form: { template: `${TEMPLATES}/importer.hbs` },
    preview: { template: `${TEMPLATES}/preview.hbs`, scrollable: [''] },
  };

  /** The pasted text, kept across renders. */
  text = '';

  /** The folder chosen for the new actors. */
  folder = '';

  /** The SRD boss boons, loaded on the first render, see srdBoons. */
  #srdBoons = null;

  /** @override */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (partId === 'form') {
      context.text = this.text;
      context.folder = this.folder;
      context.folders = Object.fromEntries(
        game.folders.filter((f) => f.type === 'Actor').map((f) => [f.id, f.name])
      );
    } else if (partId === 'preview') {
      this.#srdBoons ??= await srdBoons();
      const monsters = parseStatBlocks(this.text);
      context.monsters = monsters.map((m) => this._prepareMonster(m));
      context.empty = !monsters.length;
      context.hasText = !!this.text.trim();
    }
    return context;
  }

  /**
   * @param {import('../helpers/monster-import.mjs').ParsedMonster} monster
   * @returns {object}
   * @protected
   */
  _prepareMonster(monster) {
    const sizes = CONFIG.NOQUARTER.sizes;
    const damageTypes = CONFIG.NOQUARTER.damageTypes;
    const { abilities, boons, isBoss } = resolveBoons(monster, this.#srdBoons ?? undefined);
    return {
      ...monster,
      isBoss,
      boons: boons.map((b) => ({
        name: b.name,
        description: b.description,
        srd: !!b.source,
        differs: b.differs,
      })),
      sizeLabel: game.i18n.localize(sizes[monster.size]?.label ?? ''),
      chancesLabel: monster.chances
        ? `${monster.chances.regular}/${monster.chances.greater}/${monster.chances.extreme}`
        : '—',
      abilities: abilities.map((a) => ({
        ...a,
        typeLabel: a.damageType ? game.i18n.localize(damageTypes[a.damageType]) : '',
      })),
    };
  }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);
    if (!options.parts?.includes('form') && !options.isFirstRender) return;
    const textarea = this.element.querySelector('textarea[name="text"]');
    const preview = foundry.utils.debounce(() => this.render({ parts: ['preview'] }), 250);
    textarea?.addEventListener('input', (event) => {
      this.text = event.target.value;
      preview();
    });
    this.element.querySelector('select[name="folder"]')?.addEventListener('change', (event) => {
      this.folder = event.target.value;
    });
  }

  /**
   * Create the actors and open the sheet when there is only one.
   * @this {MonsterImporter}
   */
  static async #onImport() {
    const monsters = parseStatBlocks(this.text);
    if (!monsters.length) {
      ui.notifications.warn('NOQUARTER.Importer.NothingFound', { localize: true });
      return;
    }
    const actors = await importMonsters(monsters, { folder: this.folder || null });
    if (!actors?.length) return;
    ui.notifications.info(
      game.i18n.format('NOQUARTER.Importer.Done', { count: actors.length, names: actors.map((a) => a.name).join(', ') })
    );
    if (actors.length === 1) actors[0].sheet.render(true);
    this.text = '';
    this.render();
  }
}

/** Open the importer, or bring it to the front. */
export function openMonsterImporter() {
  const existing = foundry.applications.instances.get(MonsterImporter.DEFAULT_OPTIONS.id);
  if (existing) return existing.render({ force: true });
  return new MonsterImporter().render({ force: true });
}

/** Add the Import Monsters button to the Actors sidebar for users who can create actors. */
export function registerMonsterImporter() {
  Hooks.on('renderActorDirectory', (app, html) => {
    if (!game.user.can('ACTOR_CREATE')) return;
    const root = html instanceof HTMLElement ? html : html[0];
    if (!root || root.querySelector('.no-quarter-import-monsters')) return;
    const actions = root.querySelector('.header-actions');
    if (!actions) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'no-quarter-import-monsters';
    button.innerHTML = `<i class="fa-solid fa-file-import"></i> ${game.i18n.localize('NOQUARTER.Importer.Button')}`;
    button.addEventListener('click', () => openMonsterImporter());
    actions.append(button);
  });
}
