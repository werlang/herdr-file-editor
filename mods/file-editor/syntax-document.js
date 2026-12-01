/**
 * Syntax tokens for one buffer, filled a little at a time: the host aborts long
 * script turns, and a line costs up to a few milliseconds. Pure and testable.
 */

import { initialSyntaxState, parseSyntaxLine, sameSyntaxState } from "./syntax-engine.js";

/** Longer lines (minified code) stay plain and leave the state alone. */
const MAX_LINE_CHARS = 1500;

export class SyntaxDocument {
  constructor() {
    this.grammar = null;
    this.text = null;
    this.lines = [];
    /** Tokens by line; undefined until known. */
    this.tokens = [];
    /** Exact state after each line, kept for the lines that have one. */
    this.ends = [];
    /** Lines before this one are exact. */
    this.frontier = 0;
    /**
     * Lines `reuseFrom..reusable` kept one unbroken chain of states from before
     * an edit. They are exact again once the frontier reaches a matching state.
     */
    this.reuseFrom = 0;
    this.reusable = 0;
  }

  setGrammar(grammar) {
    if (this.grammar === grammar) return;
    this.grammar = grammar;
    this.tokens = [];
    this.ends = [];
    this.frontier = 0;
    this.reuseFrom = 0;
    this.reusable = 0;
  }

  /** Replaces the text, keeping what the edit does not touch. */
  setText(text) {
    if (text === this.text) return false;
    const lines = text.split("\n");
    const old = this.lines;
    const limit = Math.min(old.length, lines.length);
    let head = 0;
    while (head < limit && old[head] === lines[head]) head += 1;
    let tail = 0;
    while (tail < limit - head && old[old.length - 1 - tail] === lines[lines.length - 1 - tail]) tail += 1;

    const shift = lines.length - old.length;
    const pending = this.reusable > this.frontier;
    const chainFrom = pending ? Math.max(this.reuseFrom, this.frontier) : 0;
    const chainEnd = pending ? this.reusable : this.frontier;
    const splice = (list) => {
      const out = list.slice(0, head);
      out.length = lines.length;
      for (let i = lines.length - tail; i < lines.length; i += 1) out[i] = list[i - shift];
      return out;
    };
    this.tokens = splice(this.tokens);
    this.ends = splice(this.ends);
    this.frontier = Math.min(this.frontier, head);
    this.reuseFrom = Math.max(chainFrom + shift, lines.length - tail);
    this.reusable = chainEnd + shift > this.reuseFrom ? chainEnd + shift : 0;
    this.text = text;
    this.lines = lines;
    return true;
  }

  get done() {
    return !this.grammar || this.frontier >= this.lines.length;
  }

  stateBefore(line) {
    return line === 0 ? initialSyntaxState(this.grammar) : this.ends[line - 1];
  }

  parse(line, state) {
    const text = this.lines[line];
    const result = text.length > MAX_LINE_CHARS
      ? { tokens: [{ text, token: null }], state }
      : parseSyntaxLine(this.grammar, state, text);
    const old = this.tokens[line];
    const changed = !sameTokens(old, result.tokens);
    // An unchanged line keeps its identity, so what was drawn from it is reused.
    if (changed) this.tokens[line] = result.tokens;
    return { changed, state: sameSyntaxState(state, result.state) ? state : result.state };
  }

  /**
   * Works until `expired()`. Lines of `first..last` come first; beyond the
   * frontier they are parsed from a fresh state, and corrected once it arrives.
   *
   * @returns {boolean} Whether a line of the range changed.
   */
  step(first, last, expired) {
    if (this.done) return false;
    const end = Math.min(last, this.lines.length - 1);
    let changed = false;
    if (first > this.frontier) {
      let line = Math.max(0, first);
      while (line <= end && this.tokens[line]) line += 1;
      let state = this.guess?.line === line && this.guess.text === this.text ? this.guess.state : initialSyntaxState(this.grammar);
      for (; line <= end && !this.tokens[line]; line += 1) {
        if (expired()) return changed;
        const result = this.parse(line, state);
        state = result.state;
        this.guess = { line: line + 1, text: this.text, state };
        changed = true;
      }
    }
    while (!this.done && !expired()) {
      const line = this.frontier;
      const previousEnd = line >= this.reuseFrom && line < this.reusable ? this.ends[line] : null;
      const result = this.parse(line, this.stateBefore(line));
      if (result.changed && line >= first && line <= end) changed = true;
      this.ends[line] = result.state;
      this.frontier = line + 1;
      if (previousEnd && sameSyntaxState(previousEnd, result.state)) this.frontier = this.reusable;
    }
    return changed;
  }
}

function sameTokens(a, b) {
  return Boolean(a) && a.length === b.length && a.every((t, i) => t.token === b[i].token && t.text === b[i].text);
}
