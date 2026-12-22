import { parseToRgba } from 'color2k';
import { Nodes } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import {
  ALLOWABLE_GRID_CHARS,
  BLOCK,
  ClueT,
  EMPTY,
  PuzzleInProgressStrictT,
} from './types.js';
import { fromCells, getClueMap } from './viewableGrid.js';

export interface IpuzExportable {
  w: number;
  h: number;
  ac: string[];
  an: number[];
  dc: string[];
  dn: number[];
  g: string[];
  n: string;
  t: string;
  sty?: Record<string, number[]>;
  cn?: string;
  gc?: string;
  hdn?: number[];
  vb?: number[];
  hb?: number[];
  alts?: Record<string, string>[];
}

const MIN_DIM = 2;
const MAX_DIM = 25;
const DEFAULT_BLOCK = '#';
const DEFAULT_EMPTY = 0;

interface IpuzStyle {
  shapebg?: string;
  highlight?: boolean;
  color?: string | number;
  barred?: string;
  hidden?: boolean;
}

interface IpuzCellObject {
  cell?: unknown;
  value?: unknown;
  style?: IpuzStyle;
}

type IpuzCell = string | number | null | IpuzCellObject | IpuzCell[];

interface IpuzClueObject {
  number?: string | number;
  label?: string | number;
  clue?: string;
  text?: string;
  explanation?: string;
}

type IpuzClue = string | [string | number, string] | IpuzClueObject;

interface IpuzFile {
  version?: unknown;
  kind?: unknown;
  title?: unknown;
  author?: unknown;
  copyright?: unknown;
  publisher?: unknown;
  notes?: unknown;
  intro?: unknown;
  block?: unknown;
  empty?: unknown;
  dimensions?: { width?: unknown; height?: unknown };
  puzzle?: unknown;
  solution?: unknown;
  clues?: unknown;
  answer?: unknown;
  answers?: unknown;
  [ALTERNATES_KEY]?: unknown;
}

// Crosshare's alternate solutions as it keeps them: each maps the index of a
// square it changes (row * width + column) to that square's value there.
// ipuz's per-square lists can't say which squares change together; this can.
const ALTERNATES_KEY = 'org.crosshare:alternates';

function crosshareAlternates(
  value: unknown,
  grid: string[]
): Record<string, string>[] | null {
  if (!Array.isArray(value) || !value.length) {
    return null;
  }
  const alternates: Record<string, string>[] = [];
  for (const alt of value) {
    if (alt === null || typeof alt !== 'object' || Array.isArray(alt)) {
      return null;
    }
    const entries = Object.entries(alt as Record<string, unknown>);
    if (!entries.length) {
      return null;
    }
    const out: Record<string, string> = {};
    for (const [k, v] of entries) {
      const i = Number(k);
      if (
        !Number.isInteger(i) ||
        grid[i] === undefined ||
        grid[i] === BLOCK ||
        typeof v !== 'string'
      ) {
        return null;
      }
      const letter = normalizeSolutionLetter(v);
      if (letter === EMPTY) {
        return null;
      }
      out[i] = letter;
    }
    alternates.push(out);
  }
  return alternates;
}

function decodeUtf8(bytes: Uint8Array): string {
  let start = 0;
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    start = 3;
  }
  return new TextDecoder('utf-8').decode(bytes.slice(start));
}

function unwrapIpuzJson(text: string): string {
  const trimmed = text.trim();
  const open = trimmed.indexOf('(');
  const close = trimmed.lastIndexOf(')');
  if (open === -1 || close <= open) {
    return trimmed;
  }
  if (trimmed.slice(0, open).trim().toLowerCase() !== 'ipuz') {
    return trimmed;
  }
  const suffix = trimmed.slice(close + 1).trim();
  if (suffix !== '' && suffix !== ';') {
    return trimmed;
  }
  return trimmed.slice(open + 1, close).trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function parseIpuzJson(text: string): unknown {
  return JSON.parse(unwrapIpuzJson(text)) as unknown;
}

export function isIpuzText(text: string): boolean {
  try {
    return isIpuzObject(parseIpuzJson(text));
  } catch {
    return false;
  }
}

export function isIpuz(bytes: Uint8Array): boolean {
  try {
    return isIpuzText(decodeUtf8(bytes));
  } catch {
    return false;
  }
}

function isIpuzObject(data: unknown): data is IpuzFile {
  const obj = asRecord(data);
  if (!obj) {
    return false;
  }
  const version = obj.version;
  if (typeof version === 'string' && version.includes('ipuz.org')) {
    return true;
  }
  const kind = obj.kind;
  return (
    Array.isArray(kind) &&
    kind.some((k) => typeof k === 'string' && k.includes('ipuz.org'))
  );
}

function isCrosswordKind(kind: unknown): boolean {
  if (!Array.isArray(kind) || kind.length === 0) {
    return true;
  }
  return kind.some(
    (k) => typeof k === 'string' && /ipuz\.org\/crossword/i.test(k)
  );
}

function copyrighted(ipuz: IpuzFile): boolean {
  return [ipuz.copyright, ipuz.publisher, ipuz.title, ipuz.notes, ipuz.intro]
    .filter((v): v is string => typeof v === 'string')
    .some((v) => v.includes('New York Times'));
}

function blockChar(ipuz: IpuzFile): string {
  return typeof ipuz.block === 'string' && ipuz.block.length > 0
    ? ipuz.block
    : DEFAULT_BLOCK;
}

function emptyMarker(ipuz: IpuzFile): string | number {
  return ipuz.empty === undefined
    ? DEFAULT_EMPTY
    : (ipuz.empty as string | number);
}

function isBlockValue(value: unknown, block: string): boolean {
  return value === block || value === '#' || value === '.';
}

function isEmptyValue(value: unknown, empty: string | number): boolean {
  return (
    value === empty ||
    value === '' ||
    value === ':' ||
    value === 0 ||
    value === null ||
    value === undefined
  );
}

function cellObject(cell: IpuzCell | undefined): IpuzCellObject | null {
  return cell !== null && typeof cell === 'object' && !Array.isArray(cell)
    ? cell
    : null;
}

function puzzleCellValue(cell: IpuzCell | undefined): unknown {
  const obj = cellObject(cell);
  if (obj) {
    return obj.cell !== undefined ? obj.cell : obj.value;
  }
  return cell;
}

function solutionCellValue(cell: IpuzCell | undefined): unknown {
  const obj = cellObject(cell);
  if (obj) {
    return obj.value !== undefined ? obj.value : obj.cell;
  }
  return cell;
}

function cellStyle(cell: IpuzCell | undefined): IpuzStyle | undefined {
  return cellObject(cell)?.style;
}

// Crosshare keys a highlight color by its CSS hex ('#eb984e'); ipuz writes a
// color as six hex digits with no '#'. Numbered colors (a palette index) and
// other forms have no Crosshare equivalent and are skipped.
function highlightFromIpuzColor(color: unknown): string | null {
  if (typeof color !== 'string') {
    return null;
  }
  const hex = color.trim().replace(/^#/, '').toLowerCase();
  return /^[0-9a-f]{6}$/.test(hex) ? `#${hex}` : null;
}

// A highlight is any CSS color: a hex picked by hand, or a swatch, which the
// color picker makes as hsla(). Other cell styles (circle, shade) aren't.
function ipuzColorFromHighlight(style: string): string | null {
  if (style === 'circle' || style === 'shade') {
    return null;
  }
  try {
    const [r, g, b] = parseToRgba(style);
    return [r, g, b]
      .map((n) => Math.round(n).toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

function normalizeSolutionLetter(raw: string): string {
  const compact = raw.replace(/\s+/g, '');
  if (!compact) {
    return EMPTY;
  }
  const upper = compact.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    const c = upper.charAt(i);
    if (!ALLOWABLE_GRID_CHARS.test(c)) {
      throw new Error(`Invalid character in grid: ${raw}`);
    }
  }
  return upper;
}

// A solution square that accepts more than one value is a list of them
// (["B", "L"]); the first is the grid's answer, the others its alternates.
function solutionCellValues(cell: IpuzCell | undefined): unknown[] {
  const value = solutionCellValue(cell);
  return Array.isArray(value) ? value : [value];
}

function gridLetterFromSolution(
  cell: IpuzCell | undefined,
  block: string,
  empty: string | number
): string {
  const value = solutionCellValues(cell)[0];
  if (isBlockValue(value, block)) {
    return BLOCK;
  }
  if (isEmptyValue(value, empty) || value === undefined) {
    return EMPTY;
  }
  if (typeof value === 'number') {
    return normalizeSolutionLetter(String(value));
  }
  if (typeof value === 'string') {
    if (isBlockValue(value, block)) {
      return BLOCK;
    }
    if (isEmptyValue(value, empty)) {
      return EMPTY;
    }
    return normalizeSolutionLetter(value);
  }
  throw new Error('Invalid solution cell');
}

function isPuzzleBlock(
  cell: IpuzCell | undefined,
  block: string,
  empty: string | number
): boolean {
  const value = puzzleCellValue(cell);
  if (isEmptyValue(value, empty) || value === undefined) {
    return false;
  }
  return isBlockValue(value, block);
}

function hasGridField(value: unknown): boolean {
  return Boolean(value);
}

function requireGrid(
  value: unknown,
  width: number,
  height: number,
  label: string
): IpuzCell[][] {
  if (!Array.isArray(value)) {
    throw new Error(`ipuz ${label} must be a 2D array`);
  }
  if (value.length !== height) {
    throw new Error(`ipuz ${label} height does not match dimensions`);
  }
  return value.map((row, y) => {
    if (!Array.isArray(row) || row.length !== width) {
      throw new Error(`ipuz ${label} row ${y} does not match width`);
    }
    return row as IpuzCell[];
  });
}

function clueDirection(key: string): 0 | 1 | null {
  const normalized = key.toLowerCase();
  if (normalized === 'across' || normalized === 'a' || normalized === '0') {
    return 0;
  }
  if (normalized === 'down' || normalized === 'd' || normalized === '1') {
    return 1;
  }
  return null;
}

function parseClueNumber(clue: IpuzClue, fallback: number): number {
  if (Array.isArray(clue)) {
    const num = parseInt(String(clue[0]), 10);
    return Number.isFinite(num) ? num : fallback;
  }
  if (typeof clue !== 'string') {
    const raw = clue.number ?? clue.label;
    if (raw !== undefined) {
      const num = parseInt(String(raw), 10);
      if (Number.isFinite(num)) {
        return num;
      }
    }
  }
  return fallback;
}

function parseClueText(clue: IpuzClue): string {
  if (typeof clue === 'string') {
    return ipuzHtmlToMarkdown(clue);
  }
  if (Array.isArray(clue)) {
    return ipuzHtmlToMarkdown(clue[1]);
  }
  return ipuzHtmlToMarkdown(clue.clue ?? clue.text ?? '');
}

function parseClues(rawClues: unknown): ClueT[] {
  const clues: ClueT[] = [];
  const groups = asRecord(rawClues);
  if (!groups) {
    return clues;
  }
  for (const [key, value] of Object.entries(groups)) {
    const dir = clueDirection(key);
    if (dir === null || !Array.isArray(value)) {
      continue;
    }
    value.forEach((clue, i) => {
      clues.push({
        num: parseClueNumber(clue as IpuzClue, i + 1),
        dir,
        clue: parseClueText(clue as IpuzClue),
        explanation: null,
      });
    });
  }
  return clues;
}

function optionalString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function importIpuz(bytes: Uint8Array): PuzzleInProgressStrictT {
  return importIpuzText(decodeUtf8(bytes));
}

export function importIpuzText(text: string): PuzzleInProgressStrictT {
  const parsed = parseIpuzJson(text);
  if (!isIpuzObject(parsed)) {
    throw new Error('Not a valid ipuz file');
  }
  if (!isCrosswordKind(parsed.kind)) {
    throw new Error('Only crossword ipuz files are supported');
  }
  if (copyrighted(parsed)) {
    throw new Error('Cannot import copyrighted puzzles');
  }

  const width = Number(parsed.dimensions?.width);
  const height = Number(parsed.dimensions?.height);
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error('ipuz file is missing dimensions');
  }
  if (width < MIN_DIM || height < MIN_DIM) {
    throw new Error('All grids must have at least 2 rows+cols for now');
  }
  if (width > MAX_DIM || height > MAX_DIM) {
    throw new Error('All grids must have max of 25 rows+cols for now');
  }

  const block = blockChar(parsed);
  const empty = emptyMarker(parsed);
  const puzzleGrid = hasGridField(parsed.puzzle)
    ? requireGrid(parsed.puzzle, width, height, 'puzzle')
    : null;
  const solutionGrid = hasGridField(parsed.solution)
    ? requireGrid(parsed.solution, width, height, 'solution')
    : null;
  if (!puzzleGrid && !solutionGrid) {
    throw new Error('ipuz file is missing a puzzle or solution grid');
  }

  const grid: string[] = [];
  const hidden: number[] = [];
  const styled: Record<string, number[]> = {};
  const addStyle = (name: string, i: number) => {
    (styled[name] ??= []).push(i);
  };
  const vBars: number[] = [];
  const hBars: number[] = [];
  // Without Crosshare's own alternates, only ipuz's per-square lists say what
  // a square accepts, and not which squares change together: the nth
  // alternate then holds every square's nth extra value, so a single
  // alternate (the usual Schrödinger puzzle) still comes back exactly.
  const listed: Record<string, string>[] = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const puzzleCell = puzzleGrid?.[y]?.[x];
      const solutionCell = solutionGrid?.[y]?.[x];
      const style = cellStyle(puzzleCell) ?? cellStyle(solutionCell);

      const isBlock = puzzleGrid
        ? isPuzzleBlock(puzzleCell, block, empty)
        : gridLetterFromSolution(solutionCell, block, empty) === BLOCK;

      if (isBlock) {
        grid.push(BLOCK);
        continue;
      }

      const letter = solutionGrid
        ? gridLetterFromSolution(solutionCell, block, empty)
        : EMPTY;
      grid.push(letter);

      if (solutionGrid) {
        const extras = solutionCellValues(solutionCell)
          .slice(1)
          .map((v) =>
            typeof v === 'string' || typeof v === 'number'
              ? normalizeSolutionLetter(String(v))
              : EMPTY
          )
          .filter((v) => v !== EMPTY && v !== letter);
        extras.forEach((v, k) => {
          (listed[k] ??= {})[i] = v;
        });
      }

      if (style?.hidden) {
        hidden.push(i);
      }
      if (style?.shapebg?.toLowerCase() === 'circle') {
        addStyle('circle', i);
      }
      if (style?.highlight) {
        addStyle('shade', i);
      }
      const highlight = highlightFromIpuzColor(style?.color);
      if (highlight) {
        addStyle(highlight, i);
      }
      const barred = style?.barred?.toUpperCase() ?? '';
      if (barred.includes('R')) {
        vBars.push(i);
      }
      if (barred.includes('B')) {
        hBars.push(i);
      }
      if (barred.includes('L') && x > 0) {
        vBars.push(i - 1);
      }
      if (barred.includes('T') && y > 0) {
        hBars.push(i - width);
      }
    }
  }

  const viewableGrid = fromCells({
    cells: grid,
    width,
    height,
    allowBlockEditing: false,
    cellStyles: new Map<string, Set<number>>(),
    hidden: new Set(hidden),
    vBars: new Set(vBars),
    hBars: new Set(hBars),
    mapper: (e) => e,
  });

  // a meta's final answers: ipuz's "answers", or its single "answer"
  const contestAnswers = (
    Array.isArray(parsed.answers)
      ? (parsed.answers as unknown[])
      : [parsed.answer]
  )
    .filter((a): a is string => typeof a === 'string')
    .map((a) => a.trim())
    .filter((a) => a.length > 0);
  const alternates =
    crosshareAlternates(parsed[ALTERNATES_KEY], grid) ?? listed;

  const notes =
    (optionalString(parsed.notes) ?? optionalString(parsed.intro))
      ?.replace(/(- )?created (on|with) \w+\.(com|org|net)/i, '')
      .trim() || null;

  return {
    width,
    height,
    grid,
    title: optionalString(parsed.title),
    notes,
    clues: getClueMap(viewableGrid, parseClues(parsed.clues)),
    ...(Object.keys(styled).length && { cellStyles: styled }),
    ...(hidden.length && { hidden }),
    ...(vBars.length && { vBars: [...new Set(vBars)] }),
    ...(hBars.length && { hBars: [...new Set(hBars)] }),
    ...(contestAnswers.length && { contestAnswers }),
    ...(alternates.length && { alternates }),
  };
}

const IPUZ_HTML_TAG =
  /^<(?:\/?(?:b|i|s|u|em|strong|big|small|sup|sub)|br\s*\/?)>$/i;
const clueMarkdownParser = unified().use(remarkParse).use([remarkGfm]);

function decodeIpuzEntity(entity: string): string {
  const parsed = clueMarkdownParser.parse(entity);
  const paragraph = parsed.children[0];
  const child = paragraph?.type === 'paragraph' ? paragraph.children[0] : null;
  if (
    paragraph?.type === 'paragraph' &&
    paragraph.children.length === 1 &&
    child?.type === 'text'
  ) {
    return child.value;
  }
  return entity;
}

function decodeIpuzEntities(text: string): string {
  return text.replace(
    /&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]+);/gi,
    decodeIpuzEntity
  );
}

function ipuzTagMarkdown(name: string): { open: string; close: string } | null {
  switch (name) {
    case 'i':
    case 'em':
      return { open: '*', close: '*' };
    case 'b':
    case 'strong':
      return { open: '**', close: '**' };
    case 's':
      return { open: '~~', close: '~~' };
    case 'u':
    case 'big':
    case 'small':
    case 'sup':
    case 'sub':
      return { open: `<${name}>`, close: `</${name}>` };
    default:
      return null;
  }
}

function ipuzHtmlToMarkdown(html: string): string {
  const tag = /<(\/?)\s*([a-z][a-z0-9]*)\b[^<>]*?(\/?)>/gi;
  const open: { name: string; close: string }[] = [];
  let markdown = '';
  let last = 0;
  let match: RegExpExecArray | null;

  while ((match = tag.exec(html)) !== null) {
    markdown += decodeIpuzEntities(html.slice(last, match.index));
    last = tag.lastIndex;

    const closing = match[1] === '/';
    const name = match[2]?.toLowerCase() ?? '';
    if (name === 'br') {
      markdown += '\\\n';
      continue;
    }

    const replacement = ipuzTagMarkdown(name);
    if (!replacement) {
      continue;
    }
    if (closing) {
      const at = open.map((tag) => tag.name).lastIndexOf(name);
      while (at !== -1 && open.length > at) {
        markdown += open.pop()?.close ?? '';
      }
    } else {
      markdown += replacement.open;
      if (match[3] !== '/') {
        open.push({ name, close: replacement.close });
      }
    }
  }

  markdown += decodeIpuzEntities(html.slice(last));
  while (open.length) {
    markdown += open.pop()?.close ?? '';
  }
  return markdown;
}

function escapeIpuzHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function mdastToIpuzHtml(node: Nodes): string {
  const children = (nodes: Nodes[]) => nodes.map(mdastToIpuzHtml).join('');

  switch (node.type) {
    case 'text':
      return escapeIpuzHtml(node.value);
    case 'emphasis':
      return `<i>${children(node.children)}</i>`;
    case 'strong':
      return `<b>${children(node.children)}</b>`;
    case 'delete':
      return `<s>${children(node.children)}</s>`;
    case 'break':
      return '<br>';
    case 'html':
      return IPUZ_HTML_TAG.test(node.value.trim())
        ? node.value.trim()
        : escapeIpuzHtml(node.value);
    case 'inlineCode':
    case 'code':
      return escapeIpuzHtml(node.value);
    case 'image':
    case 'imageReference':
      return escapeIpuzHtml(node.alt ?? '');
    case 'link':
    case 'linkReference':
      return children(node.children);
    default:
      return 'children' in node ? children(node.children) : '';
  }
}

function clueToIpuzHtml(clue: string): string {
  return mdastToIpuzHtml(clueMarkdownParser.parse(clue));
}

function clueEntries(
  numbers: number[],
  texts: string[]
): { number: number; clue: string }[] {
  return numbers.map((number, i) => ({
    number,
    clue: clueToIpuzHtml(texts[i] ?? ''),
  }));
}

function startNumberMap(puzzle: IpuzExportable): Map<number, number> {
  const starts = new Map<number, number>();
  const width = puzzle.w;
  const grid = puzzle.g;
  const vBars = new Set(puzzle.vb ?? []);
  const hBars = new Set(puzzle.hb ?? []);

  const isBlock = (i: number | undefined) =>
    i === undefined || grid[i] === BLOCK;

  for (let i = 0; i < grid.length; i++) {
    if (isBlock(i)) {
      continue;
    }
    const col = i % width;
    const row = Math.floor(i / width);
    const startsAcross =
      (col === 0 || isBlock(i - 1) || vBars.has(i - 1)) &&
      col + 1 < width &&
      !isBlock(i + 1) &&
      !vBars.has(i);
    const startsDown =
      (row === 0 || isBlock(i - width) || hBars.has(i - width)) &&
      row + 1 < puzzle.h &&
      !isBlock(i + width) &&
      !hBars.has(i);
    if (startsAcross || startsDown) {
      starts.set(i, 0);
    }
  }

  let next = 1;
  for (let i = 0; i < grid.length; i++) {
    if (!starts.has(i)) {
      continue;
    }
    starts.set(i, next);
    next += 1;
  }
  return starts;
}

function barredStyle(
  index: number,
  width: number,
  vBars: Set<number>,
  hBars: Set<number>
): string {
  let barred = '';
  if (hBars.has(index - width)) {
    barred += 'T';
  }
  if (vBars.has(index)) {
    barred += 'R';
  }
  if (hBars.has(index)) {
    barred += 'B';
  }
  if (vBars.has(index - 1) && index % width !== 0) {
    barred += 'L';
  }
  return barred;
}

// A contest (meta) puzzle's answers, as the ipuz export may show them: once
// its reveal is open, as ipuz's "answers"; before then, only when they open.
export type IpuzContest = { answers: string[] } | { revealAfter: Date };

/** The contest fields for a puzzle's ipuz, if it is a meta: its answers once
 * anyone may reveal them (revealAt, ms), else when that will be. */
export function ipuzContest(
  answers: string[] | undefined,
  revealAt: number,
  now: number
): IpuzContest | undefined {
  if (!answers?.length) {
    return undefined;
  }
  return now >= revealAt ? { answers } : { revealAfter: new Date(revealAt) };
}

export function exportIpuz(
  puzzle: IpuzExportable,
  contest?: IpuzContest
): string {
  const width = puzzle.w;
  const height = puzzle.h;
  const vBars = new Set(puzzle.vb ?? []);
  const hBars = new Set(puzzle.hb ?? []);
  const hidden = new Set(puzzle.hdn ?? []);
  const styles = Object.entries(puzzle.sty ?? {});
  const cellsWith = (name: string) =>
    new Set(styles.filter(([s]) => s === name).flatMap(([, cells]) => cells));
  const circled = cellsWith('circle');
  const shaded = cellsWith('shade');
  // ipuz has one color per cell; the builder sets one highlight at a time.
  const colors = new Map<number, string>();
  for (const [name, cells] of styles) {
    const color = ipuzColorFromHighlight(name);
    if (color) {
      for (const i of cells) {
        if (!colors.has(i)) {
          colors.set(i, color);
        }
      }
    }
  }
  // Each square an alternate solution changes accepts its letter there too.
  const accepted = new Map<number, string[]>();
  for (const alt of puzzle.alts ?? []) {
    for (const [k, v] of Object.entries(alt)) {
      const i = Number(k);
      const values = accepted.get(i) ?? [];
      if (!values.includes(v)) {
        accepted.set(i, [...values, v]);
      }
    }
  }
  const starts = startNumberMap(puzzle);

  const puzzleRows: IpuzCell[][] = [];
  const solutionRows: IpuzCell[][] = [];

  for (let y = 0; y < height; y++) {
    const puzzleRow: IpuzCell[] = [];
    const solutionRow: IpuzCell[] = [];
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const letter = puzzle.g[i] ?? EMPTY;
      if (letter === BLOCK) {
        puzzleRow.push(DEFAULT_BLOCK);
        solutionRow.push(DEFAULT_BLOCK);
        continue;
      }

      const style: IpuzStyle = {};
      if (circled.has(i)) {
        style.shapebg = 'circle';
      }
      if (shaded.has(i)) {
        style.highlight = true;
      }
      const color = colors.get(i);
      if (color) {
        style.color = color;
      }
      const barred = barredStyle(i, width, vBars, hBars);
      if (barred) {
        style.barred = barred;
      }
      if (hidden.has(i)) {
        style.hidden = true;
      }

      const number = starts.get(i) ?? 0;
      const hasStyle = Object.keys(style).length > 0;
      puzzleRow.push(hasStyle ? { cell: number, style } : number);
      const others = (accepted.get(i) ?? []).filter((v) => v !== letter);
      if (letter !== EMPTY && others.length) {
        solutionRow.push([letter, ...others]);
      } else {
        solutionRow.push(letter === EMPTY ? 0 : letter);
      }
    }
    puzzleRows.push(puzzleRow);
    solutionRows.push(solutionRow);
  }

  let note = 'Created on crosshare.org';
  let author = puzzle.n;
  if (puzzle.gc) {
    author = puzzle.gc;
    note = `Published by ${puzzle.n} on crosshare.org`;
  }

  const ipuz = {
    version: 'http://ipuz.org/v2',
    kind: ['http://ipuz.org/crossword#1'],
    title: puzzle.t,
    author,
    copyright: `Copyright ${author}, all rights reserved`,
    notes: puzzle.cn ? `${puzzle.cn} - ${note}` : note,
    dimensions: { width, height },
    puzzle: puzzleRows,
    solution: solutionRows,
    clues: {
      Across: clueEntries(puzzle.an, puzzle.ac),
      Down: clueEntries(puzzle.dn, puzzle.dc),
    },
    ...(contest && 'answers' in contest && { answers: contest.answers }),
    // ipuz has no field for an answer still to come; this extension says the
    // puzzle is a meta and when its answers will be in the file
    ...(contest &&
      'revealAfter' in contest && {
        'org.crosshare:revealAfter': contest.revealAfter.toISOString(),
      }),
    ...(puzzle.alts?.length && { [ALTERNATES_KEY]: puzzle.alts }),
  };

  return `${JSON.stringify(ipuz, null, 2)}\n`;
}

export function exportIpuzFile(
  puzzle: IpuzExportable,
  contest?: IpuzContest
): Uint8Array {
  return new TextEncoder().encode(exportIpuz(puzzle, contest));
}
