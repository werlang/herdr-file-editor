import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileDropCommand, treeMoveDestination } from "../mods/file-editor/file-drop.js";

/** Runs the production transfer command against disposable paths. */
function transfer(operation, source, folder) {
  const [command, args] = fileDropCommand(operation, source, folder, process.platform === "win32" ? "windows" : null);
  execFileSync(command, args, { stdio: "pipe" });
}

/** Creates a workspace and registers cleanup even if a transfer fails. */
function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), "file-editor-drop-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "dest"));
  return root;
}

test("tree drops move into a folder or the root and skip ineffective moves", () => {
  assert.equal(treeMoveDestination("todo.md", "notes"), "notes/todo.md");
  assert.equal(treeMoveDestination("notes/todo.md", ""), "todo.md");
  assert.equal(treeMoveDestination("notes/drafts", "archive"), "archive/drafts");
  assert.equal(treeMoveDestination("notes/drafts", "notes"), null);
  assert.equal(treeMoveDestination("notes", "notes/drafts"), null);
  assert.equal(treeMoveDestination("notes", "notes-archive"), "notes-archive/notes");
});

test("external drops copy the whole entry and keep the original", (t) => {
  const root = workspace(t);
  const name = "Résumé [2] - O'Brien";
  const original = join(root, name);
  mkdirSync(original);
  writeFileSync(join(original, ".hidden"), "notes");
  transfer("copy", original, join(root, "dest"));
  assert.equal(readFileSync(join(root, "dest", name, ".hidden"), "utf8"), "notes");
  assert.equal(readFileSync(join(original, ".hidden"), "utf8"), "notes");
  assert.deepEqual(readdirSync(join(root, "dest")), [name]);
});

test("tree drops move files and refuse to replace or merge existing items", (t) => {
  const root = workspace(t);
  const destination = join(root, "dest");
  const original = join(root, "notes.txt");
  writeFileSync(original, "before move");
  transfer("move", original, destination);
  assert.equal(existsSync(original), false);
  assert.equal(readFileSync(join(destination, "notes.txt"), "utf8"), "before move");

  writeFileSync(original, "different");
  assert.throws(() => transfer("move", original, destination), /already exists/);
  assert.equal(readFileSync(original, "utf8"), "different");
  assert.equal(readFileSync(join(destination, "notes.txt"), "utf8"), "before move");

  mkdirSync(join(root, "folder"));
  mkdirSync(join(destination, "folder"));
  writeFileSync(join(root, "folder", "new.txt"), "new contents");
  assert.throws(() => transfer("copy", join(root, "folder"), destination), /already exists/);
  assert.deepEqual(readdirSync(join(destination, "folder")), []);
  assert.throws(() => transfer("move", join(root, "folder"), destination), /already exists/);
  assert.deepEqual(readdirSync(join(destination, "folder")), []);
  mkdirSync(join(root, "archive"));
  transfer("move", join(root, "folder"), join(root, "archive"));
  assert.equal(readFileSync(join(root, "archive", "folder", "new.txt"), "utf8"), "new contents");
  assert.equal(existsSync(join(root, "folder")), false);
});

test("POSIX drops preserve symlinks and reject folder cycles through aliases", { skip: process.platform === "win32" }, (t) => {
  const root = workspace(t);
  const source = join(root, "source");
  const alias = join(root, "alias");
  mkdirSync(join(source, "nested"), { recursive: true });
  symlinkSync(join(source, "nested"), alias);
  assert.throws(() => transfer("copy", source, alias), /into itself/);
  assert.throws(() => transfer("move", source, alias), /into itself/);
  transfer("copy", alias, join(root, "dest"));
  assert.equal(lstatSync(join(root, "dest", "alias")).isSymbolicLink(), true);
  assert.deepEqual(readdirSync(join(source, "nested")), []);
});
