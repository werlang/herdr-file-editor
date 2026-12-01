/**
 * Where the native Editor is scrolled. Pure and testable.
 *
 * The Editor does not report its scroll position, so this repeats the arithmetic
 * of gpui-kit's `input/base/{state,element}.rs` and `scrollbar.rs` (Herdr 0.1.18)
 * for everything that moves it. Lengths are logical pixels; `x` and `y` grow as
 * the text moves away from its start.
 */

const FONT_SIZE = 13;
const PHI = 1.618034;
const EDGE_ROWS = 3;
const NUMBER_MARGIN = 6;
const FOLD_WIDTH = 18;
const RIGHT_MARGIN = 10;
export const SCROLLBAR_WIDTH = 16;
const THUMB_MIN = 48;
const THUMB_INSET = 4;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/** GPUI rounds a line's height to a whole pixel, after the app's zoom. */
export function editorLineHeight(zoom = 1) {
  return Math.round(FONT_SIZE * PHI * zoom) / zoom;
}

/** Width of the line numbers and fold column. */
export function editorGutterWidth(lineCount, charWidth) {
  const digits = clamp(String(Math.max(1, lineCount)).length, 3, 7);
  return digits * charWidth + NUMBER_MARGIN + FOLD_WIDTH;
}

/** Whether a character takes two cells in a monospaced font. */
function isWide(code) {
  return (
    (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) || code >= 0x1f300
  );
}

/** Horizontal position of a UTF-16 column in a line. */
export function columnX(text, column, charWidth, tabWidth) {
  let x = 0;
  const end = Math.min(column, text.length);
  for (let i = 0; i < end; i += 1) {
    const code = text.codePointAt(i);
    // A tab runs to the next multiple of the renderer's tab width.
    if (code === 9) x = (Math.floor(x / tabWidth + 1e-6) + 1) * tabWidth;
    else x += isWide(code) ? 2 * charWidth : charWidth;
    if (code > 0xffff) i += 1;
  }
  return x;
}

export class EditorScroll {
  constructor() {
    this.x = 0;
    this.y = 0;
    /** False once something moved the editor in a way that cannot be repeated. */
    this.known = true;
    this.width = 0;
    this.height = 0;
    this.lineHeight = editorLineHeight();
    this.gutter = 0;
    this.lineCount = 1;
    this.longest = 0;
    this.drag = null;
    /** Folded rows are not reported, so rows stop being lines. */
    this.folded = false;
  }

  get contentHeight() {
    const beyond = Math.max(this.height / 2, EDGE_ROWS * this.lineHeight);
    return Math.max(this.lineCount * this.lineHeight + beyond, this.height);
  }

  get contentWidth() {
    const full = this.longest + this.gutter + RIGHT_MARGIN;
    return full > this.width ? full : this.longest;
  }

  get maxY() {
    return Math.max(0, this.contentHeight - this.height);
  }

  get maxX() {
    return Math.max(0, this.contentWidth - this.width);
  }

  settle() {
    this.y = clamp(this.y, 0, this.maxY);
    this.x = clamp(this.x, 0, this.maxX);
  }

  reset() {
    this.x = 0;
    this.y = 0;
    this.known = true;
    this.drag = null;
  }

  wheel(deltaX, deltaY) {
    this.x -= deltaX;
    this.y -= deltaY;
    this.settle();
  }

  /** Rows kept between a moving caret and the edges. */
  get edge() {
    const rows = Math.floor(this.height / this.lineHeight);
    const edge = rows < EDGE_ROWS * 8 ? this.lineHeight : EDGE_ROWS * this.lineHeight;
    return Math.min(edge, (rows * this.lineHeight) / 2);
  }

  isRowVisible(row) {
    const top = row * this.lineHeight;
    return top >= this.y && top + this.lineHeight <= this.y + this.height;
  }

  /**
   * Repeats what the Editor does when its caret lands on a row.
   *
   * @param {number} row
   * @param {"set" | "move" | "type"} cause A click or set selection, a vertical
   *   caret movement, or an edit.
   * @param {number} [caretX] The caret's distance from the start of its line.
   */
  reveal(row, cause = "set", caretX) {
    const top = row * this.lineHeight;
    const edge = cause === "set" ? this.lineHeight : this.edge;
    const wasVisible = top + this.lineHeight > this.y && top < this.y + this.height;
    // Only a line in the last layout has a column to reveal.
    if (caretX !== undefined && wasVisible) {
      const room = this.width - this.gutter;
      if (caretX - RIGHT_MARGIN < this.x) this.x = caretX - RIGHT_MARGIN;
      else if (caretX + RIGHT_MARGIN > this.x + room) this.x = caretX - room + RIGHT_MARGIN;
    }
    const above = cause === "type" ? top - edge : top - edge + this.lineHeight;
    if (above < this.y) this.y = above;
    else if (top + edge > this.y + this.height) this.y = top - this.height + edge;
    this.settle();
  }

  /** The row to put the caret on so that `row` comes to rest mid-screen. */
  centeringRow(row) {
    const rows = Math.max(1, Math.floor(this.height / this.lineHeight));
    const target = row * this.lineHeight < this.y ? row - Math.floor(rows / 2) : row + Math.ceil(rows / 2);
    return clamp(target, 0, this.lineCount - 1);
  }

  thumb() {
    const length = Math.min(Math.max((this.height / this.contentHeight) * this.height, THUMB_MIN), this.height);
    const travel = this.height - length;
    return { inner: length - 2 * THUMB_INSET, travel, start: THUMB_INSET + (this.maxY ? (this.y / this.maxY) * travel : 0) };
  }

  /** A press at editor coordinates; repeats the scrollbar's reaction to it. */
  press(x, y) {
    if (y >= this.height - SCROLLBAR_WIDTH && x >= this.gutter && this.maxX > 0 && x < this.width - SCROLLBAR_WIDTH) {
      // Horizontal positions are repeated only for the caret and the wheel.
      this.known = false;
      return true;
    }
    if (x < this.width - SCROLLBAR_WIDTH || this.maxY <= 0) return false;
    const { inner, start } = this.thumb();
    const onThumb = y >= start && y <= start + inner;
    this.drag = onThumb ? y - start : null;
    if (!onThumb) this.dragTo(y, inner / 2);
    return true;
  }

  dragTo(y, grab = this.drag) {
    const { travel } = this.thumb();
    if (grab === null || travel <= 0) return;
    this.y = this.maxY * clamp((y - THUMB_INSET - grab) / travel, 0, 1);
  }
}
