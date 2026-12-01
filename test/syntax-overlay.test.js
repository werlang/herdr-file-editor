import test from "node:test";
import assert from "node:assert/strict";
import { buildSyntaxTheme } from "../mods/file-editor/file-logic.js";
import { mergeSyntaxRanges, sliceVisibleTokens } from "../mods/file-editor/syntax-overlay-logic.js";

const THEME = buildSyntaxTheme();
const FG = "#eeeeee";

test("mergeSyntaxRanges combines optional line ranges", () => {
  assert.equal(mergeSyntaxRanges(null, null), null);
  assert.deepEqual(mergeSyntaxRanges([10, 40], null), [10, 40]);
  assert.deepEqual(mergeSyntaxRanges(null, [5, 20]), [5, 20]);
  assert.deepEqual(mergeSyntaxRanges([10, 40], [5, 25]), [5, 40]);
});

test("sliceVisibleTokens merges adjacent same-color tokens and falls back to foreground", () => {
  const tokens = [
    { text: "const", token: "keyword" },
    { text: " ", token: null },
    { text: "x", token: null },
    { text: " = ", token: null },
    { text: "42", token: "number" },
  ];
  const { offsetCols, spans } = sliceVisibleTokens("const x = 42", tokens, 0, 80, THEME, FG);
  assert.equal(offsetCols, 0);
  assert.deepEqual(spans, [
    { text: "const", color: THEME.keyword },
    { text: " x = ", color: FG },
    { text: "42", color: THEME.number },
  ]);
});

test("sliceVisibleTokens clips horizontally to the visible column window", () => {
  const line = "a".repeat(500) + "const" + "b".repeat(500);
  const tokens = [
    { text: "a".repeat(500), token: null },
    { text: "const", token: "keyword" },
    { text: "b".repeat(500), token: null },
  ];
  const { offsetCols, spans } = sliceVisibleTokens(line, tokens, 498, 507, THEME, FG);
  assert.equal(offsetCols, 498);
  assert.deepEqual(spans, [
    { text: "aa", color: FG },
    { text: "const", color: THEME.keyword },
    { text: "bb", color: FG },
  ]);
});

test("sliceVisibleTokens expands tabs to tab stops and strips CR", () => {
  const tokens = [
    { text: "\t", token: null },
    { text: "fn\r", token: "keyword" },
  ];
  const { offsetCols, spans } = sliceVisibleTokens("\tfn\r", tokens, 0, 20, THEME, FG, 4);
  assert.equal(offsetCols, 0);
  assert.deepEqual(spans, [
    { text: "    ", color: FG },
    { text: "fn", color: THEME.keyword },
  ]);
});

test("sliceVisibleTokens renders plain line in fallback color when untokenized", () => {
  const { offsetCols, spans } = sliceVisibleTokens("hello world", [], 6, 20, THEME, FG);
  assert.equal(offsetCols, 6);
  assert.deepEqual(spans, [{ text: "world", color: FG }]);
});
