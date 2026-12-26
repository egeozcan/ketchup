import { describe, expect, it, vi } from 'vitest';
import { pictureTooLarge } from '../src/files/file-problem.ts';
import { CONVERTED, NO_PALETTE } from '../src/files/palette-file.ts';
import { PALETTE_KEY } from '../src/storage/local-palettes.ts';
import { StorageQuotaError } from '../src/storage/errors.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { Palette } from '../src/storage/types.ts';
import * as download from '../src/utils/download.ts';
import { MAX_PALETTES, NO_ROOM_FOR_PALETTES, TOO_MANY_PALETTES } from '../src/utils/palettes.ts';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { installWholeApp, settle, start } from './whole-app.ts';

// What becomes of palettes in the app beside its panel: files of them, those
// made of a drawing's or a picture's colours, and a host's.

installWholeApp();

const gpl = (name: string, ...colours: string[]) => new File([`GIMP Palette\nName: ${name}\n#\n${colours.join('\n')}\n`], 'colours.gpl');
const names = (s: Awaited<ReturnType<typeof start>>) => s.app.palettes.map(({ name }: { name: string }) => name);
const many = (n: number): Palette[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, colours: [], changed: 1 }));

describe('a file with palettes', () => {
  it('that is dropped or opened comes in, is open from then on, and is no project', async () => {
    const s = await start(new MockBackend()), project = s.name();
    await s.app.openFiles([gpl('Sunset', '255 0 0', '0 0 255')], { dropped: true });
    await s.app.updateComplete;
    expect([s.app.palettes, s.notice()!.textContent!.trim(), s.name(), (await s.names()).length]).toEqual([
      [{ name: 'Sunset', colours: ['#ff0000', '#0000ff'] }], expect.stringContaining('Imported the palette \u201cSunset\u201d with 2 colours.'), project, 1]);
    expect(s.context().colours.palette).toBe(s.context().palettes[0].id);
    await s.app.openFiles([gpl('Sunset', '0 0 0'), new File(['x'], 'other.txt')]);
    await s.app.updateComplete;
    expect([names(s), s.notice()!.textContent]).toEqual([['Sunset', 'Sunset 2'], expect.stringContaining('with 1 colour. Ketchup opens one file at a time: this is \u201ccolours.gpl\u201d.')]);
  });

  it('comes in while this tab can\'t change the project, but not by a drop in Child Mode', async () => {
    const s = await start(new MockBackend());
    s.app._readOnly = true;
    await s.app.openFiles([gpl('A', '1 2 3')], { dropped: true });
    expect(names(s)).toEqual(['A']);
    s.app._readOnly = false;
    s.context().setChildMode(true);
    await s.app.openFiles([gpl('B', '1 2 3')], { dropped: true });
    expect(names(s)).toEqual(['A']);
  });

  it('has as many as it has groups, all or none, and says what was changed', async () => {
    const backend = new MockBackend(), s = await start(backend), bytes = (hex: string) => new Uint8Array(hex.match(/../g)!.map(byte => parseInt(byte, 16)));
    const group = (letter: string) => `c001000000060002${letter}0000`, white = '00010000001a0001000043 4d594b00000000000000000000000000000000 0002'.replace(/ /g, '');
    // (One colour, no ink of four.)
    const file = new File([bytes(`4153454600010000 00000004 ${group('0041')} ${white} ${group('0042')} ${white}`.replace(/ /g, ''))], 'two.ase');
    expect(await s.context().importPalettes(file)).toBe(`Imported 2 palettes. ${CONVERTED}`);
    expect(s.app.palettes).toEqual([{ name: 'A', colours: ['#ffffff'] }, { name: 'B', colours: ['#ffffff'] }]);
    await backend.palettes.put(many(MAX_PALETTES - 3));
    await s.app._palettes.reread();
    expect(await s.context().importPalettes(file)).toBe(TOO_MANY_PALETTES);
    expect(names(s)).toHaveLength(MAX_PALETTES - 1);
  });

  it('that is none is refused in words, also a picture, and one there is no room for', async () => {
    const s = await start(new MockBackend());
    expect(await s.context().importPalettes(new File(['hello'], 'x.gpl'))).toBe(NO_PALETTE);
    expect(await s.context().importPalettes(new File(['\u0089PNG'.split('').map(c => new Uint8Array([c.charCodeAt(0)]))].flat(), 'x.png'))).toContain('This is a picture.');
    vi.spyOn(s.app._backend.palettes, 'put').mockRejectedValue(new StorageQuotaError('full'));
    expect(await s.context().importPalettes(gpl('A', '1 2 3'))).toBe(NO_ROOM_FOR_PALETTES);
    expect([s.app.palettes, s.context().colours.palette]).toEqual([[], undefined]);
  });

  it('is written under the palette\'s name, and comes back from it', async () => {
    const s = await start(new MockBackend()), files: File[] = [];
    vi.spyOn(download, 'downloadFile').mockImplementation(file => { files.push(file); });
    const palette: Palette = { id: 'a', name: 'Sea/side', colours: [{ hex: '#12ab34', name: 'Weed' }, { hex: '#ffffff' }], changed: 1 };
    for (const format of ['gpl', 'ase'] as const) expect(await s.context().exportPalette(palette, format)).toBeNull();
    expect(files.map(({ name }) => name)).toEqual(['Sea-side.gpl', 'Sea-side.ase']);
    for (const file of files) await s.context().importPalettes(file);
    expect(s.context().palettes.map(({ name, colours }: Palette) => [name, colours])).toEqual([['Sea/side', palette.colours], ['Sea/side 2', palette.colours]]);
  });
});

describe('the colours of the drawing', () => {
  /** Fills the active layer's rows from `from` to `to` with a colour. */
  const fill = (s: Awaited<ReturnType<typeof start>>, colour: readonly number[], from: number, to: number) => {
    const { canvas } = s.app._state.layers.at(-1), data = new ImageData(canvas.width, to - from);
    for (let i = 0; i < data.data.length; i += 4) data.data.set(colour, i);
    s.app.canvas._captureBeforeDraw();
    canvas.getContext('2d').putImageData(data, 0, from);
    s.app.canvas._pushDrawHistory();
  };

  it('are a palette with the project\'s name, of all that is on screen', async () => {
    const s = await start(new MockBackend());
    await s.create('Cat');
    expect(await s.context().paletteFrom(null)).toBe('1 colour from the drawing.');
    fill(s, [200, 30, 60, 255], 10, 20);
    s.context().addLayer();
    await s.app.updateComplete;
    fill(s, [20, 80, 200, 255], 30, 50);
    const steps = s.app.canvas.getHistory().length;
    expect(await s.context().paletteFrom(null)).toBe('3 colours from the drawing.');
    expect(s.app.palettes).toEqual([{ name: 'Cat', colours: ['#ffffff'] }, { name: 'Cat 2', colours: ['#ffffff', '#1450c8', '#c81e3c'] }]);
    expect([s.app.canvas.getHistory().length, s.context().palettes.find(({ id }: Palette) => id === s.context().colours.palette)!.name]).toEqual([steps, 'Cat 2']);
  });

  it('are taken anew where somebody draws meanwhile, in one go the third time', async () => {
    const s = await start(new MockBackend()), { canvas } = s.app, { drawnAsShown } = canvas;
    let drawn = 0, tries = 0;
    canvas.drawnAsShown = () => {
      const shown = drawnAsShown.call(canvas);
      tries++;
      return { ...shown, isCurrent: () => { if (drawn < 2) { drawn++; fill(s, [drawn, 90, 90, 255], 0, 60); } return shown.isCurrent(); } };
    };
    expect(await s.context().paletteFrom(null)).toContain('colours from the drawing.');
    expect([tries, s.app.palettes[0].colours]).toEqual([3, expect.arrayContaining(['#025a5a'])]);
  });

  it('are none where there is nothing', async () => {
    const s = await start(new MockBackend());
    s.context().createProject('Glass', 40, 40, 'transparent');
    await s.opened();
    expect([await s.context().paletteFrom(null), s.app.palettes]).toEqual(['There is no colour in the drawing yet.', []]);
  });

  it('of a picture that is too large to be read are none either, which is said before it is decoded', async () => {
    const s = await start(new MockBackend()), decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    expect(await s.context().paletteFrom(new File(['GIF89a', new Uint8Array([0, 255, 10, 0]), 'more'], 'x.gif', { type: 'image/gif' }))).toBe(pictureTooLarge(65280, 10));
    expect([s.app.palettes, decode.mock.calls]).toEqual([[], []]);
  });
});

describe('a host', () => {
  const told = (app: DrawingApp) => {
    const heard = vi.fn();
    app.addEventListener('palettes-change', () => heard((app as DrawingApp).palettes.map(({ name }) => name)));
    return heard;
  };

  it('offers its own palettes, before the editor is in the page too, and hears of what somebody changes', async () => {
    const app = new DrawingApp() as any, heard = told(app);
    app.embedded = true;
    app.palettes = [{ name: 'Brand', colours: ['#0A0', '#112233', 'nothing'] }];
    expect(app.palettes).toEqual([{ name: 'Brand', colours: ['#00aa00', '#112233'] }]);
    document.body.append(app);
    await app.whenReady();
    await settle();
    try {
      expect([app.palettes, (await app._backend.palettes.list()).length, heard.mock.calls]).toEqual([[{ name: 'Brand', colours: ['#00aa00', '#112233'] }], 1, []]);
      const context = app._buildContextValue(), [brand] = context.palettes;
      await context.putPalettes([{ ...brand, colours: [...brand.colours, { hex: '#ff0000' }] }]);
      expect([heard.mock.calls, app.palettes[0].colours]).toEqual([[[['Brand']]], ['#00aa00', '#112233', '#ff0000']]);
      await app._buildContextValue().deletePalette(brand.id);
      expect(heard.mock.calls.at(-1)).toEqual([[]]);
      app.palettes = [{ name: 'Other', colours: [] }];
      expect(heard).toHaveBeenCalledTimes(2);
    } finally {
      app.remove();
      await settle();
    }
  });

  it('leaves nothing in the browser, and a backend of its own without palettes keeps them for as long as the editor lasts', async () => {
    const backend = new MockBackend(), set = vi.spyOn(Storage.prototype, 'setItem');
    Object.defineProperty(backend, 'palettes', { value: undefined });
    const s = await start(backend);
    await s.context().importPalettes(gpl('Sunset', '255 0 0'));
    s.app.remove();
    document.body.append(s.app);
    await settle();
    expect([names(s), set.mock.calls.filter(([key]) => key.startsWith(PALETTE_KEY))]).toEqual([['Sunset'], []]);
  });

  it('with a store of its own has those in it as the editor is ready', async () => {
    const backend = new MockBackend(), app = new DrawingApp() as any;
    await backend.palettes.put([{ id: 'a', name: 'Kept', colours: [{ hex: '#000000' }], changed: 1 }]);
    app.storageBackend = backend;
    app.embedded = true;
    document.body.append(app);
    await app.whenReady();
    try {
      expect(app.palettes).toEqual([{ name: 'Kept', colours: ['#000000'] }]);
      app.palettes = [];
      await settle();
      expect(await backend.palettes.list()).toEqual([]);
    } finally {
      app.remove();
      await settle();
    }
  });
});

describe('another tab', () => {
  it('is followed as it changes palettes, which counts as news, once they have been read here', async () => {
    const backend = new MockBackend(), s = await start(backend), heard = vi.fn(), changed = () => window.dispatchEvent(new StorageEvent('storage', { key: `${PALETTE_KEY}x` }));
    s.app.addEventListener('palettes-change', heard);
    await backend.palettes.put([{ id: 'x', name: 'X', colours: [], changed: 1 }]);
    changed();
    await settle();
    expect([s.context().palettes, heard.mock.calls.length]).toEqual([null, 0]);
    s.context().loadPalettes();
    await settle();
    await backend.palettes.put([{ id: 'x', name: 'Y', colours: [], changed: 2 }]);
    changed();
    await settle();
    expect([names(s), heard.mock.calls.length]).toEqual([['Y'], 1]);
    // Away from its page it hears nothing, and looks as it is back.
    s.app.remove();
    await backend.palettes.put([{ id: 'x', name: 'Z', colours: [], changed: 3 }]);
    changed();
    await settle();
    expect(names(s)).toEqual(['Y']);
    document.body.append(s.app);
    await settle();
    expect(names(s)).toEqual(['Z']);
  });
});
