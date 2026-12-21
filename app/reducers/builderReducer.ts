import equal from 'fast-deep-equal';
import { cloneDeepWith } from 'lodash';
import { DBPuzzleT } from '../lib/dbtypes.js';
import { getDocId } from '../lib/firebaseWrapper.js';
import {
  cellIndex,
  gridWithEntrySet,
  posForIndex,
  uncluedCells,
} from '../lib/gridBase.js';
import { parseClueEnumeration } from '../lib/parse.js';
import {
  GridSelection,
  emptySelection,
  getSelectionCells,
} from '../lib/selection.js';
import { Timestamp } from '../lib/timestamp.js';
import {
  BLOCK,
  Direction,
  EMPTY,
  KeyK,
  Position,
  PrefillSquares,
  PuzzleInProgressT,
  Symmetry,
  entrySkipKey,
  isDiagonalDirection,
} from '../lib/types.js';
import {
  ToggleSetting,
  ViewableEntry,
  ViewableGrid,
  fromCells,
  gridEqual,
  gridWithBarToggled,
  gridWithBlockToggled,
  gridWithHiddenToggled,
  moveDown,
  moveLeft,
  moveRight,
  moveUp,
  nextCell,
} from '../lib/viewableGrid.js';
import {
  clearSelection,
  forEachCluedEntry,
  getWarningStats,
  hasSelection,
  validateGrid,
} from './builderUtils.js';
import { PuzzleAction, isKeypressAction } from './commonActions.js';
import {
  GridInterfaceState,
  closeRebus,
  gridInterfaceReducer,
} from './gridReducer.js';

export type BuilderEntry = ViewableEntry;
export type BuilderGrid = ViewableGrid<BuilderEntry>;

export interface BuilderState extends GridInterfaceState {
  id: string;
  type: 'builder';
  title: string | null;
  notes: string | null;
  guestConstructor: string | null;
  commentsDisabled?: boolean;
  blogPost: string | null;
  grid: BuilderGrid;
  gridIsComplete: boolean;
  repeats: Set<string>;
  hasNoShortWords: boolean;
  clues: Record<string, string[]>;
  symmetry: Symmetry;
  selection: GridSelection;
  publishErrors: string[];
  publishWarnings: string[];
  toPublish: DBPuzzleT | null;
  authorId: string;
  authorName: string;
  isPrivate: boolean;
  isPrivateUntil: Timestamp | null;
  isContestPuzzle: boolean;
  contestAnswers: string[] | null;
  contestHasPrize: boolean;
  contestRevealDelay: number | null;
  showDownloadLink: boolean;
  alternates: Record<number, string>[];
  userTags: string[];
  undoHistory: BuilderGrid[];
  undoIndex: number;
  cluesBackup: Record<string, string[]> | null;
  diagonals: boolean;
  /** Intentionally unclued entries (entrySkipKey keys). */
  skippedEntries: Set<string>;
}

function initialBuilderStateFromSaved(
  saved: PuzzleInProgressT | null,
  state: BuilderState
) {
  return initialBuilderState({
    id: saved?.id ?? null,
    width: saved?.width ?? state.grid.width,
    height: saved?.height ?? state.grid.height,
    grid: saved?.grid ?? state.grid.cells,
    vBars: saved?.vBars ?? [],
    hBars: saved?.hBars ?? [],
    cellStyles:
      saved?.cellStyles ??
      Object.fromEntries(
        Array.from(state.grid.cellStyles.entries()).map(([k, v]) => [
          k,
          Array.from(v),
        ])
      ),
    hidden: saved?.hidden ?? [],

    title: saved?.title || state.title,

    notes: saved?.notes || state.notes,
    clues: saved?.clues ?? {},
    authorId: state.authorId,
    authorName: state.authorName,
    editable: true,
    isPrivate: saved?.isPrivate ?? false,
    isPrivateUntil: saved?.isPrivateUntil ?? null,
    blogPost: saved?.blogPost ?? null,
    guestConstructor: saved?.guestConstructor ?? null,
    commentsDisabled: saved?.commentsDisabled,
    contestAnswers: saved?.contestAnswers ?? null,
    contestHasPrize: saved?.contestHasPrize ?? false,
    contestRevealDelay: saved?.contestRevealDelay ?? null,
    alternates: saved?.alternates ?? null,
    userTags: saved?.userTags ?? [],
    symmetry: saved?.symmetry,
    diagonals: saved?.diagonals,
    skippedEntries: saved?.skippedEntries,
  });
}

export function initialBuilderState({
  id,
  width,
  height,
  grid,
  vBars,
  hBars,
  hidden,
  cellStyles,
  title,
  notes,
  clues,
  authorId,
  authorName,
  editable,
  isPrivate,
  isPrivateUntil,
  blogPost,
  guestConstructor,
  commentsDisabled,
  contestAnswers,
  contestHasPrize,
  contestRevealDelay,
  alternates,
  userTags,
  symmetry,
  diagonals,
  skippedEntries,
}: {
  id: string | null;
  width: number;
  height: number;
  grid: string[];
  vBars: number[];
  hBars: number[];
  hidden: number[];
  cellStyles: Record<string, number[]>;
  blogPost: string | null;
  guestConstructor: string | null;
  commentsDisabled?: boolean;
  title: string | null;
  notes: string | null;
  clues: Record<string, string> | Record<string, string[]>;
  authorId: string;
  authorName: string;
  editable: boolean;
  isPrivate: boolean;
  isPrivateUntil: number | null;
  contestAnswers: string[] | null;
  contestHasPrize: boolean;
  contestRevealDelay: number | null;
  alternates: Record<number, string>[] | null;
  userTags: string[];
  symmetry?: Symmetry;
  diagonals?: boolean;
  skippedEntries?: string[];
}) {
  const styles = new Map<string, Set<number>>();
  Object.entries(cellStyles).forEach(([name, cells]) => {
    styles.set(name, new Set(cells));
  });
  const useDiagonals = diagonals === true;
  const initialGrid = fromCells({
    mapper: (e) => e,
    width: width,
    height: height,
    cells: grid,
    allowBlockEditing: true,
    cellStyles: styles,
    vBars: new Set(vBars),
    hBars: new Set(hBars),
    hidden: new Set(hidden),
    diagonals: useDiagonals,
  });
  return validateGrid({
    id: id || getDocId('c'),
    type: 'builder',
    title,
    notes,
    blogPost,
    guestConstructor,
    commentsDisabled,
    wasEntryClick: false,
    active: { col: 0, row: 0, dir: Direction.Across },
    grid: initialGrid,
    diagonals: useDiagonals,
    showExtraKeyLayout: false,
    isEnteringRebus: false,
    rebusValue: '',
    gridIsComplete: false,
    repeats: new Set<string>(),
    hasNoShortWords: false,
    isEditable() {
      return !this.alternates.length && editable;
    },
    symmetry:
      symmetry ?? (width * height < 49 ? Symmetry.None : Symmetry.Rotational),
    clues: Object.fromEntries(
      Object.entries(clues).map(([word, val]) =>
        typeof val === 'string' ? [word, [val]] : [word, val]
      )
    ),
    selection: emptySelection(),
    publishErrors: [],
    publishWarnings: [],
    toPublish: null,
    authorId,
    authorName,
    isPrivate,
    isPrivateUntil:
      isPrivateUntil !== null ? Timestamp.fromMillis(isPrivateUntil) : null,
    isContestPuzzle: contestAnswers ? contestAnswers.length > 0 : false,
    contestAnswers,
    contestHasPrize,
    contestRevealDelay,
    showDownloadLink: false,
    downsOnly: false,
    alternates: alternates ?? [],
    userTags,
    undoHistory: [fromCells(initialGrid)],
    undoIndex: 0,
    cluesBackup: null,
    skippedEntries: new Set(skippedEntries ?? []),
  });
}

export interface UndoAction extends PuzzleAction {
  type: 'UNDO';
}
function isUndoAction(action: PuzzleAction): action is UndoAction {
  return action.type === 'UNDO';
}

export interface RedoAction extends PuzzleAction {
  type: 'REDO';
}
function isRedoAction(action: PuzzleAction): action is RedoAction {
  return action.type === 'REDO';
}

export interface SymmetryAction extends PuzzleAction {
  type: 'CHANGESYMMETRY';
  symmetry: Symmetry;
}
function isSymmetryAction(action: PuzzleAction): action is SymmetryAction {
  return action.type === 'CHANGESYMMETRY';
}

export interface SetDiagonalsAction extends PuzzleAction {
  type: 'SETDIAGONALS';
  diagonals: boolean;
}
function isSetDiagonalsAction(
  action: PuzzleAction
): action is SetDiagonalsAction {
  return action.type === 'SETDIAGONALS';
}

export interface SetClueAction extends PuzzleAction {
  type: 'SETCLUE';
  word: string;
  clue: string;
  idx: number;
}
function isSetClueAction(action: PuzzleAction): action is SetClueAction {
  return action.type === 'SETCLUE';
}

export interface SetSkipAction extends PuzzleAction {
  type: 'SETSKIP';
  key: string;
  skipped: boolean;
}
function isSetSkipAction(action: PuzzleAction): action is SetSkipAction {
  return action.type === 'SETSKIP';
}

export interface SetSkipDirectionAction extends PuzzleAction {
  type: 'SETSKIPDIR';
  direction: Direction;
  skipped: boolean;
}
function isSetSkipDirectionAction(
  action: PuzzleAction
): action is SetSkipDirectionAction {
  return action.type === 'SETSKIPDIR';
}

export interface SetTitleAction extends PuzzleAction {
  type: 'SETTITLE';
  value: string;
}
function isSetTitleAction(action: PuzzleAction): action is SetTitleAction {
  return action.type === 'SETTITLE';
}

export interface SetPrivateAction extends PuzzleAction {
  type: 'SETPRIVATE';
  value: boolean | Timestamp;
}
function isSetPrivateAction(action: PuzzleAction): action is SetPrivateAction {
  return action.type === 'SETPRIVATE';
}

export interface SetBlogPostAction extends PuzzleAction {
  type: 'SETBLOGPOST';
  value: string | null;
}
function isSetBlogPostAction(
  action: PuzzleAction
): action is SetBlogPostAction {
  return action.type === 'SETBLOGPOST';
}

export interface SetNotesAction extends PuzzleAction {
  type: 'SETNOTES';
  value: string | null;
}
function isSetNotesAction(action: PuzzleAction): action is SetNotesAction {
  return action.type === 'SETNOTES';
}

export interface SetShowDownloadLink extends PuzzleAction {
  type: 'SETSHOWDOWNLOAD';
  value: boolean;
}
function isSetShowDownloadLink(
  action: PuzzleAction
): action is SetShowDownloadLink {
  return action.type === 'SETSHOWDOWNLOAD';
}

export interface SetGuestConstructorAction extends PuzzleAction {
  type: 'SETGC';
  value: string | null;
}
function isSetGuestConstructorAction(
  action: PuzzleAction
): action is SetGuestConstructorAction {
  return action.type === 'SETGC';
}

export interface SetCommentsDisabledAction extends PuzzleAction {
  type: 'SETCD';
  value: boolean;
}
function isSetCommentsDisabledAction(
  action: PuzzleAction
): action is SetCommentsDisabledAction {
  return action.type === 'SETCD';
}

export interface UpdateContestAction extends PuzzleAction {
  type: 'CONTEST';
  enabled?: boolean;
  addAnswer?: string;
  removeAnswer?: string;
  hasPrize?: boolean;
  revealDelay?: number | null;
}
function isUpdateContestAction(
  action: PuzzleAction
): action is UpdateContestAction {
  return action.type === 'CONTEST';
}

export interface SetTagsAction extends PuzzleAction {
  type: 'SETTAGS';
  tags: string[];
}
function isSetTagsAction(action: PuzzleAction): action is SetTagsAction {
  return action.type === 'SETTAGS';
}

export interface AddAlternateAction extends PuzzleAction {
  type: 'ADDALT';
  alternate: Record<number, string>;
}
function isAddAlternateAction(
  action: PuzzleAction
): action is AddAlternateAction {
  return action.type === 'ADDALT';
}

export interface DelAlternateAction extends PuzzleAction {
  type: 'DELALT';
  alternate: Record<number, string>;
}
function isDelAlternateAction(
  action: PuzzleAction
): action is DelAlternateAction {
  return action.type === 'DELALT';
}

export interface ClickedFillAction extends PuzzleAction {
  type: 'CLICKEDFILL';
  entryIndex: number;
  value: string;
}
function isClickedFillAction(
  action: PuzzleAction
): action is ClickedFillAction {
  return action.type === 'CLICKEDFILL';
}

export interface PublishAction extends PuzzleAction {
  type: 'PUBLISH';
  publishTimestamp: Timestamp;
}
function isPublishAction(action: PuzzleAction): action is PublishAction {
  return action.type === 'PUBLISH';
}

export interface CancelPublishAction extends PuzzleAction {
  type: 'CANCELPUBLISH';
}
function isCancelPublishAction(
  action: PuzzleAction
): action is CancelPublishAction {
  return action.type === 'CANCELPUBLISH';
}

export interface ImportPuzAction extends PuzzleAction {
  type: 'IMPORTPUZ';
  puz: PuzzleInProgressT;
}
function isImportPuzAction(action: PuzzleAction): action is ImportPuzAction {
  return action.type === 'IMPORTPUZ';
}

export interface NewPuzzleAction extends PuzzleAction {
  type: 'NEWPUZZLE';
  rows: number;
  cols: number;
  prefill?: PrefillSquares;
  commentsDisabled?: boolean;
}
function isNewPuzzleAction(action: PuzzleAction): action is NewPuzzleAction {
  return action.type === 'NEWPUZZLE';
}

export interface StartSelectionAction extends PuzzleAction {
  type: 'STARTSELECTION';
  position: Position;
}
function isStartSelectionAction(
  action: PuzzleAction
): action is StartSelectionAction {
  return action.type === 'STARTSELECTION';
}

export interface UpdateSelectionAction extends PuzzleAction {
  type: 'UPDATESELECTION';
  position: Position;
}
function isUpdateSelectionAction(
  action: PuzzleAction
): action is UpdateSelectionAction {
  return action.type === 'UPDATESELECTION';
}

export interface ClearFillAction extends PuzzleAction {
  type: 'CLEARFILL';
}
function isClearFillAction(action: PuzzleAction): action is ClearFillAction {
  return action.type === 'CLEARFILL';
}

export interface AddEnumerationsAction extends PuzzleAction {
  type: 'ADDENUMERATIONS';
}
function isAddEnumerationsAction(
  action: PuzzleAction
): action is AddEnumerationsAction {
  return action.type === 'ADDENUMERATIONS';
}

export interface RestoreCluesAction extends PuzzleAction {
  type: 'RESTORECLUES';
}
function isRestoreCluesAction(
  action: PuzzleAction
): action is RestoreCluesAction {
  return action.type === 'RESTORECLUES';
}

export interface ToggleHighlightAction extends PuzzleAction {
  type: 'TOGGLEHIGHLIGHT';
  highlight: string;
}
function isToggleHighlightAction(
  action: PuzzleAction
): action is ToggleHighlightAction {
  return action.type === 'TOGGLEHIGHLIGHT';
}

export interface UseHighlightAction extends PuzzleAction {
  type: 'USEHIGHLIGHT';
  highlight: string;
}
function isUseHighlightAction(
  action: PuzzleAction
): action is UseHighlightAction {
  return action.type === 'USEHIGHLIGHT';
}

export interface ClearHighlightAction extends PuzzleAction {
  type: 'CLEARHIGHLIGHT';
}
function isClearHighlightAction(
  action: PuzzleAction
): action is ClearHighlightAction {
  return action.type === 'CLEARHIGHLIGHT';
}

function normalizeAnswer(answer: string): string {
  return answer.trim();
}

function addAnswer(answers: string[], newAnswer: string): string[] {
  const updated = new Set(answers);
  updated.add(normalizeAnswer(newAnswer));
  return Array.from(updated.values());
}

function removeAnswer(answers: string[], toRemove: string): string[] {
  const updated = new Set(answers);
  updated.delete(normalizeAnswer(toRemove));
  return Array.from(updated.values());
}

/**
 * Whether diagonals are enabled is a puzzle setting rather than an edit, so
 * undo/redo keep the current value instead of the one in the history.
 */
function withDiagonals(grid: BuilderGrid, diagonals: boolean): BuilderGrid {
  return grid.diagonals === diagonals
    ? grid
    : fromCells({ ...grid, diagonals });
}

/**
 * Diagonal entries are opt-in, so mark any that a grid edit created as
 * intentionally blank. If the edit just moved the start of an entry that was
 * opted in then its replacement stays opted in.
 */
function skipNewDiagonals(prev: BuilderState, state: BuilderState) {
  if (
    !prev.diagonals ||
    !state.diagonals ||
    prev.grid.entries === state.grid.entries
  ) {
    return state;
  }
  const prevDiagonals = prev.grid.entries.filter((e) =>
    isDiagonalDirection(e.direction)
  );
  const diagonals = state.grid.entries.filter((e) =>
    isDiagonalDirection(e.direction)
  );
  const prevKeys = new Set(prevDiagonals.map(entrySkipKey));
  const added = diagonals.filter((e) => !prevKeys.has(entrySkipKey(e)));
  if (!added.length) {
    return state;
  }
  const keys = new Set(diagonals.map(entrySkipKey));
  const movedOptIns = new Set<string>();
  for (const e of prevDiagonals) {
    const key = entrySkipKey(e);
    if (keys.has(key) || prev.skippedEntries.has(key)) {
      continue;
    }
    for (const cell of e.cells) {
      movedOptIns.add(`${e.direction}:${cellIndex(prev.grid, cell)}`);
    }
  }
  const skippedEntries = new Set(state.skippedEntries);
  for (const e of added) {
    const wasOptedIn = e.cells.some((cell) =>
      movedOptIns.has(`${e.direction}:${cellIndex(state.grid, cell)}`)
    );
    if (wasOptedIn) {
      skippedEntries.delete(entrySkipKey(e));
    } else {
      skippedEntries.add(entrySkipKey(e));
    }
  }
  return validateGrid({ ...state, skippedEntries });
}

function pushToHistory(state: BuilderState): BuilderState {
  const prevGrid = state.undoHistory[state.undoIndex];
  if (gridEqual(prevGrid, state.grid)) {
    return state;
  }

  const MAX_HISTORY_LENGTH = 21;
  const start = state.undoIndex === MAX_HISTORY_LENGTH - 1 ? 1 : 0;
  const end = state.undoIndex + 1;
  const undoHistory = [
    ...state.undoHistory.slice(start, end),
    fromCells(state.grid),
  ];
  const undoIndex = undoHistory.length - 1;

  return { ...state, undoHistory, undoIndex };
}

export function getClueProps(
  sortedEntries: number[],
  entries: ViewableEntry[],
  clues: Record<string, string[]>,
  requireComplete: boolean,
  skippedEntries: Set<string> = new Set<string>()
) {
  const ac: string[] = [];
  const an: number[] = [];
  const dc: string[] = [];
  const dn: number[] = [];
  const dac: string[] = [];
  const dan: number[] = [];
  const dlc: string[] = [];
  const dln: number[] = [];

  forEachCluedEntry(sortedEntries, entries, clues, (e, clueString) => {
    if (skippedEntries.has(entrySkipKey(e))) {
      return;
    }
    if (requireComplete && !clueString.trim()) {
      return;
    }
    if (requireComplete && !e.completedWord) {
      throw new Error('Publish unfinished grid');
    }
    switch (e.direction) {
      case Direction.Across:
        ac.push(clueString);
        an.push(e.labelNumber);
        break;
      case Direction.Down:
        dc.push(clueString);
        dn.push(e.labelNumber);
        break;
      case Direction.Diagonal:
        dac.push(clueString);
        dan.push(e.labelNumber);
        break;
      case Direction.DiagonalDownLeft:
        dlc.push(clueString);
        dln.push(e.labelNumber);
        break;
    }
  });
  const props: {
    ac: string[];
    an: number[];
    dc: string[];
    dn: number[];
    dac?: string[];
    dan?: number[];
    dlc?: string[];
    dln?: number[];
  } = { ac, an, dc, dn };
  if (dac.length) {
    props.dac = dac;
    props.dan = dan;
  }
  if (dlc.length) {
    props.dlc = dlc;
    props.dln = dln;
  }
  return props;
}

function selectedCells(state: BuilderState) {
  return new Set(
    [state.active, ...getSelectionCells(state.selection)].map((p) =>
      cellIndex(state.grid, p)
    )
  );
}

function clonedCellStyles(state: BuilderState) {
  return {
    ...state,
    grid: { ...state.grid, cellStyles: cloneDeepWith(state.grid.cellStyles) },
  };
}

function clearHighlights(
  state: BuilderState,
  toClear: Set<number>,
  stylesToKeep: string[]
): BuilderState {
  for (const styleType of state.grid.cellStyles.keys()) {
    if (stylesToKeep.includes(styleType)) continue;
    const cells = state.grid.cellStyles.get(styleType);
    if (cells === undefined) continue;
    const newCells = cells.difference(toClear);
    if (newCells.size > 0) state.grid.cellStyles.set(styleType, newCells);
    else state.grid.cellStyles.delete(styleType);
  }
  return state;
}

function toggleHighlight(
  startState: BuilderState,
  highlight: string
): BuilderState {
  let state = clonedCellStyles(startState);
  const toToggle = selectedCells(state);

  const current = new Set(state.grid.cellStyles.get(highlight));
  let newCells: Set<number>;
  if (toToggle.difference(current).size === 0) {
    // All the selected cells are highlighted, this operation is an unhighlight
    newCells = current.difference(toToggle);
  } else {
    // At least one cell isn't highlighted yet, this operation is a highlight
    if (!['circle', 'shade'].includes(highlight))
      state = clearHighlights(state, toToggle, ['circle', 'shade', highlight]); // Clear any other colors
    newCells = current.union(toToggle);
  }
  if (newCells.size > 0) state.grid.cellStyles.set(highlight, newCells);
  else state.grid.cellStyles.delete(highlight);
  return state;
}

function addHighlight(
  startState: BuilderState,
  highlight: string
): BuilderState {
  let state = clonedCellStyles(startState);
  const toToggle = selectedCells(state);

  if (!['circle', 'shade'].includes(highlight))
    state = clearHighlights(state, toToggle, ['circle', 'shade', highlight]); // Clear any other colors
  const current = new Set(state.grid.cellStyles.get(highlight));
  const newCells = current.union(toToggle);

  if (newCells.size > 0) state.grid.cellStyles.set(highlight, newCells);
  else state.grid.cellStyles.delete(highlight);
  return state;
}

function _builderReducer(
  state: BuilderState,
  action: PuzzleAction
): BuilderState {
  if (isKeypressAction(action)) {
    const key = action.key;
    if (key.k === KeyK.ShiftArrowRight) {
      const { start, end } = hasSelection(state)
        ? state.selection
        : emptySelection(state.active);
      return {
        ...state,
        wasEntryClick: false,
        selection: {
          start,
          end: moveRight(state.grid, end),
        },
      };
    } else if (key.k === KeyK.ShiftArrowLeft) {
      const { start, end } = hasSelection(state)
        ? state.selection
        : emptySelection(state.active);
      return {
        ...state,
        wasEntryClick: false,
        selection: {
          start,
          end: moveLeft(state.grid, end),
        },
      };
    } else if (key.k === KeyK.ShiftArrowUp) {
      const { start, end } = hasSelection(state)
        ? state.selection
        : emptySelection(state.active);
      return {
        ...state,
        wasEntryClick: false,
        selection: {
          start,
          end: moveUp(state.grid, end),
        },
      };
    } else if (key.k === KeyK.ShiftArrowDown) {
      const { start, end } = hasSelection(state)
        ? state.selection
        : emptySelection(state.active);
      return {
        ...state,
        wasEntryClick: false,
        selection: {
          start,
          end: moveDown(state.grid, end),
        },
      };
    } else if (key.k === KeyK.Backtick) {
      return toggleHighlight(state, 'circle');
    } else if (key.k === KeyK.Tilde) {
      return toggleHighlight(state, 'shade');
    } else if (key.k === KeyK.Octothorp) {
      const cells = selectedCells(state);
      let grid = state.grid;
      const op =
        cells.difference(grid.hidden).size === 0
          ? ToggleSetting.Off
          : ToggleSetting.On;
      for (const ci of cells) {
        if (state.isEditable(ci)) {
          grid = gridWithHiddenToggled(
            grid,
            posForIndex(grid, ci),
            state.symmetry,
            op
          );
        }
      }
      return {
        ...validateGrid({ ...clearSelection(state), grid }),
        wasEntryClick: false,
      };
    } else if (key.k === KeyK.Dot || key.k === KeyK.Block) {
      const cells = selectedCells(state);
      let grid = state.grid;
      let op = ToggleSetting.Off;
      for (const ci of cells) {
        if (grid.cells[ci] !== BLOCK) {
          op = ToggleSetting.On;
          break;
        }
      }
      for (const ci of cells) {
        if (state.isEditable(ci)) {
          grid = gridWithBlockToggled(
            grid,
            posForIndex(grid, ci),
            state.symmetry,
            op
          );
        }
      }
      return {
        ...validateGrid({ ...clearSelection(state), grid }),
        wasEntryClick: false,
        active: nextCell(state.grid, state.active),
      };
    } else if (key.k === KeyK.Comma) {
      const ci = cellIndex(state.grid, state.active);
      if (state.isEditable(ci)) {
        const grid = gridWithBarToggled(
          state.grid,
          state.active,
          state.symmetry
        );
        state = clearSelection(state);
        return {
          ...validateGrid({ ...state, grid }),
          wasEntryClick: false,
        };
      }
      return state;
    }
    return state;
  }
  if (isStartSelectionAction(action)) {
    return {
      ...closeRebus(state),
      selection: emptySelection(action.position),
    };
  }
  if (isUpdateSelectionAction(action)) {
    return {
      ...closeRebus(state),
      wasEntryClick: false,
      active: { ...state.selection.start, dir: state.active.dir },
      selection: {
        ...state.selection,
        end: { ...action.position },
      },
    };
  }
  if (isSymmetryAction(action)) {
    if (
      (action.symmetry === Symmetry.DiagonalNESW ||
        action.symmetry === Symmetry.DiagonalNWSE) &&
      state.grid.width !== state.grid.height
    ) {
      // Don't allow diagonal symmetry for rectangles
      return state;
    }
    return { ...state, symmetry: action.symmetry };
  }
  if (isSetDiagonalsAction(action)) {
    const grid = fromCells({
      ...state.grid,
      diagonals: action.diagonals,
    });
    let skippedEntries = new Set(state.skippedEntries);
    if (action.diagonals) {
      // Default: all diagonal entries are intentionally blank until opted in.
      for (const entry of grid.entries) {
        if (isDiagonalDirection(entry.direction)) {
          skippedEntries.add(entrySkipKey(entry));
        }
      }
    } else {
      skippedEntries = new Set(
        [...skippedEntries].filter((key) => {
          const dir = Number(key.split(':')[0]);
          return !isDiagonalDirection(dir);
        })
      );
    }
    return validateGrid({
      ...state,
      diagonals: action.diagonals,
      skippedEntries,
      grid,
      active: {
        ...state.active,
        dir: Direction.Across,
      },
    });
  }
  if (isSetClueAction(action)) {
    const newVal = state.clues[action.word] ?? [];
    newVal[action.idx] = action.clue;
    return { ...state, clues: { ...state.clues, [action.word]: newVal } };
  }
  if (isSetSkipAction(action)) {
    const skippedEntries = new Set(state.skippedEntries);
    if (action.skipped) {
      skippedEntries.add(action.key);
    } else {
      skippedEntries.delete(action.key);
    }
    return validateGrid({ ...state, skippedEntries });
  }
  if (isSetSkipDirectionAction(action)) {
    const skippedEntries = new Set(state.skippedEntries);
    for (const entry of state.grid.entries) {
      if (entry.direction !== action.direction || !entry.completedWord) {
        continue;
      }
      const key = entrySkipKey(entry);
      if (action.skipped) {
        skippedEntries.add(key);
      } else {
        skippedEntries.delete(key);
      }
    }
    return validateGrid({ ...state, skippedEntries });
  }
  if (isSetTitleAction(action)) {
    return { ...state, title: action.value };
  }
  if (isSetPrivateAction(action)) {
    if (typeof action.value === 'boolean') {
      return { ...state, isPrivate: action.value, isPrivateUntil: null };
    }
    return { ...state, isPrivate: false, isPrivateUntil: action.value };
  }
  if (isSetBlogPostAction(action)) {
    return { ...state, blogPost: action.value };
  }
  if (isSetNotesAction(action)) {
    return { ...state, notes: action.value };
  }
  if (isSetShowDownloadLink(action)) {
    return { ...state, showDownloadLink: action.value };
  }
  if (isSetGuestConstructorAction(action)) {
    return { ...state, guestConstructor: action.value };
  }
  if (isSetCommentsDisabledAction(action)) {
    return { ...state, commentsDisabled: action.value };
  }
  if (isUpdateContestAction(action)) {
    return {
      ...state,
      ...(action.enabled !== undefined && { isContestPuzzle: action.enabled }),
      ...(action.addAnswer !== undefined && {
        contestAnswers: addAnswer(state.contestAnswers ?? [], action.addAnswer),
      }),
      ...(action.removeAnswer !== undefined && {
        contestAnswers: removeAnswer(
          state.contestAnswers ?? [],
          action.removeAnswer
        ),
      }),
      ...(action.hasPrize !== undefined && {
        contestHasPrize: action.hasPrize,
      }),
      ...(action.revealDelay !== undefined && {
        contestRevealDelay: action.revealDelay,
      }),
    };
  }
  if (isSetTagsAction(action)) {
    return {
      ...state,
      userTags: action.tags,
    };
  }
  if (isAddAlternateAction(action)) {
    state.alternates = state.alternates.filter(
      (a) => !equal(a, action.alternate)
    );
    state.alternates.push(action.alternate);
    return {
      ...state,
    };
  }
  if (isDelAlternateAction(action)) {
    return {
      ...state,
      alternates: state.alternates.filter((a) => !equal(a, action.alternate)),
    };
  }
  if (isAddEnumerationsAction(action)) {
    // Deep copy clues
    const clues = { ...state.clues };
    for (const answer in clues) {
      const answerClues = clues[answer];
      if (answerClues != null) {
        clues[answer] = answerClues.slice();
      }
    }
    // Modify only clues that have entries
    forEachCluedEntry(
      state.grid.sortedEntries,
      state.grid.entries,
      state.clues,
      (_entry, clue, answer, clueIndex) => {
        const answerClues = clues[answer];
        if (
          answerClues != null &&
          answerClues.length > clueIndex &&
          clue.trim().length > 0 &&
          parseClueEnumeration(clue) == null
        ) {
          answerClues[clueIndex] = `${clue} (${answer.length})`;
        }
      }
    );
    return { ...state, clues, cluesBackup: { ...state.clues } };
  }
  if (isToggleHighlightAction(action)) {
    return toggleHighlight(state, action.highlight);
  }
  if (isUseHighlightAction(action)) {
    return addHighlight(state, action.highlight);
  }
  if (isClearHighlightAction(action)) {
    const newState = clonedCellStyles(state);
    const toClear = selectedCells(newState);
    return clearHighlights(newState, toClear, []);
  }
  if (isRestoreCluesAction(action)) {
    if (state.cluesBackup == null) {
      return state;
    }
    return { ...state, clues: { ...state.cluesBackup }, cluesBackup: null };
  }
  if (isClickedFillAction(action)) {
    const grid = gridWithEntrySet(state.grid, action.entryIndex, action.value);
    return validateGrid({ ...state, grid });
  }
  if (action.type === 'CLEARPUBLISHERRORS') {
    return { ...state, publishErrors: [], publishWarnings: [] };
  }
  if (isNewPuzzleAction(action)) {
    const initialFill = Array<string>(action.cols * action.rows).fill(EMPTY);
    if (action.prefill !== undefined) {
      for (let i = 0; i < action.rows; i++) {
        const iOdd = i % 2 === 0;
        for (let j = 0; j < action.cols; j++) {
          const jOdd = j % 2 === 0;
          const square = i * action.cols + j;
          if (!iOdd && !jOdd && action.prefill === PrefillSquares.OddOdd) {
            initialFill[square] = '.';
          } else if (
            !iOdd &&
            jOdd &&
            action.prefill === PrefillSquares.OddEven
          ) {
            initialFill[square] = '.';
          } else if (
            iOdd &&
            !jOdd &&
            action.prefill === PrefillSquares.EvenOdd
          ) {
            initialFill[square] = '.';
          } else if (
            iOdd &&
            jOdd &&
            action.prefill === PrefillSquares.EvenEven
          ) {
            initialFill[square] = '.';
          }
        }
      }
    }
    return initialBuilderState({
      id: null,
      width: action.cols,
      height: action.rows,
      grid: initialFill,
      vBars: [],
      hBars: [],
      hidden: [],
      title: null,
      notes: null,
      blogPost: null,
      guestConstructor: null,
      commentsDisabled: action.commentsDisabled,
      cellStyles: {},
      clues: {},
      authorId: state.authorId,
      authorName: state.authorName,
      editable: true,
      isPrivate: false,
      isPrivateUntil: null,
      contestAnswers: null,
      contestHasPrize: false,
      contestRevealDelay: null,
      alternates: null,
      userTags: [],
    });
  }
  if (isImportPuzAction(action)) {
    return initialBuilderStateFromSaved(action.puz, state);
  }
  if (isPublishAction(action)) {
    const errors = [];
    const warnings = [];
    if (!state.gridIsComplete) {
      errors.push('All squares in the grid must be filled in');
    }
    if (!state.title) {
      errors.push('Puzzle must have a title set');
    }
    if (state.isContestPuzzle) {
      if (!state.contestAnswers?.length) {
        errors.push('Contest puzzles must specify at least one answer');
      }
      if (!state.notes) {
        errors.push(
          'Contest puzzles must include a note to prompt the contest'
        );
      }
    }
    const missingClues: string[] = [];
    forEachCluedEntry(
      state.grid.sortedEntries,
      state.grid.entries,
      state.clues,
      (entry, clueString) => {
        if (!entry.completedWord) {
          return;
        }
        if (state.skippedEntries.has(entrySkipKey(entry))) {
          return;
        }
        if (!clueString.trim()) {
          missingClues.push(entry.completedWord);
        }
      }
    );
    if (missingClues.length) {
      errors.push(
        'Some words are missing clues: ' +
          Array.from(new Set(missingClues)).sort().join(', ')
      );
    }

    // Block publish when some filled cells aren't covered by any published clue.
    if (state.gridIsComplete) {
      const cluedEntryIndexes = new Set<number>();
      forEachCluedEntry(
        state.grid.sortedEntries,
        state.grid.entries,
        state.clues,
        (entry, clueString) => {
          if (
            !state.skippedEntries.has(entrySkipKey(entry)) &&
            clueString.trim()
          ) {
            cluedEntryIndexes.add(entry.index);
          }
        }
      );
      if (uncluedCells(state.grid, (i) => cluedEntryIndexes.has(i)).length) {
        errors.push('Some letters are not clued');
      }
    }

    if (state.repeats.size > 0) {
      warnings.push(
        'Some words are repeated (' +
          Array.from(state.repeats).sort().join(', ') +
          ')'
      );
    }
    const stats = getWarningStats(state);
    if (stats.shortWords.size > 0) {
      warnings.push(
        'Some words are only two letters long (' +
          Array.from(stats.shortWords).sort().join(', ') +
          ')'
      );
    }
    if (stats.hasUnches) {
      warnings.push('UNCHES'); // A bit of a hack but PublishWarningsList handles rendering this one
    }
    if (stats.hasIsolatedCells) {
      warnings.push('Some cells are isolated and cannot be clued');
    }
    if (stats.unmatchedRefs.size > 0) {
      warnings.push(
        `Some clues reference entries that don't exist: (${Array.from(
          stats.unmatchedRefs
        )
          .sort()
          .join(', ')})`
      );
    }
    if (stats.missingEnums && stats.missingEnums.size > 0) {
      warnings.push(
        `Some clues are missing enumerations: (${Array.from(stats.missingEnums)
          .sort()
          .join(', ')})`
      );
    }
    if (stats.wrongEnums && stats.wrongEnums.size > 0) {
      warnings.push(
        `Some clues have enumerations that don't match the answer length: (${Array.from(
          stats.wrongEnums
        )
          .sort()
          .join(', ')})`
      );
    }

    if (errors.length) {
      return { ...state, publishErrors: errors, publishWarnings: warnings };
    }

    const puzzle: DBPuzzleT = {
      t: state.title || 'Anonymous',
      a: state.authorId,
      n: state.authorName,
      m: false,
      p: action.publishTimestamp,
      c: null,
      h: state.grid.height,
      w: state.grid.width,
      g: state.grid.cells,
      ...(state.userTags.length > 0 && { tg_u: state.userTags }),
      ...(state.grid.vBars.size && { vb: Array.from(state.grid.vBars) }),
      ...(state.grid.hBars.size && { hb: Array.from(state.grid.hBars) }),
      ...(state.grid.hidden.size && { hdn: Array.from(state.grid.hidden) }),
      ...(state.diagonals && { dg: true }),
      ...getClueProps(
        state.grid.sortedEntries,
        state.grid.entries,
        state.clues,
        true,
        state.skippedEntries
      ),
      ...(state.alternates.length && { alts: state.alternates }),
      ...(state.notes && { cn: state.notes }),
      ...(state.blogPost && { bp: state.blogPost }),
      ...(state.guestConstructor && { gc: state.guestConstructor }),
      ...(state.commentsDisabled && { no_cs: true }),
      ...(state.isPrivate
        ? { pv: true }
        : {
            pvu:
              state.isPrivateUntil &&
              state.isPrivateUntil > action.publishTimestamp
                ? state.isPrivateUntil
                : action.publishTimestamp,
          }),
      ...(state.isContestPuzzle &&
        state.contestAnswers?.length && {
          ct_ans: state.contestAnswers,
          ct_prz: state.contestHasPrize || false,
          ...(state.contestRevealDelay && {
            ct_rv_dl: state.contestRevealDelay,
          }),
        }),
    };
    if (state.grid.cellStyles.size) {
      puzzle.sty = Object.fromEntries(
        Array.from(state.grid.cellStyles.entries()).map(([k, v]) => [
          k,
          Array.from(v),
        ])
      );
    }
    return { ...state, toPublish: puzzle, publishWarnings: warnings };
  }
  if (isCancelPublishAction(action)) {
    return { ...state, toPublish: null };
  }
  if (isUndoAction(action)) {
    const undoIndex = Math.max(state.undoIndex - 1, 0);
    const grid = state.undoHistory[undoIndex];
    return grid == null
      ? state
      : validateGrid({
          ...state,
          grid: withDiagonals(grid, state.diagonals),
          undoIndex,
        });
  }
  if (isRedoAction(action)) {
    const undoIndex = Math.min(
      state.undoIndex + 1,
      state.undoHistory.length - 1
    );
    const grid = state.undoHistory[undoIndex];
    return grid == null
      ? state
      : validateGrid({
          ...state,
          grid: withDiagonals(grid, state.diagonals),
          undoIndex,
        });
  }

  if (isClearFillAction(action)) {
    const newCells = state.grid.cells.map((cell) =>
      cell === BLOCK ? BLOCK : EMPTY
    );
    const grid = fromCells({
      ...state.grid,
      cells: newCells,
    });
    return validateGrid({ ...state, grid });
  }

  return state;
}

export function builderReducer(
  state: BuilderState,
  action: PuzzleAction
): BuilderState {
  const prev = state;
  state = gridInterfaceReducer(state, action);
  state = _builderReducer(state, action);
  // These replace the whole puzzle, along with its own skipped entries
  if (!isNewPuzzleAction(action) && !isImportPuzAction(action)) {
    state = skipNewDiagonals(prev, state);
  }
  state = pushToHistory(state);
  return state;
}
