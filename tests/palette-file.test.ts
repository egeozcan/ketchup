import { describe, expect, it } from 'vitest';
import { FileProblem } from '../src/files/file-problem.ts';
import {
  CONVERTED, ENDS_EARLY, NO_COLOURS, NO_PALETTE, TOO_LARGE, aseOf, cutShort, gplOf, readPaletteFile, unread, type FilePalette,
} from '../src/files/palette-file.ts';
import { fileKind } from '../src/files/sniff.ts';
import { hexOf } from '../src/utils/colour.ts';

const read = (data: string | Uint8Array<ArrayBuffer>, name = 'the file') => readPaletteFile(new Blob([data]), name);
const refused = (data: string | Uint8Array<ArrayBuffer>) => read(data).then(() => 'read', err => (err instanceof FileProblem ? err.message : `${err}`));
/** Bytes by their hex digits, with texts in quotes of one byte a letter, and in double ones of two. */
const bytes = (text: string) => new Uint8Array([...text.matchAll(/'([^']*)'|"([^"]*)"|([\da-f]{2})/gi)].flatMap(([, narrow, wide, hex]) => (
  hex !== undefined ? [parseInt(hex, 16)] : narrow !== undefined ? [...narrow].map(letter => letter.charCodeAt(0)) : [...wide!].flatMap(letter => [letter.charCodeAt(0) >> 8, letter.charCodeAt(0) & 255]))));

const SUNSET: FilePalette = { name: 'Abendröte über Köln', colours: [{ hex: '#ff8800', name: 'Glühend' }, { hex: '#000000' }, { hex: '#12ab34', name: 'Laub & "Moos"' }, { hex: '#fefdfc' }] };

describe('a .gpl', () => {
  it('of GIMP, with its comments and names', async () => {
    const file = 'GIMP Palette\nName: Bears\nColumns: 4\n#\n  8   8   8\tgrey3\n 68  44  44\tUntitled\n255 255   0\tBright  yellow\n';
    expect(await fileKind(new Blob([file]))).toBe('palette');
    expect(await read(file)).toEqual({ palettes: [{ name: 'Bears', colours: [{ hex: '#080808', name: 'grey3' }, { hex: '#442c2c' }, { hex: '#ffff00', name: 'Bright yellow' }] }], notes: [] });
  });

  it('of others: without a name or columns, with a mark in front, other line ends, spaces, a fourth number, Latin-1', async () => {
    expect((await read('GIMP Palette\r\n255 0 0\r\n\r\n#Name: no\r\n0 0 255 Blue one\r\n')).palettes).toEqual([{ name: 'the file', colours: [{ hex: '#ff0000' }, { hex: '#0000ff', name: 'Blue one' }] }]);
    const marked = bytes(`ef bb bf 'GIMP Palette' 0a 'Name: ' c3 96 6c 0a '1 2 3' 0a`);
    expect([await fileKind(new Blob([marked])), (await read(marked)).palettes]).toEqual(['palette', [{ name: '\u00d6l', colours: [{ hex: '#010203' }] }]]);
    expect((await read(bytes(`'GIMP Palette' 0a 'Name: ' d6 6c 0a '1 2 3 Gr' fc 6e 0a`))).palettes).toEqual([{ name: '\u00d6l', colours: [{ hex: '#010203', name: 'Gr\u00fcn' }] }]);
    expect((await read('GIMP Palette\nChannels: RGBA\n#\n1 2 3 255 Ink\n4 5 6 0\n')).palettes[0].colours).toEqual([{ hex: '#010203', name: 'Ink' }, { hex: '#040506' }]);
    expect((await read('GIMP Palette\n999 256 0\n')).palettes[0].colours).toEqual([{ hex: '#ffff00' }]);
  });

  it('leaves out what is no colour, and says so', async () => {
    expect(await read('GIMP Palette\n1 2 3\nrubbish\n1 2\n-1 2 3\n')).toEqual({ palettes: [{ name: 'the file', colours: [{ hex: '#010203' }] }], notes: [unread(3)] });
    expect(unread(1)).toBe('One colour can\'t be read and is left out.');
    expect(await refused('GIMP Palette\nName: Empty\n#\n')).toBe(NO_COLOURS);
  });

  it('gives back what was written, to the byte', async () => {
    const written = gplOf(SUNSET), { palettes: [again], notes } = await read(written);
    expect([again, notes, gplOf(again)]).toEqual([SUNSET, [], written]);
    expect(written).toBe('GIMP Palette\nName: Abendröte über Köln\nColumns: 9\n#\n255 136   0\tGlühend\n  0   0   0\t#000000\n 18 171  52\tLaub & "Moos"\n254 253 252\t#fefdfc\n');
  });
});

const ASE = {
  /** Two groups with a loose colour between them, and one of each kind. */
  mixed: `'ASEF' 0001 0000 0000000a
    c001 00000010 0007 "Greys " 0000
    0001 00000014 0004 "Mid" 0000 'Gray' 3f000000 0002
    0001 0000000e 0001 0000 'GRAY' 3f800000 0002
    c002 00000000
    0001 0000001a 0003 "Re" 0000 'RGB ' 3f800000 00000000 00000000 0000
    c001 00000004 0001 0000
    0001 0000001e 0003 "Cy" 0000 'CMYK' 00000000 00000000 00000000 00000000 0001
    0001 0000001a 0003 "La" 0000 'LAB ' 3f000000 00000000 00000000 0002
    c002 00000000
    0001 00000016 0001 0000 'RGB ' 00000000 00000000 3f800000 0002`,
};

describe('an .ase', () => {
  it('of Adobe\'s programs: each group is a palette, and so are the colours in none', async () => {
    const file = bytes(ASE.mixed);
    expect(await fileKind(new Blob([file]))).toBe('palette');
    expect(await read(file)).toEqual({
      palettes: [
        { name: 'Greys', colours: [{ hex: '#808080', name: 'Mid' }, { hex: '#ffffff' }] },
        { name: 'the file', colours: [{ hex: '#ff0000', name: 'Re' }, { hex: '#0000ff' }] },
        { name: 'the file', colours: [{ hex: '#ffffff', name: 'Cy' }, { hex: '#777777', name: 'La' }] },
      ],
      notes: [CONVERTED],
    });
  });

  it('gives back what was written, to the byte, and every value there is', async () => {
    const written = aseOf(SUNSET), { palettes: [again], notes } = await read(written);
    expect([again, notes, aseOf(again)]).toEqual([SUNSET, [], written]);
    const all = Array.from({ length: 256 }, (_, n) => ({ hex: hexOf(n, 255 - n, n) }));
    expect((await read(aseOf({ name: 'All', colours: all }))).palettes[0].colours).toEqual(all);
    expect((await read(gplOf({ name: 'All', colours: all }))).palettes[0].colours).toEqual(all);
  });

  it('that says there are more or fewer has those that are there; one of a kind that isn\'t known is left out', async () => {
    const colour = `0001 00000016 0001 0000 'RGB ' 00000000 00000000 3f800000 0002`, odd = `0001 0000000e 0001 0000 'HSB ' 00000000 0002`;
    const file = (count: string, ...blocks: string[]) => read(bytes(`'ASEF' 0001 0000 ${count} ${blocks.join(' ')}`));
    expect((await file('00000001', colour, colour)).palettes[0].colours).toHaveLength(2);
    expect(await file('00000005', colour)).toEqual({ palettes: [{ name: 'the file', colours: [{ hex: '#0000ff' }] }], notes: [ENDS_EARLY] });
    expect((await file('00000002', colour, odd)).notes).toEqual([unread(1)]);
    // Numbers that are none.
    expect((await file('00000001', `0001 00000016 0001 0000 'RGB ' 7fc00000 bf800000 7f800000 0002`)).palettes[0].colours).toEqual([{ hex: '#0000ff' }]);
  });
});

const entry = (space: string, numbers: string) => `${space} ${numbers}`;
const ACO = {
  one: `0001 0003 ${entry('0000', 'ffff 8080 0000 0000')} ${entry('0001', '5555 ffff ffff 0000')} ${entry('0008', '0fa0 0000 0000 0000')}`,
  two: `0002 0003 ${entry('0000', 'ffff 8080 0000 0000')} 0000 0005 "Glut" 0000 ${entry('0001', '5555 ffff ffff 0000')} 0000 0001 0000 ${entry('0008', '0fa0 0000 0000 0000')} 0000 0004 "40%" 0000`,
};

describe('an .aco', () => {
  it('of Photoshop, with the names that its second part has', async () => {
    const plain = [{ hex: '#ff8000' }, { hex: '#00ff00' }, { hex: '#999999' }], named = [{ ...plain[0], name: 'Glut' }, plain[1], { ...plain[2], name: '40%' }];
    expect(await fileKind(new Blob([bytes(ACO.one)]))).toBeNull();
    expect(await read(bytes(ACO.one))).toEqual({ palettes: [{ name: 'the file', colours: plain }], notes: [] });
    for (const file of [ACO.one + ACO.two, ACO.two]) expect(await read(bytes(file))).toEqual({ palettes: [{ name: 'the file', colours: named }], notes: [] });
  });

  it('in inks and Lab is converted; a kind of swatch book is left out', async () => {
    // No ink at all; the paper's white, grey, and sRGB's red, green and blue by the light of D50.
    const lab = [[10000, 0, 0], [5000, 0, 0], [5429, 8081, 6989], [8782, -7929, 8099], [2957, 6830, -11203]].map(numbers => entry('0007', `${numbers.map(n => ((n + 65536) % 65536).toString(16).padStart(4, '0')).join(' ')} 0000`));
    const { palettes: [{ colours }], notes } = await read(bytes(`0001 0007 ${entry('0002', 'ffff ffff ffff ffff')} ${lab.join(' ')} ${entry('0003', '0000 0000 0000 0000')}`));
    expect([colours.map(({ hex }) => hex), notes]).toEqual([['#ffffff', '#ffffff', '#777777', '#ff0000', '#00ff00', '#0000ff'], [CONVERTED, unread(1)]]);
    // All of one ink: cyan, magenta, yellow and black of the web press, as near as goes without its profile.
    const inks = ['0000 ffff ffff ffff', 'ffff 0000 ffff ffff', 'ffff ffff 0000 ffff', 'ffff ffff ffff 0000'].map(numbers => entry('0002', numbers));
    const found = (await read(bytes(`0001 0004 ${inks.join(' ')}`))).palettes[0].colours.map(({ hex }) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)));
    for (const [i, known] of [[0, 174, 239], [236, 0, 140], [255, 242, 0], [35, 31, 32]].entries()) {
      for (const [k, n] of known.entries()) expect(Math.abs(found[i][k] - n)).toBeLessThan(65);
    }
  });

  it('gives back each byte, written as 256 or as 257 times that', async () => {
    const all = Array.from({ length: 256 }, (_, n) => n), hex4 = (n: number) => n.toString(16).padStart(4, '0');
    for (const times of [256, 257]) {
      const file = `0001 0100 ${all.map(n => entry('0000', `${hex4(n * times)} ${hex4(n * times)} ${hex4(0)} 0000`)).join(' ')}`;
      expect((await read(bytes(file))).palettes[0].colours.map(({ hex }) => hex)).toEqual(all.map(n => hexOf(n, n, 0)));
    }
  });
});

describe('a file that is damaged', () => {
  const FILES: [string, Uint8Array<ArrayBuffer>][] = [
    ['gpl', new TextEncoder().encode(gplOf(SUNSET))], ['ase', aseOf(SUNSET)], ['ase of others', bytes(ASE.mixed)], ['aco', bytes(ACO.one + ACO.two)], ['aco 2', bytes(ACO.two)],
  ];

  it.each(FILES)('cut anywhere, a .%s has the first colours or is refused in words', async (kind, file) => {
    const hexesOf = ({ colours }: FilePalette) => colours.map(({ hex }) => hex), whole = (await read(file)).palettes.map(hexesOf);
    let fewer = 0;
    for (let length = 0; length < file.length; length++) {
      const found = await read(file.slice(0, length)).catch((err: unknown) => err);
      if (found instanceof FileProblem) continue;
      expect(found).toHaveProperty('palettes');
      const { palettes, notes } = found as Awaited<ReturnType<typeof read>>, isFewer = palettes.flatMap(hexesOf).length < whole.flat().length;
      for (const [i, hexes] of palettes.map(hexesOf).entries()) {
        // (The last number of a text can be cut in the middle, and still be one.)
        const sure = kind === 'gpl' ? hexes.slice(0, -1) : hexes;
        expect(sure).toEqual(whole[i].slice(0, sure.length));
      }
      if (isFewer) fewer++;
      if (isFewer && kind !== 'gpl') expect(notes).toContain(ENDS_EARLY);
    }
    expect(fewer).toBeGreaterThan(kind.startsWith('aco') ? -1 : 10);
  });

  it.each(FILES)('with any byte another, a .%s gives palettes as they can be, or is refused in words', async (_, file) => {
    for (let at = 0; at < file.length; at++) for (const value of [0, 0x7f, 0xff]) {
      const changed = file.slice();
      changed[at] = value;
      const found = await read(changed).catch((err: unknown) => err);
      if (found instanceof FileProblem) continue;
      for (const { name, colours } of (found as Awaited<ReturnType<typeof read>>).palettes) {
        expect(name && name.length <= 64 && colours.length).toBeGreaterThan(0);
        for (const { hex } of colours) expect(hex).toMatch(/^#[\da-f]{6}$/);
      }
    }
  });

  it('is told from what is no palette, or too large to be one', async () => {
    for (const other of ['', 'x', 'hello, this is a text', bytes('89 "PNG"'), bytes('0001 0000'), bytes(`0001 0001 0002 00000010 0000 0000 0000 0000 0000 0000`), bytes('0002 0001 0002 00000009 0000')]) expect(await refused(other)).toBe(NO_PALETTE);
    expect(await refused('GIMP Palette\n'.padEnd((1 << 20) + 1, '1 2 3\n'))).toBe(TOO_LARGE);
  });

  it('has no more colours than there can be, which is said', async () => {
    const { palettes, notes } = await read(gplOf({ name: 'Many', colours: Array(1030).fill({ hex: '#123456' }) }));
    expect([palettes[0].colours.length, notes]).toEqual([1024, [cutShort('Many')]]);
  });
});
