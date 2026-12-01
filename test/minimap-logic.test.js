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

test("line and offset lookups agree", () => {
  const model = buildMinimapModel("ab\n\ncde\n");
  for (let line = 0; line < 4; line += 1) assert.equal(minimapLineAt(model, minimapLineOffset(model, line)), line);
  assert.equal(minimapLineAt(model, 999), 3);
});

test("chunks are redrawn only when their lines or tokens change", () => {
  const lines = Array.from({ length: MINIMAP_CHUNK * 3 }, (_, i) => `line ${i}`);
  const tokens = new Map();
  const tokensFor = (line) => tokens.get(line) ?? [];
  const fill = (model) => {
    const filled = [];
    for (let index; (index = missingMinimapChunk(model, 0, 9, tokensFor)) >= 0; ) {
      fillMinimapChunk(model, index, tokensFor);
      filled.push(index);
    }
    return filled;
  };
  const model = buildMinimapModel(lines.join("\n"));
  assert.deepEqual(fill(model), [0, 1, 2]);
  tokens.set(MINIMAP_CHUNK, [{ text: "line 12", token: "comment" }]);
  assert.deepEqual(fill(model), [1]);
  assert.equal(model.chunks.get(1).runs[0].token, "comment");

  lines[0] = "edited";
  const edited = buildMinimapModel(lines.join("\n"), model);
  fill(edited);
  assert.deepEqual([0, 1, 2].map((i) => edited.chunks.get(i) === model.chunks.get(i)), [false, true, true]);
});

import { buildWrapMap, logicalLineForVisualRow } from "../mods/file-editor/minimap-logic.js";

test("buildWrapMap and logicalLineForVisualRow map wrapped visual rows back to logical lines", () => {
  const map = buildWrapMap(["short", "a".repeat(25), "end"], 10);
  assert.deepEqual(map.rowStarts, [0, 1, 4]);
  assert.equal(map.totalRows, 5);
  assert.equal(logicalLineForVisualRow(map, 0), 0);
  assert.equal(logicalLineForVisualRow(map, 1), 1);
  assert.equal(logicalLineForVisualRow(map, 3), 1);
  assert.equal(logicalLineForVisualRow(map, 4), 2);
});
