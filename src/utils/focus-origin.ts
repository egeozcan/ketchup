import { containsAcrossShadows, deepActiveElement } from './focus-editor.js';

const forFocused = new WeakSet<Event>();

/**
 * Whether a key is for the control that has the focus, since that came there
 * by Tab or another key, by a script or an aid, and not by a press: a button
 * then has Enter and Space, also where a press on it would have left them to
 * the canvas or the text being typed.
 */
export const isForFocused = (e: Event): boolean => forFocused.has(e);

/** The control has no use for the key, which then goes where it would without the focus there. */
export const passOn = (e: Event) => { forFocused.delete(e); };

/** What has keys of its own. (A panel that was given the focus as it opened hasn't.) */
const CONTROLS = 'button, input, select, summary, a[href], [role=button], [role=slider], [role=tab], [role=option]';

/** For how long after a press what the editor moves the focus to counts as where the press left it, in milliseconds. */
const SETTLED = 500;

/** What says whether Cmd is down. */
const WITH_CMD = ['keydown', 'keyup', 'pointerdown', 'pointermove'];

const isSpace = (e: KeyboardEvent) => e.code === 'Space' || e.key === ' ';

/**
 * Tells whether the focus is where a press left it, which is how Space can be
 * the canvas's: a click leaves the focus on what was clicked, and Space would
 * press that again. (`focusin` doesn't do, as it doesn't leave a shadow tree
 * in which both the old place and the new one are.)
 */
export class FocusOrigin {
  /**
   * What the last press left the focus on: undefined while that isn't settled,
   * null before any press, and since the focus went on by something else.
   */
  private _given: Element | null | undefined = null;
  private _timer: ReturnType<typeof setTimeout> | null = null;
  private _spaceHeld = false;
  /** Space was kept from the browser as it went down, so it is as it comes up: one browser presses a button then, another before. */
  private _spaceTaken = false;
  /** Cmd was down when last heard of, and Space with it. */
  private _isWithCmd = false;

  /**
   * @param _editor whose presses count
   * @param _isForCanvas whether Space, which isn't typed, may be the canvas's here
   * @param _onSpace told as it goes down and comes up
   */
  constructor(private _editor: HTMLElement, private _isForCanvas: (e: KeyboardEvent) => boolean, private _onSpace: (held: boolean) => void) {}

  listen() {
    for (const type of WITH_CMD) window.addEventListener(type, this._heedCmd, true);
    this._editor.addEventListener('pointerdown', this._onPress, true);
    // Let go of anywhere.
    for (const type of ['pointerup', 'pointercancel', 'click']) window.addEventListener(type, this._onRelease, true);
    window.addEventListener('keydown', this._onKeyDown, true);
    window.addEventListener('keyup', this._onKeyUp, true);
    window.addEventListener('blur', this._letGo);
  }

  unlisten() {
    for (const type of WITH_CMD) window.removeEventListener(type, this._heedCmd, true);
    this._editor.removeEventListener('pointerdown', this._onPress, true);
    for (const type of ['pointerup', 'pointercancel', 'click']) window.removeEventListener(type, this._onRelease, true);
    window.removeEventListener('keydown', this._onKeyDown, true);
    window.removeEventListener('keyup', this._onKeyUp, true);
    window.removeEventListener('blur', this._letGo);
    if (this._timer !== null) clearTimeout(this._timer);
    this._given = null;
    this._letGo();
  }

  /**
   * A Mac tells nobody of a key that comes up while Cmd is down. So once Cmd is
   * up again Space counts as let go of, or every press would pan from then on;
   * if it is still down, its next repeat says so.
   */
  private _heedCmd = (e: Event) => {
    const { metaKey } = e as KeyboardEvent | PointerEvent;
    if (this._isWithCmd && !metaKey) this._setHeld(false);
    this._isWithCmd = metaKey && this._spaceHeld;
  };

  private _onPress = () => {
    if (this._timer !== null) clearTimeout(this._timer);
    this._given = undefined;
  };

  private _onRelease = () => {
    if (this._given !== undefined) return;
    if (this._timer !== null) clearTimeout(this._timer);
    this._timer = setTimeout(() => this._settle(), SETTLED);
  };

  private _settle() {
    if (this._given === undefined) this._given = deepActiveElement();
  }

  private _onKeyDown = (e: KeyboardEvent) => {
    this._settle();
    const focused = deepActiveElement();
    if (e.key === 'Tab' || this._given !== focused) this._given = null;
    // (What another editor on the page has the focus on is for that one to say.)
    if (this._given === null && focused?.matches(CONTROLS) && containsAcrossShadows(this._editor, focused)) forFocused.add(e);
    if (isSpace(e) && !e.repeat) this._spaceTaken = false;
    if (!isSpace(e) || e.ctrlKey || e.metaKey || e.altKey || !this._isForCanvas(e)) return;
    if (!isForFocused(e)) {
      e.preventDefault();
      this._spaceTaken = true;
    }
    this._setHeld(true);
  };

  private _onKeyUp = (e: KeyboardEvent) => {
    if (!isSpace(e)) return;
    if (this._spaceTaken) e.preventDefault();
    this._letGo();
  };

  private _letGo = () => {
    this._spaceTaken = false;
    this._setHeld(false);
  };

  private _setHeld(held: boolean) {
    if (held === this._spaceHeld) return;
    this._spaceHeld = held;
    this._onSpace(held);
  }
}
