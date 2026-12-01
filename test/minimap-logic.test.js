import test from "node:test";
import assert from "node:assert/strict";
import {
  MINIMAP_COLUMNS,
  buildMinimapModel,
  MINIMAP_CHUNK,
  fillMinimapChunk,
  minimapGeometry,
  minimapLineAt,
  minimapLineOffset,
  minimapRuns,
  minimapTopForSlider,
  missingMinimapChunk,
  revealLine,
} from "../mods/file-editor/minimap-logic.js";

test("minimapRuns splits on blanks, expands tabs and cuts at the width", () => {
  assert.deepEqual(minimapRuns([{ text: "\tif  x", token: "keyword" }]), [
    { column: 4, length: 2, token: "keyword" },
    { column: 8, length: 1, token: "keyword" },
  ]);
  assert.deepEqual(minimapRuns([{ text: "x".repeat(500), token: null }]), [
    { column: 0, length: MINIMAP_COLUMNS, token: null },
  ]);
  assert.deepEqual(minimapRuns([{ text: "\t".repeat(50) + "x", token: null }]), []);
});

test("minimapGeometry keeps the slider inside the pane at both ends", () => {
  const start = minimapGeometry({ lineCount: 1000, top: 0, visible: 40, height: 600 });
  assert.equal(start.sliderTop, 0);
  assert.equal(start.offset, 0);
  const end = minimapGeometry({ lineCount: 1000, top: 5000, visible: 40, height: 600 });
  assert.equal(end.sliderTop + end.sliderHeight, 600);
  assert.equal(end.offset, 2400);
});

test("minimapTopForSlider inverts the geometry, long and short files alike", () => {
  for (const lineCount of [100, 1000, 20000]) {
    const g = minimapGeometry({ lineCount, top: 37, visible: 40, height: 600 });
    assert.ok(Math.abs(minimapTopForSlider(g, g.sliderTop) - 37) < 1e-6, String(lineCount));
  }
  const fits = minimapGeometry({ lineCount: 10, top: 0, visible: 40, height: 600 });
  assert.equal(minimapTopForSlider(fits, 50), 0);
});

test("revealLine scrolls only as far as needed", () => {
  assert.equal(revealLine(10, 15, 20.5), 10);
  assert.equal(revealLine(10, 5, 20.5), 5);
  assert.equal(revealLine(10, 30, 20.5), 11);
});

test("line and offset lookups agree", () => {
  const model = buildMinimapModel("ab\n\ncde\n", "text");
  for (let line = 0; line < 4; line += 1) assert.equal(minimapLineAt(model, minimapLineOffset(model, line)), line);
  assert.equal(minimapLineAt(model, 999), 3);
});

/** Fills the chunks of a range, as the background slices do. */
function fill(model, first, last) {
  const filled = [];
  for (;;) {
    const index = missingMinimapChunk(model, first, last);
    if (index < 0) return filled;
    fillMinimapChunk(model, index);
    filled.push(index);
    assert.ok(filled.length < 100, "filling must settle");
  }
}

const tokensOf = (model, index) => [...new Set(model.chunks.get(index).runs.map((run) => run.token))];

test("chunks carry multi-line state and correct a guess made after a jump", () => {
  const lines = ["/*", ...Array.from({ length: MINIMAP_CHUNK * 4 }, () => "word")];
  const model = buildMinimapModel(lines.join("\n"), "js");
  fill(model, 2, 3);
  assert.notDeepEqual(tokensOf(model, 2), ["comment"]);
  fill(model, 0, 3);
  for (const index of [0, 1, 2, 3]) assert.deepEqual(tokensOf(model, index), ["comment"]);
});

test("an edit reuses every chunk it does not affect", () => {
  const lines = Array.from({ length: MINIMAP_CHUNK * 4 }, (_, i) => `const v${i} = ${i};`);
  const first = buildMinimapModel(lines.join("\n"), "js");
  fill(first, 0, 9);
  lines[MINIMAP_CHUNK] = "changed();";
  const edited = buildMinimapModel(lines.join("\n"), "js", first);
  fill(edited, 0, 9);
  assert.deepEqual([0, 1, 2, 3].map((i) => edited.chunks.get(i) === first.chunks.get(i)), [true, false, true, true]);
});
