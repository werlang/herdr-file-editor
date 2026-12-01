/**
 * Pure minimap model and geometry, testable in Node. Lengths are logical pixels
 * and line numbers are zero-based.
 */

import { createLineTokenizer } from "./file-logic.js";

export const MINIMAP_WIDTH = 92;
export const MINIMAP_LINE_HEIGHT = 3;
export const MINIMAP_COLUMNS = 84;
/** Rows drawn per cached path group. */
export const MINIMAP_CHUNK = 12;
/** Panes narrower than this keep their whole width for the text. */
export const MINIMAP_MIN_PANE_WIDTH = 480;
/** Larger files skip syntax coloring so typing stays responsive. */
const TOKENIZE_MAX_CHARS = 300_000;
const TAB_COLUMNS = 4;
const MAX_LINE_CHARS = 160;

/**
 * Splits a buffer into lines. Chunks are filled later, on demand and a few per
 * tick, because the host aborts long script turns. `old` holds the chunks of
 * earlier buffers, which are drawn until replaced and reused when unchanged.
 *
 * @param {string} text
 * @param {string} language
 * @param {Record<string, any> | null} [previous]
 */
export function buildMinimapModel(text, language, previous = null) {
  const lines = text.split("\n");
  const starts = new Array(lines.length);
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    starts[i] = offset;
    offset += lines[i].length + 1;
  }
  const old = new Map();
  if (previous?.language === language) {
    for (const [index, chunk] of previous.old) old.set(index, chunk);
    for (const [index, chunk] of previous.chunks) old.set(index, chunk);
  }
  return { text, language, lines, starts, chunks: new Map(), old };
}

/** The first chunk of `first..last` that still has to be filled, or -1. */
export function missingMinimapChunk(model, first, last) {
  const end = Math.min(last, Math.ceil(model.lines.length / MINIMAP_CHUNK) - 1);
  for (let index = Math.max(0, first); index <= end; index += 1) {
    const before = model.chunks.get(index - 1);
    const chunk = model.chunks.get(index);
    // A chunk colored before the one above it was known may have guessed wrong.
    if (!chunk || (before && chunk.start !== before.endKey)) return index;
  }
  return -1;
}

/**
 * Fills one chunk. Its syntax state comes from the chunk above when that one is
 * known; a jump into the middle of a file starts fresh.
 *
 * @param {Record<string, any>} model
 * @param {number} index
 * @returns {Record<string, any>} The chunk; `runs` is its ink.
 */
export function fillMinimapChunk(model, index) {
  const before = model.chunks.get(index - 1);
  const language = model.text.length <= TOKENIZE_MAX_CHARS ? model.language : "text";
  const base = index * MINIMAP_CHUNK;
  const lines = model.lines.slice(base, base + MINIMAP_CHUNK).map((line) => line.slice(0, MAX_LINE_CHARS));
  const source = lines.join("\n");
  const tokenizer = createLineTokenizer(language, before?.end ?? null);
  const start = before?.endKey ?? JSON.stringify(tokenizer.state);
  const old = model.old.get(index);
  let chunk = old;
  if (!old || old.source !== source || old.start !== start) {
    const runs = [];
    lines.forEach((line, row) => {
      for (const run of minimapRuns(tokenizer.next(line))) runs.push({ row, ...run });
    });
    chunk = { source, start, runs, end: { ...tokenizer.state }, endKey: JSON.stringify(tokenizer.state) };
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

/** The smallest scroll that keeps `line` on screen. */
export function revealLine(top, line, visible) {
  if (line < top) return line;
  const full = Math.max(1, Math.floor(visible));
  return line > top + full - 1 ? line - full + 1 : top;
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
