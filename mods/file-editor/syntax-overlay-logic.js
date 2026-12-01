/**
 * Pure helpers for viewport-only syntax highlighting over an uncolored native
 * Editor. Keeps per-frame rendering bounded to the visible rows and columns.
 */

import { syntaxColor } from "./file-logic.js";

const DEFAULT_TAB_SIZE = 4;

/**
 * Combines two optional `[first, last]` line ranges into one covering both.
 *
 * @param {[number, number] | null | undefined} a
 * @param {[number, number] | null | undefined} b
 * @returns {[number, number] | null}
 */
export function mergeSyntaxRanges(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}

/**
 * Turns a line's syntax tokens into merged, tab-expanded color spans clipped to
 * the visible horizontal column window `[startCol, endCol)`.
 *
 * @param {string} lineText
 * @param {Array<{ text: string, token: string | null }>} tokens
 * @param {number} startCol
 * @param {number} endCol
 * @param {Record<string, string>} syntaxTheme
 * @param {string} fallbackColor
 * @param {number} [tabSize=4]
 * @returns {{ offsetCols: number, spans: Array<{ text: string, color: string }> }}
 */
export function sliceVisibleTokens(
  lineText,
  tokens,
  startCol,
  endCol,
  syntaxTheme,
  fallbackColor,
  tabSize = DEFAULT_TAB_SIZE
) {
  const safeStart = Math.max(0, Math.floor(startCol));
  const safeEnd = Math.max(safeStart, Math.ceil(endCol));
  const safeTab = Math.max(1, Math.round(tabSize) || DEFAULT_TAB_SIZE);
  const source = tokens && tokens.length ? tokens : [{ text: lineText ?? "", token: null }];

  const spans = [];
  let col = 0;
  let offsetCols = safeStart;
  let hasOutput = false;

  const pushText = (text, color) => {
    if (!text) return;
    if (!hasOutput) {
      hasOutput = true;
      offsetCols = col;
    }
    const prev = spans[spans.length - 1];
    if (prev && prev.color === color) prev.text += text;
    else spans.push({ text, color });
  };

  for (let t = 0; t < source.length && col < safeEnd; t += 1) {
    const piece = source[t];
    const raw = piece?.text ?? "";
    if (!raw) continue;
    const color = (piece.token ? syntaxColor(syntaxTheme, piece.token) : null) || fallbackColor;

    // Fast path: plain ASCII without tabs or CR.
    if (!/[\t\r]/.test(raw)) {
      const len = raw.length;
      const pieceEnd = col + len;
      if (pieceEnd > safeStart) {
        const from = Math.max(0, safeStart - col);
        const to = Math.min(len, safeEnd - col);
        if (to > from) {
          if (!hasOutput) offsetCols = col + from;
          hasOutput = true;
          const slice = raw.slice(from, to);
          const prev = spans[spans.length - 1];
          if (prev && prev.color === color) prev.text += slice;
          else spans.push({ text: slice, color });
        }
      }
      col = pieceEnd;
      continue;
    }

    let chunk = "";
    let chunkStart = -1;
    for (let i = 0; i < raw.length && col < safeEnd; i += 1) {
      const ch = raw[i];
      if (ch === "\r") continue;
      if (ch === "\t") {
        const width = safeTab - (col % safeTab);
        const tabEnd = col + width;
        if (tabEnd > safeStart) {
          const from = Math.max(col, safeStart);
          const to = Math.min(tabEnd, safeEnd);
          if (to > from) {
            if (chunkStart < 0) chunkStart = from;
            chunk += " ".repeat(to - from);
          }
        }
        col = tabEnd;
      } else {
        if (col >= safeStart && col < safeEnd) {
          if (chunkStart < 0) chunkStart = col;
          chunk += ch;
        }
        col += 1;
      }
    }
    if (chunk) {
      if (!hasOutput) {
        hasOutput = true;
        offsetCols = chunkStart;
      }
      const prev = spans[spans.length - 1];
      if (prev && prev.color === color) prev.text += chunk;
      else spans.push({ text: chunk, color });
    }
  }

  return { offsetCols, spans };
}
