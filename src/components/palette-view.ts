import { LitElement, html, css, svg, nothing, type PropertyValues } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import type { Palette, PaletteColour } from '../storage/types.js';
import { NO_COLOUR_SETTINGS } from '../utils/colour-settings.js';
import { fitMenu } from '../utils/fit-menu.js';
import { keyIsForEditorOf } from '../utils/focus-editor.js';
import { moveInMenu } from '../utils/menu-keys.js';
import { BASIC, MAX_COLOURS, PALETTE_FULL, byName, cleanName, countColours, freePaletteName, moved, newPalette, openPalette } from '../utils/palettes.js';
import { quoted } from '../files/file-problem.js';
import { letterOf } from './project-commands.js';
import './colour-swatches.js';
import type { ColourSwatches } from './colour-swatches.js';

const plus = svg`<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>`;
const dots = svg`<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/></svg>`;

const BASIC_STAYS = 'Basic always stays as it is.';
const COPY = 'Copy to a new palette';

/** A line below the swatches, and what can be done about it. */
interface Note {
  text: string;
  button?: { label: string; press: () => void };
}

interface MenuItem {
  label: string;
  run: () => void;
  /** Not for this palette: it says why instead. */
  isRefused?: boolean;
}

/** A colour that was taken out, and where it was. */
interface Removed {
  colour: PaletteColour;
  at: number;
}

/**
 * The person's palettes in the colour picker: which one is open, its colours,
 * one of which is taken by a press (`take`), and all that can be done with
 * palettes and what is in them.
 */
@customElement('palette-view')
export class PaletteView extends LitElement {
  static override styles = css`
    :host {
      --size: 28px;
      --ground: #3a3a3a;
      /* How far what scrolls goes on beyond it, above and below. */
      --above: 1px;
      --below: 2px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      color: #ddd;
      font-size: 0.8125rem;
    }

    button,
    select,
    input {
      box-sizing: border-box;
      margin: 0;
      font: inherit;
    }

    button {
      cursor: pointer;
      touch-action: manipulation;
    }

    button:focus-visible,
    select:focus-visible {
      outline: 2px solid #8bb0ff;
      outline-offset: 1px;
    }

    /* Stays in view above a long palette, as what is added there goes below. */
    .bar {
      position: sticky;
      top: calc(-1 * var(--above));
      z-index: 3;
      display: flex;
      gap: 4px;
      margin: 0 -4px;
      padding: 4px;
      background: var(--ground);
      box-shadow: 0 calc(-1 * var(--above)) var(--ground);
    }

    select,
    .name {
      flex: 1;
      min-width: 0;
      height: var(--size);
      padding: 0 0.375rem;
      border: 1px solid #555;
      border-radius: 4px;
      background: #444;
      color: #eee;
      text-overflow: ellipsis;
    }

    .name {
      background: #333;
    }

    .name:focus-visible {
      outline: 2px solid #9dbbff;
      outline-offset: 0;
    }

    .icon {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: center;
      width: var(--size);
      height: var(--size);
      padding: 0;
      border: 1px solid #555;
      border-radius: 4px;
      background: #444;
      color: #ddd;
    }

    .icon[aria-disabled='true'] {
      background: none;
      color: #999;
    }

    @media (hover: hover) {
      .icon:not([aria-disabled='true']):hover {
        background: #555;
        color: #fff;
      }
    }

    p {
      margin: 0;
      overflow-wrap: anywhere;
    }

    .hint {
      color: #bbb;
      font-size: 0.75rem;
    }

    .line {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 8px;
      color: #ccc;
      font-size: 0.75rem;
      line-height: 1.35;
    }

    .line button {
      min-height: 24px;
      margin: 0 -4px;
      padding: 0 4px;
      border: none;
      border-radius: 4px;
      background: none;
      color: #9dbbff;
      text-align: left;
    }

    /* In view wherever a long palette is scrolled to, without moving a swatch. */
    .note {
      position: sticky;
      bottom: calc(-1 * var(--below));
      z-index: 3;
      margin: 0 -4px;
      padding: 4px;
      background: var(--ground);
      box-shadow: 0 var(--below) var(--ground);
    }

    .note:empty {
      display: none;
    }

    .chip {
      flex: none;
      width: 14px;
      height: 14px;
      border-radius: 3px;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.3);
      forced-color-adjust: none;
    }

    .spoken {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }

    /* Put in place by fitMenu. */
    .menu {
      position: fixed;
      z-index: 300;
      box-sizing: border-box;
      min-width: 160px;
      max-height: 100vh;
      max-height: 100dvh;
      padding: 4px 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      border: 1px solid #555;
      border-radius: 6px;
      background: #2a2a2a;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
    }

    .menu button {
      display: block;
      width: 100%;
      min-height: 28px;
      padding: 4px 14px;
      border: none;
      background: none;
      color: #ddd;
      text-align: left;
      white-space: nowrap;
    }

    .menu button:hover,
    .menu button:focus-visible {
      outline: none;
      background: #5b8cf7;
      color: #fff;
    }

    .menu button[aria-disabled='true'] {
      background: none;
      color: #999;
    }

    .menu button[aria-disabled='true']:focus-visible {
      background: #3a3a3a;
    }

    .menu hr {
      margin: 4px 0;
      border: none;
      border-top: 1px solid #444;
    }

    @media (pointer: coarse) {
      :host {
        --size: 44px;
      }

      select,
      .name {
        /* Smaller, and a phone's browser zooms in on it. */
        font-size: 1rem;
      }

      .menu button,
      .line button {
        min-height: 44px;
      }

      .line {
        font-size: 0.8125rem;
      }
    }
  `;

  /** The colour there is now, # and six digits. */
  @property() present = '';

  private _ctx = new ContextConsumer(this, { context: drawingContext, subscribe: true });
  /** The menu of the palette (null), or of one of its colours. */
  @state() private _menu: { of: number | null } | null = null;
  /** The palette whose name is being typed, and that in which a press on a colour opens its menu. */
  @state() private _renaming: string | null = null;
  @state() private _editing: string | null = null;
  @state() private _note: Note | null = null;
  @state() private _spoken = '';
  /** What can be put back into the open palette, the last one last. */
  @state() private _removed: readonly Removed[] = [];
  /** The open palette, and as this has changed it last. */
  private _palette: Palette = BASIC;
  private _own: Palette | null = null;
  /** The colours of that one, as the swatches take them. */
  private _hexes: readonly string[] = [];
  private _names: readonly (string | undefined)[] = [];
  /** The colour that gets the focus, or is brought into view, once the palette is changed. */
  private _next: { at: number; how: 'focus' | 'show' } | null = null;
  @query('colour-swatches') private _swatches!: ColourSwatches;
  @query('.menu') private _menuElement!: HTMLElement | null;
  @query('.name') private _nameField!: HTMLInputElement | null;
  @query('input[type=file]') private _filePicker!: HTMLInputElement;
  private _picksPicture = false;

  private get ctx(): DrawingContextValue { return this._ctx.value!; }

  override connectedCallback() {
    super.connectedCallback();
    window.addEventListener('keydown', this._onKeyFirst, true);
    window.addEventListener('pointerdown', this._onPressAnywhere, true);
    window.addEventListener('scroll', this._onScroll, true);
    window.addEventListener('resize', this._closeMenu);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    // What was typed counts, also where the browser doesn't tell that the field has lost the focus by going.
    if (this._nameField) this._rename(this._nameField.value);
    window.removeEventListener('keydown', this._onKeyFirst, true);
    window.removeEventListener('pointerdown', this._onPressAnywhere, true);
    window.removeEventListener('scroll', this._onScroll, true);
    window.removeEventListener('resize', this._closeMenu);
  }

  override willUpdate() {
    if (!this._ctx.value) return;
    const { palettes, colours = NO_COLOUR_SETTINGS } = this.ctx, palette = openPalette(palettes, colours.palette), before = this._palette;
    if (palettes === null) this.ctx.loadPalettes();
    if (palette !== before || !this._hexes.length) {
      this._palette = palette;
      this._hexes = palette.colours.map(({ hex }) => hex);
      this._names = palette.colours.map(({ name }) => name);
    }
    if (palette === before) return;
    this._menu = null;
    // Changed by something else, or another one.
    if (palette !== this._own) this._removed = [];
  }

  override updated(changed: PropertyValues) {
    if (changed.has('_menu') && this._menu) {
      const opener = this._opener?.getBoundingClientRect();
      if (opener) fitMenu(this._menuElement!, width => ({ x: this._menu!.of === null ? opener.right - width : opener.left, y: opener.bottom + 4 }));
      this._items[0]?.focus({ preventScroll: true });
    }
    if (changed.has('_renaming') && this._nameField) {
      this._nameField.focus({ preventScroll: true });
      this._nameField.select();
    }
    if (this._next && this._palette === this._own) {
      const { at, how } = this._next;
      this._next = null;
      void this._swatches.updateComplete.then(() => {
        if (how === 'show') this._swatches.show(at);
        // (Without a colour left there is the line to put one back.)
        else if (!this._swatches.focusAt(at)) this.renderRoot.querySelector<HTMLElement>('.note button')?.focus({ preventScroll: true });
      });
    }
  }

  private _say(text: string, button?: Note['button']) {
    this._note = { text, button };
    this._spoken = text;
  }

  // ── What is in it ─────────────────────────────────────────

  private get _isBasic(): boolean {
    return this._palette === BASIC;
  }

  /** Has the open palette have these colours; `removed` is what can be put back then. */
  private async _change(colours: readonly PaletteColour[], spoken: string, next: PaletteView['_next'], removed: readonly Removed[] = []) {
    const palette = this._own = { ...this._palette, colours, changed: Math.max(Date.now(), this._palette.changed + 1) };
    this._note = null;
    this._removed = removed;
    this._spoken = spoken;
    this._next = next;
    const problem = await this.ctx.putPalettes([palette]);
    if (problem) this._say(problem);
  }

  private _refuse() {
    this._say(BASIC_STAYS, { label: COPY, press: () => { void this._copy(); } });
  }

  private _add = () => {
    const { present, _palette: { colours } } = this, at = this._hexes.indexOf(present);
    if (this._isBasic) this._refuse();
    else if (at >= 0) {
      this._swatches.flash(at);
      this._say(`${present} is in it already.`);
    } else if (colours.length === MAX_COLOURS) this._say(PALETTE_FULL);
    else {
      void this._change([...colours, { hex: present }], `Added ${present}, ${countColours(colours.length + 1)}`, { at: colours.length, how: 'show' });
    }
  };

  private _arrange(from: number, to: number) {
    const { colours } = this._palette;
    if (to >= 0 && to < colours.length) void this._change(moved(colours, from, to), `Moved to ${to + 1} of ${colours.length}`, { at: to, how: 'focus' });
  }

  private _remove(at: number) {
    const { colours } = this._palette, colour = colours[at];
    void this._change(colours.filter((_, i) => i !== at), `Removed ${colour.hex}. It can be put back.`, { at, how: 'focus' }, [...this._removed, { colour, at }]);
  }

  private _putBack = () => {
    const removed = [...this._removed], { colour, at } = removed.pop()!, { colours } = this._palette;
    void this._change([...colours.slice(0, at), colour, ...colours.slice(at)], `Put back ${colour.hex}`, { at, how: 'focus' }, removed);
  };

  private _replace(at: number) {
    void this._change(this._palette.colours.map((colour, i) => (i === at ? { hex: this.present } : colour)), `Replaced with ${this.present}`, { at, how: 'focus' });
  }

  /**
   * Ctrl/Cmd+Z anywhere in the panel, wherever the focus came from, is for the
   * colour that was removed last, as the line says that offers it, and the
   * drawing's once there is none. In a field it is for what was typed.
   */
  takeUndo(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || letterOf(e) !== 'Z' || !this._removed.length) return;
    const [target] = e.composedPath();
    if (target instanceof HTMLInputElement && target.type !== 'range') return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) this._putBack();
  }

  // ── Palettes ──────────────────────────────────────────────

  private _open(id: string) {
    this._note = null;
    this.ctx.setColours({ palette: id === BASIC.id ? undefined : id });
  }

  private async _addPalette(palette: Palette, spoken: string): Promise<boolean> {
    const problem = await this.ctx.putPalettes([palette]);
    if (problem) this._say(problem);
    else {
      this._open(palette.id);
      this._spoken = spoken;
    }
    return problem === null;
  }

  private async _new() {
    const palette = newPalette('Palette', [], this.ctx.palettes ?? []);
    if (await this._addPalette(palette, `New palette, ${palette.name}`)) this._renaming = palette.id;
  }

  private async _copy() {
    const palette = newPalette(this._palette.name, this._palette.colours, this.ctx.palettes ?? []);
    if (await this._addPalette(palette, '')) this._say(`This is ${quoted(palette.name)}, a copy that you can change.`);
  }

  private _rename(typed: string) {
    const { _palette: palette } = this, others = (this.ctx.palettes ?? []).filter(({ id }) => id !== palette.id), name = cleanName(typed);
    this._renaming = null;
    if (!name || name === palette.name) return;
    const renamed = this._own = { ...palette, name: freePaletteName(name, others), changed: Math.max(Date.now(), palette.changed + 1) };
    void this.ctx.putPalettes([renamed]).then(problem => { if (problem) this._say(problem); });
  }

  private _onNameKey = (e: KeyboardEvent) => {
    // Its keys are typed. (Escape is seen before: _onKeyFirst.)
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) this._endNaming(this._nameField!.value);
  };

  /** (Its place is taken by the list then, which the keyboard goes to.) */
  private _endNaming(name: string) {
    this._rename(name);
    void this.updateComplete.then(() => this.renderRoot.querySelector('select')?.focus({ preventScroll: true }));
  }

  private async _delete() {
    const { id, name, colours: { length } } = this._palette;
    const isSure = length === 0 || await this.ctx.confirm({ message: `Delete the palette ${quoted(name)} with its ${countColours(length)}?`, confirmLabel: 'Delete', danger: true });
    if (!isSure) return;
    const problem = await this.ctx.deletePalette(id);
    if (problem) this._say(problem);
    else {
      this._open(BASIC.id);
      this._say(`Deleted ${quoted(name)}.`);
    }
  }

  private _pickFile(picture: boolean) {
    this._picksPicture = picture;
    // Touch devices don't know the other kinds, and some of them grey out what isn't of those asked for.
    this._filePicker.accept = picture ? 'image/*' : window.matchMedia?.('(pointer: fine)').matches ? '.gpl,.ase,.aco' : '';
    this._filePicker.value = '';
    this._filePicker.click();
  }

  private _onFile = async (e: Event) => {
    const [file] = (e.target as HTMLInputElement).files ?? [];
    if (!file) return;
    this._say(this._picksPicture ? 'Taking the colours of the picture\u2026' : 'Reading the palette\u2026');
    this._say(await (this._picksPicture ? this.ctx.paletteFrom(file) : this.ctx.importPalettes(file)));
  };

  private async _fromDrawing() {
    this._say('Taking the colours of the drawing\u2026');
    this._say(await this.ctx.paletteFrom(null));
  }

  private async _export(format: 'gpl' | 'ase') {
    const problem = await this.ctx.exportPalette(this._palette, format);
    if (problem) this._say(problem);
  }

  // ── Menus ─────────────────────────────────────────────────

  private get _paletteItems(): MenuItem[][] {
    const isRefused = this._isBasic;
    return [
      [
        { label: 'New palette', run: () => { void this._new(); } },
        { label: 'From this drawing', run: () => { void this._fromDrawing(); } },
        { label: 'From a picture\u2026', run: () => this._pickFile(true) },
        { label: 'Import\u2026', run: () => this._pickFile(false) },
      ],
      [
        { label: 'Export as .gpl', run: () => { void this._export('gpl'); } },
        { label: 'Export as .ase', run: () => { void this._export('ase'); } },
      ],
      [
        ...(isRefused ? [{ label: COPY, run: () => { void this._copy(); } }] : []),
        { label: 'Edit colours', isRefused, run: () => { this._editing = this._palette.id; } },
        { label: 'Rename', isRefused, run: () => { this._renaming = this._palette.id; } },
        { label: 'Delete palette\u2026', isRefused, run: () => { void this._delete(); } },
      ],
    ];
  }

  private _colourItems(at: number): MenuItem[][] {
    const last = this._hexes.length - 1;
    return [[
      { label: 'Replace with present colour', run: () => this._replace(at) },
      ...(at > 0 ? [{ label: 'Move left', run: () => this._arrange(at, at - 1) }] : []),
      ...(at < last ? [{ label: 'Move right', run: () => this._arrange(at, at + 1) }] : []),
      { label: 'Remove', run: () => this._remove(at) },
    ]];
  }

  /** What opened the menu, which the focus goes back to. */
  private get _opener(): HTMLElement | undefined {
    const { _menu: menu } = this;
    return !menu ? undefined : menu.of === null ? this.renderRoot.querySelector<HTMLElement>('.more')! : this._swatches.buttonAt(menu.of);
  }

  private get _items(): HTMLElement[] {
    return [...this._menuElement?.querySelectorAll('button') ?? []];
  }

  private _closeMenu = () => { this._menu = null; };

  private _leaveMenu() {
    this._opener?.focus({ preventScroll: true });
    this._closeMenu();
  }

  private _run({ run, isRefused }: MenuItem) {
    this._leaveMenu();
    if (isRefused) this._refuse();
    else run();
  }

  private _onMenuKey = (e: KeyboardEvent) => {
    // On from where it was opened, since the item goes.
    if (e.key === 'Tab') {
      this._leaveMenu();
      return;
    }
    if (e.ctrlKey || e.metaKey) return;
    moveInMenu(e, this._items);
    // Nor are any others the app's, of which some would clear what is selected.
    e.stopPropagation();
  };

  /** Escape ends one thing, before the panel hears of it. */
  private _onKeyFirst = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !(this._menu || this._isRenaming) || !keyIsForEditorOf(this, e)) return;
    e.stopPropagation();
    e.preventDefault();
    if (this._menu) this._leaveMenu();
    else this._endNaming('');
  };

  private _onPressAnywhere = (e: PointerEvent) => {
    if (!this._menu) return;
    const path = e.composedPath();
    // (Its button's click closes it.)
    if (!path.includes(this._menuElement!) && !(this._menu.of === null && path.includes(this._opener!))) this._closeMenu();
  };

  /** It would stay where it is. */
  private _onScroll = (e: Event) => {
    if (this._menu && e.composedPath()[0] !== this._menuElement) this._closeMenu();
  };

  private _renderMenu() {
    const { _menu: menu } = this;
    if (!menu) return nothing;
    return html`
      <div class="menu" role="menu" aria-label=${menu.of === null ? 'Palettes' : `Colour ${this._hexes[menu.of]}`}
        @keydown=${this._onMenuKey} @contextmenu=${(e: Event) => e.preventDefault()}>
        ${(menu.of === null ? this._paletteItems : this._colourItems(menu.of)).map((items, i) => html`
          ${i ? html`<hr />` : nothing}
          ${items.map(item => html`
            <button type="button" role="menuitem" tabindex="-1" title=${item.isRefused ? BASIC_STAYS : nothing} aria-disabled=${String(!!item.isRefused)}
              @click=${() => this._run(item)}>${item.label}</button>`)}`)}
      </div>`;
  }

  // ──────────────────────────────────────────────────────────

  private get _isRenaming(): boolean {
    return this._renaming === this._palette.id;
  }

  private _renderName() {
    const { id, name } = this._palette;
    if (this._isRenaming) return html`
      <input type="text" class="name" aria-label="Name of the palette" maxlength="64" spellcheck="false" autocomplete="off" enterkeyhint="done"
        .value=${name} @keydown=${this._onNameKey} @blur=${(e: Event) => { if (this._isRenaming) this._rename((e.target as HTMLInputElement).value); }} />`;
    return html`
      <select aria-label="Palette" title="Palette" @change=${(e: Event) => this._open((e.target as HTMLSelectElement).value)}>
        ${[BASIC, ...byName(this.ctx.palettes ?? [])].map(palette => html`<option value=${palette.id} .selected=${live(palette.id === id)}>${palette.name}</option>`)}
      </select>`;
  }

  private _renderNote() {
    const { _note: note } = this, removed = this._removed.at(-1);
    const button = ({ label, press }: NonNullable<Note['button']>) => html`<button type="button" @click=${press}>${label}</button>`;
    if (note) return html`<span>${note.text}</span>${note.button ? button(note.button) : nothing}`;
    if (!removed) return nothing;
    const { hex } = removed.colour;
    return html`<span class="chip" style="background:${hex}"></span><span>Removed ${hex}</span>${button({ label: 'Put back', press: this._putBack })}`;
  }

  override render() {
    if (!this._ctx.value) return nothing;
    const isBasic = this._isBasic, isEditing = this._editing === this._palette.id, more = this._menu?.of === null;
    return html`
      <div class="bar">
        ${this._renderName()}
        <button type="button" class="icon add" title=${isBasic ? BASIC_STAYS : 'Add the present colour'} aria-label=${`Add the present colour, ${this.present}`}
          aria-disabled=${String(isBasic)} @click=${this._add}>${plus}</button>
        <button type="button" class="icon more" title="More for palettes" aria-label="More for palettes" aria-haspopup="menu" aria-expanded=${String(more)}
          @click=${() => { if (more) this._leaveMenu(); else this._menu = { of: null }; }}>${dots}</button>
      </div>
      ${isEditing ? html`
        <div class="line"><span>Press a colour to change, move or remove it.</span><button type="button" @click=${() => { this._editing = null; }}>Done</button></div>` : nothing}
      <colour-swatches role="group" aria-label=${this._palette.name} .colours=${this._hexes} .names=${this._names} present=${this.present}
        ?arranges=${!isBasic} ?editing=${isEditing}
        @take=${(e: CustomEvent<string>) => this.dispatchEvent(new CustomEvent('take', { detail: e.detail }))}
        @arrange=${({ detail: { from, to } }: CustomEvent<{ from: number; to: number }>) => this._arrange(from, to)}
        @remove=${(e: CustomEvent<number>) => this._remove(e.detail)}
        @open-menu=${(e: CustomEvent<number>) => { this._menu = { of: e.detail }; }}></colour-swatches>
      ${this._hexes.length ? nothing : html`<p class="hint">There are no colours in it yet. + adds the present one.</p>`}
      <div class="line note">${this._renderNote()}</div>
      <span class="spoken" role="status">${this._spoken}</span>
      <input type="file" hidden @change=${this._onFile} />
      ${this._renderMenu()}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'palette-view': PaletteView;
  }
}
