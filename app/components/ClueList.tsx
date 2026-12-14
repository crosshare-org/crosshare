import type { Root } from 'hast';
import { Dispatch, MouseEvent, RefObject, memo, useRef } from 'react';
import { EntryBase, GridBase, cellIndex, valAt } from '../lib/gridBase.js';
import { Position, directionString } from '../lib/types.js';
import { CluedEntry } from '../lib/viewableGrid.js';
import { PuzzleAction } from '../reducers/commonActions.js';
import { ClickedEntryAction } from '../reducers/gridReducer.js';
import styles from './ClueList.module.scss';
import { ClueText } from './ClueText.js';

interface ClueListItemProps {
  dimCompleted: boolean;
  isEnteringRebus?: boolean;
  rebusValue?: string;
  conceal: boolean;
  entry: CluedEntry;
  hast: Root;
  dispatch: Dispatch<PuzzleAction>;
  isActive: boolean;
  isCross: boolean;
  isRefed: boolean;
  active: Position | null;
  wasEntryClick: boolean;
  showEntry: boolean;
  grid: GridBase<EntryBase>;
  scrollToCross: boolean;
  listRef: RefObject<HTMLDivElement | null>;
  draftCells?: Set<number>;
  draftMode?: boolean;
}

const ClueListItem = memo(function ClueListItem({
  isActive,
  isCross,
  ...props
}: ClueListItemProps) {
  const ref = useRef<HTMLLIElement>(null);
  if (ref.current && props.listRef.current) {
    if (
      (isActive && !props.wasEntryClick) ||
      (props.scrollToCross && isCross)
    ) {
      props.listRef.current.scrollTop =
        ref.current.offsetTop - props.listRef.current.offsetTop;
    }
  }
  function click(e: MouseEvent) {
    if ((e.target as HTMLElement).tagName.toLowerCase() === 'a') {
      return;
    }
    e.preventDefault();
    if (isActive) {
      props.dispatch({ type: 'CHANGEDIRECTION' });
      return;
    }
    const ca: ClickedEntryAction = {
      type: 'CLICKEDENTRY',
      entryIndex: props.entry.index,
    };
    props.dispatch(ca);
  }
  return (
    <li
      data-active={isActive}
      data-cross={isCross}
      data-show-entry={props.showEntry}
      data-refed={props.isRefed}
      data-conceal={props.conceal}
      data-dim={Boolean(props.entry.completedWord && props.dimCompleted)}
      data-entering-rebus={props.isEnteringRebus}
      className={styles.item}
      ref={ref}
      key={props.entry.index}
    >
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events */}
      <div
        className="outlineNone width100"
        role="button"
        tabIndex={0}
        onClick={click}
      >
        <div className={styles.outer}>
          <div className={styles.label}>
            {props.entry.labelNumber}
            <span className={styles.direction}>
              {directionString(props.entry.direction)}
            </span>
          </div>
          <div className={styles.clueText}>
            <div>
              <ClueText entry={props.entry} hast={props.hast} />
            </div>
            {props.showEntry ? (
              <div>
                {props.entry.cells.map((a) => {
                  const isActiveCell =
                    a.row === props.active?.row && a.col === props.active.col;
                  return (
                    <span
                      key={a.col + '-' + a.row}
                      data-active-cell={isActiveCell}
                      data-draft={
                        props.isEnteringRebus && isActiveCell
                          ? Boolean(props.draftMode)
                          : props.draftCells?.has(cellIndex(props.grid, a))
                      }
                      className={styles.clueModeCell}
                    >
                      {props.isEnteringRebus && isActiveCell
                        ? props.rebusValue || '|'
                        : valAt(props.grid, a).trim() || '-'}
                    </span>
                  );
                })}
              </div>
            ) : (
              ''
            )}
          </div>
        </div>
      </div>
    </li>
  );
});

interface ClueListProps {
  conceal: boolean;
  dimCompleted: boolean;
  header: string;
  current?: number;
  active: Position;
  wasEntryClick: boolean;
  refed: Set<number>;
  entries: CluedEntry[];
  dispatch: Dispatch<PuzzleAction>;
  showEntries: boolean;
  isEnteringRebus?: boolean;
  rebusValue?: string;
  grid: GridBase<EntryBase>;
  scrollToCross: boolean;
  draftCells?: Set<number>;
  draftMode?: boolean;
}

export const ClueList = (props: ClueListProps): React.JSX.Element => {
  const ref = useRef<HTMLDivElement>(null);
  // Every other entry through the active cell is a cross, in any direction.
  const crosses = new Set<number>();
  const activeCell = cellIndex(props.grid, props.active);
  for (const c of props.grid.entriesByCell[activeCell] ?? []) {
    if (c.entryIndex !== null && c.entryIndex !== props.current) {
      crosses.add(c.entryIndex);
    }
  }
  const clues = props.entries.map((entry) => {
    const isActive = props.current === entry.index;
    const isCross = crosses.has(entry.index);
    const isRefed = props.refed.has(entry.index);
    return (
      <ClueListItem
        dimCompleted={props.dimCompleted}
        listRef={ref}
        wasEntryClick={props.wasEntryClick}
        scrollToCross={props.scrollToCross}
        isEnteringRebus={props.isEnteringRebus}
        rebusValue={props.rebusValue}
        grid={props.grid}
        showEntry={props.showEntries}
        entry={entry}
        hast={entry.clueHast}
        conceal={props.conceal}
        key={entry.index}
        dispatch={props.dispatch}
        isActive={isActive}
        isCross={isCross}
        isRefed={isRefed}
        active={
          props.showEntries && (isActive || isCross) ? props.active : null
        }
        draftCells={props.draftCells}
        draftMode={props.draftMode}
      />
    );
  });
  const hasActive = props.entries.some((e) => e.index === props.current);
  return (
    <div
      className={styles.listWrapper}
      data-show-entries={props.showEntries}
      data-has-active={hasActive}
    >
      <div className={styles.listHeader}>{props.header}</div>
      <div ref={ref} className={styles.list}>
        <ol className="margin0 padding0">{clues}</ol>
      </div>
    </div>
  );
};
