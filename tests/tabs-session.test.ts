import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Rng } from '../src/engine/rng.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { ProjectMeta as StorageProjectMeta } from '../src/storage/types.ts';
import type { PixelLayer } from '../src/types.ts';
import { canCompress } from '../src/utils/canvas-helpers.ts';
import { FakeChannel, fakeLocks } from './tabs.ts';
import { backendOf, installWholeApp, start } from './whole-app.ts';

// Two tabs of a browser on the same drawings, with whatever people do in them
// in any order: they never edit the same one at a time, neither is left
// without a way on, and what was drawn last is what is stored, unless the tab
// it was drawn in has said that it isn't and offered to keep it.

installWholeApp();
const later = setTimeout;
beforeEach(async () => {
  // (Asked once, as later its streams could take longer than the time that goes by here.)
  expect(await canCompress()).toBe(true);
  vi.useFakeTimers();
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  fakeLocks();
  // No PNG here can be read again, so none may be the smaller one, as it could be for the single white pixel that Undo puts back.
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(take => take(new Blob([new Uint8Array(1e5)], { type: 'image/png' })));
});
afterEach(() => {
  FakeChannel.open.clear();
  vi.useRealTimers();
});

type Tab = Awaited<ReturnType<typeof start>> & {
  /** Its way to the others, and what has come by it while the tab hung. */
  channel: any; heard: unknown[] | null; hears: Set<(e: MessageEvent) => void>;
};
const { SEEDS = 6, FIRST = 1, TURNS = 120 } = ((globalThis as any).process?.env ?? {}) as Record<string, number>;

it.each(Array.from({ length: Number(SEEDS) }, (_, i) => Number(FIRST) + i))('two tabs never get in each other’s way (%i)', async seed => {
  const backend = await backendOf(), rng = new Rng(seed), int = (n: number) => Math.floor(rng.next() * n), pick = <T,>(from: readonly T[]) => from[int(from.length)];
  const done: string[] = [];
  /** Time as the page has it goes by, and what takes none of that (its streams, what it reads) gets on. */
  const pass = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms);
    await new Promise(resolve => later(resolve, 1));
  };
  /** How each drawing looked in the tab that had it last. */
  const drawn = new Map<string, string>();
  /** Those of which a tab has said that the last of it isn't stored. */
  const said = new Set<string>();

  const open = async (at?: string): Promise<Tab> => {
    // Each tab has a sessionStorage of its own.
    if (at) sessionStorage.setItem('ketchup-tab-project', at);
    else sessionStorage.removeItem('ketchup-tab-project');
    const before = new Set(FakeChannel.open), s = await start(backend, { ready: false });
    await pass(300);
    const channel = [...FakeChannel.open].find(channel => !before.has(channel)) as any;
    return Object.assign(s, { channel, heard: null, hears: channel._listeners });
  };
  const id = ({ app }: Tab): string => app._currentProject?.id;
  /** Whether somebody could draw there: nothing lies over the page. */
  const isFree = ({ app }: Tab) => app.isConnected && !app._readOnly && !app._switching && !app._replacing && !app._noCanvas && !!app._currentProject;
  const busy = ({ app }: Tab) => app._switching || app._claiming || app._opening || app._handingOver || app._projectLoads > 0 || app._replacing || !!app._savePromise
    || (!app._readOnly && app._hasUnsavedWork());
  const press = (tab: Tab, name: RegExp) => {
    const button = tab.buttons().find(button => name.test(button.textContent!) && !button.disabled);
    button?.click();
    return !!button;
  };
  /** What was painted on the page, by the numbers of the pixels, and where history stands. */
  const looks = ({ app }: Tab) => app._state.layers.map(({ canvas }: PixelLayer) => (
    [...new Uint32Array(canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.buffer).entries()].filter(([, v]) => v !== 0xffffffff).map(([i]) => i)
  )).map((painted: number[]) => (painted.length < 100 ? painted.join() : `all but ${1e4 - painted.length}`)).join('|') + ` ${app.canvas.getHistoryIndex() + 1} of ${app.canvas.getHistory().length}`;
  /** What is asked, such as whether changes that can't be stored may go. */
  const answer = (tab: Tab, yes: boolean) => {
    const dialog = tab.app._confirmDialog;
    if (!dialog?.open) return 'no';
    if (yes && tab.app._hasUnsavedWork()) said.add(id(tab));
    (dialog.shadowRoot as ShadowRoot).querySelector<HTMLElement>(yes ? '.primary, .danger' : '.cancel')!.click();
  };
  const note = (tab: Tab) => { if (isFree(tab)) drawn.set(id(tab), looks(tab)); };
  const hang = (tab: Tab, hangs: boolean) => {
    if (hangs === (tab.heard !== null)) return;
    if (hangs) {
      const heard: unknown[] = tab.heard = [];
      tab.channel._listeners = new Set([(e: MessageEvent) => heard.push(e.data)]);
    } else {
      tab.channel._listeners = tab.hears;
      for (const data of tab.heard!) for (const listener of [...tab.hears]) listener({ data } as MessageEvent);
      tab.heard = null;
    }
  };

  const tabs: Tab[] = [await open()];
  const first = async (tab: Tab, n: number) => {
    do await pass(100); while (!isFree(tab) || busy(tab));
    tab.draw(n);
    note(tab);
  };
  await first(tabs[0], 1);
  tabs[0].context().createProject('Two', 100, 100);
  await first(tabs[0], 2);
  tabs.push(await open());

  let n = 3;
  const does: Record<string, (tab: Tab, i: number) => unknown> = {
    draw: tab => { if (isFree(tab)) { tab.draw(n++); note(tab); } else return 'no'; },
    undo: tab => { if (isFree(tab)) { tab.app.canvas.undo(); note(tab); } else return 'no'; },
    redo: tab => { if (isFree(tab)) { tab.app.canvas.redo(); note(tab); } else return 'no'; },
    switch: tab => {
      const list = tab.app._projectList as StorageProjectMeta[];
      if (list.length && !tab.app._stranded) tab.context().switchProject(pick(list).id);
    },
    create: async tab => { if ((await backend.projects.list()).length < 5) tab.context().createProject(`New ${n++}`, 100, 100); },
    rename: tab => { const list = tab.app._projectList as StorageProjectMeta[]; if (list.length) tab.context().renameProject(pick(list).id, `Named ${n++}`); },
    delete: tab => { const list = tab.app._projectList as StorageProjectMeta[]; if (list.length > 2) tab.context().deleteProject(pick(list).id); },
    here: tab => press(tab, /^\s*Use here\s*$/) || 'no',
    anyway: tab => press(tab, /anyway/) || 'no',
    keep: tab => press(tab, /new project/) || 'no',
    discard: tab => press(tab, /without them|Discard/) || 'no',
    // Another page of the same site comes in its place, or it moves within one.
    leave: tab => { if (tab.app.isConnected) tab.app.remove(); else document.body.append(tab.app); },
    hang: tab => hang(tab, true),
    wake: tab => hang(tab, false),
    reload: async (tab, i) => {
      // One is asked about work that isn't stored, and may go all the same.
      if (tab.app._hasUnsavedWork()) said.add(id(tab));
      hang(tab, false);
      const at = id(tab);
      tab.app.remove();
      // (What a page that goes is still doing goes with it, but for what was given to storage.)
      await pass(int(2) * 200);
      tabs[i] = await open(at);
    },
    answer: tab => answer(tab, int(2) > 0),
    wait: () => pass(pick([0, 1, 5, 30, 200, 900, 2500])),
    fail: () => { failing = 1 + int(3); },
  };
  let failing = 0;
  const put = backend.state.save.bind(backend.state);
  backend.state.save = async (...args) => {
    if (failing > 0) { failing--; throw new Error('No'); }
    return put(...args);
  };
  const weights: [string, number][] = [
    ['draw', 7], ['undo', 1.5], ['redo', 1], ['switch', 4], ['create', 0.8], ['rename', 0.5], ['delete', 0.8], ['here', 6], ['anyway', 3], ['keep', 1], ['answer', 2], ['discard', 0.5],
    ['leave', 1.2], ['hang', 1.5], ['wake', 1.5], ['reload', 0.8], ['wait', 8], ['fail', 0.7],
  ];
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
  const next = () => { let at = rng.next() * total; return weights.find(([, weight]) => (at -= weight) < 0)![0]; };

  const check = () => {
    for (const tab of tabs) if (tab.app._stranded) said.add(id(tab));
    const free = tabs.filter(isFree).map(id);
    if (free.length === 2) expect(free[0], 'both edit it').not.toBe(free[1]);
  };

  try {
    for (let turn = 0; turn < Number(TURNS); turn++) {
      const what = next(), i = int(2), tab = tabs[i];
      if (!tab.app.isConnected && !['leave', 'wait', 'reload'].includes(what)) continue;
      const got = await does[what](tab, i);
      if (got !== 'no') done.push(what === 'wait' ? what : `${i}:${what}`);
      await pass(pick([0, 0, 1, 20]));
      check();
    }

    // At rest, whatever was under way.
    done.push('REST');
    failing = 0;
    for (const tab of tabs) {
      hang(tab, false);
      if (!tab.app.isConnected) document.body.append(tab.app);
    }
    for (let i = 0; i < 200 && (i < 5 || tabs.some(busy)); i++) {
      await pass(500);
      check();
      for (const tab of tabs) answer(tab, true);
      for (const tab of tabs) if (tab.app._otherTabSilent) press(tab, /anyway/);
    }
    const states = tabs.map(({ app }) => JSON.stringify([
      app._currentProject?.id, app._projectLock?.id, app._hasUnsavedWork(),
      Object.entries({ readOnly: app._readOnly, stranded: app._stranded, claiming: app._claiming, waits: app._waitingForTab, noCanvas: app._noCanvas, switching: app._switching, opening: app._opening }).filter(([, is]) => is).map(([name]) => name),
    ]));
    expect(tabs.map(busy), states.join('\n')).toEqual([false, false]);
    if (!tabs.some(isFree)) expect(tabs.some(({ app }) => app._stranded), states.join('\n')).toBe(true);
    // Whoever can't edit has a button that lets them.
    for (const tab of tabs) if (!isFree(tab)) expect(tab.buttons().length, states.join('\n')).toBeGreaterThan(0);
    for (const tab of tabs) tab.app.remove();
    // Each lets its drawing go once all of it is stored.
    for (let i = 0; i < 100 && tabs.some(({ app }) => app._projectLock); i++) await pass(200);
    expect(tabs.map(({ app }) => app._projectLock?.id ?? null)).toEqual([null, null]);

    const last = await open(), there = (await backend.projects.list()) as StorageProjectMeta[];
    for (const project of there) {
      if (project.id !== id(last)) last.context().switchProject(project.id);
      do await pass(100); while (busy(last));
      expect([id(last), last.app._readOnly, last.app._noCanvas]).toEqual([project.id, false, false]);
      if (drawn.has(project.id) && !said.has(project.id)) expect(looks(last), project.name).toBe(drawn.get(project.id));
    }
  } catch (err) {
    throw new Error(`After ${done.join(' ')}`, { cause: err });
  }
}, 60_000);
