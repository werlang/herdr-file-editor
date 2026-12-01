import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { initialSyntaxState, loadGrammar, parseSyntaxLine, sameSyntaxState } from "../mods/file-editor/syntax-engine.js";
import { SyntaxDocument } from "../mods/file-editor/syntax-document.js";
import { translateRegex } from "../scripts/oniguruma-to-js.mjs";

const dir = new URL("../mods/file-editor/grammars/", import.meta.url);
const grammar = (language) => loadGrammar(JSON.parse(fs.readFileSync(new URL(`${language}.json`, dir), "utf8")));

function parse(language, text) {
  const g = grammar(language);
  let state = initialSyntaxState(g);
  return text.split("\n").map((line) => {
    const result = parseSyntaxLine(g, state, line);
    state = result.state;
    assert.equal(result.tokens.map((t) => t.text).join(""), line);
    return result.tokens;
  });
}

const names = (language, text) => parse(language, text).flat().map((t) => [t.text.trim(), t.token]).filter(([t]) => t);
const has = (list, text, token) => list.some(([t, n]) => t === text && n === token);

test("JavaScript is colored as the native Editor colors it", () => {
  // Read off a recording of the native Editor showing these lines.
  const list = names("js", "el.on((event, cx) => this.handleWheel(event, cx))\nrows.length === 0 || x\nrow(-rows.offset, { header: true })");
  assert.ok(has(list, "=>", "keyword"));
  for (const op of ["===", "||", "-"]) assert.ok(has(list, op, "operator"), op);
  assert.ok(has(list, "true", "boolean"));
  assert.ok(has(list, "0", "number"));
  for (const plain of ["this", "handleWheel"]) assert.ok(has(list, plain, "variable"), plain);
});

test("Markdown passes Herdr's own highlighter test", () => {
  // The cases of `markdown_shows_its_structure` in Herdr's syntax.rs.
  const all = parse("markdown", "# Title\n\n- item with `code` and **bold** and *it*\n\n> quote\n\n[x](http://x)\n").flat();
  for (const [text, token] of [["#", "heading"], ["Title", "heading"], ["-", "list"], ["`", "code"], ["code", "code"], ["**", "strong"], ["bold", "strong"], ["it", "emphasis"], ["quote", "quote"], ["http://x", "link"]]) {
    assert.ok(all.some((t) => t.token === token && t.text.includes(text)), `${text} ${token}`);
  }
  assert.ok(!all.some((t) => t.token && t.text.includes("item with")));
});

test("multi-line constructs carry over, including heredoc back references", () => {
  assert.equal(parse("js", "/* a\nb */ c")[1][0].token, "comment");
  const bash = parse("bash", "cat <<END\ntext\nEND\necho hi");
  assert.equal(bash[1][0].token, "string");
  assert.equal(bash[3][0].token, "function");
  assert.equal(parse("python", 'x = """a\nb"""')[1][0].token, "string");
});

test("every grammar loads, compiles and preserves odd text", () => {
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const g = grammar(file.slice(0, -5));
    for (const source of g.sources) new RegExp(source, "dy");
    parse(file.slice(0, -5), "a \u{1f600} é\t{[(<\"'`\n\n}])>\n# // -- /* <?php <!-- $x @y");
  }
});

/** Runs a document to the end and returns its tokens. */
function finish(doc) {
  while (!doc.done) doc.step(0, 0, () => false);
  return doc.tokens;
}
const fresh = (g, text) => {
  const doc = new SyntaxDocument();
  doc.setGrammar(g);
  doc.setText(text);
  return doc;
};

test("an edited document ends up exactly like one parsed from scratch", () => {
  const g = grammar("js");
  let seed = 7;
  const random = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const pool = ["const a = 1;", "/*", "*/", "`", "}", "f(() => {", "", "// x", "\"s\"", "/re/g.test(a)"];
  const lines = Array.from({ length: 60 }, () => pool[random(pool.length)]);
  const doc = fresh(g, lines.join("\n"));
  for (let i = 0; i < 150; i += 1) {
    const at = random(lines.length);
    if (random(3) === 0 && lines.length > 5) lines.splice(at, 1 + random(3));
    else if (random(2)) lines.splice(at, 0, pool[random(pool.length)]);
    else lines[at] = pool[random(pool.length)];
    doc.setText(lines.join("\n"));
    // Stop partway at times, so edits land on unfinished work.
    let budget = random(80);
    doc.step(random(60), 60, () => budget-- <= 0);
    if (i % 5 === 0) assert.deepEqual(finish(doc), finish(fresh(g, lines.join("\n"))), `edit ${i}`);
  }
});

test("a small edit reparses little and keeps token identity elsewhere", () => {
  const g = grammar("js");
  const lines = Array.from({ length: 500 }, (_, i) => `const v${i} = ${i};`);
  const doc = fresh(g, lines.join("\n"));
  const before = [...finish(doc)];
  lines[100] = "let edited = 2;";
  doc.setText(lines.join("\n"));
  let steps = 0;
  doc.step(0, 0, () => steps++ > 5);
  assert.ok(doc.done);
  assert.equal(doc.tokens[99], before[99]);
  assert.notEqual(doc.tokens[100], before[100]);
  assert.equal(doc.tokens[499], before[499]);
});

test("a jump colors the visible lines first and corrects them later", () => {
  const doc = fresh(grammar("js"), ["/*", ...Array.from({ length: 200 }, () => "const a = 1;")].join("\n"));
  let steps = 0;
  doc.step(150, 160, () => steps++ >= 11);
  assert.equal(doc.tokens[150][0].token, "keyword");
  finish(doc);
  assert.equal(doc.tokens[150][0].token, "comment");
  assert.ok(!sameSyntaxState(null, doc.ends[0]));
});

test("translateRegex keeps Oniguruma meaning", () => {
  const re = (source) => new RegExp(translateRegex(source).source);
  assert.ok(re("(?i:select)\\b").test("SeLeCt x"));
  assert.ok(re("(?x) a \\s b # note").test("a b"));
  assert.ok(!re("(?>a+)ab").test("aaab"));
  assert.ok(!re("a++ab").test("aaab"));
  assert.ok(re("^[[:alpha:]_]+$").test("ab_c"));
  assert.ok(re("^[a-z&&[^aeiou]]+$").test("xyz"));
  assert.ok(!re("^[a-z&&[^aeiou]]+$").test("xaz"));
  assert.ok(re("(?m:$)").test("a\n"));
  assert.ok(re("\\h{2}").test("fF"));
  assert.deepEqual(translateRegex("(?>(a))(b)").groups, [2, 3]);
  assert.ok(re("(?>(a))(b)\\2").test("abb"));
  assert.throws(() => translateRegex("\\Gx"));
});
