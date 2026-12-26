import { expect, vi } from 'vitest';
import { writeKetchupFile } from '../src/files/ketchup-file.ts';
import { HeldBlobs, type ProjectContents } from '../src/utils/project-contents.ts';
import { contentsOf, pixels } from './contents.ts';
import { png } from './pictures.ts';
import { SIDE, start } from './whole-app.ts';

// What a person does with files in the app.

export type App = Awaited<ReturnType<typeof start>>;

/** A project of a page of its own, with as many layers. */
export async function project(name = 'Dragon', layers = 1): Promise<ProjectContents> {
  const blobs = new HeldBlobs(), records = [];
  for (let i = 0; i < layers; i++) records.push(await pixels(`${name} ${i}`, blobs, i + 1, SIDE, SIDE));
  const contents = contentsOf(records, blobs, SIDE, SIDE);
  return { ...contents, meta: { ...contents.meta, name } };
}

export const fileOf = async (contents: ProjectContents, name = `${contents.meta.name}.ketchup`) => new File([await writeKetchupFile(contents)], name);
export const picture = (name = 'Cat.png', width = SIDE, height = SIDE) => new File([png(width, height)], name, { type: 'image/png' });

/** Waits until all that came of files is done. */
export function filesOf({ app }: App) {
  const opening = vi.spyOn(app, 'openFiles');
  const done = async () => {
    await Promise.all(opening.mock.results.map(({ value }) => value));
    await app.updateComplete;
  };
  return {
    done,
    /** As the file chooser gives them. */
    choose(...files: File[]) {
      const picker = app.shadowRoot.querySelector('input[type=file]');
      Object.defineProperty(picker, 'files', { configurable: true, value: files });
      picker.dispatchEvent(new Event('change'));
    },
    async pick(...files: File[]) {
      this.choose(...files);
      await done();
    },
    async drop(on: EventTarget, ...files: File[]) {
      drag('dragover', on, files);
      const event = drag('drop', on, files);
      expect(event.defaultPrevented).toBe(true);
      await done();
    },
  };
}

/** A drag event as browsers send them: of files, or of `types` of text. */
export function drag(type: string, on: EventTarget, files: File[], types = files.length ? ['Files'] : ['text/plain']) {
  const items = files.length ? files.map(({ type }) => ({ kind: 'file', type })) : types.map(type => ({ kind: 'string', type }));
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
  const dataTransfer = { types, items, files: type === 'drop' ? files : [], dropEffect: 'copy' };
  on.dispatchEvent(Object.assign(event, { dataTransfer }));
  return event as Event & { dataTransfer: typeof dataTransfer };
}

export const dialogOf = ({ app }: App, name: 'open-file-dialog' | 'save-file-dialog' | 'new-project-dialog' | 'export-dialog' | 'storage-dialog') => {
  const dialog = app.shadowRoot.querySelector(name), root = dialog.shadowRoot as ShadowRoot;
  return {
    dialog,
    text: () => (root.querySelector('dialog')!.textContent ?? '').replace(/\s+/g, ' ').trim(),
    button: (label: string) => [...root.querySelectorAll('button')].find(b => b.textContent!.trim() === label)!,
  };
};

export const press = (on: EventTarget, key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, composed: true, cancelable: true, ...init });
  on.dispatchEvent(event);
  return event.defaultPrevented;
};
