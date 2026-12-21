/**
 * @jest-environment node
 */

import { entryOrFallbackAtPosition, uncluedCells } from '../lib/gridBase.js';
import { exportFile, importFile } from '../lib/converter.js';
import { exportIpuz, importIpuzText } from '../lib/ipuz.js';
import {
  ClueT,
  Direction,
  KeyK,
  Symmetry,
  dbCluesToClueTArray,
  directionString,
  entrySkipKey,
  isDiagonalDirection,
} from '../lib/types.js';
import {
  ViewableEntry,
  addClues,
  fromCells,
  getClueMap,
  gridWithNewChar,
  moveToNextEntry,
  uncluedSkipKeys,
} from '../lib/viewableGrid.js';
import {
  BuilderState,
  SetDiagonalsAction,
  SetSkipAction,
  builderReducer,
  getClueProps,
  initialBuilderState,
} from '../reducers/builderReducer.js';
import { KeypressAction, PuzzleAction } from '../reducers/commonActions.js';

const LETTERS = 'ABCDEFGHI'.split('');

function getGrid(cells: string[], diagonals = true, allowBlockEditing = false) {
  return fromCells({
    width: 3,
    height: 3,
    cells,
    allowBlockEditing,
    hidden: new Set<number>(),
    vBars: new Set<number>(),
    hBars: new Set<number>(),
    mapper: (x: ViewableEntry) => x,
    cellStyles: new Map<string, Set<number>>(),
    diagonals,
  });
}

function getState(): BuilderState {
  return initialBuilderState({
    id: 'foo',
    width: 3,
    height: 3,
    grid: LETTERS,
    vBars: [],
    hBars: [],
    hidden: [],
    cellStyles: {},
    blogPost: null,
    guestConstructor: null,
    title: null,
    notes: null,
    authorId: 'foo',
    authorName: 'bar',
    editable: true,
    isPrivate: true,
    isPrivateUntil: null,
    contestAnswers: null,
    contestHasPrize: false,
    contestRevealDelay: null,
    alternates: null,
    userTags: [],
    clues: {},
  });
}

const setDiagonals = (diagonals: boolean): SetDiagonalsAction => ({
  type: 'SETDIAGONALS',
  diagonals,
});
const undo: PuzzleAction = { type: 'UNDO' };
const redo: PuzzleAction = { type: 'REDO' };

function keyAtOrigin(state: BuilderState, key: KeypressAction['key']) {
  const action: KeypressAction = { type: 'KEYPRESS', key };
  return builderReducer(
    { ...state, active: { row: 0, col: 0, dir: Direction.Across } },
    action
  );
}

const optedIn = (state: BuilderState) =>
  state.grid.entries
    .filter(
      (e) =>
        isDiagonalDirection(e.direction) &&
        !state.skippedEntries.has(entrySkipKey(e))
    )
    .map((e) => e.completedWord);

const clue = (num: number, dir: Direction): ClueT => ({
  num,
  dir,
  clue: `${num} ${dir}`,
  explanation: null,
});

test('diagonals created by a grid edit start out blank', () => {
  let state = builderReducer(getState(), setDiagonals(true));
  state = keyAtOrigin(state, { k: KeyK.Block });
  expect(state.grid.entries.map((e) => e.completedWord)).toContain('EI');
  expect(optedIn(state)).toEqual([]);
});

test('an opted in diagonal stays opted in when its start moves', () => {
  let state = builderReducer(getState(), setDiagonals(true));
  const unskip: SetSkipAction = {
    type: 'SETSKIP',
    key: `${Direction.Diagonal}:0:0`,
    skipped: false,
  };
  state = builderReducer(state, unskip);
  expect(optedIn(state)).toEqual(['AEI']);
  state = keyAtOrigin(state, { k: KeyK.Block });
  expect(optedIn(state)).toEqual(['EI']);
  state = builderReducer(state, undo);
  expect(optedIn(state)).toEqual(['AEI']);
  state = builderReducer(state, redo);
  expect(optedIn(state)).toEqual(['EI']);
});

test('undo and redo leave the diagonals setting alone', () => {
  let state = builderReducer(getState(), setDiagonals(true));
  state = keyAtOrigin(state, { k: KeyK.AllowedCharacter, c: 'z' });
  expect(state.grid.cells[0]).toBe('Z');
  state = builderReducer(state, undo);
  expect(state.grid.cells[0]).toBe('A');
  expect(state.diagonals).toBe(true);
  expect(state.grid.diagonals).toBe(true);
  expect(optedIn(state)).toEqual([]);

  state = builderReducer(state, setDiagonals(false));
  state = builderReducer(state, redo);
  expect(state.grid.cells[0]).toBe('Z');
  expect(state.diagonals).toBe(false);
  expect(state.grid.diagonals).toBe(false);
});

test('falls back to whichever entry covers the cell', () => {
  const grid = addClues(
    getGrid(LETTERS),
    [
      clue(1, Direction.Across),
      clue(1, Direction.Down),
      clue(1, Direction.Diagonal),
    ],
    () => ({ type: 'root', children: [] })
  );
  const wordAt = (row: number, col: number, dir: Direction) =>
    entryOrFallbackAtPosition(grid, { row, col, dir })?.completedWord;

  // Only a diagonal covers the center
  expect(wordAt(1, 1, Direction.Down)).toBe('AEI');
  expect(wordAt(1, 1, Direction.Across)).toBe('AEI');
  // Only a down covers the start of row 2
  expect(wordAt(1, 0, Direction.Diagonal)).toBe('ADG');
  // Nothing covers this one
  expect(wordAt(1, 2, Direction.Across)).toBeUndefined();
  // The active direction wins when it has an entry
  expect(wordAt(0, 0, Direction.Down)).toBe('ADG');
});

test('uncluedCells finds letters no clue covers', () => {
  const grid = getGrid(['A', 'B', 'C', 'D', '.', 'F', 'G', 'H', 'I']);
  const clued = (words: string[]) => (i: number) =>
    words.includes(grid.entries[i]?.completedWord ?? '');
  expect(uncluedCells(grid, clued(['ABC', 'GHI', 'ADG', 'CFI']))).toEqual([]);
  expect(uncluedCells(grid, clued(['ABC', 'GHI', 'ADG']))).toEqual([5]);
});

test('repeated words keep their own clues when an earlier one is unclued', () => {
  // Symmetric grid, so every across is repeated as a down
  const grid = getGrid('ABCBEFCFI'.split(''), false);
  const clues = [1, 2, 3].map((n) => clue(n, Direction.Down));
  expect(getClueMap(grid, clues)).toEqual({
    ABC: ['', '1 1'],
    BEF: ['', '2 1'],
    CFI: ['', '3 1'],
  });
  expect(uncluedSkipKeys(grid.entries, clues).sort()).toEqual([
    '0:0:0',
    '0:1:0',
    '0:2:0',
  ]);
});

test('ipuz import leaves diagonals without a clue blank', () => {
  const imported = importIpuzText(
    exportIpuz({
      w: 3,
      h: 3,
      g: LETTERS,
      t: 'Title',
      n: 'Author',
      ac: [],
      an: [],
      dc: [],
      dn: [],
      dg: true,
      dac: ['The long one'],
      dan: [1],
    })
  );
  expect(imported.diagonals).toBe(true);
  const diagonals = getGrid(LETTERS).entries.filter((e) =>
    isDiagonalDirection(e.direction)
  );
  const skipped = new Set(imported.skippedEntries);
  expect(
    diagonals
      .filter((e) => !skipped.has(entrySkipKey(e)))
      .map((e) => e.completedWord)
  ).toEqual(['AEI']);
  expect(skipped.size).toBe(diagonals.length - 1);
});

test('moving on from a block works in diagonal directions', () => {
  const grid = getGrid(['.', ...LETTERS.slice(1)], true, true);
  expect(
    moveToNextEntry(grid, { row: 0, col: 0, dir: Direction.Diagonal })
  ).toEqual({ row: 1, col: 1, dir: Direction.Diagonal });
});

const label = (e: ViewableEntry) =>
  `${e.labelNumber}${directionString(e.direction)} ${e.completedWord}`;

test('numbers shift as entries are clued and left blank', () => {
  let state = builderReducer(getState(), setDiagonals(true));
  const labels = () => [...state.grid.cellLabels.entries()];
  const skip = (key: string, skipped: boolean) => {
    const action: SetSkipAction = { type: 'SETSKIP', key, skipped };
    state = builderReducer(state, action);
  };
  // All diagonals are blank, so it's numbered like a regular grid
  const regular = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [6, 5],
  ];
  expect(labels()).toEqual(regular);
  // FH starts in the middle of the last column, ahead of GHI
  const fh = `${Direction.DiagonalDownLeft}:1:2`;
  skip(fh, false);
  expect(labels()).toEqual([...regular.slice(0, 4), [5, 5], [6, 6]]);
  skip(fh, true);
  expect(labels()).toEqual(regular);
  skip(`${Direction.Down}:0:1`, true);
  expect(labels()).toEqual([
    [0, 1],
    [2, 2],
    [3, 3],
    [6, 4],
  ]);
});

/** A state with a clue for (only) each of `words` */
function cluedState(words: string[]) {
  const state = builderReducer(getState(), setDiagonals(true));
  return {
    ...state,
    clues: Object.fromEntries(words.map((w) => [w, [`Clue for ${w}`]])),
  };
}
const WORDS = ['ABC', 'DEF', 'GHI', 'ADG', 'CFI', 'BD', 'AEI'];

function publishedClues() {
  const { grid, clues } = cluedState(WORDS);
  return getClueProps(grid.sortedEntries, grid.entries, clues, true);
}

test('published clues reload onto the right entries, without gaps', () => {
  const c = publishedClues();
  const grid = addClues(
    getGrid(LETTERS),
    dbCluesToClueTArray(c.ac, c.an, c.dc, c.dn, undefined, c),
    () => ({ type: 'root', children: [] })
  );
  for (const e of grid.entries) {
    expect(e.clue).toBe(`Clue for ${e.completedWord}`);
  }
  expect(grid.entries.map(label).sort()).toEqual(
    [
      '1A ABC',
      '1D ADG',
      '1\u2198\uFE0E AEI',
      '2\u2199\uFE0E BD',
      '3D CFI',
      '4A DEF',
      '5A GHI',
    ].sort()
  );
});

test('entering a letter keeps a partially clued grid intact', () => {
  const c = publishedClues();
  const grid = addClues(
    getGrid(LETTERS.map(() => ' ')),
    dbCluesToClueTArray(c.ac, c.an, c.dc, c.dn, undefined, c),
    () => ({ type: 'root', children: [] })
  );
  let updated = grid;
  LETTERS.forEach((letter, i) => {
    const pos = { row: Math.floor(i / 3), col: i % 3 };
    updated = gridWithNewChar(updated, pos, letter, Symmetry.None);
  });
  const withoutFill = (g: typeof grid) =>
    g.entries.map(({ index, gridNumber, labelNumber, cells, clue: c }) => ({
      index,
      gridNumber,
      labelNumber,
      cells,
      clue: c,
    }));
  expect(withoutFill(updated)).toEqual(withoutFill(grid));
  expect(updated.cellLabels).toEqual(grid.cellLabels);
  for (const e of updated.entries) {
    expect(e.clue).toBe(`Clue for ${e.completedWord}`);
  }
});

test('a partially clued puzzle survives an ipuz round trip', () => {
  const exported = exportIpuz({
    w: 3,
    h: 3,
    g: LETTERS,
    t: 'Title',
    n: 'Author',
    dg: true,
    ...publishedClues(),
  });
  expect((JSON.parse(exported) as { puzzle: unknown }).puzzle).toEqual([
    [1, 2, 3],
    [4, 0, 0],
    [5, 0, 0],
  ]);
  expect(importIpuzText(exported).clues).toEqual(cluedState(WORDS).clues);
});

test('unclued entries do not shift clues in a .puz', () => {
  const exported = exportFile({
    w: 3,
    h: 3,
    g: LETTERS,
    t: 'Title',
    n: 'Author',
    ac: ['row 1', 'row 3'],
    an: [1, 5],
    dc: ['col 1', 'col 3'],
    dn: [1, 3],
  });
  expect(importFile(exported)?.clues).toEqual({
    ABC: ['row 1'],
    GHI: ['row 3'],
    ADG: ['col 1'],
    CFI: ['col 3'],
  });
});
