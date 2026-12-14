/**
 * @jest-environment node
 */

import { Timestamp } from '../lib/timestamp.js';
import {
  Direction,
  KeyK,
  entrySkipKey,
  fromKeyString,
  isDiagonalDirection,
} from '../lib/types.js';
import {
  PublishAction,
  SetDiagonalsAction,
  SetSkipAction,
  SetSkipDirectionAction,
  builderReducer,
  initialBuilderState,
} from '../reducers/builderReducer.js';
import { KeypressAction } from '../reducers/commonActions.js';

function getState(
  grid: string[],
  clues: Record<string, string> | Record<string, string[]>,
  bars: { vBars?: number[]; hBars?: number[] } = {}
) {
  return initialBuilderState({
    id: 'foo',
    width: 3,
    height: 3,
    grid,
    vBars: bars.vBars ?? [],
    hBars: bars.hBars ?? [],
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
    clues,
  });
}

const publish: PublishAction = {
  type: 'PUBLISH',
  publishTimestamp: Timestamp.now(),
};

const keypress = (
  key: Exclude<KeyK, KeyK.AllowedCharacter>
): KeypressAction => ({
  type: 'KEYPRESS',
  key: { k: key },
});

test('home and end move to barred entry boundaries', () => {
  const state = getState(
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
    {},
    { vBars: [1], hBars: [3] }
  );

  const across = {
    ...state,
    active: { row: 0, col: 1, dir: Direction.Across },
  };
  expect(builderReducer(across, keypress(KeyK.Home)).active).toEqual({
    row: 0,
    col: 0,
    dir: Direction.Across,
  });
  expect(builderReducer(across, keypress(KeyK.End)).active).toEqual({
    row: 0,
    col: 1,
    dir: Direction.Across,
  });

  const down = { ...state, active: { row: 1, col: 0, dir: Direction.Down } };
  expect(builderReducer(down, keypress(KeyK.Home)).active).toEqual({
    row: 0,
    col: 0,
    dir: Direction.Down,
  });
  expect(builderReducer(down, keypress(KeyK.End)).active).toEqual({
    row: 1,
    col: 0,
    dir: Direction.Down,
  });
});

test('home and end keyboard events are recognized', () => {
  expect(fromKeyString('Home')).toEqual({ k: KeyK.Home });
  expect(fromKeyString('End')).toEqual({ k: KeyK.End });
});

/*
I D █
I ^ █
█ █ █

^ This cell represents the rebus 'PAD'.
*/
test('short word warning', () => {
  const state = getState(['I', 'D', '.', 'I', 'PAD', '.', '.', '.', '.'], {});
  expect(builderReducer(state, publish).publishWarnings).toMatchInlineSnapshot(`
    [
      "Some words are only two letters long (ID, II)",
    ]
  `);
});

test('isolated cell warning', () => {
  const state = getState(['.', '.', '.', '.', 'A', '.', '.', '.', '.'], {});
  expect(builderReducer(state, publish).publishWarnings).toMatchInlineSnapshot(`
    [
      "Some cells are isolated and cannot be clued",
    ]
  `);
});

test('basic enum warnings', () => {
  const state = getState(['a', 'b', 'c', 'g', '', '', 'd', 'e', 'f'], {
    abc: 'test with good enum (3)',
    def: 'test with bad enum (5)',
    abd: 'missing with bad enum(4)',
    agf: 'missing with no enum',
    agd: 'test with no enum',
  });
  expect(builderReducer(state, publish).publishWarnings).toMatchInlineSnapshot(`
    [
      "Some clues are missing enumerations: (agd)",
      "Some clues have enumerations that don't match the answer length: (def)",
    ]
  `);
});

test('enum error in duplicate clue', () => {
  const state = getState(['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c'], {
    abc: [
      'test with good enum (3)',
      'test with bad enum (5)',
      'missing with no enum',
    ],
    agf: ['missing with no enum'],
    agd: ['test with no enum'],
  });
  expect(builderReducer(state, publish).publishWarnings).toMatchInlineSnapshot(`
    [
      "Some words are repeated (abc)",
      "Some clues are missing enumerations: (abc)",
      "Some clues have enumerations that don't match the answer length: (abc)",
    ]
  `);
});

test('missing refs', () => {
  const state = getState(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], {
    abc: 'heres a ref to 4-across',
    def: 'heres a 2D reference',
    ghi: 'but this one to 7A should warn',
  });
  expect(builderReducer(state, publish).publishWarnings).toMatchInlineSnapshot(`
    [
      "Some clues reference entries that don't exist: (ghi)",
    ]
  `);
});

test('basic publish errors', () => {
  const state = getState(['a', 'b', 'c', ' ', ' ', ' ', 'd', 'e', 'f'], {
    abc: 'test with good enum (3)',
    def: 'test with bad enum (5)',
  });
  expect(builderReducer(state, publish).publishErrors).toMatchInlineSnapshot(`
    [
      "All squares in the grid must be filled in",
      "Puzzle must have a title set",
    ]
  `);
});

test('publish errors on missing clues unless skipped', () => {
  const state = {
    ...getState(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], {
      ABC: 'row 1',
      DEF: 'row 2',
      GHI: 'row 3',
    }),
    title: 'Partial clues',
  };
  expect(builderReducer(state, publish).publishErrors).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/^Some words are missing clues:/),
    ])
  );

  // Skip every Down entry so Across-only cluing is allowed.
  const skipDowns: SetSkipDirectionAction = {
    type: 'SETSKIPDIR',
    direction: Direction.Down,
    skipped: true,
  };
  const withSkips = builderReducer(state, skipDowns);
  const result = builderReducer(withSkips, publish);
  expect(result.publishErrors).toEqual([]);
  expect(result.publishWarnings).not.toContain('Some letters are not clued');
  expect(result.toPublish?.ac).toEqual(['row 1', 'row 2', 'row 3']);
  expect(result.toPublish?.dc).toEqual([]);
});

test('publish errors when a required clue is empty', () => {
  const state = {
    ...getState(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], {
      ABC: 'only the top row',
    }),
    title: 'Missing coverage',
  };
  expect(builderReducer(state, publish).publishErrors).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/^Some words are missing clues:/),
    ])
  );
});

test('enabling diagonals auto-marks diagonal entries intentionally blank', () => {
  const state = {
    ...getState(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], {
      ABC: 'row 1',
      DEF: 'row 2',
      GHI: 'row 3',
      ADG: 'col 1',
      BEH: 'col 2',
      CFI: 'col 3',
    }),
    title: 'Diagonals',
  };
  const enable: SetDiagonalsAction = {
    type: 'SETDIAGONALS',
    diagonals: true,
  };
  const withDiagonals = builderReducer(state, enable);
  expect(withDiagonals.diagonals).toBe(true);
  const diagonalEntries = withDiagonals.grid.entries.filter((e) =>
    isDiagonalDirection(e.direction)
  );
  expect(diagonalEntries.length).toBeGreaterThan(0);
  for (const entry of diagonalEntries) {
    expect(withDiagonals.skippedEntries.has(entrySkipKey(entry))).toBe(true);
  }
  // With all diagonals blank, grid badges match the orthogonal-only grid.
  const disable: SetDiagonalsAction = {
    type: 'SETDIAGONALS',
    diagonals: false,
  };
  const orthogonalOnly = builderReducer(withDiagonals, disable);
  expect(
    [...withDiagonals.grid.cellLabels.keys()].sort((a, b) => a - b)
  ).toEqual([...orthogonalOnly.grid.cellLabels.keys()].sort((a, b) => a - b));
});

test('publish errors when some letters are not covered by any clue', () => {
  const skipDowns: SetSkipDirectionAction = {
    type: 'SETSKIPDIR',
    direction: Direction.Down,
    skipped: true,
  };
  let state = builderReducer(
    {
      ...getState(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], {
        ABC: 'only the top row',
      }),
      title: 'Unclued letters',
    },
    skipDowns
  );
  // Intentionally blank every entry except 1A so missing-clue errors are gone.
  for (const entry of state.grid.entries) {
    if (entry.direction === Direction.Across && entry.completedWord !== 'ABC') {
      const skip: SetSkipAction = {
        type: 'SETSKIP',
        key: entrySkipKey(entry),
        skipped: true,
      };
      state = builderReducer(state, skip);
    }
  }
  const result = builderReducer(state, publish);
  expect(result.publishErrors).toContain('Some letters are not clued');
  expect(result.toPublish).toBeNull();
});

test('unch warning counts intentionally unclued entries as unchecked', () => {
  const state = getState(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], {
    ABC: 'row 1',
    DEF: 'row 2',
    GHI: 'row 3',
    ADG: 'col 1',
    BEH: 'col 2',
    CFI: 'col 3',
  });
  expect(builderReducer(state, publish).publishWarnings).not.toContain(
    'UNCHES'
  );

  // Every cell still has a Down entry, but none of them will be clued.
  const skipDowns: SetSkipDirectionAction = {
    type: 'SETSKIPDIR',
    direction: Direction.Down,
    skipped: true,
  };
  expect(
    builderReducer(builderReducer(state, skipDowns), publish).publishWarnings
  ).toContain('UNCHES');
});

/*
A B █
█ C D
█ █ █

A and D are unches across/down, but the ↘ entries AC and BD check them.
*/
test('unch warning counts clued diagonal entries as checking', () => {
  const state = getState(['A', 'B', '.', '.', 'C', 'D', '.', '.', '.'], {
    AB: 'across 1',
    CD: 'across 2',
    BC: 'down',
    AC: 'diagonal 1',
    BD: 'diagonal 2',
  });
  expect(builderReducer(state, publish).publishWarnings).toContain('UNCHES');

  // Enabling diagonals marks them intentionally unclued, so A and D stay unches.
  const enable: SetDiagonalsAction = {
    type: 'SETDIAGONALS',
    diagonals: true,
  };
  let withDiagonals = builderReducer(state, enable);
  expect(builderReducer(withDiagonals, publish).publishWarnings).toContain(
    'UNCHES'
  );

  for (const entry of withDiagonals.grid.entries) {
    if (entry.direction === Direction.Diagonal) {
      const unskip: SetSkipAction = {
        type: 'SETSKIP',
        key: entrySkipKey(entry),
        skipped: false,
      };
      withDiagonals = builderReducer(withDiagonals, unskip);
    }
  }
  expect(builderReducer(withDiagonals, publish).publishWarnings).not.toContain(
    'UNCHES'
  );
});
