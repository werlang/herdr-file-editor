/**
 * Splits a Markdown document into pieces and decides which of them are on
 * screen, so a preview costs the same however long the file is. Pure and testable.
 */

import { estimateBlockHeight, parseMarkdownBlocks } from "./file-logic.js";
import { isMermaidLang } from "./mermaid-svg.js";

export const MARKDOWN_PADDING_X = 32;
export const MARKDOWN_PADDING_TOP = 24;
export const MARKDOWN_MAX_WIDTH = 880;
const GAP = 16;
const LIST_GAP = 4;
const TABLE_ROWS = 12;
const CODE_LINES = 60;

/** Splits long lists, tables and ordinary code while keeping Mermaid fences intact. */
export function splitMarkdownBlocks(blocks) {
  const pieces = [];
  for (const block of blocks) {
    const gap = pieces.length ? GAP : 0;
    if (block.type === "list" && block.items.length > 1) {
      block.items.forEach((item, i) =>
        pieces.push({ gap: i ? LIST_GAP : gap, block: { ...block, start: block.start + i, items: [item] } })
      );
    } else if (block.type === "table" && block.rows.length > TABLE_ROWS) {
      for (let i = 0; i < block.rows.length; i += TABLE_ROWS) {
        const rows = block.rows.slice(i, i + TABLE_ROWS);
        const part = { first: i === 0, last: i + TABLE_ROWS >= block.rows.length };
        pieces.push({ gap: i ? 0 : gap, block: { ...block, rows, part } });
      }
    } else if (block.type === "code" && !isMermaidLang(block.lang) && block.text.length > CODE_LINES && block.text.split("\n").length > CODE_LINES) {
      const lines = block.text.split("\n");
      for (let i = 0; i < lines.length; i += CODE_LINES) {
        const part = { first: i === 0, last: i + CODE_LINES >= lines.length };
        pieces.push({ gap: i ? 0 : gap, block: { ...block, text: lines.slice(i, i + CODE_LINES).join("\n"), part } });
      }
    } else {
      pieces.push({ gap, block });
    }
  }
  return pieces;
}

export class MarkdownLayout {
  constructor() {
    this.source = null;
    this.pieces = [];
    this.width = 0;
    /** Measured height of each piece, or undefined while only estimated. */
    this.measured = [];
    this.heights = [];
    this.tops = null;
  }

  /** Parses `source` unless it is the document already laid out. */
  setSource(source) {
    if (source === this.source) return;
    this.source = source;
    this.pieces = splitMarkdownBlocks(parseMarkdownBlocks(source));
    this.measured = [];
    this.reestimate();
  }

  setWidth(paneWidth) {
    const width = Math.min(MARKDOWN_MAX_WIDTH, Math.max(100, paneWidth - 2 * MARKDOWN_PADDING_X));
    if (width === this.width) return;
    this.width = width;
    // Old measurements are for another width, but the ones on screen report again.
    this.measured = [];
    this.reestimate();
  }

  reestimate() {
    this.heights = this.pieces.map(({ block }) => estimateBlockHeight(block, this.width || MARKDOWN_MAX_WIDTH));
    this.tops = null;
  }

  /** Tops of every piece, with the document's end last. */
  layout() {
    if (this.tops) return this.tops;
    const tops = new Array(this.pieces.length + 1);
    let y = MARKDOWN_PADDING_TOP;
    for (let i = 0; i < this.pieces.length; i += 1) {
      y += this.pieces[i].gap;
      tops[i] = y;
      y += this.heights[i];
    }
    tops[this.pieces.length] = y;
    this.tops = tops;
    return tops;
  }

  get height() {
    return this.layout()[this.pieces.length];
  }

  /** Index of the last piece starting at or above `y`. */
  pieceAt(y) {
    const tops = this.layout();
    let low = 0;
    let high = Math.max(0, this.pieces.length - 1);
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (tops[middle] <= y) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  /** The pieces to draw: those on screen and some way beyond. */
  range(scrollY, viewportHeight) {
    if (!this.pieces.length) return [0, 0];
    const margin = viewportHeight / 2;
    return [this.pieceAt(scrollY - margin), this.pieceAt(scrollY + viewportHeight + margin) + 1];
  }

  /**
   * Records a piece's real height. Answers how far the scroll position must
   * move so that what is on screen stays where it is, or null without a change.
   */
  measure(index, height, scrollY) {
    if (!(index < this.pieces.length) || !(height >= 0)) return null;
    this.measured[index] = height;
    const difference = height - this.heights[index];
    if (Math.abs(difference) < 0.5) return null;
    const above = this.layout()[index] + this.heights[index] <= scrollY;
    this.heights[index] = height;
    this.tops = null;
    return above ? difference : 0;
  }
}
