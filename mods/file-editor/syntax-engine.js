/**
 * A JavaScript port of syntect's line parser (MIT, see grammars/LICENSE.txt).
 * Herdr's native Editor highlights with syntect, so running the same algorithm
 * over the same grammars gives the find view and the minimap its colors.
 *
 * `grammars/*.json` is built by scripts/build-grammars.mjs: regexes are already
 * JavaScript and scopes are already the editor's color names (0 for none).
 * Pattern fields: r regex, h needs outer captures, s scopes, c captures,
 * o operation (1 push, 2 set, 3 pop), t targets, w with_prototype, g group map.
 * Context fields: p patterns or included contexts, m meta scope, n meta content
 * scope, l cleared scopes (-1 all), y prototype, b uses back references.
 */

const MAX_DEPTH = 100;
const OUTER_REF = /[-]/g;
const PUSH = 1;
const SET = 2;
const POP = 3;

let lineStamp = 0;

/** Prepares a parsed grammar file for use. */
export function loadGrammar(json) {
  const { contexts } = json;
  for (const context of contexts) {
    context.p = context.p.map((entry) => (typeof entry === "number" ? entry : { ...entry, stamp: 0, found: null }));
  }
  return { start: json.start, contexts, sources: json.regexes, compiled: [], exact: [], flat: [] };
}

/** A context's patterns with its includes expanded, in order. */
function patternsOf(grammar, id) {
  let list = grammar.flat[id];
  if (!list) {
    list = [];
    for (const entry of grammar.contexts[id].p) {
      if (typeof entry === "number") list.push(...patternsOf(grammar, entry));
      else list.push(entry);
    }
    grammar.flat[id] = list;
  }
  return list;
}

/** The state before a file's first line. States are never modified in place. */
export function initialSyntaxState(grammar) {
  return { stack: [{ c: grammar.start, w: [], k: null }], first: true, proto: [], scopes: [], cleared: [] };
}

/** Whether two states color everything after them alike. */
export function sameSyntaxState(a, b) {
  if (a === b) return true;
  if (!a || !b || a.stack.length !== b.stack.length || a.scopes.length !== b.scopes.length) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Parses one line, given without its newline.
 *
 * @param {Record<string, any>} grammar From `loadGrammar`.
 * @param {Record<string, any>} before The state at the line's start.
 * @param {string} text
 * @returns {{ tokens: Array<{ text: string, token: string | null }>, state: Record<string, any> }}
 */
export function parseSyntaxLine(grammar, before, text) {
  const line = `${text}\n`;
  const state = {
    stack: before.stack.slice(),
    first: false,
    proto: before.proto.slice(),
    scopes: before.scopes.slice(),
    cleared: before.cleared.slice(),
  };
  const ops = [];
  if (before.first) {
    // syntect applies only the first of these.
    const content = grammar.contexts[state.stack[0].c].n;
    if (content) ops.push([0, PUSH, content[0]]);
  }
  lineStamp += 1;
  const run = { start: 0, loopAt: 0, loopDepth: 0 };
  while (nextToken(grammar, state, line, run, ops));
  return { tokens: applyOps(state, text, ops), state };
}

function nextToken(grammar, state, line, run, ops) {
  const { stack, proto } = state;
  if (stack.length === 0) return false;
  while (proto.length && proto[proto.length - 1] >= stack.length) proto.pop();

  const best = findBest(grammar, state, line, run.start, run.loopAt === run.start && run.loopDepth === stack.length);
  if (!best) return false;
  if (best.loops) {
    // A pop that undoes a push made here without consuming anything.
    if (run.start >= line.length - 1) return false;
    run.start += line.codePointAt(run.start) > 0xffff ? 2 : 1;
    return true;
  }
  const { pattern } = best;
  if (best.end <= run.start && pattern.o === PUSH) {
    run.loopAt = best.end;
    run.loopDepth = stack.length + 1;
  }
  run.start = best.end;
  if (best.fromPrototype) proto.push(stack.length);
  if (pattern.t?.includes(-1)) return false;
  execute(grammar, state, line, best, ops);
  return true;
}

function findBest(grammar, state, line, start, checkLoop) {
  const { stack, proto } = state;
  const level = stack[stack.length - 1];
  let best = null;
  let minStart = Infinity;
  let loops = false;

  const visit = (id, captures, fromPrototype) => {
    for (const pattern of patternsOf(grammar, id)) {
      const found = search(grammar, pattern, captures, line, start, stack.length);
      if (!found) continue;
      if (found.start < minStart || (found.start === minStart && loops)) {
        minStart = found.start;
        loops = checkLoop && found.end <= start && pattern.o === POP;
        if (pattern.o === PUSH && stack.length >= MAX_DEPTH) {
          best = null;
          return true;
        }
        best = { pattern, start: found.start, end: found.end, regex: found.regex, fromPrototype, loops };
        if (found.start === start && !loops) return true;
      }
    }
    return false;
  };

  for (let i = proto.length ? proto[proto.length - 1] : 0; i < stack.length; i += 1) {
    for (const id of stack[i].w) if (visit(id, stack[i].k, true)) return best;
  }
  const prototype = grammar.contexts[level.c].y;
  if (prototype !== undefined && visit(prototype, null, false)) return best;
  visit(level.c, level.k, false);
  return best;
}

function search(grammar, pattern, captures, line, start, depth) {
  const usesRefs = pattern.h === 1 && captures !== null;
  if (!usesRefs && pattern.stamp === lineStamp) {
    if (pattern.found === null) return null;
    if (pattern.found.start >= start) return pattern.found;
  }
  let source = null;
  let regex;
  if (pattern.h === 1) {
    source = grammar.sources[pattern.r].replace(OUTER_REF, (ref) =>
      captures ? escapeRegex(captures[ref.charCodeAt(0) - 0xe000] ?? "") : "(?!)"
    );
    regex = cachedRegex(grammar, source);
  } else {
    regex = grammar.compiled[pattern.r] ??= new RegExp(grammar.sources[pattern.r], "g");
  }
  regex.lastIndex = start;
  const match = regex.exec(line);
  if (!match) {
    if (!usesRefs) {
      pattern.stamp = lineStamp;
      pattern.found = null;
    }
    return null;
  }
  const found = { start: match.index, end: match.index + match[0].length, regex: source };
  const useful = !pattern.o ? found.start !== found.end : pattern.o !== PUSH || depth < MAX_DEPTH;
  if (!useful) return null;
  if (!usesRefs) {
    pattern.stamp = lineStamp;
    pattern.found = found;
  }
  return found;
}

function cachedRegex(grammar, source) {
  grammar.dynamic ??= new Map();
  let regex = grammar.dynamic.get(source);
  if (!regex) {
    if (grammar.dynamic.size > 200) grammar.dynamic.clear();
    regex = new RegExp(source, "g");
    grammar.dynamic.set(source, regex);
  }
  return regex;
}

function escapeRegex(text) {
  return text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
}

/** Matches again with group positions, which most matches never need. */
function groupsOf(grammar, best, line) {
  const { pattern } = best;
  const regex = best.regex !== null
    ? new RegExp(best.regex, "dy")
    : (grammar.exact[pattern.r] ??= new RegExp(grammar.sources[pattern.r], "dy"));
  regex.lastIndex = best.start;
  return regex.exec(line);
}

function execute(grammar, state, line, best, ops) {
  const { pattern, start, end } = best;
  const context = grammar.contexts[state.stack[state.stack.length - 1].c];
  let match = null;
  metaOps(grammar, true, start, context, pattern, ops);
  for (const scope of pattern.s ?? []) ops.push([start, PUSH, scope]);
  if (pattern.c) {
    match = groupsOf(grammar, best, line);
    const sorted = [];
    for (const [group, scopes] of pattern.c) {
      const span = match?.indices?.[group];
      if (!span || span[0] === span[1]) continue;
      for (const scope of scopes) sorted.push([span[0], span[0] - span[1], [span[0], PUSH, scope]]);
      sorted.push([span[1], -Infinity, [span[1], POP, scopes.length]]);
    }
    sorted.sort((a, b) => a[0] - b[0] || (a[1] === b[1] ? 0 : a[1] < b[1] ? -1 : 1));
    for (const entry of sorted) ops.push(entry[2]);
  }
  if (pattern.s) ops.push([end, POP, pattern.s.length]);
  metaOps(grammar, false, end, context, pattern, ops);
  perform(grammar, state, line, best, match);
}

const CLEAR = 4;
const RESTORE = 5;

function metaOps(grammar, initial, at, context, pattern, ops) {
  if (pattern.o === POP) {
    const scopes = initial ? context.n : context.m;
    if (scopes) ops.push([at, POP, scopes.length]);
    if (!initial && context.l !== undefined) ops.push([at, RESTORE, 0]);
    return;
  }
  if (pattern.o !== PUSH && pattern.o !== SET) return;
  const isSet = pattern.o === SET;
  const targets = pattern.t.map((id) => grammar.contexts[id]);
  if (initial) {
    if (isSet && context.l !== undefined) ops.push([at, RESTORE, 0]);
    for (const target of targets) {
      if (!isSet && target.l !== undefined) ops.push([at, CLEAR, target.l]);
      for (const scope of target.m ?? []) ops.push([at, PUSH, scope]);
    }
    return;
  }
  const repush = (isSet && (context.m || context.n)) || targets.some((t) => t.n || (t.l !== undefined && isSet));
  if (!repush) return;
  let pops = targets.reduce((sum, target) => sum + (target.m?.length ?? 0), 0);
  if (isSet) pops += (context.n?.length ?? 0) + (context.m?.length ?? 0);
  if (pops > 0) ops.push([at, POP, pops]);
  for (const target of targets) {
    if (isSet && target.l !== undefined) ops.push([at, CLEAR, target.l]);
    for (const scope of target.m ?? []) ops.push([at, PUSH, scope]);
    for (const scope of target.n ?? []) ops.push([at, PUSH, scope]);
  }
}

function perform(grammar, state, line, best, match) {
  const { pattern } = best;
  const { stack } = state;
  if (!pattern.o) return;
  if (pattern.o === POP) {
    stack.pop();
    return;
  }
  // A with_prototype outlives a `set` of the context it was applied to.
  const kept = pattern.o === SET ? stack.pop()?.w ?? [] : [];
  pattern.t.forEach((id, index) => {
    const prototypes = index === 0 ? kept.slice() : [];
    if (index === pattern.t.length - 1 && pattern.w !== undefined) prototypes.push(pattern.w);
    let captures = null;
    if (grammar.contexts[id].b || prototypes.some((p) => grammar.contexts[p].b)) {
      match ??= groupsOf(grammar, best, line);
      // Only the text is kept: that is all a later pattern can refer to.
      captures = match ? (pattern.g ? [match[0], ...pattern.g.map((g) => match[g])] : [...match]).map((v) => v ?? null) : null;
    }
    stack.push({ c: id, w: prototypes, k: captures });
  });
}

/** Turns scope operations into colored runs, updating the state's scope stack. */
function applyOps(state, text, ops) {
  const tokens = [];
  let cursor = 0;
  const flush = (to) => {
    const end = Math.min(to, text.length);
    if (end <= cursor) return;
    let token = null;
    for (let i = state.scopes.length - 1; i >= 0; i -= 1) {
      if (state.scopes[i]) {
        token = state.scopes[i];
        break;
      }
    }
    const last = tokens[tokens.length - 1];
    if (last && last.token === token) last.text += text.slice(cursor, end);
    else tokens.push({ text: text.slice(cursor, end), token });
    cursor = end;
  };
  for (const [at, kind, value] of ops) {
    flush(at);
    if (kind === PUSH) state.scopes.push(value);
    else if (kind === POP) state.scopes.length = Math.max(0, state.scopes.length - value);
    else if (kind === CLEAR) {
      const keep = value < 0 ? 0 : Math.max(0, state.scopes.length - value);
      state.cleared.push(state.scopes.splice(keep));
    } else if (kind === RESTORE) state.scopes.push(...(state.cleared.pop() ?? []));
  }
  flush(text.length);
  if (tokens.length === 0) tokens.push({ text: "", token: null });
  return tokens;
}
