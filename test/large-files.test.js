import test from "node:test";
import assert from "node:assert/strict";
import { highlightPolicy } from "../mods/file-editor/highlight-cost.js";

test("highlightPolicy colors what typing can bear", () => {
  assert.equal(highlightPolicy("js", 10_000), "on");
  assert.equal(highlightPolicy("markdown", 9_000), "on");
  assert.equal(highlightPolicy("js", 228_000), "ask");
  assert.equal(highlightPolicy("cpp", 390_000), "off");
  assert.equal(highlightPolicy("text", 390_000), "on");
  assert.equal(highlightPolicy("", 390_000), "on");
});
