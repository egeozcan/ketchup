/** Dragging over something goes on telling of it, every 50 ms or (as the standard has it) 350. */
const GONE_AFTER_MS = 400;

export interface FileDropsHost {
  /**
   * What the frame round the drawing says while a file is over it, which may
   * be nothing (''); null if a drop would do nothing. All that is known of a
   * file by then is whether the browser takes it for a picture it can show.
   */
  offer(isPicture: boolean): string | null;
  drop(files: File[]): void;
  /** `offered` is another. */
  requestUpdate(): void;
}

/** A Photoshop file is one to some systems, but browsers can't show it. */
const isPicture = (type: string) => /^image\/(?!.*(photoshop|psd))/.test(type);

const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

/** Whether what is dragged there is text for a field to take. */
const isForField = (e: DragEvent) => {
  const target = e.composedPath()[0];
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable);
};

/**
 * What is dragged over the window, or an embedded editor, from outside. The
 * browser gets none of it, or it would leave the app for a file that is let
 * go of beside the drawing.
 */
export class FileDrops {
  private _offered: string | null = null;
  private _gone: ReturnType<typeof setTimeout> | undefined;
  private _target: EventTarget | null = null;

  constructor(private _host: FileDropsHost) {}

  /** What the frame says; null without one. */
  get offered(): string | null {
    return this._offered;
  }

  listen(target: Window | HTMLElement) {
    this.stop();
    this._target = target;
    for (const type of ['dragenter', 'dragover']) target.addEventListener(type, this._onOver);
    target.addEventListener('dragleave', this._onLeave);
    target.addEventListener('drop', this._onDrop);
  }

  stop() {
    for (const type of ['dragenter', 'dragover']) this._target?.removeEventListener(type, this._onOver);
    this._target?.removeEventListener('dragleave', this._onLeave);
    this._target?.removeEventListener('drop', this._onDrop);
    this._target = null;
    this._show(null);
  }

  private _show(offered: string | null) {
    clearTimeout(this._gone);
    if (offered === this._offered) return;
    this._offered = offered;
    this._host.requestUpdate();
  }

  private _onOver = (event: Event) => {
    const e = event as DragEvent;
    if (!hasFiles(e)) {
      // A link let go of anywhere but in a field would be followed.
      if (e.defaultPrevented || isForField(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      return;
    }
    e.preventDefault();
    const files = [...e.dataTransfer!.items].filter(({ kind }) => kind === 'file');
    const offered = this._host.offer(files.every(({ type }) => isPicture(type)));
    e.dataTransfer!.dropEffect = offered === null ? 'none' : 'copy';
    this._show(offered);
  };

  private _onLeave = () => {
    // It is left for each thing within it, too, and some browsers don't say for what: the next time it is over something tells.
    clearTimeout(this._gone);
    if (this._offered !== null) this._gone = setTimeout(() => this._show(null), GONE_AFTER_MS);
  };

  private _onDrop = (event: Event) => {
    const e = event as DragEvent;
    this._show(null);
    if (!hasFiles(e)) {
      if (!isForField(e)) e.preventDefault();
      return;
    }
    e.preventDefault();
    const files = [...e.dataTransfer!.files];
    if (files.length) this._host.drop(files);
  };
}
