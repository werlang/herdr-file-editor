import assert from "node:assert/strict";
import test from "node:test";
import { pruneTreeSelection, treeDeletionTargets, treeSelectionRange } from "../mods/file-editor/tree-selection.js";

test("Shift-click includes both ends in visible order and falls back when the anchor was hidden", () => {
  const src = { path: "src", isDir: true };
  const nested = { path: "src/main.js", isDir: false };
  const readme = { path: "README.md", isDir: false };
  const rows = [src, nested, readme];
  assert.deepEqual(treeSelectionRange(rows, "README.md", "src"), [src, nested, readme]);
  assert.deepEqual(treeSelectionRange(rows, "src/main.js", "README.md"), [nested, readme]);
  assert.deepEqual(treeSelectionRange(rows, "hidden/photo.png", "README.md"), [readme]);
});

test("a selected folder covers its descendants but keeps other selected entries", () => {
  const selection = new Map([
    ["src/components/view.js", false],
    ["src", true],
    ["src-backup/view.js", false],
    ["src/components", true],
    ["README.md", false],
  ]);
  assert.deepEqual(treeDeletionTargets(selection), [
    { path: "src", isDir: true },
    { path: "src-backup/view.js", isDir: false },
    { path: "README.md", isDir: false },
  ]);
});

test("collapsing a folder prunes hidden selections and deleting it also prunes the folder", () => {
  const selection = new Map([["src", true], ["src/view.js", false], ["src-backup", true]]);
  pruneTreeSelection(selection, "src", false);
  assert.deepEqual([...selection.keys()], ["src", "src-backup"]);
  pruneTreeSelection(selection, "src");
  assert.deepEqual([...selection.keys()], ["src-backup"]);
});
