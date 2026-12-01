/**
 * The code minimap: a colored overview of the file beside the editor, with a
 * slider over the lines on screen.
 *
 * The Editor's scroll position comes from `EditorOverlay`. Scrolling to a line
 * means putting the caret on the line that must come into view.
 */

import { div, PathBuilder } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings, setShared, shared } from "herdr";
import { buildSyntaxTheme, syntaxColor } from "./file-logic.js";
import {
  MINIMAP_CHUNK,
  MINIMAP_COLUMNS,
  MINIMAP_LINE_HEIGHT,
  MINIMAP_MIN_PANE_WIDTH,
  MINIMAP_WIDTH,
  fillMinimapChunk,
  minimapGeometry,
  minimapTopForSlider,
  missingMinimapChunk,
} from "./minimap-logic.js";

const SHARED_KEY = "file-editor.minimap";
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
    this.size = null;
    this.drag = null;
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

  get overlay() {
    return this.view.overlay;
  }

  get model() {
    return this.overlay.model;
  }

  get top() {
    const visualTop = this.overlay.scroll.y / this.overlay.scroll.lineHeight;
    return this.overlay.lineForVisualRow(visualTop);
  }

  get visibleLines() {
    const visualRows = Math.max(1, (this.size?.height ?? 0) / this.overlay.scroll.lineHeight);
    if (!this.overlay.wrapMap) return visualRows;
    const visualTop = this.overlay.scroll.y / this.overlay.scroll.lineHeight;
    return Math.max(1, this.overlay.lineForVisualRow(visualTop + visualRows) - this.overlay.lineForVisualRow(visualTop));
  }

  get geometry() {
    return minimapGeometry({
      lineCount: this.model?.lines.length ?? 1,
      top: this.top,
      visible: this.visibleLines,
      height: this.size?.height ?? 0,
    });
  }

  /** Starts filling the strip as it scrolls and changes. */
  start(cx) {
    cx.timer.every(POLL_MS, (timerCx) => {
      if (!this.view.closed && this.shown && this.model) this.build(timerCx);
    });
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

  /** With wrapped lines and no wrap map, rows no longer map to lines, so there is no slider. */
  wraps() {
    return !this.overlay.rowsAreLines && !this.overlay.wrapMap;
  }

  scrollTo(top, cx) {
    const line = Math.round(Math.max(0, Math.min(this.geometry.maxTop, top)));
    // Minimal reveal puts the caret's line at the edge it entered from.
    const last = line + Math.max(1, Math.floor(this.visibleLines)) - 1;
    this.overlay.placeCaret(line > this.top ? last : line);
    cx.notify();
  }

  localY(event) {
    return (Number(event?.local_position?.y) || 0) / (Number(settings()?.zoom) || 1);
  }

  handlePress(event, cx) {
    cx.stop_propagation();
    this.overlay.sync();
    if (!this.model) return;
    const y = this.localY(event);
    const g = this.geometry;
    if (this.wraps()) {
      this.overlay.placeCaret((y + g.offset) / MINIMAP_LINE_HEIGHT);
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
    if (!this.view.find?.open) this.view.code?.focus?.();
    cx.notify();
  }

  setSize(size, cx) {
    // Sizes arrive in window pixels.
    const zoom = Number(settings()?.zoom) || 1;
    const next = { width: size.width / zoom, height: size.height / zoom };
    if (this.size?.width === next.width && this.size?.height === next.height) return;
    this.size = next;
    cx.notify();
  }

  /**
   * Wraps the code content with the strip. The tree keeps its shape while the
   * strip is hidden so the editor is never remounted.
   *
   * @param {import("gpui-kit").Element} content
   */
  wrap(content, t, font) {
    this.overlay.sync(true);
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
      .child(this.overlay.wrap(content, t, font))
      .when(this.shown && Boolean(this.model), (el) => el.child(this.render(t)));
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
      .when(this.overlay.caretLine >= from && this.overlay.caretLine <= to, (el) =>
        el.child(row(this.overlay.caretLine, t.accent, 0.5))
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
