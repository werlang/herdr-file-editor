/** Loads grammars and fills a tab's `SyntaxDocument` between frames. */

import { appHome, readTextFile } from "herdr";
import { SyntaxDocument } from "./syntax-document.js";
import { loadGrammar } from "./syntax-engine.js";

/** Languages with a grammar. The native Editor shows the others plain too. */
const GRAMMARS = new Set(["js", "json", "html", "css", "markdown", "rust", "python", "go", "c", "cpp", "bash", "yaml", "xml", "sql", "java", "ruby", "php", "lua", "makefile"]);
const SLICE_MS = 6;
const PAUSE_MS = 24;
const MAX_CHARS = 1_000_000;

/** Grammars are large and shared by every tab of the process. */
const grammars = new Map();

function grammarFor(language) {
  if (!GRAMMARS.has(language)) return Promise.resolve(null);
  if (!grammars.has(language)) {
    grammars.set(
      language,
      readTextFile(`${appHome()}/mods/file-editor/grammars/${language}.json`)
        .then((text) => (text ? loadGrammar(JSON.parse(text)) : null))
        .catch(() => null)
    );
  }
  return grammars.get(language);
}

export class TabSyntax {
  constructor() {
    this.document = new SyntaxDocument();
    this.language = null;
    this.running = false;
  }

  /** Whether a grammar is loaded for the current language. */
  get hasGrammar() {
    return Boolean(this.document.grammar);
  }

  /** The tokens of a line, or none while they are unknown or out of date. */
  tokensFor(line, text) {
    const { document } = this;
    return document.lines[line] === text ? document.tokens[line] ?? [] : [];
  }

  /**
   * Brings the tokens up to date with `text` in the background.
   *
   * @param {() => [number, number] | null} range The lines on screen; null stops.
   */
  update(text, language, range, cx) {
    if (language !== this.language || (GRAMMARS.has(language) && !this.document.grammar && !this.loadingGrammar)) {
      const switched = language !== this.language;
      this.language = language;
      if (switched) this.document.setGrammar(null);
      this.loadingGrammar = true;
      cx.spawn(async (taskCx) => {
        const grammar = await grammarFor(language);
        this.loadingGrammar = false;
        if (this.language !== language || !range()) return;
        this.document.setGrammar(grammar);
        const lines = range();
        if (lines && this.document.grammar && !this.document.done) {
          const started = Date.now();
          this.document.step(lines[0], lines[1], () => Date.now() - started >= 2);
        }
        taskCx.notify();
      });
    }
    if (text.length > MAX_CHARS) return;
    const changed = this.document.setText(text);
    const lines = range();
    if (changed && lines && this.document.grammar && !this.document.done) {
      const started = Date.now();
      this.document.step(lines[0], lines[1], () => Date.now() - started >= 2);
    }
    this.run(range, cx);
  }

  run(range, cx) {
    if (this.running || this.document.done) return;
    this.running = true;
    cx.timer.after(PAUSE_MS, (timerCx) => {
      this.running = false;
      const lines = range();
      if (!lines) return;
      const started = Date.now();
      if (this.document.step(lines[0], lines[1], () => Date.now() - started >= SLICE_MS)) timerCx.notify();
      this.run(range, timerCx);
    });
  }
}
