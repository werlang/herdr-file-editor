import assert from "node:assert/strict";
import test from "node:test";
import { editorPosition, planCommentToggle, planLineEdit } from "../mods/file-editor/editor-shortcuts.js";

test("Go to Line accepts positions in a CRLF buffer with Unicode and a final empty line", () => {
  const text = "\uFEFFa\r\n😀b\r\n";
  assert.equal(editorPosition(text, " 1 "), 1);
  assert.equal(editorPosition(text, "2:3"), 6);
  assert.equal(editorPosition(text, "2:2"), 4);
  assert.equal(editorPosition(text, "3"), 9);
  assert.equal(editorPosition("", "1"), 0);
  for (const invalid of ["", "0", "4", "2:0", "2:5", "1:", "1.5", "1e2"]) {
    assert.equal(editorPosition(text, invalid), null);
  }
});

/** Applies the planned patch to exercise the same range contract as EditorState.replace. */
function lineEdit(text, selection, operation, direction) {
  const edit = planLineEdit(text, selection, operation, direction);
  if (!edit) return null;
  const edited = text.slice(0, edit.range.start) + edit.text + text.slice(edit.range.end);
  return [edited, edit.selection];
}

test("moving a selection ending at the next line moves only the selected lines", () => {
  assert.deepEqual(lineEdit("one\r\ntwo\r\nthree", { start: 0, end: 10 }, "move", 1), [
    "three\r\none\r\ntwo", { start: 7, end: 15 },
  ]);
  assert.deepEqual(lineEdit("\uFEFFone\ntwo", { start: 6, end: 6 }, "move", -1), [
    "\uFEFFtwo\none", { start: 2, end: 2 },
  ]);
  assert.equal(lineEdit("one\ntwo", { start: 1, end: 1 }, "move", -1), null);
  assert.equal(lineEdit("one\ntwo", { start: 6, end: 6 }, "move", 1), null);
});

test("duplicating moves the selection to the copy and preserves the existing newline convention", () => {
  assert.deepEqual(lineEdit("top\r\nend", { start: 6, end: 8 }, "duplicate", 1), [
    "top\r\nend\r\nend", { start: 11, end: 13 },
  ]);
  assert.deepEqual(lineEdit("a\nb\n", { start: 0, end: 3 }, "duplicate", -1), [
    "a\nb\na\nb\n", { start: 0, end: 3 },
  ]);
});

test("deleting uses one range and removes the adjacent separator, including at EOF", () => {
  assert.deepEqual(lineEdit("a\r\nb\r\nc", { start: 3, end: 6 }, "delete", 0), [
    "a\r\nc", { start: 3, end: 3 },
  ]);
  assert.deepEqual(lineEdit("a\r\nb", { start: 3, end: 3 }, "delete", 0), [
    "a", { start: 1, end: 1 },
  ]);
  assert.deepEqual(lineEdit("\uFEFFa", { start: 0, end: 0 }, "delete", 0), [
    "\uFEFF", { start: 1, end: 1 },
  ]);
});

function commentEdit(text, selection, language = "js", filePath = "") {
  const edit = planCommentToggle(text, selection, language, filePath);
  const edited = text.slice(0, edit.range.start) + edit.text + text.slice(edit.range.end);
  return [edited, edit.selection];
}

test("commenting and uncommenting a single line preserves indentation and caret", () => {
  const [commented, sel1] = commentEdit("  const x = 1;", { start: 8, end: 8 }, "js");
  assert.equal(commented, "  // const x = 1;");
  assert.deepEqual(sel1, { start: 11, end: 11 });

  const [uncommented, sel2] = commentEdit(commented, sel1, "js");
  assert.equal(uncommented, "  const x = 1;");
  assert.deepEqual(sel2, { start: 8, end: 8 });
});

test("multi-line comment aligns to minimum indentation and skips blank lines", () => {
  const src = "  if (ok) {\n\n    run();\n  }";
  const [commented, sel] = commentEdit(src, { start: 2, end: src.length }, "js");
  assert.equal(commented, "  // if (ok) {\n\n  //   run();\n  // }");
  const [uncommented] = commentEdit(commented, sel, "js");
  assert.equal(uncommented, src);
});

test("comment toggle uses language-appropriate delimiters for hash, dash, css, and html", () => {
  assert.equal(commentEdit("x = 1", { start: 0, end: 0 }, "python")[0], "# x = 1");
  assert.equal(commentEdit("# x = 1", { start: 0, end: 0 }, "python")[0], "x = 1");
  assert.equal(commentEdit("SELECT 1;", { start: 0, end: 0 }, "sql")[0], "-- SELECT 1;");
  assert.equal(commentEdit("  color: red;", { start: 2, end: 2 }, "css")[0], "  /* color: red; */");
  assert.equal(commentEdit("  /* color: red; */", { start: 5, end: 5 }, "css")[0], "  color: red;");
  assert.equal(commentEdit("  <div>hi</div>", { start: 2, end: 2 }, "html")[0], "  <!-- <div>hi</div> -->");
  assert.equal(commentEdit("  <!-- <div>hi</div> -->", { start: 7, end: 7 }, "html")[0], "  <div>hi</div>");
  assert.equal(commentEdit("node_modules/", { start: 0, end: 0 }, "text", ".gitignore")[0], "# node_modules/");
  assert.equal(commentEdit("PORT=3000", { start: 0, end: 0 }, "text", ".env.local")[0], "# PORT=3000");
  assert.equal(commentEdit("key=val", { start: 0, end: 0 }, "text", "config.ini")[0], "; key=val");
  assert.equal(commentEdit("echo hi", { start: 0, end: 0 }, "text", "run.bat")[0], "REM echo hi");
  assert.equal(commentEdit("$a: 1;", { start: 0, end: 0 }, "css", "app.scss")[0], "// $a: 1;");
});
