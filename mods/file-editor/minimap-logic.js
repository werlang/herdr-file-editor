/**
 * Pure minimap model and geometry, testable in Node. Lengths are logical pixels
 * and line numbers are zero-based.
 */

export const MINIMAP_WIDTH = 92;
export const MINIMAP_LINE_HEIGHT = 3;
export const MINIMAP_COLUMNS = 84;
/** Rows drawn per cached path group. */
export const MINIMAP_CHUNK = 12;
/** Panes narrower than this keep their whole width for the text. */
export const MINIMAP_MIN_PANE_WIDTH = 480;
const TAB_COLUMNS = 4;

/**
 * Splits a buffer into lines. Chunks are filled later, on demand and a few per
 * tick, because the host aborts long script turns. `old` holds the chunks of
 * earlier buffers, which are drawn until replaced and reused when unchanged.
 *
 * @param {string} text
 * @param {Record<string, any> | null} [previous]
 */
export function buildMinimapModel(text, previous = null) {
  const lines = text.split("\n");
  const starts = new Array(lines.length);
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    starts[i] = offset;
    offset += lines[i].length + 1;
  }
  return { text, lines, starts, chunks: new Map(), old: new Map([...(previous?.old ?? []), ...(previous?.chunks ?? [])]) };
}

/** What a chunk is drawn from: each line's tokens, or its text while it has none. */
function chunkSource(model, index, tokensFor) {
  const base = index * MINIMAP_CHUNK;
  return model.lines.slice(base, base + MINIMAP_CHUNK).map((line, row) => {
    const tokens = tokensFor(base + row, line);
    return tokens.length ? tokens : line;
  });
}

const sameSource = (a, b) => a.length === b.length && a.every((line, row) => line === b[row]);

/** The first chunk of `first..last` whose lines changed since it was filled, or -1. */
export function missingMinimapChunk(model, first, last, tokensFor) {
  const end = Math.min(last, Math.ceil(model.lines.length / MINIMAP_CHUNK) - 1);
  for (let index = Math.max(0, first); index <= end; index += 1) {
    const chunk = model.chunks.get(index);
    if (!chunk || !sameSource(chunk.source, chunkSource(model, index, tokensFor))) return index;
  }
  return -1;
}

/** Fills one chunk. Its `runs` are its ink. */
export function fillMinimapChunk(model, index, tokensFor) {
  const source = chunkSource(model, index, tokensFor);
  const old = model.chunks.get(index) ?? model.old.get(index);
  let chunk = old;
  if (!old || !sameSource(old.source, source)) {
    const runs = [];
    source.forEach((line, row) => {
      const tokens = typeof line === "string" ? [{ text: line, token: null }] : line;
      for (const run of minimapRuns(tokens)) runs.push({ row, ...run });
    });
    chunk = { source, runs };
  }
  model.chunks.set(index, chunk);
  return chunk;
}

/**
 * The visible ink of one line: runs of non-blank characters by token, cut at
 * the minimap's width.
 *
 * @param {Array<{ text: string, token: string | null }>} tokens
 * @returns {Array<{ column: number, length: number, token: string | null }>}
 */
export function minimapRuns(tokens) {
  const runs = [];
  let column = 0;
  for (const { text, token } of tokens) {
    let start = -1;
    const flush = () => {
      if (start >= 0) runs.push({ column: start, length: Math.min(column, MINIMAP_COLUMNS) - start, token });
      start = -1;
    };
    for (const ch of text) {
      if (column >= MINIMAP_COLUMNS) break;
      if (ch === "\t") {
        flush();
        column += TAB_COLUMNS - (column % TAB_COLUMNS);
      } else if (ch === " " || ch === "\r") {
        flush();
        column += 1;
      } else {
        if (start < 0) start = column;
        column += 1;
      }
    }
    flush();
    if (column >= MINIMAP_COLUMNS) break;
  }
  return runs;
}

/**
 * Where the strip and its slider sit. A strip taller than the pane scrolls in
 * proportion to the editor, as VS Code's does.
 *
 * @param {{ lineCount: number, top: number, visible: number, height: number }} view
 */
export function minimapGeometry({ lineCount, top, visible, height }) {
  const total = lineCount * MINIMAP_LINE_HEIGHT;
  const maxTop = Math.max(0, lineCount - visible);
  const line = Math.max(0, Math.min(maxTop, top));
  const offset = maxTop > 0 ? (line / maxTop) * Math.max(0, total - height) : 0;
  const sliderHeight = Math.min(visible * MINIMAP_LINE_HEIGHT, total, height);
  const sliderTop = line * MINIMAP_LINE_HEIGHT - offset;
  const travel = Math.max(0, Math.min(height, total) - sliderHeight);
  return { maxTop, offset, sliderTop, sliderHeight, travel };
}

/** The top line that puts the slider's edge at `sliderTop`. */
export function minimapTopForSlider(geometry, sliderTop) {
  if (geometry.travel <= 0) return 0;
  return Math.max(0, Math.min(1, sliderTop / geometry.travel)) * geometry.maxTop;
}

/** UTF-16 offset of a line's start in the model's text. */
export function minimapLineOffset(model, line) {
  return model.starts[Math.max(0, Math.min(model.lines.length - 1, Math.floor(line)))];
}

/** The line holding a UTF-16 offset. */
export function minimapLineAt(model, offset) {
  let low = 0;
  let high = model.starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (model.starts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Estimates visual-row positions for soft-wrapped lines given `colsPerRow`.
 *
 * @param {string[]} lines
 * @param {number} colsPerRow
 * @returns {{ colsPerRow: number, rowStarts: number[], totalRows: number }}
 */
export function buildWrapMap(lines, colsPerRow) {
  const cols = Math.max(1, Math.floor(colsPerRow));
  const rowStarts = new Array(lines.length);
  let row = 0;
  for (let i = 0; i < lines.length; i += 1) {
    rowStarts[i] = row;
    const len = lines[i].length;
    row += len <= cols ? 1 : Math.ceil(len / cols);
  }
  return { colsPerRow: cols, rowStarts, totalRows: Math.max(1, row) };
}

/**
 * Maps a 0-based visual row back to its 0-based logical line index.
 *
 * @param {{ rowStarts: number[], totalRows: number }} wrapMap
 * @param {number} visualRow
 * @returns {number}
 */
export function logicalLineForVisualRow(wrapMap, visualRow) {
  const { rowStarts } = wrapMap;
  if (!rowStarts.length) return 0;
  const target = Math.max(0, Math.floor(visualRow));
  let low = 0;
  let high = rowStarts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (rowStarts[middle] <= target) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Estimates how many logical lines fit in a viewport of `visualRows` rows
 * starting at `visualTop`. Clamps the window to the document tail so the
 * minimap slider keeps its height when scrolled into the bottom overscroll.
 *
 * @param {{ rowStarts: number[], totalRows: number } | null | undefined} wrapMap
 * @param {number} visualTop
 * @param {number} visualRows
 * @returns {number}
 */
export function wrappedVisibleLines(wrapMap, visualTop, visualRows) {
  const rows = Math.max(1, visualRows);
  if (!wrapMap?.rowStarts?.length || wrapMap.totalRows <= rows) return rows;
  const startRow = Math.max(0, Math.min(visualTop, wrapMap.totalRows - rows));
  const endRow = startRow + rows;
  const startLine = logicalLineForVisualRow(wrapMap, startRow);
  const endLine = endRow >= wrapMap.totalRows ? wrapMap.rowStarts.length : logicalLineForVisualRow(wrapMap, endRow);
  return Math.max(1, endLine - startLine);
}
