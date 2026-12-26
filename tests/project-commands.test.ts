/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_COMMANDS, projectCommandForKey, shortcutOf } from '../src/components/project-commands.ts';
import { freeName, freeProjectName } from '../src/utils/free-name.ts';
import { openLaunchedFiles } from '../src/launch-files.ts';
import { loadPart } from '../src/utils/load-part.ts';
import type { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { ProjectMeta } from '../src/storage/types.ts';
import { dialogOf, fileOf, filesOf, press, project, type App } from './files-app.ts';
import { installPictures } from './pictures.ts';
import { FakeChannel, fakeLocks } from './tabs.ts';
import { PAGE, backendOf, installWholeApp, room, settle, start } from './whole-app.ts';

// Where the commands for projects are, on a desktop, on a phone, by key and
// from the system, and what becomes of their dialogs.

installWholeApp();
beforeEach(() => { installPictures(); });

const app = async () => start(await backendOf());
const openDialogs = (s: App) => (['new-project-dialog', 'save-file-dialog', 'open-file-dialog', 'storage-dialog'] as const).filter(name => dialogOf(s, name).dialog.open);
const labels = (buttons: Iterable<Element>) => [...buttons].map(b => b.textContent!.replace(/\s+/g, ' ').trim());
const onPhone = async (s: App) => {
  s.app._updateMobileLayout(390);
  await s.app.updateComplete;
};
const mocked = (s: App) => vi.spyOn(s.app._filePicker, 'click').mockImplementation(() => {});

describe('the desktop\u2019s project menu', () => {
  async function menu(s: App) {
    const settings = s.app.shadowRoot.querySelector('tool-settings');
    settings.shadowRoot.querySelector('.project-name-btn').click();
    await settings.updateComplete;
    return { settings, root: settings.shadowRoot as ShadowRoot, commands: () => [...settings.shadowRoot.querySelectorAll('.project-command')] as HTMLButtonElement[] };
  }

  it('has the commands below the list, which scrolls without them, with their keys', async () => {
    const s = await app();
    const { root, commands, settings } = await menu(s);
    await vi.waitFor(() => expect(labels(commands())).toEqual(['New project', 'Open a file\u2026Ctrl+O', 'Save a copy to a file\u2026Ctrl+Shift+S', 'Time-lapse\u2026On', 'Back up all projects\u2026', 'Storage\u2026']));
    expect(root.querySelector('.project-items')!.contains(commands()[0])).toBe(false);
    const click = mocked(s);
    commands()[1].click();
    await settings.updateComplete;
    expect(click).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.project-dropdown')).toBeNull();
  });

  it('is there with every tool, also while something is transformed, but not embedded', async () => {
    const s = await app(), settings = s.app.shadowRoot.querySelector('tool-settings'), bar = settings.shadowRoot as ShadowRoot;
    s.draw(1);
    for (const tool of ['pencil', 'move', 'crop', 'text', 'fill', 'rectangle', 'stamp', 'select'] as const) {
      s.app._buildContextValue().setTool(tool);
      await s.app.updateComplete;
      await settings.updateComplete;
      expect([tool, bar.querySelector('.project-name-btn')?.getAttribute('aria-label')]).toEqual([tool, 'Project Untitled']);
    }
    press(s.app, 't');
    expect(s.app._buildContextValue().transformActive).toBe(true);
    const { commands } = await menu(s);
    expect(commands()).toHaveLength(PROJECT_COMMANDS.length);
    s.app.embedded = true;
    s.app.requestUpdate();
    await s.app.updateComplete;
    await settings.updateComplete;
    expect(bar.querySelector('.project-name-btn')).toBeNull();
  });

  it('has a copy, a new name and the bin for each project', async () => {
    const s = await app();
    await s.create('Dragon');
    const { root, settings } = await menu(s);
    const actions = [...root.querySelectorAll('.project-item')].map(item => [...item.querySelectorAll('button')].map(b => b.getAttribute('aria-label') ?? b.textContent!.trim()));
    expect(actions).toEqual(['Dragon', 'Untitled'].map(name => [name, `Save a copy of ${name} to a file`, `Rename ${name}`, `Delete ${name}`]));
    (root.querySelector('[aria-label="Save a copy of Untitled to a file"]') as HTMLButtonElement).click();
    await settings.updateComplete;
    expect(openDialogs(s)).toEqual(['save-file-dialog']);
    expect(dialogOf(s, 'save-file-dialog').dialog._source.project.name).toBe('Untitled');
  });

  it('is gone through by arrow keys, from name to name and on to the commands', async () => {
    const s = await app();
    await s.create('Dragon');
    const { root, settings } = await menu(s);
    const go = (key: string) => {
      const on = root.activeElement!;
      on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }));
      return root.activeElement!.getAttribute('aria-label') ?? root.activeElement!.textContent!.replace(/\s+/g, ' ').trim();
    };
    root.querySelector<HTMLElement>('.project-item-name')!.focus();
    const tool = s.app._state.activeTool;
    expect(['ArrowDown', 'ArrowDown', 'ArrowDown', 'End', 'ArrowDown', 'ArrowUp', 'd', 'b', 'e'].map(go)).toEqual([
      'Untitled', 'New project', 'Open a file\u2026Ctrl+O', 'Storage\u2026', 'Dragon', 'Storage\u2026', 'Dragon', 'Back up all projects\u2026', 'Back up all projects\u2026']);
    // From a button of a row on to the next name.
    root.querySelector<HTMLElement>('[aria-label="Rename Dragon"]')!.focus();
    expect(go('ArrowDown')).toBe('Untitled');
    expect(s.app._state.activeTool).toBe(tool);
    go('Escape');
    await settings.updateComplete;
    expect(root.querySelector('.project-dropdown')).toBeNull();
  });

  it('is reached from its button by arrow keys, which Escape gives the focus back to', async () => {
    const s = await app();
    await s.create('Dragon');
    const settings = s.app.shadowRoot.querySelector('tool-settings'), root: ShadowRoot = settings.shadowRoot;
    const button = root.querySelector<HTMLElement>('.project-name-btn')!, nudge = vi.spyOn(s.app.canvas, 'nudgeSelection');
    const go = async (key: string, init: KeyboardEventInit = {}) => {
      root.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...init }));
      await settings.updateComplete;
      await settings.updateComplete;
      return [root.activeElement!.textContent!.replace(/\s+/g, ' ').trim(), !!root.querySelector('.project-dropdown')];
    };
    const own = button.textContent!.replace(/\s+/g, ' ').trim(), last = 'Storage\u2026';
    button.focus();
    // Shut, it has only those that open it.
    expect(await go('End')).toEqual([own, false]);
    expect(await go('ArrowDown', { ctrlKey: true })).toEqual([own, false]);
    expect(await go('ArrowDown')).toEqual(['Dragon', true]);
    expect(await go('ArrowDown')).toEqual(['Untitled', true]);
    expect(await go('Escape')).toEqual([own, false]);
    expect(await go('ArrowUp')).toEqual([last, true]);
    expect(await go('Escape')).toEqual([own, false]);
    // Opened by Enter or a click, which leaves the focus on it.
    for (const [key, to] of [['ArrowDown', 'Dragon'], ['Home', 'Dragon'], ['ArrowUp', last], ['End', last]]) {
      button.click();
      await settings.updateComplete;
      expect(await go(key)).toEqual([to, true]);
      expect(await go('Escape')).toEqual([own, false]);
    }
    expect(nudge).not.toHaveBeenCalled();
  });

  it('refuses while between projects', async () => {
    const s = await app();
    const { root, commands, settings } = await menu(s);
    s.app._handingOver = true;
    await s.app.updateComplete;
    await settings.updateComplete;
    const all = [...commands(), root.querySelector('[aria-label^="Save a copy of"]') as HTMLButtonElement];
    expect(all.map(b => b.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true', 'true', 'true', 'true', 'true']);
    const click = mocked(s);
    for (const button of all) button.click();
    expect(click).not.toHaveBeenCalled();
    expect(openDialogs(s)).toEqual([]);
    expect(root.querySelector('.project-dropdown')).not.toBeNull();
  });
});

describe('Time-lapse\u2026', () => {
  it('says in both menus whether the drawing is recorded, by its name too, and is in neither where nothing keeps recordings', async () => {
    const s = await app();
    const entry = (commands: Iterable<Element>) => [...commands].filter(b => b.textContent!.includes('Time-lapse')).map(b => [b.getAttribute('aria-label'), b.querySelector('small')?.textContent]);
    const inBoth = async (timeLapse: { on: boolean | null; hasSteps: boolean } | null) => {
      vi.spyOn(s.app, '_findTimeLapse').mockImplementation(() => { s.app._timeLapse = timeLapse; return true; });
      s.app._updateMobileLayout(1280);
      s.app.requestUpdate();
      await s.app.updateComplete;
      const settings = s.app.shadowRoot.querySelector('tool-settings');
      settings._projectDropdownOpen = true;
      await settings.updateComplete;
      const desktop = entry(settings.shadowRoot.querySelectorAll('.project-command'));
      settings._projectDropdownOpen = false;
      await onPhone(s);
      const toolbar = s.app.shadowRoot.querySelector('app-toolbar');
      toolbar.shadowRoot.querySelector('button[title="More"]').click();
      await toolbar.updateComplete;
      const phone = entry(toolbar.shadowRoot.querySelectorAll('.project-commands button'));
      toolbar.shadowRoot.querySelector('button[title="More"]').click();
      expect(phone).toEqual(desktop);
      return desktop;
    };
    expect(await inBoth({ on: true, hasSteps: true })).toEqual([['Time-lapse\u2026, on', 'On']]);
    expect(await inBoth({ on: false, hasSteps: true })).toEqual([['Time-lapse\u2026, off', 'Off']]);
    expect(await inBoth({ on: null, hasSteps: false })).toEqual([[null, undefined]]);
    expect(await inBoth(null)).toEqual([]);
  });
});

describe('the phone\u2019s More menu', () => {
  async function menu(s: App) {
    await onPhone(s);
    const toolbar = s.app.shadowRoot.querySelector('app-toolbar');
    toolbar.shadowRoot.querySelector('button[title="More"]').click();
    await toolbar.updateComplete;
    return { toolbar, root: toolbar.shadowRoot as ShadowRoot };
  }
  const answer = async (s: App, label: string) => {
    const confirm = s.app.shadowRoot.querySelector('confirm-dialog');
    await vi.waitFor(() => expect(confirm.open).toBe(true));
    const text = confirm.shadowRoot.textContent;
    [...confirm.shadowRoot.querySelectorAll('button')].find((b: Element) => b.textContent!.trim() === label).click();
    await settle();
    return text;
  };

  it('has them below its list', async () => {
    const s = await app();
    const { root } = await menu(s);
    await vi.waitFor(() => expect(labels(root.querySelectorAll('.project-commands button')))
      .toEqual(['New project', 'Open a file\u2026', 'Save a copy\u2026', 'Time-lapse\u2026On', 'Back up all\u2026', 'Storage\u2026']));
    (root.querySelectorAll('.project-commands button')[2] as HTMLButtonElement).click();
    await settle();
    expect(openDialogs(s)).toEqual(['save-file-dialog']);
    expect(root.querySelector('.popover')).toBeNull();
  });

  it('deletes a project once that is confirmed, the open one too', async () => {
    const s = await app();
    await s.create('Dragon');
    const { root } = await menu(s);
    const bin = (name: string) => root.querySelector<HTMLButtonElement>(`[aria-label="Delete ${name}"]`)!;
    bin('Untitled').click();
    expect(await answer(s, 'Cancel')).toContain('Delete \u201cUntitled\u201d? This cannot be undone.');
    expect(await s.names()).toEqual(['Dragon', 'Untitled']);
    bin('Untitled').click();
    await answer(s, 'Delete');
    const listed = (names: string[]) => vi.waitFor(() => expect(s.app._projectList.map(({ name }: ProjectMeta) => name)).toEqual(names), { timeout: 5000 });
    await listed(['Dragon']);
    expect(await s.names()).toEqual(['Dragon']);
    expect(root.querySelector('.popover')).toBeNull();
    const again = await menu(s);
    again.root.querySelector<HTMLButtonElement>('[aria-label="Delete Dragon"]')!.click();
    await answer(s, 'Delete');
    await listed(['Untitled']);
    await s.opened();
    // One can always go on drawing.
    expect(await s.names()).toEqual(['Untitled']);
    expect(s.screen()).toBeNull();
  });
});

describe('the keys', () => {
  it('go by the letter, or by the key where the layout has no Latin ones', () => {
    const of = (init: KeyboardEventInit) => projectCommandForKey(new KeyboardEvent('keydown', { ctrlKey: true, ...init }));
    expect(of({ key: 'o' })).toBe('open');
    expect(of({ key: '\u0449', code: 'KeyO' })).toBe('open');
    expect(of({ key: 's', code: 'KeyO' })).toBeUndefined();
    expect(of({ key: 'S', shiftKey: true })).toBe('save-copy');
    expect(of({ key: 'O', shiftKey: true })).toBeUndefined();
    expect(of({ key: 'o', altKey: true })).toBeUndefined();
    expect(of({ key: 'o', ctrlKey: false })).toBeUndefined();
    expect(of({ key: 'o', ctrlKey: false, metaKey: true })).toBe('open');
    expect(PROJECT_COMMANDS.map(shortcutOf)).toEqual([undefined, 'Ctrl+O', 'Ctrl+Shift+S', undefined, undefined, undefined]);
  });

  it('let what is typed in a field apply first', async () => {
    const s = await app();
    const settings = s.app.shadowRoot.querySelector('tool-settings'), field = document.createElement('input');
    field.type = 'number';
    s.app.tabIndex = 0;
    settings.shadowRoot.append(field);
    const order: string[] = [];
    field.addEventListener('blur', () => { order.push('applied'); });
    field.focus();
    const command = vi.spyOn(s.app, '_projectCommand').mockImplementation(() => { order.push('command'); });
    expect(press(field, 'S', { shiftKey: true })).toBe(true);
    expect(order).toEqual(['applied']);
    await vi.waitFor(() => expect(order).toEqual(['applied', 'command']));
    expect(command).toHaveBeenCalledWith('save-copy');
  });

  it('open one dialog while they are held', async () => {
    const s = await app(), show = vi.spyOn(dialogOf(s, 'save-file-dialog').dialog, 'show');
    expect(press(s.app, 'S', { shiftKey: true })).toBe(true);
    for (let i = 0; i < 3; i++) expect(press(s.app, 'S', { shiftKey: true, repeat: true })).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);
    // Nor does another press, while it is up.
    expect(press(s.app, 'S', { shiftKey: true })).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('work in a tab that only shows the project, whose copy is what is stored', async () => {
    const s = await app(), click = mocked(s);
    s.draw(3);
    await s.save();
    Object.assign(s.app, { _readOnly: true, _projectLock: null });
    await s.app.updateComplete;
    const live = vi.spyOn(s.app, '_liveContents');
    expect(press(s.app, 'o')).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    press(s.app, 'S', { shiftKey: true });
    const { dialog, text } = dialogOf(s, 'save-file-dialog');
    await dialog.updateComplete;
    expect(text()).toContain('Reading the project\u2026');
    await vi.waitFor(() => expect(dialog._copy).not.toBeNull());
    expect(live).not.toHaveBeenCalled();
  });

  it('are never the browser\u2019s, also where nothing comes of them', async () => {
    const s = await app(), click = mocked(s);
    const both = async (on: EventTarget) => {
      expect(press(on, 'o')).toBe(true);
      expect(press(on, 'S', { shiftKey: true })).toBe(true);
      await settle();
      expect(click).not.toHaveBeenCalled();
    };
    s.app._state = { ...s.app._state, childMode: true };
    await both(s.app);
    s.app._state = { ...s.app._state, childMode: false };
    for (const flag of ['_switching', '_replacing', '_handingOver']) {
      s.app[flag] = true;
      await both(s.app);
      expect(openDialogs(s)).toEqual([]);
      s.app[flag] = false;
    }
    await s.app.updateComplete;
    // In a dialog, and where the page has the keys as one has the app inert.
    s.context().projectCommand('new');
    const { dialog } = dialogOf(s, 'new-project-dialog');
    await dialog.updateComplete;
    await both(dialog.shadowRoot.querySelector('input'));
    s.app.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    dialog.shadowRoot.activeElement?.blur();
    await both(document.body);
    expect(openDialogs(s)).toEqual(['new-project-dialog']);
  });

  it('are the host\u2019s page\u2019s where the editor is embedded', async () => {
    const s = await start(), click = mocked(s), asked = vi.fn();
    s.app.addEventListener('save-request', asked);
    expect(press(s.app, 'o')).toBe(false);
    expect(press(s.app, 'S', { shiftKey: true })).toBe(false);
    expect([click.mock.calls, asked.mock.calls, openDialogs(s)]).toEqual([[], [], []]);
  });
});

describe('their dialogs', () => {
  it.each<[string, (s: App) => unknown]>([
    ['the project is handed over', s => { s.app._handingOver = true; }],
    ['another tab takes it', s => { s.app._readOnly = true; }],
    ['another project is opened', s => s.create('Other')],
    ['it is deleted elsewhere', async s => {
      await s.app._backend.projects.delete(s.app._currentProject.id);
      await s.app._refreshProjects();
    }],
  ])('go when %s, and a file is no longer read', async (_what, happens) => {
    for (const command of ['new', 'save-copy', 'open'] as const) {
      const s = await app(), files = filesOf(s);
      let signal: AbortSignal | null = null;
      if (command === 'open') {
        const { dialog } = dialogOf(s, 'open-file-dialog'), start = dialog.start.bind(dialog), contents = await project('Dragon', 2);
        dialog.start = (name: string) => signal = start(name);
        // At its question it waits.
        contents.blobs.set([...contents.blobs.keys()][0], new Blob());
        files.choose(await fileOf(contents));
        await vi.waitFor(() => expect(dialog._question).not.toBeNull());
      } else {
        s.context().projectCommand(command);
      }
      await s.app.updateComplete;
      expect(openDialogs(s), command).toHaveLength(1);
      await happens(s);
      await s.app.updateComplete;
      await settle();
      expect(openDialogs(s), command).toEqual([]);
      if (command === 'open') {
        expect(signal!.aborted).toBe(true);
        await files.done();
        expect(await s.names()).not.toContain('Dragon');
      }
      s.app.remove();
      await settle();
    }
  });

  it('for a file stays through its own opening, with its progress', async () => {
    const s = await app(), files = filesOf(s), { dialog } = dialogOf(s, 'open-file-dialog');
    const finish = dialog.finish.bind(dialog), dismiss = vi.spyOn(dialog, '_close');
    let wasOpen: boolean | undefined;
    dialog.finish = () => { wasOpen = dialog.open; finish(); };
    const progress = dialog.progress.bind(dialog);
    dialog.progress = (...step: [string, number]) => { dialog._showNow(); progress(...step); };
    files.choose(await fileOf(await project('Dragon', 2)));
    await files.done();
    expect(s.name()).toBe('Dragon');
    expect(wasOpen).toBe(true);
    // Before it began, and once it was done.
    expect(dismiss).toHaveBeenCalledTimes(2);
  });
});

describe('while another tab\u2019s save of the project is waited for', () => {
  let locks: ReturnType<typeof fakeLocks>;
  beforeEach(() => {
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    locks = fakeLocks();
  });
  afterEach(() => { FakeChannel.open.clear(); });

  /** An app that is started with a project another tab is still saving, or that is led from one to it by a click. */
  async function waiting(how: 'at the start' | 'after a click', phone: boolean) {
    const backend = await backendOf();
    const s = await start(backend);
    s.draw(3);
    await s.save();
    const looks = s.looks(), meta: ProjectMeta = s.app._currentProject;
    await s.create('Other');
    await s.save();
    let endSave!: () => void, app: App = s;
    if (how === 'at the start') {
      s.app.remove();
      await settle();
      sessionStorage.setItem('ketchup-tab-project', meta.id);
      endSave = locks.holdElsewhere(`ketchup-save:${meta.id}`);
      app = await start(backend, { ready: false });
      await app.app._usable;
    } else {
      endSave = locks.holdElsewhere(`ketchup-save:${meta.id}`);
      s.context().switchProject(meta.id);
    }
    await vi.waitFor(() => expect(app.app._opening).toBe(true));
    if (phone) await onPhone(app);
    await app.app.updateComplete;
    expect(app.context().betweenProjects).toBe(false);
    return { backend, s: app, looks, meta, endSave };
  }
  const cases = (['at the start', 'after a click'] as const).flatMap(how => [false, true].map(phone => [how, phone ? 'phone' : 'desktop'] as const));
  /** As a person gets to it: on a phone from the screen, else from the menu. */
  const command = (s: App, label: string, id: 'new' | 'open' | 'save-copy') => {
    const button = s.buttons().find(b => b.textContent!.trim() === label);
    expect(!!button).toBe(s.app._isMobile);
    if (button) button.click();
    else s.context().projectCommand(id);
  };

  it.each(cases)('a new project can be made (%s, %s), and its dialog stays if the project comes', async (how, layout) => {
    const { s, endSave, meta, looks } = await waiting(how, layout === 'phone');
    command(s, 'New project', 'new');
    expect(openDialogs(s)).toEqual(['new-project-dialog']);
    endSave();
    await vi.waitFor(() => expect(s.screen()).toBeNull());
    expect([s.app._currentProject.id, s.looks()]).toEqual([meta.id, looks]);
    expect(openDialogs(s)).toEqual(['new-project-dialog']);
    // It makes its project, and doesn't outlast a switch begun later.
    const { dialog, button } = dialogOf(s, 'new-project-dialog');
    await dialog.updateComplete;
    button('Create').click();
    await vi.waitFor(() => expect(s.name()).toBe('Untitled 2'));
    await s.opened();
    s.context().projectCommand('new');
    await s.open(meta);
    expect(openDialogs(s)).toEqual([]);
  });

  it.each(cases)('a file can be opened (%s, %s)', async (how, layout) => {
    const { s, backend, endSave } = await waiting(how, layout === 'phone'), files = filesOf(s);
    const click = mocked(s);
    command(s, 'Open a file\u2026', 'open');
    expect(click).toHaveBeenCalledTimes(1);
    await files.pick(await fileOf(await project()));
    expect(s.name()).toBe('Dragon');
    expect(s.screen()).toBeNull();
    s.draw(5);
    await s.save();
    expect((await backend.state.get(s.app._currentProject.id))!.historyKeys).toHaveLength(1);
    endSave();
    await settle();
    expect(s.name()).toBe('Dragon');
  });

  it.each(cases)('one goes on being read if the project comes (%s, %s)', async (how, layout) => {
    const { s, endSave, looks } = await waiting(how, layout === 'phone'), files = filesOf(s);
    const { dialog } = dialogOf(s, 'open-file-dialog'), contents = await project('Dragon', 2), [ref, blob] = [...contents.blobs][1];
    contents.blobs.set(ref, blob.slice(0, -20));
    files.choose(await fileOf(contents));
    await vi.waitFor(() => expect(dialog._question).not.toBeNull());
    endSave();
    await vi.waitFor(() => expect(s.screen()).toBeNull());
    await s.opened();
    expect(s.looks()).toBe(looks);
    expect(openDialogs(s)).toEqual(['open-file-dialog']);
    dialogOf(s, 'open-file-dialog').button('Open anyway').click();
    await files.done();
    expect(s.name()).toBe('Dragon');
  });

  it.each(cases)('one that fails leads back to it (%s, %s)', async (how, layout) => {
    const { s, backend, endSave, meta, looks } = await waiting(how, layout === 'phone'), files = filesOf(s);
    vi.spyOn(backend as MockBackend, 'addProject').mockRejectedValue(new Error('no'));
    await files.pick(await fileOf(await project()));
    expect(dialogOf(s, 'open-file-dialog').text()).toContain("This file couldn't be opened.");
    endSave();
    await vi.waitFor(() => expect(s.screen()).toBeNull());
    await s.opened();
    expect([s.app._currentProject.id, s.looks()]).toEqual([meta.id, looks]);
    // What it said is still there to be read.
    expect(openDialogs(s)).toEqual(['open-file-dialog']);
  });

  it.each(cases)('so can a copy, of what that save leaves (%s, %s)', async (how, layout) => {
    const { s, endSave } = await waiting(how, layout === 'phone');
    command(s, 'Save a copy\u2026', 'save-copy');
    const { dialog, text } = dialogOf(s, 'save-file-dialog');
    await settle();
    expect(text()).toContain('Reading the project\u2026');
    expect(dialog._copy).toBeNull();
    endSave();
    await vi.waitFor(() => expect(dialog._copy).not.toBeNull());
    await vi.waitFor(() => expect(s.screen()).toBeNull());
    expect(openDialogs(s)).toEqual(['save-file-dialog']);
    expect(dialog._copy.contents.meta.name).toBe('Untitled');
  });
});

describe('a phone\u2019s screen over a drawing that can\u2019t be edited', () => {
  const others = ['New project', 'Open a file\u2026', 'Save a copy\u2026', 'Time-lapse\u2026', 'Back up all\u2026', 'Storage\u2026'];
  const click = (s: App, label: string) => s.buttons().find(b => b.textContent!.trim() === label)!.click();

  it('has them all for one there isn\u2019t memory for, the only one there is', async () => {
    const canvases = room(1000, 1000), s = await app();
    await s.create('Large');
    const meta = s.app._currentProject;
    for (let i = 0; i < 4; i++) {
      if (i > 0) s.context().addLayer();
      s.draw(i);
    }
    await s.save();
    s.context().deleteProject((await s.app._backend.projects.list())[1].id);
    await vi.waitFor(async () => expect(await s.names()).toEqual(['Large']));
    await settle();
    canvases.limit = 3.5 * PAGE;
    await onPhone(s);
    await s.app._enterProject(meta, () => s.app._loadProject(meta.id), true);
    await s.app.updateComplete;
    expect(labels(s.buttons())).toEqual(['Try again', ...others]);

    click(s, 'Save a copy\u2026');
    const { dialog } = dialogOf(s, 'save-file-dialog');
    await vi.waitFor(() => expect(dialog._copy).not.toBeNull());
    expect(dialog._copy.contents.state.layers).toHaveLength(4);
    dialog.dismiss();

    const files = filesOf(s), picker = mocked(s);
    click(s, 'Open a file\u2026');
    expect(picker).toHaveBeenCalledTimes(1);
    await files.pick(await fileOf(await project()));
    expect(s.name()).toBe('Dragon');
    expect(s.screen()).toBeNull();
    expect(canvases.limit).toBe(3.5 * PAGE);
  });

  it('has them where another tab has the project, but not in Child Mode', async () => {
    const s = await app(), files = filesOf(s);
    await onPhone(s);
    s.app._readOnly = true;
    await s.app.updateComplete;
    expect(labels(s.buttons())).toEqual(['Use here', ...others]);
    const { childMode: _, ...state } = s.app._state;
    s.app._state = { ...state, childMode: true };
    await s.app.updateComplete;
    expect(labels(s.buttons())).toEqual(['Use here']);
    s.app._state = { ...state, childMode: false };
    await s.app.updateComplete;
    await files.pick(await fileOf(await project()));
    expect(s.name()).toBe('Dragon');
    expect(s.screen()).toBeNull();
  });
});

describe('what the system opens the app with', () => {
  it('waits until there is an app that can open it, and is nothing to one that is only started', async () => {
    let consumer!: (launch: object) => void;
    const queue = { setConsumer: (of: typeof consumer) => { consumer = of; } };
    const backend = await backendOf();
    let open!: () => void;
    const init = backend.init.bind(backend);
    backend.init = async () => { await new Promise<void>(resolve => { open = resolve; }); await init(); };
    const s = await start(backend, { ready: false }), files = filesOf(s);
    openLaunchedFiles(s.app, queue);
    const launch = async (...of: File[]) => consumer({ files: of.map(file => ({ getFile: async () => file })) });
    await launch(await fileOf(await project()));
    expect(s.app.openFiles).toHaveBeenCalledTimes(1);
    await settle();
    expect(s.app._currentProject).toBeNull();
    open();
    await files.done();
    expect(s.name()).toBe('Dragon');
    expect(await s.names()).toEqual(['Dragon', 'Untitled']);

    consumer({});
    await launch();
    expect(s.app.openFiles).toHaveBeenCalledTimes(1);
    await launch(await fileOf(await project('Cat')));
    await files.done();
    expect(s.name()).toBe('Cat');
    // One that has gone from the disk by now.
    consumer({ files: [{ getFile: () => Promise.reject(new DOMException('gone', 'NotFoundError')) }] });
    await files.done();
    expect(s.notice()!.textContent).toContain("The file couldn't be read to the end. Is it still there?");
  });

  it('is left alone by browsers without it', () => {
    expect(() => openLaunchedFiles(null)).not.toThrow();
  });
});

describe('parts that are loaded when they are needed', () => {
  it('are only loaded in a way that says what to do if they can\u2019t be', () => {
    const sources = import.meta.glob<string>('../src/**/*.ts', { query: '?raw', import: 'default', eager: true });
    const loads = Object.values(sources).flatMap(text => (
      [...text.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '').matchAll(/.{0,40}\bimport\(/gs)].map(([load]) => load)));
    expect(loads.length).toBeGreaterThan(0);
    for (const text of loads) expect(text).toMatch(/loadPart\(\s*\(\) => import\($/);
  });

  it('say so, differently after an update', async () => {
    const load = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
    await expect(loadPart(load, { purpose: 'import brushes', isUpdated: true })).rejects.toThrow('Ketchup was updated. Reload it to import brushes.');
    await expect(loadPart(load, { purpose: 'import brushes', isUpdated: false }))
      .rejects.toThrow("This part of Ketchup couldn't be loaded. Check your connection and try again, or reload Ketchup.");
    expect(await loadPart(async () => 5, { purpose: '', isUpdated: false })).toBe(5);
  });
});

it('gives names that are free', () => {
  expect(freeProjectName([])).toBe('Untitled');
  expect(freeProjectName(['untitled ', 'Untitled 2', 'Cat'])).toBe('Untitled 3');
  expect(freeName('Dragon', ['Cat'])).toBe('Dragon');
  expect(freeName('Dragon', ['Dragon', 'Dragon 3'])).toBe('Dragon 2');
  expect(freeName('Dragon 2', ['Dragon', 'Dragon 2'])).toBe('Dragon 3');
  expect(freeName('Poster 2024', ['Poster 2024'])).toBe('Poster 2024 2');
  expect(freeName('7', ['7'])).toBe('7 2');
});
