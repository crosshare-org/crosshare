/**
 * @jest-environment node
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import util from 'util';
import { exportFile, exportIpuz, importFile } from '../lib/converter.js';
import { DBPuzzleT } from '../lib/dbtypes.js';
import { ipuzContest } from '../lib/ipuz.js';
import { Timestamp } from '../lib/timestamp.js';
import { PuzzleInProgressStrictT } from '../lib/types.js';
import { fromCells } from '../lib/viewableGrid.js';
import { getClueProps } from '../reducers/builderReducer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const readFile = util.promisify(fs.readFile);

async function loadPuz(name: string) {
  const puz = await readFile(
    path.resolve(__dirname, 'converter/puz/' + name + '.puz')
  );
  return importFile(puz);
}

function toDBPuzzle(pip: PuzzleInProgressStrictT): DBPuzzleT {
  const grid = fromCells({
    mapper: (e) => e,
    width: pip.width,
    height: pip.height,
    cells: pip.grid,
    allowBlockEditing: false,
    hidden: new Set(pip.hidden),
    cellStyles: new Map<string, Set<number>>(
      Object.entries(pip.cellStyles || {}).map(([k, v]) => [k, new Set(v)])
    ),
    hBars: new Set(pip.hBars || []),
    vBars: new Set(pip.vBars || []),
  });
  const puzzle: DBPuzzleT = {
    t: pip.title || 'Anonymous',
    a: 'Author Id',
    n: 'Author Name',
    m: false,
    p: Timestamp.now(),
    c: null,
    h: pip.height,
    w: pip.width,
    g: pip.grid,
    pv: true,
    hdn: pip.hidden,
    ...getClueProps(grid.sortedEntries, grid.entries, pip.clues, true),
    ...(pip.notes && { cn: pip.notes }),
    ...(pip.vBars?.length && { vb: pip.vBars }),
    ...(pip.hBars?.length && { hb: pip.hBars }),
    ...(pip.alternates?.length && { alts: pip.alternates }),
  };
  if (pip.cellStyles) {
    puzzle.sty = Object.fromEntries(
      Object.entries(pip.cellStyles).map(([k, v]) => [k, Array.from(v)])
    );
  }
  return puzzle;
}

test('test error on locked', async () => {
  await expect(loadPuz('nyt_locked')).rejects.toThrowErrorMatchingSnapshot();
});

test('test error on copyright', async () => {
  await expect(
    loadPuz('nyt_with_copyright')
  ).rejects.toThrowErrorMatchingSnapshot();
});

const CASES = [
  { name: '2016-1-5-JosephCrosswords' },
  { name: '2016-1-5-ShefferCrosswords' },
  { name: '2016-1-5-UniversalCrossword' },
  { name: '2016-1-5-USAToday' },
  { name: '2016-1-31-LosAngelesTimes' },
  { name: '2016-1-31-Newsday' },
  { name: 'av110622' },
  { name: 'cs080904' },
  { name: 'Feb0308_oddnumbering' },
  { name: 'FamilyCrossword' },
  { name: 'hobbyistspam' },
  { name: 'nyt_partlyfilled' },
  { name: 'nyt_rebus_with_notes_and_shape' },
  { name: 'nyt_with_shape' },
  // TODO this is erroring on CI I'm guessing it's some dependency version diff
  //  { name: 'puz_131202banks' },
  { name: 'version-1.2-puzzle-with-notes' },
  { name: 'version-1.2-puzzle' },
  { name: 'qvxdupes' },
  { name: 'washpost' },
  { name: 'wsj110624' },
  { name: 'incognito' },
  { name: 'Its_All_Wrong' },
];

test.each(CASES)('test roundtrip %o', async (opts) => {
  const puz = await readFile(
    path.resolve(__dirname, 'converter/puz/' + opts.name + '.puz')
  );
  const pip = importFile(puz);
  if (!pip) {
    throw new Error('failed to import');
  }
  const ourPuz = exportFile(toDBPuzzle(pip));
  expect(importFile(ourPuz)).toEqual(pip);
  expect(ourPuz).toMatchSnapshot();
});

test.each(CASES)('test .puz import %o', async (opts) => {
  const loaded = await loadPuz(opts.name);
  if (!loaded) {
    throw new Error('BAD');
  }
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const simplifiedClues = Object.fromEntries(
    Object.entries(loaded.clues).map(([entry, clues]) =>
      clues.length === 1 && clues[0] ? [entry, clues[0]] : [entry, clues]
    )
  );
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  expect({ ...loaded, clues: simplifiedClues }).toMatchSnapshot();
});

async function loadIpuz(name: string) {
  const ipuz = await readFile(
    path.resolve(__dirname, 'converter/ipuz/' + name + '.ipuz')
  );
  return importFile(ipuz);
}

const IPUZ_CASES = [
  { name: 'spec-example' },
  { name: 'barred-example' },
  { name: 'styled-example' },
];

test('test error on ipuz copyright', () => {
  const ipuz = new TextEncoder().encode(
    JSON.stringify({
      version: 'http://ipuz.org/v2',
      kind: ['http://ipuz.org/crossword#1'],
      title: 'Daily',
      copyright: 'The New York Times',
      dimensions: { width: 3, height: 3 },
      puzzle: [
        [1, 2, 3],
        [4, 0, 5],
        [6, 0, 0],
      ],
      solution: [
        ['C', 'A', 'T'],
        ['A', 'B', 'O'],
        ['B', 'A', 'T'],
      ],
      clues: {
        Across: [
          [1, 'Pet'],
          [4, 'Blood type'],
          [6, 'Flying mammal'],
        ],
        Down: [
          [1, 'Taxi'],
          [2, 'Also'],
          [3, 'Youngster'],
        ],
      },
    })
  );
  expect(() => importFile(ipuz)).toThrow('Cannot import copyrighted puzzles');
});

test('test .ipuz import spec-example', async () => {
  const loaded = await loadIpuz('spec-example');
  expect(loaded).toEqual({
    width: 3,
    height: 3,
    title: 'Spec Example',
    notes: 'A tiny official-format puzzle',
    grid: ['C', 'A', 'B', 'A', '.', 'E', 'T', 'O', 'E'],
    clues: {
      CAB: ['Taxi'],
      TOE: ['Foot part'],
      CAT: ['Feline'],
      BEE: ['Buzzer'],
    },
    cellStyles: { circle: [1] },
  });
});

test('test .ipuz import barred-example', async () => {
  const loaded = await loadIpuz('barred-example');
  expect(loaded).toEqual({
    width: 2,
    height: 2,
    title: 'Barred Example',
    notes: null,
    grid: ['A', 'B', 'C', 'D'],
    clues: {
      AC: ['Account'],
      BD: ['Bachelor of Divinity'],
      CD: ['Compact disc'],
    },
    vBars: [0],
  });
});

test('test .ipuz import styled-example', async () => {
  const loaded = await loadIpuz('styled-example');
  // highlight is shade; a hex color is that highlight color; palette
  // numbers have no Crosshare equivalent
  expect(loaded?.cellStyles).toEqual({
    shade: [0, 5],
    circle: [1],
    '#eb984e': [3, 5],
  });
});

test('test ipuz export writes shade and highlight colors', () => {
  const ipuz = JSON.parse(
    new TextDecoder().decode(
      exportIpuz(
        toDBPuzzle({
          width: 2,
          height: 2,
          grid: ['A', 'B', 'C', 'D'],
          title: 'Styles',
          notes: null,
          clues: { AB: ['ab'], CD: ['cd'], AC: ['ac'], BD: ['bd'] },
          cellStyles: { shade: [0, 3], '#3498db': [1, 3], circle: [2] },
        })
      )
    )
  ) as { puzzle: unknown[][] };
  expect(ipuz.puzzle).toEqual([
    [
      { cell: 1, style: { highlight: true } },
      { cell: 2, style: { color: '3498db' } },
    ],
    [
      { cell: 3, style: { shapebg: 'circle' } },
      { cell: 0, style: { highlight: true, color: '3498db' } },
    ],
  ]);
});

test('test ipuz export converts clue markup to HTML', () => {
  const ipuz = JSON.parse(
    new TextDecoder().decode(
      exportIpuz(
        toDBPuzzle({
          width: 2,
          height: 2,
          grid: ['A', 'B', 'C', 'D'],
          title: 'Clues',
          notes: null,
          clues: {
            AB: ['_italic_ and **bold**'],
            CD: ['A & B < C'],
            AC: ['__bold__ and *italic*'],
            BD: ['<i>already</i> and ~~gone~~'],
          },
        })
      )
    )
  ) as { clues: Record<string, { number: number; clue: string }[]> };
  expect(ipuz.clues).toEqual({
    Across: [
      { number: 1, clue: '<i>italic</i> and <b>bold</b>' },
      { number: 3, clue: 'A &amp; B &lt; C' },
    ],
    Down: [
      { number: 1, clue: '<b>bold</b> and <i>italic</i>' },
      { number: 2, clue: '<i>already</i> and <s>gone</s>' },
    ],
  });
});

function importClue(html: string): PuzzleInProgressStrictT {
  const pip = importFile(
    new TextEncoder().encode(
      JSON.stringify(
        tinyIpuz({
          clues: {
            Across: [
              [1, html],
              [3, 'cd'],
            ],
            Down: [
              [1, 'ac'],
              [2, 'bd'],
            ],
          },
        })
      )
    )
  );
  if (!pip) {
    throw new Error('failed to import');
  }
  return pip;
}

const CLUE_MARKUP: [html: string, markdown: string][] = [
  ['<i>italic</i>', '*italic*'],
  ['<em>emphasis</em>', '*emphasis*'],
  ['<b>bold</b>', '**bold**'],
  ['<strong>strong</strong>', '**strong**'],
  ['<s>strike</s>', '~~strike~~'],
  ['<u>underline</u>', '<u>underline</u>'],
  ['<big>big</big>', '<big>big</big>'],
  ['<small>small</small>', '<small>small</small>'],
  ['<sup>2</sup>', '<sup>2</sup>'],
  ['<sub>2</sub>', '<sub>2</sub>'],
  ['one<br>two', 'one\\\ntwo'],
  ['a &amp; b', 'a & b'],
  ['caf&eacute;', 'café'],
  ['&#65;&#x42;', 'AB'],
  ['<i>a <b>b</b></i>', '*a **b***'],
  ['<i>unclosed', '*unclosed*'],
  ['&lt;b&gt;not bold&lt;/b&gt;', '\\<b>not bold\\</b>'],
];

test.each(CLUE_MARKUP)(
  'test ipuz clue markup roundtrip %s',
  (html, markdown) => {
    const pip = importClue(html);
    expect(pip.clues.AB).toEqual([markdown]);
    expect(importFile(exportIpuz(toDBPuzzle(pip)))).toEqual(pip);
  }
);

test('test ipuz contest answers wait for the reveal', () => {
  expect(ipuzContest(undefined, 1000, 2000)).toBeUndefined();
  expect(ipuzContest([], 1000, 2000)).toBeUndefined();
  expect(ipuzContest(['META'], 1000, 1000)).toEqual({ answers: ['META'] });
  expect(ipuzContest(['META'], 1000, 999)).toEqual({
    revealAfter: new Date(1000),
  });
});

test('test ipuz export writes contest answers or when they open', () => {
  const puzzle = toDBPuzzle({
    width: 2,
    height: 2,
    grid: ['A', 'B', 'C', 'D'],
    title: 'Meta',
    notes: null,
    clues: { AB: ['ab'], CD: ['cd'], AC: ['ac'], BD: ['bd'] },
  });
  const read = (bytes: Uint8Array) =>
    JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;

  const plain = read(exportIpuz(puzzle));
  expect(plain).not.toHaveProperty('answers');
  expect(plain).not.toHaveProperty('org.crosshare:revealAfter');

  const open = read(exportIpuz(puzzle, { answers: ['META', 'ALT'] }));
  expect(open.answers).toEqual(['META', 'ALT']);
  expect(open).not.toHaveProperty('org.crosshare:revealAfter');

  const waiting = read(
    exportIpuz(puzzle, {
      revealAfter: new Date(Date.UTC(2026, 10, 21)),
    })
  );
  expect(waiting).not.toHaveProperty('answers');
  expect(waiting['org.crosshare:revealAfter']).toBe('2026-11-21T00:00:00.000Z');
});

test('test ipuz export lists the letters an alternate solution accepts', () => {
  const ipuz = JSON.parse(
    new TextDecoder().decode(
      exportIpuz({
        ...toDBPuzzle({
          width: 2,
          height: 2,
          grid: ['A', 'B', 'C', 'D'],
          title: 'Alternates',
          notes: null,
          clues: { AB: ['ab'], CD: ['cd'], AC: ['ac'], BD: ['bd'] },
        }),
        alts: [{ 0: 'X', 3: 'Y' }, { 0: 'Z' }, { 3: 'D' }],
      })
    )
  ) as { solution: unknown[][] };
  expect(ipuz.solution).toEqual([
    [['A', 'X', 'Z'], 'B'],
    ['C', ['D', 'Y']],
  ]);
});

test('test ipuz import reads a square that accepts several letters', () => {
  const pip = importFile(
    new TextEncoder().encode(
      JSON.stringify(
        tinyIpuz({
          solution: [
            [['A', 'X', 'Z'], 'B'],
            ['C', { value: ['D', 'Y'] }],
          ],
        })
      )
    )
  );
  expect(pip?.grid).toEqual(['A', 'B', 'C', 'D']);
  // which squares change together isn't in the file: the nth alternate
  // takes every square's nth extra letter
  expect(pip?.alternates).toEqual([{ 0: 'X', 3: 'Y' }, { 0: 'Z' }]);
});

test('test ipuz export writes Crosshare alternates as an extension', () => {
  const alts: Record<string, string>[] = [{ 0: 'X', 3: 'Y' }, { 0: 'Z' }];
  const ipuz = JSON.parse(
    new TextDecoder().decode(
      exportIpuz({
        ...toDBPuzzle({
          width: 2,
          height: 2,
          grid: ['A', 'B', 'C', 'D'],
          title: 'Alternates',
          notes: null,
          clues: { AB: ['ab'], CD: ['cd'], AC: ['ac'], BD: ['bd'] },
        }),
        alts,
      })
    )
  ) as Record<string, unknown>;
  expect(ipuz['org.crosshare:alternates']).toEqual([
    { 0: 'X', 3: 'Y' },
    { 0: 'Z' },
  ]);
});

test('test ipuz roundtrip keeps separate alternates', () => {
  const pip: PuzzleInProgressStrictT = {
    width: 2,
    height: 2,
    grid: ['A', 'B', 'C', 'D'],
    title: 'Trick or treat',
    notes: null,
    clues: { AB: ['ab'], CD: ['cd'], AC: ['ac'], BD: ['bd'] },
    alternates: [{ 0: 'X' }, { 3: 'Y' }, { 0: 'Z', 3: 'W' }],
  };
  const back = importFile(exportIpuz(toDBPuzzle(pip)));
  expect(back?.alternates).toEqual(pip.alternates);
});

test('test ipuz import falls back to lists if the extension is bad', () => {
  const solution = [
    [['A', 'X'], 'B'],
    ['C', ['D', 'Y']],
  ];
  for (const bad of [[{ 9: 'X' }], [{ 0: 7 }], [{}], [{ 0: '' }], 'nope', []]) {
    const pip = importFile(
      new TextEncoder().encode(
        JSON.stringify(tinyIpuz({ solution, 'org.crosshare:alternates': bad }))
      )
    );
    expect(pip?.alternates).toEqual([{ 0: 'X', 3: 'Y' }]);
  }
});

test('test ipuz roundtrip keeps a single alternate solution', () => {
  const pip: PuzzleInProgressStrictT = {
    width: 2,
    height: 2,
    grid: ['A', 'B', 'C', 'D'],
    title: 'Schrodinger',
    notes: null,
    clues: { AB: ['ab'], CD: ['cd'], AC: ['ac'], BD: ['bd'] },
    alternates: [{ 1: 'X', 3: 'Y' }],
  };
  const back = importFile(exportIpuz(toDBPuzzle(pip)));
  expect(back?.grid).toEqual(pip.grid);
  expect(back?.alternates).toEqual(pip.alternates);
});

test('test ipuz export converts swatch colors to hex', () => {
  const ipuz = JSON.parse(
    new TextDecoder().decode(
      exportIpuz(
        toDBPuzzle({
          width: 2,
          height: 2,
          grid: ['A', 'B', 'C', 'D'],
          title: 'Swatches',
          notes: null,
          clues: { AB: ['ab'], CD: ['cd'], AC: ['ac'], BD: ['bd'] },
          cellStyles: {
            'hsla(268, 80%, 61%, 1)': [0],
            'rgb(52, 152, 219)': [1],
            'not a color': [2],
          },
        })
      )
    )
  ) as { puzzle: unknown[][] };
  expect(ipuz.puzzle).toEqual([
    [
      { cell: 1, style: { color: '964ceb' } },
      { cell: 2, style: { color: '3498db' } },
    ],
    [3, 0],
  ]);
});

test('test ipuz import reads a meta answer', () => {
  const read = (extra: Record<string, unknown>) =>
    importFile(new TextEncoder().encode(JSON.stringify(tinyIpuz(extra))))
      ?.contestAnswers;
  expect(read({})).toBeUndefined();
  expect(read({ answers: ['META', ' ALT ', '', 3] })).toEqual(['META', 'ALT']);
  expect(read({ answer: 'ONLY' })).toEqual(['ONLY']);
  expect(read({ answers: [] })).toBeUndefined();
});

test('test ipuz roundtrip keeps meta answers', () => {
  const pip: PuzzleInProgressStrictT = {
    width: 2,
    height: 2,
    grid: ['A', 'B', 'C', 'D'],
    title: 'Meta',
    notes: null,
    clues: { AB: ['ab'], CD: ['cd'], AC: ['ac'], BD: ['bd'] },
    contestAnswers: ['META', 'ALT'],
  };
  const back = importFile(
    exportIpuz(toDBPuzzle(pip), { answers: pip.contestAnswers ?? [] })
  );
  expect(back?.contestAnswers).toEqual(pip.contestAnswers);
});

function tinyIpuz(overrides: Record<string, unknown> = {}) {
  return {
    version: 'http://ipuz.org/v2',
    kind: ['http://ipuz.org/crossword#1'],
    title: 'Wrapped',
    dimensions: { width: 2, height: 2 },
    puzzle: [
      [1, 2],
      [3, 0],
    ],
    solution: [
      ['A', 'B'],
      ['C', 'D'],
    ],
    clues: {
      Across: [
        [1, 'AB'],
        [3, 'CD'],
      ],
      Down: [
        [1, 'AC'],
        [2, 'BD'],
      ],
    },
    ...overrides,
  };
}

test('test ipuz JSONP unwrap', () => {
  const inner = JSON.stringify(tinyIpuz());
  for (const wrapped of [
    `ipuz(${inner});`,
    `IPUZ( ${inner} )`,
    `ipuz\n(${inner})\n;`,
  ]) {
    const pip = importFile(new TextEncoder().encode(wrapped));
    expect(pip?.title).toBe('Wrapped');
    expect(pip?.grid).toEqual(['A', 'B', 'C', 'D']);
  }
});

test.each(IPUZ_CASES)('test ipuz roundtrip %o', async (opts) => {
  const ipuz = await readFile(
    path.resolve(__dirname, 'converter/ipuz/' + opts.name + '.ipuz')
  );
  const pip = importFile(ipuz);
  if (!pip) {
    throw new Error('failed to import');
  }
  const ourIpuz = exportIpuz(toDBPuzzle(pip));
  expect(importFile(ourIpuz)).toEqual(pip);
});
