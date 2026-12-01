/**
 * The code minimap: a colored overview of the file beside the editor, with a
 * slider over the lines on screen.
 *
 * The native Editor neither reports nor accepts a scroll position. The top line
 * is therefore tracked: wheel events are observed through a pass-through layer,
 * caret moves apply the editor's own reveal rule, and each plain click corrects
 * the estimate from the caret line under the pointer. Scrolling to a line means
 * putting the caret on the line that must come into view. The find view has a
 * real scroll handle, which is used directly.
 */

import { div, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings, setShared, shared } from "herdr";
import { buildSyntaxTheme, syntaxColor } from "./file-logic.js";
import { FIND_LINE_HEIGHT } from "./find-logic.js";
import {
  MINIMAP_CHUNK,
  MINIMAP_COLUMNS,
  MINIMAP_LINE_HEIGHT,
  MINIMAP_MIN_PANE_WIDTH,
  MINIMAP_WIDTH,
  buildMinimapModel,
  fillMinimapChunk,
  minimapGeometry,
  minimapLineAt,
  minimapLineOffset,
  minimapTopForSlider,
  missingMinimapChunk,
  revealLine,
} from "./minimap-logic.js";

const SHARED_KEY = "file-editor.minimap";
/** Space above the editor's first line. */
const EDITOR_PADDING = 7;
const POLL_MS = 100;
/** Script time one background slice may take, and the pause between slices. */
const SLICE_MS = 5;
const SLICE_PAUSE_MS = 12;
const MAX_MATCH_MARKS = 500;

/** Maps each color name to itself, so `syntaxColor` answers which one a token uses. */
const PAINT_KEYS = Object.fromEntries(Object.keys(buildSyntaxTheme()).map((key) => [key, key]));
const paintKey = (token) => syntaxColor(PAINT_KEYS, token);

export class Minimap {
  /** @param {Record<string, any>} view The owning FileEditor view. */
  constructor(view) {
    this.view = view;
    this.top = 0;
    this.caretLine = 0;
    this.caretOffset = -1;
    this.size = null;
    this.drag = null;
    this.model = null;
    this.code = null;
    this.hovered = false;
    this.tokensFor = (line, text) => view.syntax?.tokensFor(line, text) ?? [];
  }

  get enabled() {
    return shared(SHARED_KEY) !== false;
  }

  toggle(cx) {
    setShared(SHARED_KEY, !this.enabled);
    this.drag = null;
    cx.notify();
  }

  /** Whether the strip is drawn. It needs code on screen and enough room. */
  get shown() {
    const { view } = this;
    return (
      this.enabled && view.showsCodeView() && !view.fileError && Boolean(view.code) &&
      (this.size?.width ?? 0) >= MINIMAP_MIN_PANE_WIDTH
    );
  }

  /** Width the strip takes from the pane's right edge. */
  get inset() {
    return this.shown ? MINIMAP_WIDTH : 0;
  }

  get inFindView() {
    return this.view.find?.open === true && !this.view.find.editing;
  }

  get visibleLines() {
    return Math.max(1, ((this.size?.height ?? 0) - EDITOR_PADDING) / FIND_LINE_HEIGHT);
  }

  get geometry() {
    return minimapGeometry({
      lineCount: this.model?.lines.length ?? 1,
      top: this.top,
      visible: this.visibleLines,
      height: this.size?.height ?? 0,
    });
  }

  /** Starts following the caret and the find view's scroll position. */
  start(cx) {
    cx.timer.every(POLL_MS, (timerCx) => this.poll(timerCx));
  }

  poll(cx) {
    const { view } = this;
    if (view.closed || !this.shown) return;
    const before = `${this.top}:${this.caretLine}`;
    const changed = this.refreshModel();
    this.build(cx);
    if (this.inFindView) {
      try {
        // The measured height, not the nominal one: a fraction of a pixel per
        // line adds up to dozens of lines deep in a file.
        const handle = view.findScrollHandle;
        const height = handle.content_size().height;
        if (height > 0) this.top = (handle.offset().y / height) * this.model.lines.length;
      } catch {}
      // Leaving the find view restores its scroll through the caret.
      this.caretOffset = -1;
    } else {
      this.followCaret();
    }
    this.clampTop();
    if (changed || before !== `${this.top}:${this.caretLine}`) cx.notify();
  }

  /** Rebuilds the overview when the buffer is not the one it was made from. */
  refreshModel() {
    const { view } = this;
    if (this.code !== view.code) {
      // A new native editor starts at the top.
      if (this.code) this.top = 0;
      this.code = view.code;
      this.caretOffset = -1;
      this.drag = null;
    }
    const text = view.preparedText ?? "";
    if (this.model?.text === text) return false;
    this.model = buildMinimapModel(text, this.model);
    return true;
  }

  /** The chunks on screen. Only these are ever filled. */
  get chunkRange() {
    const { offset } = this.geometry;
    const chunk = MINIMAP_LINE_HEIGHT * MINIMAP_CHUNK;
    return [Math.floor(offset / chunk), Math.floor((offset + (this.size?.height ?? 0)) / chunk)];
  }

  /** The lines on screen in the strip. */
  get lineRange() {
    const [first, last] = this.model ? this.chunkRange : [0, 0];
    return [first * MINIMAP_CHUNK, (last + 1) * MINIMAP_CHUNK - 1];
  }

  /** Fills the chunks on screen in short slices. */
  build(cx) {
    if (this.building || missingMinimapChunk(this.model, ...this.chunkRange, this.tokensFor) < 0) return;
    this.building = true;
    cx.timer.after(SLICE_PAUSE_MS, (sliceCx) => {
      this.building = false;
      if (this.view.closed || !this.shown || !this.model) return;
      const started = Date.now();
      do {
        const index = missingMinimapChunk(this.model, ...this.chunkRange, this.tokensFor);
        if (index < 0) break;
        const chunk = fillMinimapChunk(this.model, index, this.tokensFor);
        chunk.paths ??= this.buildPaths(chunk.runs);
      } while (Date.now() - started < SLICE_MS);
      sliceCx.notify();
      this.build(sliceCx);
    });
  }

  followCaret() {
    const range = this.code?.selected_range?.();
    if (!range || range.end === this.caretOffset) return;
    const first = this.caretOffset < 0;
    this.caretOffset = range.end;
    this.caretLine = minimapLineAt(this.model, range.end);
    // The initial caret has not scrolled anything; a later move reveals it.
    if (!first && !this.drag) this.top = revealLine(this.top, this.caretLine, this.visibleLines);
  }

  clampTop() {
    this.top = Math.max(0, Math.min(this.geometry.maxTop, this.top));
  }

  handleWheel(event, cx) {
    if (!this.model) return;
    const zoom = Number(settings()?.zoom) || 1;
    const lines = event.delta_lines?.y ?? (Number(event.delta?.y) || 0) / zoom / FIND_LINE_HEIGHT;
    if (!lines) return;
    this.top -= lines;
    this.clampTop();
    cx.notify();
  }

  /** A plain click tells exactly which line is under the pointer. */
  syncFromClick(event, cx) {
    const localY = event?.local_position?.y;
    if (!this.model || this.wraps() || !Number.isFinite(localY)) return;
    const row = Math.floor((localY / (Number(settings()?.zoom) || 1) - EDITOR_PADDING) / FIND_LINE_HEIGHT);
    cx.timer.after(30, (timerCx) => {
      const range = this.view.closed || this.inFindView ? null : this.view.code?.selected_range?.();
      if (!range || range.start !== range.end) return;
      this.refreshModel();
      this.caretOffset = range.end;
      this.caretLine = minimapLineAt(this.model, range.end);
      const implied = this.caretLine - row;
      // Keep the sub-line part of a good estimate; replace a wrong one.
      if (Math.abs(implied - this.top) > 1) this.top = implied;
      this.clampTop();
      timerCx.notify();
    });
  }

  /** With wrapped lines, rows no longer map to lines, so there is no slider. */
  wraps() {
    return this.view.wrap === true && !this.inFindView;
  }

  scrollTo(top, cx) {
    const before = this.top;
    this.top = top;
    this.clampTop();
    const line = Math.round(this.top);
    if (this.inFindView) {
      try {
        this.view.findScrollHandle.scroll_to_item(line, "top");
      } catch {}
    } else if (this.code?.set_selected_range) {
      // Minimal reveal puts the caret's line at the edge it entered from.
      const last = line + Math.max(1, Math.floor(this.visibleLines)) - 1;
      this.placeCaret(this.top > before ? last : line);
    }
    cx.notify();
  }

  placeCaret(line) {
    const offset = minimapLineOffset(this.model, line);
    this.code.set_selected_range({ start: offset, end: offset });
    this.caretOffset = offset;
    this.caretLine = minimapLineAt(this.model, offset);
  }

  localY(event) {
    return (Number(event?.local_position?.y) || 0) / (Number(settings()?.zoom) || 1);
  }

  handlePress(event, cx) {
    cx.stop_propagation();
    this.refreshModel();
    const y = this.localY(event);
    const g = this.geometry;
    if (this.wraps()) {
      this.placeCaret((y + g.offset) / MINIMAP_LINE_HEIGHT);
      this.view.code.focus();
      cx.notify();
      return;
    }
    const onSlider = y >= g.sliderTop && y <= g.sliderTop + g.sliderHeight;
    if (!onSlider) {
      const line = Math.min(this.model.lines.length - 1, Math.floor((y + g.offset) / MINIMAP_LINE_HEIGHT));
      this.scrollTo(line - this.visibleLines / 2, cx);
    }
    this.drag = { grab: y - this.geometry.sliderTop };
  }

  handleDrag(event, cx) {
    if (!this.drag) return;
    if (event?.pressed_button !== "left") {
      this.endDrag(cx);
      return;
    }
    const top = minimapTopForSlider(this.geometry, this.localY(event) - this.drag.grab);
    if (Math.round(top) !== Math.round(this.top)) this.scrollTo(top, cx);
  }

  endDrag(cx) {
    if (!this.drag) return;
    this.drag = null;
    if (!this.inFindView) this.code?.focus?.();
    cx.notify();
  }

  setSize(size, cx) {
    // Sizes arrive in logical pixels, the unit everything here is drawn in.
    if (this.size?.width === size.width && this.size?.height === size.height) return;
    this.size = size;
    cx.notify();
  }

  /**
   * Wraps the code content with the strip. The tree keeps its shape while the
   * strip is hidden so the editor is never remounted.
   *
   * @param {import("gpui-kit").Element} content
   */
  wrap(content, t) {
    const { view } = this;
    if (this.shown) this.refreshModel();
    return h_flex()
      .relative()
      .flex_1()
      .min_h(0)
      .w_full()
      .items_stretch()
      .child(
        div()
          .id("file-minimap-measure")
          .absolute()
          .inset_0()
          .on_size_change((size, cx) => this.setSize(size, cx))
      )
      .child(
        v_flex()
          .relative()
          .flex_1()
          .h_full()
          .min_w(0)
          .min_h(0)
          .child(content)
          .when(this.shown && !this.inFindView, (el) =>
            // Painted above the editor, so it sees events first and lets them through.
            el.child(
              div()
                .id("file-minimap-observer")
                .absolute()
                .inset_0()
                .on_scroll_wheel((event, cx) => this.handleWheel(event, cx))
                .on_mouse_up("left", (event, cx) => this.syncFromClick(event, cx))
            )
          )
      )
      .when(this.shown && view.code, (el) => el.child(this.render(t)));
  }

  render(t) {
    const { model } = this;
    const g = this.geometry;
    const height = this.size.height;
    const syntax = buildSyntaxTheme(t);
    const range = this.chunkRange;
    const first = range[0];
    const last = Math.min(Math.floor((model.lines.length - 1) / MINIMAP_CHUNK), range[1]);
    const chunks = [];
    for (let index = first; index <= last; index += 1) chunks.push(this.renderChunk(index, g, syntax, t));

    const row = (line, color, opacity) =>
      div()
        .absolute()
        .left(0)
        .right(0)
        .top(line * MINIMAP_LINE_HEIGHT - g.offset)
        .h(MINIMAP_LINE_HEIGHT)
        .bg(color)
        .opacity(opacity);
    const from = g.offset / MINIMAP_LINE_HEIGHT - 1;
    const to = (g.offset + height) / MINIMAP_LINE_HEIGHT;
    const find = this.view.find;
    const matchLines = new Set();
    if (find?.open) {
      for (const match of find.matches ?? []) {
        if (match.line > to || matchLines.size >= MAX_MATCH_MARKS) break;
        if (match.line >= from) matchLines.add(match.line);
      }
    }
    const currentMatch = find?.open ? find.matches?.[find.current]?.line ?? -1 : -1;

    return div()
      .id("file-minimap")
      .relative()
      .flex_none()
      .w(MINIMAP_WIDTH)
      .h_full()
      .overflow_hidden()
      .bg(t.background)
      .border_l(1)
      .border_color(t.border)
      .cursor_default()
      .on_hover((hovered, cx) => {
        this.hovered = hovered;
        cx.notify();
      })
      .on_mouse_down("left", (event, cx) => this.handlePress(event, cx))
      .on_window_mouse_move((event, cx) => this.handleDrag(event, cx))
      .on_mouse_up("left", (_event, cx) => this.endDrag(cx))
      .children(chunks)
      .children([...matchLines].map((line) => row(line, t.ansi3 || t.accent, 0.55)))
      .when(currentMatch >= from && currentMatch <= to, (el) => el.child(row(currentMatch, t.accent, 0.9)))
      .when(!this.inFindView && this.caretLine >= from && this.caretLine <= to, (el) =>
        el.child(row(this.caretLine, t.accent, 0.5))
      )
      .when(!this.wraps() && g.maxTop > 0, (el) =>
        el.child(
          div()
            .absolute()
            .left(0)
            .right(0)
            .top(g.sliderTop)
            .h(g.sliderHeight)
            .bg(t.foreground)
            .opacity(this.drag ? 0.22 : this.hovered ? 0.16 : 0.1)
        )
      );
  }

  /** Draws one group of rows. Its paths are kept until the buffer changes. */
  renderChunk(index, g, syntax, t) {
    const rows = MINIMAP_CHUNK;
    const paths = (this.model.chunks.get(index) ?? this.model.old.get(index))?.paths ?? [];
    return div()
      .absolute()
      .left(4)
      .top(index * rows * MINIMAP_LINE_HEIGHT - g.offset)
      .w(MINIMAP_COLUMNS)
      .h(rows * MINIMAP_LINE_HEIGHT)
      .opacity(0.7)
      .children(
        paths.map(({ color: key, path }) =>
          globalThis.window.paint_path(path, key ? syntax[key] : t.foreground).absolute().inset_0()
        )
      );
  }

  /** One path per color. Percentages keep the geometry right at any app zoom. */
  buildPaths(runs) {
    const builders = new Map();
    const x = (column) => `${(column / MINIMAP_COLUMNS) * 100}%`;
    const y = (pixels) => `${(pixels / (MINIMAP_CHUNK * MINIMAP_LINE_HEIGHT)) * 100}%`;
    for (const { row, column, length, token } of runs) {
      const key = paintKey(token);
      if (!builders.has(key)) builders.set(key, PathBuilder.fill());
      const x0 = x(column);
      const x1 = x(column + length);
      const y0 = y(row * MINIMAP_LINE_HEIGHT);
      const y1 = y(row * MINIMAP_LINE_HEIGHT + 2);
      builders.get(key).add_polygon([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true);
    }
    return [...builders].map(([color, builder]) => ({ color, path: builder.build() }));
  }
}
