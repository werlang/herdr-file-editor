#!/usr/bin/env node
/**
 * Builds mods/file-editor/grammars/*.json from syntect's `default_newlines.packdump`,
 * the data Herdr's native Editor highlights with.
 *
 *   node scripts/build-grammars.mjs path/to/syntect-5.3.0/assets/default_newlines.packdump
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { translateRegex } from "./oniguruma-to-js.mjs";

/** The ids `detectLanguage` gives the native Editor. */
const LANGUAGES = ["js", "json", "html", "css", "markdown", "rust", "python", "go", "c", "cpp", "bash", "yaml", "xml", "sql", "java", "ruby", "php", "lua", "swift", "kotlin", "dockerfile", "makefile", "cmake"];

/** Reader for the bincode 1 encoding syntect dumps with. */
class Reader {
  constructor(buffer) { this.b = buffer; this.o = 0; }
  u8() { return this.b[this.o++]; }
  u32() { const v = this.b.readUInt32LE(this.o); this.o += 4; return v; }
  u64() { const v = Number(this.b.readBigUInt64LE(this.o)); this.o += 8; return v; }
  str() { const n = this.u64(); const s = this.b.toString("utf8", this.o, this.o + n); this.o += n; return s; }
  bytes() { const n = this.u64(); const s = this.b.subarray(this.o, this.o + n); this.o += n; return s; }
  bool() { return this.u8() === 1; }
  opt(f) { return this.u8() ? f() : null; }
  vec(f) { return Array.from({ length: this.u64() }, f); }
  strs() { return this.vec(() => this.str()); }
  id() { return `${this.u64()}:${this.u64()}`; }
  ref() {
    const tag = this.u32();
    if (tag === 4) return this.id();
    // Unresolved references are skipped by syntect too.
    if (tag === 0 || tag === 3) this.str();
    else { this.str(); this.opt(() => this.str()); this.bool(); }
    return null;
  }
  operation() {
    const tag = this.u32();
    if (tag < 2) return { op: tag === 0 ? "push" : "set", to: this.vec(() => this.ref()) };
    return { op: tag === 2 ? "pop" : "none" };
  }
  pattern() {
    if (this.u32() === 1) return { include: this.ref() };
    return {
      hasCaptures: this.bool(), regex: this.str(), scope: this.strs(),
      captures: this.opt(() => this.vec(() => [this.u64(), this.strs()])),
      ...this.operation(), withPrototype: this.opt(() => this.ref()),
    };
  }
  context() {
    return {
      metaScope: this.strs(), metaContentScope: this.strs(), metaIncludePrototype: this.bool(),
      clear: this.opt(() => (this.u32() === 0 ? this.u64() : -1)),
      prototype: this.opt(() => this.id()), usesBackrefs: this.bool(),
      patterns: this.vec(() => this.pattern()),
    };
  }
  end(what) { if (this.o !== this.b.length) throw new Error(`${what}: ${this.b.length - this.o} bytes left`); }
}

const reader = new Reader(fs.readFileSync(process.argv[2]));
const syntaxes = reader.vec(() => {
  const s = { name: reader.str(), extensions: reader.strs(), scope: reader.str() };
  reader.opt(() => reader.str());
  reader.bool();
  reader.vec(() => [reader.str(), reader.str()]);
  const raw = reader.bytes();
  const inner = new Reader(zlib.inflateSync(raw));
  s.ids = Object.fromEntries(inner.vec(() => [inner.str(), inner.id()]));
  s.contexts = inner.vec(() => inner.context());
  inner.end(s.name);
  return s;
});
reader.vec(() => [reader.str(), reader.u64()]);
reader.end("set");

/** `find_syntax_by_token`: the last match wins, extensions before names. */
function find(token) {
  const reversed = [...syntaxes].reverse();
  return (
    reversed.find((s) => s.extensions.some((e) => e.toLowerCase() === token)) ??
    reversed.find((s) => s.name.toLowerCase() === token)
  );
}

/** Herdr's `semantic_name` and `markup_name` (Apache-2.0), precomputed per scope. */
const MARKUP = [
  [["markup.heading", "punctuation.definition.heading"], "heading"],
  [["markup.bold", "punctuation.definition.bold"], "strong"],
  [["markup.italic", "punctuation.definition.italic"], "emphasis"],
  [["markup.raw", "punctuation.definition.raw"], "code"],
  [["markup.quote", "punctuation.definition.blockquote"], "quote"],
  [["markup.list.numbered.bullet", "markup.list.unnumbered.bullet", "punctuation.definition.list_item"], "list"],
  [["markup.underline.link"], "link"],
];
const NAMES = [
  ["comment", "comment"], ["constant.character.escape", "string.escape"], ["string", "string"],
  ["constant.numeric", "number"], ["constant.language.boolean", "boolean"], ["keyword.operator", "operator"],
  ["keyword", "keyword"], ["storage", "keyword"], ["entity.name.function", "function"],
  ["support.function", "function"], ["entity.name.type", "type"], ["entity.name.class", "type"],
  ["support.type", "type"], ["variable", "variable"], ["constant", "constant"], ["punctuation", "punctuation"],
];
function semanticName(scope, markdown) {
  if (markdown) for (const [prefixes, name] of MARKUP) if (prefixes.some((p) => scope.startsWith(p))) return name;
  return NAMES.find(([prefix]) => scope.startsWith(prefix))?.[1] ?? null;
}

const out = new URL("../mods/file-editor/grammars/", import.meta.url).pathname;
fs.mkdirSync(out, { recursive: true });
const problems = new Map();
const report = [];
for (const language of LANGUAGES) {
  const syntax = find(language);
  if (!syntax) {
    report.push(`${language}: not in syntect, plain text`);
    continue;
  }
  const markdown = syntax.name === "Markdown";
  const lookup = (id) => { const [s, c] = id.split(":").map(Number); return syntaxes[s].contexts[c]; };
  const order = new Map();
  const queue = [];
  const visit = (id) => {
    if (id === null) return -1;
    if (!order.has(id)) { order.set(id, order.size); queue.push(id); }
    return order.get(id);
  };
  const names = (scopes) => scopes.map((s) => semanticName(s, markdown) ?? 0);
  const regexes = [];
  const regexIndex = new Map();
  const start = visit(syntax.ids.__start);
  const contexts = [];
  while (queue.length) {
    const context = lookup(queue.shift());
    const patterns = [];
    for (const p of context.patterns) {
      if ("include" in p) {
        if (p.include !== null) patterns.push(visit(p.include));
        continue;
      }
      let translated;
      try {
        translated = translateRegex(p.regex, { outerRefs: p.hasCaptures });
      } catch (error) {
        problems.set(p.regex, `${syntax.name}: ${error.message}`);
        continue;
      }
      const key = translated.source;
      if (!regexIndex.has(key)) regexIndex.set(key, regexes.push(key) - 1);
      const q = { r: regexIndex.get(key) };
      if (p.hasCaptures) q.h = 1;
      if (p.scope.length) q.s = names(p.scope);
      if (p.captures) q.c = p.captures.map(([group, scopes]) => [group === 0 ? 0 : translated.groups[group - 1] ?? -1, names(scopes)]).filter(([g]) => g >= 0);
      if (translated.groups.some((g, n) => g !== n + 1)) q.g = translated.groups;
      if (p.op !== "none") q.o = p.op === "push" ? 1 : p.op === "set" ? 2 : 3;
      if (p.to) q.t = p.to.map(visit);
      if (p.withPrototype !== null) q.w = visit(p.withPrototype);
      patterns.push(q);
    }
    const c = { p: patterns };
    if (context.metaScope.length) c.m = names(context.metaScope);
    if (context.metaContentScope.length) c.n = names(context.metaContentScope);
    if (context.clear !== null) c.l = context.clear;
    if (context.prototype !== null) c.y = visit(context.prototype);
    if (context.usesBackrefs) c.b = 1;
    contexts.push(c);
  }
  const json = JSON.stringify({ name: syntax.name, start, contexts, regexes });
  fs.writeFileSync(path.join(out, `${language}.json`), json);
  report.push(`${language}: ${syntax.name}, ${contexts.length} contexts, ${regexes.length} regexes, ${(json.length / 1024).toFixed(0)} KB`);
}
console.log(report.join("\n"));
if (problems.size) {
  console.error(`${problems.size} untranslatable patterns:`);
  for (const message of problems.values()) console.error(" ", message.slice(0, 260));
  process.exitCode = 1;
}
