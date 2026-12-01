/**
 * A layer over the native Editor that follows its scroll position and draws the
 * find matches. Find never replaces the Editor, so opening and closing it cannot
 * move or restyle the text. The layer lets every event through.
 */

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings } from "herdr";
import { buildSyntaxTheme } from "./file-logic.js";
import { EditorScroll, columnX, editorGutterWidth, editorLineHeight } from "./editor-scroll.js";
import { buildMinimapModel, buildWrapMap, logicalLineForVisualRow, minimapLineAt, minimapLineOffset } from "./minimap-logic.js";
import { sliceVisibleTokens } from "./syntax-overlay-logic.js";

const POLL_MS = 50;
const PROBE_CHARS = 400;
const DEFAULT_CHAR_WIDTH = 7.8;
const MAX_BOXES = 400;
/** Characters a render may turn into a new model; more waits for the timer. */
const RENDER_MODEL_CHARS = 100_000;
/** Longer lines with tabs or wide characters are not measured one by one. */
const MEASURED_CHARS = 2000;
/** Time for the Editor to lay out after a caret command, and after it is made. */
const STEP_MS = 24;
const LAYOUT_MS = 80;

/** Scroll positions outlive a tab's view, as the cached EditorState does. */
const scrolls = new WeakMap();

const zoomOf = () => Number(settings()?.zoom) || 1;

export class EditorOverlay {
  /** @param {Record<string, any>} view The owning FileEditor view. */
  constructor(view) {
    this.view = view;
    this.code = null;
    this.scroll = new EditorScroll();
    this.model = null;
    this.caret = -1;
    this.caretLine = 0;
    this.size = null;
    this.charWidth = DEFAULT_CHAR_WIDTH;
    this.tabWidth = DEFAULT_CHAR_WIDTH * 4;
    this.pressed = false;
    this.moving = null;
  }

  start(cx) {
    cx.timer.every(POLL_MS, (timerCx) => {
      if (this.view.closed) return;
      if (this.view.showsCodeView() ? this.sync() : this.view.prepareMarkdown()) timerCx.notify();
    });
  }

  /**
   * Catches up with the buffer and the caret. Answers whether anything moved.
   * A render has little time, so it leaves a large new text to the timer.
   */
  sync(rendering = false) {
    const { view } = this;
    const before = `${this.scroll.y}:${this.scroll.x}:${this.caret}:${this.scroll.known}:${this.wrapMap?.colsPerRow ?? 0}`;
    if (this.code !== view.code) {
      this.code = view.code;
      this.caret = -1;
      this.moving = null;
      this.codeSince = Date.now();
      if (this.code) {
        if (!scrolls.has(this.code)) scrolls.set(this.code, new EditorScroll());
        this.scroll = scrolls.get(this.code);
      }
    }
    if (!this.code) return false;
    const text = view.preparedText ?? "";
    const edited = this.model?.text !== text;
    if (edited && rendering && text.length > RENDER_MODEL_CHARS) return false;
    if (edited) {
      this.model = buildMinimapModel(text, this.model);
      const { lines } = this.model;
      let longest = "";
      for (let i = 0; i < lines.length; i += 1) if (lines[i].length > longest.length) longest = lines[i];
      this.longestLine = longest;
    }
    this.measure(rendering);

    const range = this.code.selected_range?.();
    if (range && range.end !== this.caret) {
      const first = this.caret < 0;
      const line = minimapLineAt(this.model, range.end);
      const cause = edited ? "type" : this.pressed || this.clicked ? "set" : line === this.caretLine ? "set" : "move";
      this.clicked = false;
      this.caret = range.end;
      this.caretLine = line;
      if (!this.scroll.known && line === 0 && !this.scroll.folded) {
        this.scroll.y = 0;
        this.scroll.known = true;
      }
      if (!first && !this.moving) this.scroll.reveal(this.visualRowForLine(line), cause, this.caretX(range.end));
    }
    return edited || before !== `${this.scroll.y}:${this.scroll.x}:${this.caret}:${this.scroll.known}:${this.wrapMap?.colsPerRow ?? 0}`;
  }

  measure(rendering = false) {
    const { scroll, view, model } = this;
    scroll.lineHeight = editorLineHeight(zoomOf());
    scroll.width = this.size?.width ?? 0;
    scroll.height = this.size?.height ?? 0;
    const logicalCount = model?.lines.length ?? 1;
    scroll.gutter = editorGutterWidth(logicalCount, this.charWidth);
    scroll.longest = this.longestLine ? this.columnX(this.longestLine, this.longestLine.length) : 0;
    const prevWrapMap = this.wrapMap;
    const prevTopLine = scroll.lineHeight > 0 ? this.lineForVisualRow(scroll.y / scroll.lineHeight) : 0;
    if (view.wrap && model && scroll.width > scroll.gutter + 10 && scroll.longest > scroll.width - scroll.gutter - 10) {
      const cols = Math.max(1, Math.floor((scroll.width - scroll.gutter - 10) / (this.charWidth || DEFAULT_CHAR_WIDTH)));
      if (this.wrapMap?.text !== model.text || this.wrapMap?.colsPerRow !== cols) {
        if (rendering && model.text.length > RENDER_MODEL_CHARS) {
          if (this.wrapMap?.text !== model.text) this.wrapMap = null;
        } else {
          this.wrapMap = { text: model.text, ...buildWrapMap(model.lines, cols) };
        }
      }
      scroll.lineCount = this.wrapMap ? this.wrapMap.totalRows : logicalCount;
    } else {
      this.wrapMap = null;
      scroll.lineCount = logicalCount;
    }
    if (this.wrapMap !== prevWrapMap && scroll.lineHeight > 0) {
      scroll.y = this.visualRowForLine(prevTopLine) * scroll.lineHeight;
    }
    if (scroll.height > 0) scroll.settle();
  }

  /** Maps a visual row to a logical line when soft-wrap is active. */
  lineForVisualRow(visualRow) {
    return this.wrapMap ? logicalLineForVisualRow(this.wrapMap, visualRow) : visualRow;
  }

  /** Maps a logical line to its starting visual row when soft-wrap is active. */
  visualRowForLine(line) {
    if (!this.wrapMap) return line;
    const clamped = Math.max(0, Math.min(this.wrapMap.rowStarts.length - 1, Math.floor(line)));
    return this.wrapMap.rowStarts[clamped] ?? line;
  }

  caretX(offset) {
    const line = minimapLineAt(this.model, offset);
    return this.columnX(this.model.lines[line], offset - this.model.starts[line]);
  }

  /** Position of a column. Plain text, or a very long line, is a multiplication. */
  columnX(text, column) {
    if (text !== this.flatText) {
      this.flatText = text;
      this.flat = text.length > MEASURED_CHARS || !/[^\x20-\x7e]/.test(text);
    }
    return this.flat ? Math.min(column, text.length) * this.charWidth : columnX(text, column, this.charWidth, this.tabWidth);
  }

  /** Whether rows on screen are lines of the buffer, one for one. */
  get rowsAreLines() {
    const { scroll, view } = this;
    return !view.wrap || scroll.longest <= scroll.width - scroll.gutter - 10;
  }

  /** Visible 0-based line range `[first, last]` with a small overscan. */
  get visibleRange() {
    const { scroll, model } = this;
    if (!model || scroll.height <= 0 || scroll.lineHeight <= 0) return null;
    const maxLine = Math.max(0, model.lines.length - 1);
    const firstRow = Math.max(0, Math.floor(scroll.y / scroll.lineHeight) - 2);
    const lastRow = Math.max(firstRow, Math.ceil((scroll.y + scroll.height) / scroll.lineHeight) + 2);
    const first = Math.min(maxLine, Math.max(0, Math.floor(this.lineForVisualRow(firstRow))));
    const last = Math.min(maxLine, Math.max(first, Math.ceil(this.lineForVisualRow(lastRow))));
    return [first, last];
  }

  /**
   * Whether the overlay draws viewport-only syntax colors over an uncolored
   * native Editor. Falls back to native foreground ink whenever row geometry
   * is not 1:1 with lines (soft-wrap, folded rows, or unknown scroll).
   */
  get syntaxActive() {
    const { scroll, model, view } = this;
    return (
      !view.editorInputs?.colored &&
      Boolean(model) &&
      scroll.known &&
      !scroll.folded &&
      this.rowsAreLines &&
      scroll.height > 0 &&
      Boolean(view.syntax?.hasGrammar)
    );
  }

  /** Selects a range in the Editor and repeats the scroll that causes. */
  select(range) {
    if (!this.code?.set_selected_range) return;
    this.sync();
    this.code.set_selected_range(range);
    this.caret = range.end;
    this.caretLine = minimapLineAt(this.model, range.end);
    // The Editor reveals the start of a range.
    this.scroll.reveal(this.visualRowForLine(minimapLineAt(this.model, range.start)), "set", this.caretX(range.start));
  }

  lineAt(offset) {
    return minimapLineAt(this.model, offset);
  }

  placeCaret(line) {
    const offset = minimapLineOffset(this.model, line);
    this.select({ start: offset, end: offset });
  }

  /**
   * Selects a match. The screen stays still when the match is already on it,
   * and otherwise ends with the match mid-screen.
   */
  showMatch(match, cx) {
    this.sync();
    // The Editor cannot scroll before it has been laid out once.
    if (!this.size || Date.now() - this.codeSince < LAYOUT_MS) {
      const token = {};
      this.moving = token;
      cx.timer.after(LAYOUT_MS, (laterCx) => {
        if (this.moving !== token || this.view.closed) return;
        this.moving = null;
        if (this.size && this.code) this.showMatch(match, laterCx);
      });
      return;
    }
    const range = { start: match.index, end: match.index + match.length };
    const { scroll } = this;
    const steps = [];
    if (!scroll.known && this.rowsAreLines) {
      // Row 0 is the one place every position can be brought to exactly.
      steps.push(() => {
        this.placeCaret(0);
        scroll.reset();
      });
    }
    if (steps.length || !scroll.isRowVisible(match.line)) {
      steps.push(() => this.placeCaret(scroll.centeringRow(match.line)));
    }
    steps.push(() => this.select(range));
    const token = {};
    this.moving = token;
    const run = (stepCx) => {
      if (this.moving !== token || this.view.closed || !this.code) return;
      steps.shift()();
      stepCx.notify();
      // Each step needs the layout the one before it produced.
      if (steps.length) stepCx.timer.after(STEP_MS, run);
      else this.moving = null;
    };
    run(cx);
  }

  /** The Editor starts over after its whole text is set. */
  textReplaced() {
    this.scroll.reset();
    this.caret = -1;
  }

  /** Scrolls a freshly set text from its start back to a line. */
  restoreTop(line) {
    this.sync();
    if (line <= 0) return;
    const rows = Math.ceil(this.scroll.height / this.scroll.lineHeight);
    this.placeCaret(Math.min(line + rows - 1, this.scroll.lineCount - 1));
  }

  handleWheel(event, cx) {
    this.sync();
    const zoom = zoomOf();
    const { lineHeight } = this.scroll;
    const x = event.delta_lines ? event.delta_lines.x * lineHeight : (Number(event.delta?.x) || 0) / zoom;
    const y = event.delta_lines ? event.delta_lines.y * lineHeight : (Number(event.delta?.y) || 0) / zoom;
    if (!x && !y) return;
    this.scroll.wheel(x, y);
    cx.notify();
  }

  handlePress(event, cx) {
    const at = this.localPoint(event);
    if (!at) return;
    this.sync();
    const { scroll } = this;
    if (scroll.press(at.x, at.y)) {
      if (at.x >= scroll.width - 16 && scroll.maxY > 0) scroll.known = true;
      cx.notify();
      return;
    }
    // The fold column hides rows, which nothing reports.
    const line = this.model?.lines[Math.floor((at.y + scroll.y) / scroll.lineHeight)] ?? "";
    if (at.x >= scroll.gutter - 24 && at.x < scroll.gutter - 6 && line.includes("{") && this.view.editorInputs?.colored) scroll.folded = true;
    this.pressed = true;
  }

  handleMove(event, cx) {
    if (event?.pressed_button !== "left") {
      this.release();
      return;
    }
    const at = this.localPoint(event);
    if (!at) return;
    if (this.scroll.drag !== null) {
      this.scroll.dragTo(at.y);
      cx.notify();
    } else if (
      this.pressed &&
      ((at.y < 0 && this.scroll.y > 0) || (at.y > this.scroll.height && this.scroll.y < this.scroll.maxY))
    ) {
      // Selecting past an edge scrolls on a timer of the Editor's own.
      this.scroll.known = false;
    }
  }

  release() {
    if (this.pressed) this.clicked = true;
    this.pressed = false;
    this.scroll.drag = null;
  }

  localPoint(event) {
    const zoom = zoomOf();
    const point = event?.local_position;
    return point ? { x: point.x / zoom, y: point.y / zoom } : null;
  }

  setSize(size, cx) {
    const zoom = zoomOf();
    const next = { width: size.width / zoom, height: size.height / zoom };
    if (this.size?.width === next.width && this.size?.height === next.height) return;
    this.size = next;
    this.measure();
    cx.notify();
  }

  setProbe(kind, width, cx) {
    const value = width / zoomOf();
    if (!(value > 0)) return;
    if (kind === "char") this.charWidth = value / PROBE_CHARS;
    else this.tabWidth = Math.max(this.charWidth, value / PROBE_CHARS);
    this.measure();
    cx.notify();
  }

  /** Surrounds the Editor. The tree keeps its shape, so it is never remounted. */
  wrap(content, t, font) {
    const probe = (id, text) =>
      div()
        .absolute()
        .top(0)
        .left(0)
        .h(0)
        .overflow_hidden()
        .child(
          div()
            .id(`file-editor-probe-${id}`)
            .absolute()
            .whitespace_nowrap()
            .font_family(font)
            .text_size(13)
            .opacity(0)
            .on_size_change((size, cx) => this.setProbe(id, size.width, cx))
            .child(text.repeat(PROBE_CHARS))
        );
    const hideNativeInk = this.syntaxActive;
    return v_flex()
      .relative()
      .flex_1()
      .h_full()
      .min_w(0)
      .min_h(0)
      .overflow_hidden()
      .child(
        v_flex()
          .flex_1()
          .h_full()
          .min_w(0)
          .min_h(0)
          .when(hideNativeInk, (el) => el.text_color("#00000000"))
          .child(content)
      )
      .child(
        div()
          .id("file-editor-overlay")
          .absolute()
          .inset_0()
          .on_size_change((size, cx) => this.setSize(size, cx))
          .on_scroll_wheel((event, cx) => this.handleWheel(event, cx))
          .on_mouse_down("left", (event, cx) => this.handlePress(event, cx))
          .on_window_mouse_move((event, cx) => this.handleMove(event, cx))
          .on_window_mouse_up("left", () => this.release())
          .child(probe("char", "0"))
          .child(probe("tab", "\t"))
      )
      .child(this.renderSyntax(t, font))
      .child(this.renderMatches(t));
  }

  /**
   * Draws syntax-colored text for only the visible rows and columns when the
   * native Editor is uncolored (large files).
   */
  renderSyntax(t, font) {
    const { scroll, model, view } = this;
    const layer = div().absolute().top(0).bottom(0).right(0).left(scroll.gutter).overflow_hidden();
    if (!this.syntaxActive) return layer;

    const first = Math.max(0, Math.floor(scroll.y / scroll.lineHeight));
    const last = Math.min(model.lines.length - 1, Math.ceil((scroll.y + scroll.height) / scroll.lineHeight));
    const charWidth = this.charWidth || DEFAULT_CHAR_WIDTH;
    const tabSize = Math.max(1, Math.round(this.tabWidth / charWidth) || 4);
    const viewWidth = Math.max(0, scroll.width - scroll.gutter);
    const startCol = Math.max(0, Math.floor(scroll.x / charWidth) - 2);
    const endCol = Math.ceil((scroll.x + viewWidth) / charWidth) + 2;
    const syntaxTheme = buildSyntaxTheme(t);
    const fallbackColor = t.foreground;

    const CHUNK_ROWS = 12;
    const chunks = [];
    for (let start = first; start <= last; start += CHUNK_ROWS) {
      const end = Math.min(last, start + CHUNK_ROWS - 1);
      const rows = [];
      for (let line = start; line <= end; line += 1) {
        const text = model.lines[line] ?? "";
        const row = h_flex()
          .flex_none()
          .h(scroll.lineHeight)
          .whitespace_nowrap()
          .font_family(font)
          .text_size(13)
          .line_height(`${scroll.lineHeight}px`);
        if (text) {
          const tokens = view.syntax?.tokensFor(line, text) ?? [];
          const { offsetCols, spans } = sliceVisibleTokens(
            text,
            tokens,
            startCol,
            endCol,
            syntaxTheme,
            fallbackColor,
            tabSize
          );
          if (spans.length) {
            row
              .ml(offsetCols * charWidth - scroll.x)
              .children(spans.map((span) => div().text_color(span.color).child(span.text)));
          }
        }
        rows.push(row);
      }
      chunks.push(
        v_flex()
          .absolute()
          .left(0)
          .top(start * scroll.lineHeight - scroll.y)
          .children(rows)
      );
    }
    return layer.children(chunks);
  }

  renderMatches(t) {
    const { scroll, model } = this;
    const { find } = this.view;
    const layer = div().absolute().top(0).bottom(0).right(0).left(scroll.gutter).overflow_hidden();
    if (!find?.open || !model || !scroll.known || scroll.folded || !this.rowsAreLines) return layer;
    const first = Math.floor(scroll.y / scroll.lineHeight);
    const last = Math.ceil((scroll.y + scroll.height) / scroll.lineHeight);
    const boxes = [];
    const matches = find.matches ?? [];
    for (let i = firstMatchAt(matches, first); i < matches.length && boxes.length < MAX_BOXES; i += 1) {
      const match = matches[i];
      if (match.line > last) break;
      const text = model.lines[match.line] ?? "";
      const left = this.columnX(text, match.column);
      if (left > scroll.x + scroll.width) {
        if (match.line === last || model.lines.length === 1) break;
        continue;
      }
      if (this.flat && left + match.length * this.charWidth < scroll.x) continue;
      const right = this.columnX(text, match.column + match.length);
      if (right < scroll.x) continue;
      const current = i === find.current;
      boxes.push(
        div()
          .absolute()
          .left(left - scroll.x)
          .top(match.line * scroll.lineHeight - scroll.y)
          .w(Math.max(2, right - left))
          .h(scroll.lineHeight)
          .rounded(2)
          .border_1()
          .border_color(`${current ? t.accent : t.ansi3 || t.accent}${current ? "ff" : "66"}`)
          .bg(`${current ? t.accent : t.ansi3 || t.accent}${current ? "55" : "33"}`)
      );
    }
    return layer.children(boxes);
  }
}

/** Index of the first match on or after a line; matches are in document order. */
function firstMatchAt(matches, line) {
  let low = 0;
  let high = matches.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (matches[middle].line < line) low = middle + 1;
    else high = middle;
  }
  return low;
}
