import test from "node:test";
import assert from "node:assert/strict";
import { highlightPolicy } from "../mods/file-editor/highlight-cost.js";
import { MarkdownLayout } from "../mods/file-editor/markdown-layout.js";

test("highlightPolicy colors what typing can bear", () => {
  assert.equal(highlightPolicy("js", 10_000), "on");
  assert.equal(highlightPolicy("markdown", 9_000), "on");
  assert.equal(highlightPolicy("js", 228_000), "ask");
  assert.equal(highlightPolicy("cpp", 390_000), "off");
  assert.equal(highlightPolicy("text", 390_000), "on");
  assert.equal(highlightPolicy("", 390_000), "on");
});

const big = "# T\n\nSome paragraph of text.\n\n- one\n- two\n- three\n\n".repeat(2000);

test("the preview draws a few pieces of a long document", () => {
  const layout = new MarkdownLayout();
  layout.setWidth(800);
  layout.setSource(big);
  assert.ok(layout.pieces.length > 9000);
  for (const y of [0, layout.height / 2, layout.height]) {
    const [first, last] = layout.range(y, 900);
    assert.ok(last - first > 0 && last - first < 90, `${last - first} pieces`);
    assert.ok(layout.layout()[first] <= Math.max(y, 24));
  }
});

test("splitting keeps all items, rows, lines and numbering", () => {
  const layout = new MarkdownLayout();
  const rows = Array.from({ length: 50 }, (_, i) => `| ${i} | x |`).join("\n");
  const code = Array.from({ length: 130 }, (_, i) => `line ${i}`).join("\n");
  layout.setSource(`3. a\n4. b\n\n| A | B |\n| --- | --- |\n${rows}\n\n\`\`\`\n${code}\n\`\`\`\n`);
  const of = (type) => layout.pieces.map((p) => p.block).filter((b) => b.type === type);
  assert.deepEqual(of("list").map((b) => b.start), [3, 4]);
  assert.equal(of("table").flatMap((b) => b.rows).length, 50);
  assert.deepEqual(of("table").map((b) => b.part.first), [true, false, false, false, false]);
  assert.equal(of("code").map((b) => b.text).join("\n"), code);
  assert.equal(of("code").at(-1).part.last, true);
});

test("a Mermaid diagram stays in one piece even past the code line limit", () => {
  const layout = new MarkdownLayout();
  const diagram = ["sequenceDiagram", ...Array.from({ length: 63 }, (_, i) => `U->>S: Request ${i}`)].join("\n");
  layout.setSource(`\`\`\`Mermaid\n${diagram}\n\`\`\`\n\nAfter the diagram.\n`);
  assert.deepEqual(layout.pieces.map(({ block }) => block.type), ["code", "paragraph"]);
  assert.equal(layout.pieces[0].block.text, diagram);
  const topOfParagraph = layout.layout()[1];
  const shift = layout.measure(0, 300, topOfParagraph);
  assert.equal(layout.layout()[1], topOfParagraph + shift);
});

test("measuring above the screen moves the scroll with it", () => {
  const layout = new MarkdownLayout();
  layout.setWidth(800);
  layout.setSource(big);
  const y = layout.layout()[100];
  const before = layout.layout()[100] - y;
  const shift = layout.measure(10, layout.heights[10] + 40, y);
  assert.equal(shift, 40);
  assert.equal(layout.layout()[100] - (y + shift), before);
  assert.equal(layout.measure(200, layout.heights[200] + 40, y), 0);
  assert.equal(layout.measure(10, layout.heights[10], y), null);
  assert.equal(layout.measure(1e9, 10, y), null);
});

test("an unchanged source is not parsed again", () => {
  const layout = new MarkdownLayout();
  layout.setSource("# a");
  const { pieces } = layout;
  layout.setSource("# a");
  assert.equal(layout.pieces, pieces);
  layout.setSource("");
  assert.deepEqual(layout.range(0, 900), [0, 0]);
});
