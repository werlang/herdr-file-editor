import test from "node:test";
import assert from "node:assert/strict";
import { EditorScroll, columnX, editorGutterWidth, editorLineHeight } from "../mods/file-editor/editor-scroll.js";

/** A 500-line file in a 40-row pane, 21px rows. */
function make(y = 0) {
  const s = new EditorScroll();
  Object.assign(s, { width: 900, height: 840, lineHeight: 21, gutter: 55, lineCount: 500, longest: 600, y });
  return s;
}

test("line height and gutter follow GPUI's rounding", () => {
  assert.equal(editorLineHeight(1), 21);
  assert.equal(editorLineHeight(1.5) * 1.5, 32);
  assert.equal(editorGutterWidth(6710, 7.8), 4 * 7.8 + 24);
  assert.equal(editorGutterWidth(5, 8), 3 * 8 + 24);
});

test("columnX handles tabs, wide characters and surrogates", () => {
  assert.equal(columnX("abc", 2, 8, 32), 16);
  assert.equal(columnX("\tx", 1, 8, 32), 32);
  assert.equal(columnX("ab\tx", 3, 8, 32), 32);
  assert.equal(columnX("漢x", 1, 8, 32), 16);
  assert.equal(columnX("\u{1f600}x", 2, 8, 32), 16);
});

test("wheel scrolling is exact and stops where the editor does", () => {
  const s = make();
  s.wheel(0, -33.5);
  assert.equal(s.y, 33.5);
  s.wheel(0, 100);
  assert.equal(s.y, 0);
  s.wheel(0, -1e6);
  // Half a pane of empty space follows the last line.
  assert.equal(s.y, 500 * 21 + 420 - 840);
});

test("a row already on screen never scrolls", () => {
  const s = make(210.25);
  for (const row of [11, 30, 48]) {
    s.reveal(row, "set", 40);
    assert.equal(s.y, 210.25, `row ${row}`);
  }
});

test("reveal brings a row to the edge it came from", () => {
  const down = make();
  down.reveal(100);
  assert.equal(down.y, 100 * 21 - 840 + 21);
  const up = make(4200);
  up.reveal(50);
  assert.equal(up.y, 50 * 21);
});

test("vertical movement and typing keep three rows clear of the edges", () => {
  const down = make();
  down.reveal(38, "move");
  assert.equal(down.y, 38 * 21 + 63 - 840);
  const up = make(4200);
  up.reveal(201, "move");
  assert.equal(up.y, 201 * 21 - 63 + 21);
  const typed = make(4200);
  typed.reveal(201, "type");
  assert.equal(typed.y, 201 * 21 - 63);
});

test("centering in two reveals ends with the row mid-screen, both ways", () => {
  for (const [from, row] of [[0, 300], [8000, 100]]) {
    const s = make(from);
    s.reveal(s.centeringRow(row));
    const before = s.y;
    assert.ok(Math.abs(row * 21 - s.y - 420) <= 21);
    s.reveal(row);
    assert.equal(s.y, before);
  }
});

test("horizontal reveal keeps the caret's margin", () => {
  const s = make();
  s.longest = 3000;
  s.reveal(5, "set", 2000);
  assert.equal(s.x, 2000 - (900 - 55) + 10);
  s.reveal(5, "set", 0);
  assert.equal(s.x, 0);
});

test("dragging the scrollbar thumb repeats its formula", () => {
  const s = make();
  const { start, inner, travel } = s.thumb();
  assert.equal(s.press(895, start + 10), true);
  s.dragTo(start + 10);
  assert.equal(s.y, 0);
  s.dragTo(start + 10 + travel / 2);
  assert.ok(Math.abs(s.y - s.maxY / 2) < 1e-9);
  s.dragTo(1e6);
  assert.equal(s.y, s.maxY);
  // A press on the track centers the thumb there.
  const track = make();
  track.press(895, 420);
  assert.ok(Math.abs(track.thumb().start + inner / 2 - 420) < 1e-6);
  assert.equal(make().press(400, 400), false);
});
