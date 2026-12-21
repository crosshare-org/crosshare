import useEventListener from '@use-it/event-listener';
import type { User } from 'firebase/auth';
import {
  Dispatch,
  MouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { List, type RowComponentProps, useListRef } from 'react-window';
import * as WordDB from '../lib/WordDB.js';
import {
  addAutofillFieldsToEntry,
  numMatchesForEntry,
} from '../lib/autofillGrid.js';
import * as BA from '../lib/bitArray.js';
import { ExportProps, exportFile, exportIpuz } from '../lib/converter.js';
import { isTextInput } from '../lib/domUtils.js';
import { entryAndCrossAtPosition, getCrosses, valAt } from '../lib/gridBase.js';
import { usePersistedBoolean } from '../lib/hooks.js';
import { IpuzContest } from '../lib/ipuz.js';
import { fromLocalStorage } from '../lib/storage.js';
import { PRIMARY } from '../lib/style.js';
import {
  AutofillMessage,
  CancelAutofillMessage,
  Direction,
  KeyK,
  LoadDBMessage,
  ONE_WEEK,
  PartialBy,
  Position,
  PuzzleInProgressStrictT,
  PuzzleInProgressT,
  PuzzleInProgressV,
  WorkerMessage,
  fromKeyString,
  fromKeyboardEvent,
  isAutofillCompleteMessage,
  isAutofillResultMessage,
} from '../lib/types.js';
import { STORAGE_KEY, eqSet } from '../lib/utils.js';
import { ViewableEntry } from '../lib/viewableGrid.js';
import { getAutofillWorker } from '../lib/workerLoader.js';
import {
  BuilderGrid,
  BuilderState,
  ClickedFillAction,
  SetShowDownloadLink,
  UseHighlightAction,
  builderReducer,
  getClueProps,
  initialBuilderState,
} from '../reducers/builderReducer.js';
import { KeypressAction, PuzzleAction } from '../reducers/commonActions.js';
import { ClickedEntryAction, PasteAction } from '../reducers/gridReducer.js';
import { AuthProps } from './AuthHelpers.js';
import styles from './Builder.module.scss';
import { Button, ButtonReset } from './Buttons.js';
import { ClueMode } from './ClueMode.js';
import { ColorPicker } from './ColorPicker.js';
import { FullscreenCSS } from './FullscreenCSS.js';
import { GridView } from './Grid.js';
import { Keyboard } from './Keyboard.js';
import { NewPuzzleForm } from './NewPuzzleForm.js';
import { Overlay } from './Overlay.js';
import { SquareAndCols } from './Page.js';
import { PublishErrorsOverlay } from './PublishErrorsOverlay.js';
import { PublishOverlay } from './PublishOverlay.js';
import { Snackbar, useSnackbar } from './Snackbar.js';
import { DefaultTopBar, TopBar } from './TopBar.js';
import { MemoizedTopBarChildren } from './TopBarChildren.js';

export type BuilderProps = PartialBy<
  PuzzleInProgressStrictT,
  | 'clues'
  | 'title'
  | 'notes'
  | 'blogPost'
  | 'contestAnswers'
  | 'contestHasPrize'
  | 'contestRevealDelay'
  | 'alternates'
  | 'guestConstructor'
  | 'commentsDisabled'
  | 'isPrivate'
  | 'isPrivateUntil'
  | 'cellStyles'
  | 'vBars'
  | 'hBars'
  | 'hidden'
  | 'userTags'
>;

interface PotentialFillItemProps {
  entryIndex: number;
  value: [string, number];
  dispatch: Dispatch<ClickedFillAction>;
}
const PotentialFillItem = (props: PotentialFillItemProps) => {
  function click(e: MouseEvent) {
    e.preventDefault();
    props.dispatch({
      type: 'CLICKEDFILL',
      entryIndex: props.entryIndex,
      value: props.value[0],
    });
  }
  return (
    <ButtonReset
      className={styles.fillItem}
      onClick={click}
      text={props.value[0]}
    />
  );
};

function PotentialFillRow({
  index,
  style,
  values,
  ...props
}: RowComponentProps<{
  entryIndex: number;
  dispatch: Dispatch<ClickedFillAction>;
  values: [string, number][];
}>) {
  const value = values[index];
  if (value === undefined) {
    return null;
  }
  return (
    <div style={style}>
      <PotentialFillItem
        key={index}
        entryIndex={props.entryIndex}
        dispatch={props.dispatch}
        value={value}
      />
    </div>
  );
}

interface PotentialFillListProps {
  header: string;
  entryLength: number;
  entryIndex: number;
  selected: boolean;
  values: [string, number][];
  dispatch: Dispatch<ClickedFillAction>;
}
const PotentialFillList = (props: PotentialFillListProps) => {
  const listRef = useListRef(null);
  const listParent = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.values.length === 0) return;
    const list = listRef.current;
    list?.scrollToRow({
      align: 'start',
      behavior: 'instant',
      index: 0,
    });
  }, [listRef, props.values.length]);
  return (
    <div className={styles.fillListWrapper} data-selected={props.selected}>
      <div className={styles.fillListHeader}>
        {props.header}{' '}
        <span className={styles.entryLength}>({props.entryLength})</span>
      </div>
      <div ref={listParent} className={styles.listParent}>
        <List
          rowComponent={PotentialFillRow}
          rowProps={{
            entryIndex: props.entryIndex,
            dispatch: props.dispatch,
            values: props.values,
          }}
          listRef={listRef}
          rowCount={props.values.length}
          rowHeight={35}
        />
      </div>
    </div>
  );
};

const initializeState = (props: BuilderProps & AuthProps): BuilderState => {
  const saved = fromLocalStorage(STORAGE_KEY, PuzzleInProgressV);

  return initialBuilderState({
    id: saved?.id ?? null,
    width: saved?.width ?? props.width,
    height: saved?.height ?? props.height,
    grid: saved?.grid ?? props.grid,
    vBars: saved?.vBars ?? props.vBars ?? [],
    hBars: saved?.hBars ?? props.hBars ?? [],
    hidden: saved?.hidden ?? props.hidden ?? [],
    cellStyles: saved?.cellStyles ?? props.cellStyles ?? {},
    title: saved?.title ?? props.title ?? null,
    notes: saved?.notes ?? props.notes ?? null,
    clues: saved?.clues ?? props.clues ?? {},
    authorId: props.user.uid,
    authorName: props.user.displayName || 'Anonymous',
    editable: true,
    isPrivate: saved?.isPrivate ?? false,
    isPrivateUntil: saved?.isPrivateUntil ?? null,
    blogPost: saved?.blogPost ?? null,
    guestConstructor: saved?.guestConstructor ?? null,
    commentsDisabled:
      saved?.commentsDisabled !== undefined
        ? saved.commentsDisabled
        : props.prefs?.disableCommentsByDefault,
    contestAnswers: saved?.contestAnswers ?? null,
    contestHasPrize: saved?.contestHasPrize ?? false,
    contestRevealDelay: saved?.contestRevealDelay ?? ONE_WEEK,
    alternates: saved?.alternates ?? null,
    userTags: saved?.userTags ?? [],
    symmetry: saved?.symmetry,
    diagonals: saved?.diagonals,
    skippedEntries: saved?.skippedEntries,
  });
};

export const Builder = (
  props: BuilderProps & AuthProps & { isUpload?: boolean }
): React.JSX.Element => {
  const [firstLaunch, setFirstLaunch] = useState(false);

  useEffect(() => {
    if (!props.isUpload && localStorage.getItem(STORAGE_KEY) === null) {
      setFirstLaunch(true);
    }
  }, [props.isUpload]);

  const [state, dispatch] = useReducer(builderReducer, props, initializeState);

  const [autofilledGrid, setAutofilledGrid] = useState<string[]>([]);
  const [autofillInProgress, setAutofillInProgress] = useState(false);

  const getMostConstrainedEntry: () => number | null = useCallback(() => {
    if (!WordDB.wordDB) {
      throw new Error('missing db!');
    }
    const openEntries = state.grid.entries
      .filter((e) => e.completedWord === null)
      .map((e): [ViewableEntry, number] => [
        e,
        numMatchesForEntry(
          addAutofillFieldsToEntry({
            ...e,
            pattern: e.cells.map((p) => valAt(state.grid, p)).join(''),
          })
        ),
      ])
      .sort(([_a, aMatches], [_b, bMatches]) => aMatches - bMatches);
    if (openEntries.length) {
      return openEntries[0]?.[0]?.index ?? null;
    }
    return null;
  }, [state.grid]);

  const [autofillEnabled, setAutofillEnabled] = useState(true);

  // We need a ref to the current grid so we can verify it in worker.onmessage
  const currentCells = useRef(state.grid.cells);
  const currentVBars = useRef(state.grid.vBars);
  const currentHBars = useRef(state.grid.hBars);
  const priorSolves = useRef<[string[], Set<number>, Set<number>][]>([]);
  const priorWidth = useRef(state.grid.width);
  const priorHeight = useRef(state.grid.height);

  const worker = useRef<Worker | null>(null);

  useEffect(() => {
    if (!worker.current) {
      console.log('initializing autofill worker');

      if (!WordDB.wordDB) {
        throw new Error('missing db!');
      }

      worker.current = getAutofillWorker();
      worker.current.onmessage = (e) => {
        const data = e.data as WorkerMessage;
        if (isAutofillResultMessage(data)) {
          priorSolves.current.unshift([
            data.result,
            data.input[1],
            data.input[2],
          ]);
          if (
            currentCells.current.length === data.input[0].length &&
            currentCells.current.every((c, i) => c === data.input[0][i]) &&
            eqSet(currentVBars.current, data.input[1]) &&
            eqSet(currentHBars.current, data.input[2])
          ) {
            setAutofilledGrid(Array.from(data.result));
          }
        } else if (isAutofillCompleteMessage(data)) {
          setAutofillInProgress(false);
        } else {
          console.error('unhandled msg in builder: ', e.data);
        }
      };
      const loaddb: LoadDBMessage = { type: 'loaddb', db: WordDB.wordDB };
      worker.current.postMessage(loaddb);
    }

    worker.current.onerror = (error) => {
      console.error('Autofill error:', error);
    };

    return () => {
      console.log('tearing down autofill worker');
      worker.current?.terminate();
      worker.current = null;
    };
  }, []);

  const runAutofill = useCallback(() => {
    if (!worker.current) {
      throw new Error('no autofill worker!');
    }

    if (!autofillEnabled) {
      const msg: CancelAutofillMessage = { type: 'cancel' };
      setAutofillInProgress(false);
      worker.current.postMessage(msg);
      return;
    }
    currentCells.current = state.grid.cells;
    currentVBars.current = state.grid.vBars;
    currentHBars.current = state.grid.hBars;
    if (
      priorWidth.current !== state.grid.width ||
      priorHeight.current !== state.grid.height
    ) {
      priorWidth.current = state.grid.width;
      priorHeight.current = state.grid.height;
      priorSolves.current = [];
    }
    for (const [priorSolve, vBars, hBars] of priorSolves.current) {
      let match = true;
      for (const [i, cell] of state.grid.cells.entries()) {
        if (priorSolve[i] === '.' && cell !== '.') {
          match = false;
          break;
        }
        if (cell.trim() && priorSolve[i] !== cell) {
          match = false;
          break;
        }
      }
      if (!eqSet(vBars, state.grid.vBars)) {
        match = false;
      }
      if (!eqSet(hBars, state.grid.hBars)) {
        match = false;
      }
      if (match) {
        const msg: CancelAutofillMessage = { type: 'cancel' };
        setAutofillInProgress(false);
        worker.current.postMessage(msg);
        setAutofilledGrid(priorSolve);
        return;
      }
    }
    setAutofilledGrid([]);
    const autofill: AutofillMessage = {
      type: 'autofill',
      grid: state.grid.cells,
      width: state.grid.width,
      height: state.grid.height,
      vBars: state.grid.vBars,
      hBars: state.grid.hBars,
    };
    setAutofillInProgress(true);
    worker.current.postMessage(autofill);
  }, [state.grid, autofillEnabled, setAutofilledGrid, setAutofillInProgress]);
  useEffect(() => {
    runAutofill();
  }, [runAutofill]);

  useEffect(() => {
    const inProgress: PuzzleInProgressT = {
      id: state.id,
      width: state.grid.width,
      height: state.grid.height,
      grid: state.grid.cells,
      vBars: Array.from(state.grid.vBars),
      hBars: Array.from(state.grid.hBars),
      hidden: Array.from(state.grid.hidden),
      cellStyles: Object.fromEntries(
        Array.from(state.grid.cellStyles.entries()).map(([k, v]) => [
          k,
          Array.from(v),
        ])
      ),
      clues: state.clues,
      title: state.title,
      notes: state.notes,
      blogPost: state.blogPost,
      guestConstructor: state.guestConstructor,
      commentsDisabled: state.commentsDisabled,
      isPrivate: state.isPrivate,
      isPrivateUntil: state.isPrivateUntil?.toMillis(),
      alternates: state.alternates,
      userTags: state.userTags,
      symmetry: state.symmetry,
      diagonals: state.diagonals,
      skippedEntries: Array.from(state.skippedEntries),
      contestAnswers: state.isContestPuzzle
        ? (state.contestAnswers ?? undefined)
        : undefined,
      contestHasPrize: state.isContestPuzzle
        ? state.contestHasPrize
        : undefined,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(inProgress));
  }, [
    state.id,
    state.clues,
    state.grid.cells,
    state.grid.width,
    state.grid.height,
    state.grid.cellStyles,
    state.grid.hidden,
    state.title,
    state.notes,
    state.blogPost,
    state.guestConstructor,
    state.commentsDisabled,
    state.isPrivate,
    state.isPrivateUntil,
    state.alternates,
    state.grid.vBars,
    state.grid.hBars,
    state.userTags,
    state.symmetry,
    state.diagonals,
    state.skippedEntries,
    state.isContestPuzzle,
    state.contestAnswers,
    state.contestHasPrize,
  ]);

  const reRunAutofill = useCallback(() => {
    priorSolves.current = [];
    runAutofill();
  }, [runAutofill]);

  const [clueMode, setClueMode] = useState(false);

  if (firstLaunch) {
    return (
      <>
        <DefaultTopBar />
        <div className={styles.newPuzzleWrapper}>
          <NewPuzzleForm
            dispatch={dispatch}
            onCreate={() => {
              setFirstLaunch(false);
            }}
            hideWarning
          />
        </div>
      </>
    );
  }
  if (clueMode) {
    return (
      <ClueMode
        user={props.user}
        state={state}
        puzzleId={state.id}
        authorId={state.authorId}
        dispatch={dispatch}
        blogPost={state.blogPost}
        guestConstructor={state.guestConstructor}
        title={state.title}
        notes={state.notes}
        clues={state.clues}
        completedEntries={state.grid.entries.filter((e) => e.completedWord)}
        exitClueMode={() => {
          setClueMode(false);
        }}
      />
    );
  }
  return (
    <GridMode
      getMostConstrainedEntry={getMostConstrainedEntry}
      reRunAutofill={reRunAutofill}
      user={props.user}
      isAdmin={props.isAdmin}
      autofillEnabled={autofillEnabled}
      setAutofillEnabled={setAutofillEnabled}
      autofilledGrid={autofilledGrid}
      autofillInProgress={autofillInProgress}
      state={state}
      dispatch={dispatch}
      setClueMode={setClueMode}
    />
  );
};

/* Returns the index within a word string of the start of the `active` cell,
 * if that word were used as fill for `entry`. */
const activeIndex = (
  grid: BuilderGrid,
  active: Position,
  entry: ViewableEntry
): number => {
  let j = -1;
  for (const cell of entry.cells) {
    j += 1;
    if (active.row === cell.row && active.col === cell.col) {
      return j;
    }
    // add extra for rebus:
    j = j + valAt(grid, cell).length - 1;
  }
  console.error('active not in entry', active, entry);
  throw new Error('active not in entry');
};

const lettersAtIndex = (fill: [string, number][], index: number): string => {
  let seen = '';
  for (const [word] of fill) {
    const char = word[index];
    if (char === undefined) {
      continue;
    }
    if (!seen.includes(char)) {
      seen += char;
    }
  }
  return seen;
};

const potentialFill = (
  entry: ViewableEntry,
  grid: BuilderGrid
): [string, number][] => {
  let pattern = '';
  const crosses = getCrosses(grid, entry);
  for (const [index, cell] of entry.cells.entries()) {
    const val = valAt(grid, cell);
    const cross = crosses[index];
    if (cross === undefined) {
      throw new Error('bad cross');
    }
    // If complete, remove any cells whose crosses aren't complete and show that
    if (
      entry.completedWord &&
      val.length === 1 &&
      cross.entryIndex !== null &&
      !grid.entries[cross.entryIndex]?.completedWord
    ) {
      pattern += ' ';
    } else {
      pattern += val;
    }
  }
  const successLetters = new Array<string>(entry.cells.length).fill('');
  const failLetters = new Array<string>(entry.cells.length).fill('');
  const matches = WordDB.matchingWords(
    pattern.length,
    WordDB.matchingBitmap(pattern)
  );
  return matches.filter(([word]) => {
    let j = -1;
    for (const [i, cellPos] of entry.cells.entries()) {
      j += 1;
      const cell = valAt(grid, cellPos);
      if (cell.length > 1) {
        // Handle rebuses
        j += cell.length - 1;
        continue;
      }
      if (!entry.completedWord && cell !== ' ') {
        continue;
      }
      const letter = word[j];
      if (letter === undefined) {
        throw new Error('out of bounds on ' + word);
      }
      if (successLetters[i]?.includes(letter)) {
        continue;
      }
      if (failLetters[i]?.includes(letter)) {
        return false;
      }
      const crossObj = crosses[i];
      if (crossObj === undefined) {
        throw new Error('bad crosses');
      }
      const crossIndex = crossObj.entryIndex;
      if (crossIndex === null) {
        successLetters[i] += letter;
        continue;
      }
      const cross = grid.entries[crossIndex];
      if (cross === undefined) {
        throw new Error('bad cross index');
      }
      if (cross.completedWord) {
        successLetters[i] += letter;
        continue;
      }

      let crossPattern = '';
      for (const crossCell of cross.cells) {
        if (crossCell.row === cellPos.row && crossCell.col === cellPos.col) {
          crossPattern += letter;
        } else {
          crossPattern += valAt(grid, crossCell);
        }
      }
      const newBitmap = WordDB.matchingBitmap(crossPattern);
      if (!newBitmap || BA.isZero(newBitmap)) {
        failLetters[i] += letter;
        return false;
      } else {
        successLetters[i] += letter;
      }
    }
    return true;
  });
};

const FileDownloadLink = (
  props: ExportProps & { format: 'puz' | 'ipuz'; contest?: IpuzContest }
) => {
  const [dataURI, setDataURI] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const data =
      props.format === 'ipuz'
        ? exportIpuz(props, props.contest)
        : exportFile(props);
    const reader = new FileReader();
    reader.addEventListener(
      'load',
      function () {
        if (typeof reader.result === 'string') {
          setDataURI(reader.result);
        } else {
          setError('Bad result, please try again');
        }
      },
      false
    );
    reader.readAsDataURL(new Blob([data as BlobPart]));
  }, [props]);
  if (error) {
    return <>{error}</>;
  }
  if (!dataURI) {
    return <>Generating file...</>;
  }
  return (
    <a href={dataURI} download={props.t + '.' + props.format}>
      Download .{props.format}
    </a>
  );
};

const PuzDownloadOverlay = (props: {
  state: BuilderState;
  cancel: () => void;
}) => {
  const exportProps: ExportProps = {
    w: props.state.grid.width,
    h: props.state.grid.height,
    g: props.state.grid.cells,
    n: props.state.authorName,
    t: props.state.title || 'Crosshare puzzle',
    sty: Object.fromEntries(
      Array.from(props.state.grid.cellStyles.entries()).map(([k, v]) => [
        k,
        Array.from(v),
      ])
    ),
    hdn: Array.from(props.state.grid.hidden),
    cn: props.state.notes ?? undefined,
    gc: props.state.guestConstructor ?? undefined,
    vb: Array.from(props.state.grid.vBars),
    hb: Array.from(props.state.grid.hBars),
    ...(props.state.diagonals && { dg: true }),
    ...(props.state.alternates.length && { alts: props.state.alternates }),
    ...getClueProps(
      props.state.grid.sortedEntries,
      props.state.grid.entries,
      props.state.clues,
      false,
      props.state.skippedEntries
    ),
  };
  const hasBars = props.state.grid.vBars.size || props.state.grid.hBars.size;
  const hasDiagonals = props.state.diagonals;
  // the constructor's own download keeps the meta's answers, so a puzzle in
  // progress can be exported and imported again without losing them
  const answers = props.state.contestAnswers ?? [];
  const contest = answers.length ? { answers } : undefined;
  return (
    <Overlay closeCallback={props.cancel}>
      <h2>Export puzzle</h2>
      <p>
        <FileDownloadLink {...exportProps} format="ipuz" contest={contest} />
      </p>
      {contest ? (
        <p>The .ipuz download includes this puzzle&apos;s meta answers.</p>
      ) : null}
      {hasBars ? (
        <p>
          Barred grids cannot be exported as .puz (.puz does not support bars).
        </p>
      ) : hasDiagonals ? (
        <p>
          Puzzles with diagonal clues cannot be exported as .puz (.puz does not
          support diagonals).
        </p>
      ) : (
        <p>
          <FileDownloadLink {...exportProps} format="puz" />
        </p>
      )}
    </Overlay>
  );
};

interface GridModeProps {
  user: User;
  isAdmin: boolean;
  reRunAutofill: () => void;
  autofillEnabled: boolean;
  setAutofillEnabled: (val: boolean) => void;
  autofilledGrid: string[];
  autofillInProgress: boolean;
  state: BuilderState;
  dispatch: Dispatch<PuzzleAction>;
  setClueMode: (val: boolean) => void;
  getMostConstrainedEntry: () => number | null;
}
const GridMode = ({
  getMostConstrainedEntry,
  reRunAutofill,
  state,
  dispatch,
  setClueMode,
  ...props
}: GridModeProps) => {
  const [muted, setMuted] = usePersistedBoolean('muted', true);
  const [toggleKeyboard, setToggleKeyboard] = usePersistedBoolean(
    'keyboard',
    false
  );
  const [pickingHighlightColor, setPickingHighlightColor] = useState(false);
  const [highlightColor, setHighlightColor] = useState(PRIMARY);
  const { showSnackbar } = useSnackbar();

  const usedHighlightColors = useMemo(() => {
    return Array.from(state.grid.cellStyles.keys()).filter(
      (c) => !['circle', 'shade'].includes(c)
    );
  }, [state.grid.cellStyles]);

  const physicalKeyboardHandler = useCallback(
    (e: KeyboardEvent) => {
      const mkey = fromKeyboardEvent(e);
      if (mkey !== null) {
        e.preventDefault();
        if (mkey.k === KeyK.Enter && !state.isEnteringRebus) {
          reRunAutofill();
          return;
        }
        if (mkey.k === KeyK.Exclamation) {
          const entry = getMostConstrainedEntry();
          if (entry !== null) {
            const ca: ClickedEntryAction = {
              type: 'CLICKEDENTRY',
              entryIndex: entry,
            };
            dispatch(ca);
          }
          return;
        }
        if (mkey.k === KeyK.Undo) {
          dispatch({ type: 'UNDO' });
          return;
        }
        if (mkey.k === KeyK.Redo) {
          dispatch({ type: 'REDO' });
          return;
        }
        const kpa: KeypressAction = { type: 'KEYPRESS', key: mkey };
        dispatch(kpa);
      }
    },
    [dispatch, reRunAutofill, state.isEnteringRebus, getMostConstrainedEntry]
  );
  useEventListener('keydown', physicalKeyboardHandler);

  const copyHandler = useCallback(
    (e: ClipboardEvent) => {
      if (isTextInput(e.target)) {
        return;
      }
      dispatch({ type: 'COPY' });
      e.preventDefault();
    },
    [dispatch]
  );
  useEventListener('copy', copyHandler);

  const cutHandler = useCallback(
    (e: ClipboardEvent) => {
      if (isTextInput(e.target)) {
        return;
      }
      dispatch({ type: 'CUT' });
      e.preventDefault();
    },
    [dispatch]
  );
  useEventListener('cut', cutHandler);

  const pasteHandler = useCallback(
    (e: ClipboardEvent) => {
      if (isTextInput(e.target)) {
        return;
      }
      const pa: PasteAction = {
        type: 'PASTE',
        content: e.clipboardData?.getData('Text') ?? '',
      };
      dispatch(pa);
      e.preventDefault();
    },
    [dispatch]
  );
  useEventListener('paste', pasteHandler);

  const fillLists = useMemo(() => {
    let left = <></>;
    let right = <></>;
    const [entry, cross] = entryAndCrossAtPosition(state.grid, state.active);
    let crossMatches = cross && potentialFill(cross, state.grid);
    let entryMatches = entry && potentialFill(entry, state.grid);

    if (
      crossMatches !== null &&
      entryMatches !== null &&
      entry !== null &&
      cross !== null
    ) {
      /* If we have both entry + cross we now filter for only matches that'd work for both. */
      const entryActiveIndex = activeIndex(state.grid, state.active, entry);
      const crossActiveIndex = activeIndex(state.grid, state.active, cross);
      const entryValidLetters = lettersAtIndex(entryMatches, entryActiveIndex);
      const crossValidLetters = lettersAtIndex(crossMatches, crossActiveIndex);
      const validLetters = (
        entryValidLetters.match(
          new RegExp('[' + crossValidLetters + ']', 'g')
        ) ?? []
      ).join('');
      entryMatches = entryMatches.filter(([word]) => {
        const l = word[entryActiveIndex];
        return l ? validLetters.includes(l) : false;
      });
      crossMatches = crossMatches.filter(([word]) => {
        const l = word[crossActiveIndex];
        return l ? validLetters.includes(l) : false;
      });
    }

    if (cross && crossMatches !== null) {
      if (cross.direction === Direction.Across) {
        left = (
          <PotentialFillList
            selected={false}
            header="Across"
            values={crossMatches}
            entryLength={cross.cells.length}
            entryIndex={cross.index}
            dispatch={dispatch}
          />
        );
      } else {
        right = (
          <PotentialFillList
            selected={false}
            header="Down"
            values={crossMatches}
            entryLength={cross.cells.length}
            entryIndex={cross.index}
            dispatch={dispatch}
          />
        );
      }
    }
    if (entry && entryMatches !== null) {
      if (entry.direction === Direction.Across) {
        left = (
          <PotentialFillList
            selected={true}
            header="Across"
            values={entryMatches}
            entryLength={entry.cells.length}
            entryIndex={entry.index}
            dispatch={dispatch}
          />
        );
      } else {
        right = (
          <PotentialFillList
            selected={true}
            header="Down"
            values={entryMatches}
            entryLength={entry.cells.length}
            entryIndex={entry.index}
            dispatch={dispatch}
          />
        );
      }
    }
    return { left, right };
  }, [state.grid, state.active, dispatch]);

  const { autofillEnabled, setAutofillEnabled } = props;
  const toggleAutofillEnabled = useCallback(() => {
    if (autofillEnabled) {
      showSnackbar('Autofill Disabled');
    }
    setAutofillEnabled(!autofillEnabled);
  }, [autofillEnabled, setAutofillEnabled, showSnackbar]);

  const stats = useMemo(() => {
    let totalLength = 0;
    const lengthHistogram: number[] = new Array<number>(
      Math.max(state.grid.width, state.grid.height) - 1
    ).fill(0);
    const lengthHistogramNames = lengthHistogram.map((_, i) =>
      (i + 2).toString()
    );

    state.grid.entries.forEach((e) => {
      totalLength += e.cells.length;
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      lengthHistogram[e.cells.length - 2]! += 1;
    });
    const numEntries = state.grid.entries.length;
    const averageLength = totalLength / numEntries;
    const lettersHistogram: number[] = new Array<number>(26).fill(0);
    const lettersHistogramNames = lettersHistogram.map((_, i) =>
      String.fromCharCode(i + 65)
    );
    let numBlocks = 0;
    const numTotal = state.grid.width * state.grid.height;
    state.grid.cells.forEach((s) => {
      if (s === '.') {
        numBlocks += 1;
      } else {
        const index = lettersHistogramNames.indexOf(s);
        if (index !== -1) {
          // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
          lettersHistogram[index]! += 1;
        }
      }
    });
    return {
      numBlocks,
      numTotal,
      lengthHistogram,
      lengthHistogramNames,
      numEntries,
      averageLength,
      lettersHistogram,
      lettersHistogramNames,
    };
  }, [
    state.grid.entries,
    state.grid.height,
    state.grid.width,
    state.grid.cells,
  ]);

  const keyboardHandler = useCallback(
    (key: string) => {
      const mkey = fromKeyString(key);
      if (mkey !== null) {
        const kpa: KeypressAction = { type: 'KEYPRESS', key: mkey };
        dispatch(kpa);
      }
    },
    [dispatch]
  );

  const builderStateForTopBar = useMemo(
    () => ({
      symmetry: state.symmetry,
      gridIsComplete: state.gridIsComplete,
      hasNoShortWords: state.hasNoShortWords,
      repeats: state.repeats,
      gridWidth: state.grid.width,
      gridHeight: state.grid.height,
    }),
    [
      state.symmetry,
      state.gridIsComplete,
      state.hasNoShortWords,
      state.repeats,
      state.grid.width,
      state.grid.height,
    ]
  );

  return (
    <>
      <FullscreenCSS />
      {state.alternates.length > 0 ? (
        <Snackbar
          message="The grid can't be edited if any alternate solutions are specified"
          isOpen
        />
      ) : (
        ''
      )}
      <div className={styles.page}>
        <div className="flexNone">
          <TopBar>
            <MemoizedTopBarChildren
              autofillEnabled={autofillEnabled}
              autofillInProgress={props.autofillInProgress}
              autofilledGridLength={props.autofilledGrid.length}
              isAdmin={props.isAdmin}
              toggleAutofillEnabled={toggleAutofillEnabled}
              getMostConstrainedEntry={getMostConstrainedEntry}
              dispatch={dispatch}
              reRunAutofill={reRunAutofill}
              setClueMode={setClueMode}
              builderState={builderStateForTopBar}
              stats={stats}
              usedHighlightColors={usedHighlightColors}
              setPickingHighlightColor={setPickingHighlightColor}
              muted={muted}
              setMuted={setMuted}
              toggleKeyboard={toggleKeyboard}
              setToggleKeyboard={setToggleKeyboard}
            />
          </TopBar>
        </div>
        {pickingHighlightColor ? (
          <Overlay
            closeCallback={() => {
              setPickingHighlightColor(false);
            }}
          >
            <ColorPicker
              initial={highlightColor}
              swatchBase={PRIMARY}
              onChange={(c) => {
                setHighlightColor(c);
              }}
              hideCustom={true}
            />
            <Button
              className="marginTop1em"
              onClick={() => {
                const a: UseHighlightAction = {
                  type: 'USEHIGHLIGHT',
                  highlight: highlightColor,
                };
                dispatch(a);
                setPickingHighlightColor(false);
              }}
              text={'Set Highlight'}
            />
          </Overlay>
        ) : (
          ''
        )}
        {state.showDownloadLink ? (
          <PuzDownloadOverlay
            state={state}
            cancel={() => {
              const a: SetShowDownloadLink = {
                type: 'SETSHOWDOWNLOAD',
                value: false,
              };
              dispatch(a);
            }}
          />
        ) : (
          ''
        )}
        {state.toPublish ? (
          <PublishOverlay
            id={state.id}
            toPublish={state.toPublish}
            warnings={state.publishWarnings}
            cancelPublish={() => {
              dispatch({ type: 'CANCELPUBLISH' });
            }}
          />
        ) : (
          ''
        )}
        {state.publishErrors.length ? (
          <PublishErrorsOverlay state={state} dispatch={dispatch} />
        ) : (
          ''
        )}
        <div className={styles.squareAndColsWrap}>
          <SquareAndCols
            leftIsActive={state.active.dir === Direction.Across}
            aspectRatio={state.grid.width / state.grid.height}
            square={
              <GridView
                isEnteringRebus={state.isEnteringRebus}
                rebusValue={state.rebusValue}
                grid={state.grid}
                active={state.active}
                dispatch={dispatch}
                allowBlockEditing={true}
                autofill={props.autofillEnabled ? props.autofilledGrid : []}
                symmetry={state.symmetry}
                selection={state.selection}
              />
            }
            left={fillLists.left}
            right={fillLists.right}
            dispatch={dispatch}
          />
        </div>
        <div className="flexNone width100">
          <Keyboard
            toggleKeyboard={toggleKeyboard}
            keyboardHandler={keyboardHandler}
            muted={muted}
            showExtraKeyLayout={state.showExtraKeyLayout}
            includeBlockKey={true}
          />
        </div>
      </div>
    </>
  );
};
