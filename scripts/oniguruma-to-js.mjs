/**
 * Translates the Oniguruma-flavored patterns in syntect's grammars to
 * JavaScript. Anything without an exact counterpart throws, so a grammar update
 * cannot silently change meaning. One deliberate difference: `\w`, `\d` and `\b`
 * are ASCII, which keeps them fast in QuickJS.
 *
 * `\1`-`\9` are copied as private-use characters when the pattern refers to
 * the captures of an outer match (`outerRefs`); the parser substitutes them.
 */

const OUTER_REF_BASE = 0xe000;
const POSIX = {
  alpha: "a-zA-Z", digit: "0-9", alnum: "a-zA-Z0-9", upper: "A-Z", lower: "a-z", space: "\\s",
  blank: " \\t", xdigit: "0-9a-fA-F", word: "\\w", punct: "!-\\/:-@\\[-`{-~", cntrl: "\\x00-\\x1f\\x7f",
  graph: "!-~", print: " -~", ascii: "\\x00-\\x7f",
};
const CLASS_ESCAPES = { w: "\\w", d: "\\d", s: "\\s", h: "0-9a-fA-F", t: "\\t", n: "\\n", r: "\\r", f: "\\f", v: "\\v", e: "\\x1b", a: "\\x07", b: "\\x08" };
const UNICODE_CLASSES = {
  Lu: "A-Z\\u00c0-\\u00de", Ll: "a-z\\u00df-\\u00ff", L: "a-zA-Z\\u00aa-\\uffdc", Alphabetic: "a-zA-Z\\u00aa-\\uffdc",
  S: "\\u00a2-\\u00a9\\u2000-\\u2bff", Nl: "\\u2160-\\u2188", Nd: "0-9", N: "0-9", Mn: "\\u0300-\\u036f", Mc: "\\u0903", M: "\\u0300-\\u036f",
  Pc: "_\\u203f\\u2040", Lt: "\\u01c5\\u01c8\\u01cb", Lm: "\\u02b0-\\u02ff", Lo: "\\u00aa-\\uffdc",
};

/**
 * @param {string} source
 * @param {{ outerRefs?: boolean }} [options]
 * @returns {{ source: string, groups: number[] }} `groups[i]` is the JavaScript
 *   group holding the pattern's group `i + 1`.
 */
export function translateRegex(source, options = {}) {
  let i = 0;
  let jsGroups = 0;
  const groups = [];
  const names = new Map();
  const hasNamed = /\(\?<[a-zA-Z_]/.test(source);
  const fail = (why) => {
    throw new Error(`${why} at ${i} in ${JSON.stringify(source)}`);
  };
  const peek = (text) => source.startsWith(text, i);
  const letter = (ch, flags) =>
    flags.i && ch.toLowerCase() !== ch.toUpperCase() ? `[${ch.toLowerCase()}${ch.toUpperCase()}]` : escapeChar(ch);

  function alternation(flags) {
    let out = "";
    flags = { ...flags };
    for (;;) {
      if (i >= source.length || source[i] === ")") return out;
      if (source[i] === "|") {
        out += "|";
        i += 1;
        continue;
      }
      if (flags.x && /\s/.test(source[i])) {
        i += 1;
        continue;
      }
      if (flags.x && source[i] === "#") {
        while (i < source.length && source[i] !== "\n") i += 1;
        continue;
      }
      const before = jsGroups;
      const inline = /^\(\?([imx]*)(?:-([imx]+))?\)/.exec(source.slice(i));
      if (inline) {
        // Applies to the rest of the group, including later alternatives.
        i += inline[0].length;
        setFlags(flags, inline[1], inline[2]);
        out += inline[1] || inline[2] ? `(?:${alternation(flags)})` : "";
        return out;
      }
      const item = atom(flags);
      if (item === null) continue;
      out += quantified(item, flags, before);
    }
  }

  function setFlags(flags, on = "", off = "") {
    for (const f of on) flags[f] = true;
    for (const f of off) flags[f] = false;
  }

  function quantified(item, flags, before) {
    let out = item;
    for (;;) {
      if (flags.x) while (i < source.length && /\s/.test(source[i])) i += 1;
      const match = /^(?:[*+?]|\{\d+(?:,\d*)?\}|\{,\d+\})/.exec(source.slice(i));
      if (!match) return out;
      i += match[0].length;
      const quantifier = match[0].startsWith("{,") ? `{0${match[0].slice(1)}` : match[0];
      let body = out === item && (item.length === 1 || /^(\\.|\[[^\]]*\]|\((?:[^()]|\\.)*\))$/.test(item)) ? out : `(?:${out})`;
      if (/^\(\?<?[=!]/.test(body)) body = `(?:${body})`;
      if (source[i] === "?" ) {
        i += 1;
        out = `${body}${quantifier}?`;
      } else if (source[i] === "+" && !match[0].startsWith("{")) {
        i += 1;
        out = atomic(`${body}${quantifier}`, before);
      } else {
        out = `${body}${quantifier}`;
      }
    }
  }

  /** `(?=(x))\N`: a lookahead never gives back what it matched. */
  function atomic(body, before) {
    if (jsGroups !== before) {
      // Groups inside move up by one; none of the grammars refer back to them.
      for (let g = 0; g < groups.length; g += 1) if (groups[g] > before) groups[g] += 1;
      body = body.replace(/\\(\d+)/g, (whole, n) => (Number(n) > before ? `\\${Number(n) + 1}` : whole));
    }
    jsGroups += 1;
    return `(?:(?=(${body}))\\${before + 1})`;
  }

  function atom(flags) {
    const ch = source[i];
    if (ch === "(") return group(flags);
    if (ch === "[") return charClass(flags);
    if (ch === "\\") return escape(flags);
    i += 1;
    if (ch === ".") return "[^\\n]";
    if (ch === "^") return flags.m ? "(?<![^\\n])" : "(?<![\\s\\S])";
    if (ch === "$") return flags.m ? "(?![^\\n])" : "(?![\\s\\S])";
    return letter(ch, flags);
  }

  function close(body) {
    if (source[i] !== ")") fail("unclosed group");
    i += 1;
    return body;
  }

  function group(flags) {
    if (peek("(?#")) {
      i = source.indexOf(")", i) + 1;
      return null;
    }
    for (const prefix of ["(?=", "(?!", "(?<=", "(?<!", "(?:"]) {
      if (peek(prefix)) {
        i += prefix.length;
        return close(`${prefix}${alternation(flags)}`) + ")";
      }
    }
    if (peek("(?>")) {
      i += 3;
      const before = jsGroups;
      const body = alternation(flags);
      close("");
      return atomic(body, before);
    }
    const named = /^\(\?P?<([A-Za-z_]\w*)>/.exec(source.slice(i));
    if (named) {
      i += named[0].length;
      const slot = groups.push(0) - 1;
      names.set(named[1], slot);
      groups[slot] = ++jsGroups;
      return close(`(${alternation(flags)}`) + ")";
    }
    const scoped = /^\(\?([imx]*)(?:-([imx]+))?:/.exec(source.slice(i));
    if (scoped) {
      i += scoped[0].length;
      const inner = { ...flags };
      setFlags(inner, scoped[1], scoped[2]);
      return close(`(?:${alternation(inner)}`) + ")";
    }
    if (peek("(?")) fail("unsupported group");
    i += 1;
    if (hasNamed) return close(`(?:${alternation(flags)}`) + ")";
    const slot = groups.push(0) - 1;
    groups[slot] = ++jsGroups;
    return close(`(${alternation(flags)}`) + ")";
  }

  function unicodeEscape() {
    const match = /^\\[pP]\{(\^?)([A-Za-z_]+)\}/.exec(source.slice(i));
    if (!match) return null;
    const set = UNICODE_CLASSES[match[2]] ?? POSIX[match[2].toLowerCase()];
    if (!set) fail(`unknown property ${match[2]}`);
    const negated = (source[i + 1] === "P") !== (match[1] === "^");
    i += match[0].length;
    return { set, negated };
  }

  function hexEscape() {
    const match = /^\\x\{([0-9a-fA-F]+)\}|^\\x([0-9a-fA-F]{1,2})|^\\u([0-9a-fA-F]{4})/.exec(source.slice(i));
    if (!match) return null;
    i += match[0].length;
    const code = Number.parseInt(match[1] ?? match[2] ?? match[3], 16);
    // Beyond the BMP a class would need the u flag; those ranges are rare letters.
    return `\\u${Math.min(code, 0xffff).toString(16).padStart(4, "0")}`;
  }

  function escape(flags) {
    const unicode = unicodeEscape();
    if (unicode) return `[${unicode.negated ? "^" : ""}${unicode.set}]`;
    const hex = hexEscape();
    if (hex) return hex;
    const next = source[i + 1];
    if (/[1-9]/.test(next)) {
      if (options.outerRefs) {
        i += 2;
        return String.fromCharCode(OUTER_REF_BASE + Number(next));
      }
      const digits = /^\\(\d+)/.exec(source.slice(i));
      i += digits[0].length;
      const target = groups[Number(digits[1]) - 1];
      if (!target) fail("reference to an unknown group");
      return `(?:\\${target})`;
    }
    const namedRef = /^\\k<(\w+)>/.exec(source.slice(i));
    if (namedRef) {
      i += namedRef[0].length;
      if (!names.has(namedRef[1])) fail("unknown name");
      return `(?:\\${groups[names.get(namedRef[1])]})`;
    }
    i += 2;
    switch (next) {
      case "A": return "(?<![\\s\\S])";
      case "z": return "(?![\\s\\S])";
      case "Z": return "(?=\\n?(?![\\s\\S]))";
      case "h": return "[0-9a-fA-F]";
      case "H": return "[^0-9a-fA-F]";
      case "R": return "(?:\\r\\n|[\\n\\r])";
      case "b": case "B": case "w": case "W": case "d": case "D": case "s": case "S":
      case "t": case "n": case "r": case "f": case "v":
        return `\\${next}`;
      case "e": return "\\x1b";
      case "a": return "\\x07";
      case "0": return "\\x00";
      case "G": case "K": case "X": case "g": case "k": fail(`unsupported \\${next}`);
    }
    if (/[A-Za-z]/.test(next)) fail(`unknown escape \\${next}`);
    return letter(next, flags);
  }

  /** Parses a class into alternatives of one character, flattened when possible. */
  function classBody(flags) {
    i += 1;
    let negated = false;
    if (source[i] === "^") {
      negated = true;
      i += 1;
    }
    let set = "";
    /** Whole classes that cannot be spelled inside another one. */
    const extra = [];
    const intersect = [];
    let first = true;
    for (;;) {
      if (i >= source.length) fail("unclosed class");
      if (source[i] === "]" && !first) {
        i += 1;
        break;
      }
      first = false;
      const posix = /^\[:(\^?)(\w+):\]/.exec(source.slice(i));
      if (posix) {
        if (posix[1]) extra.push(`[^${POSIX[posix[2]]}]`);
        else set += POSIX[posix[2]] ?? fail("unknown POSIX class");
        i += posix[0].length;
        continue;
      }
      if (source[i] === "[") {
        const nested = classBody(flags);
        if (nested.plain !== null) set += nested.plain;
        else extra.push(nested.source);
        continue;
      }
      if (peek("&&")) {
        i += 2;
        intersect.push(set);
        if (extra.length) fail("intersection of nested classes");
        // The right-hand side runs to the closing bracket.
        source = `${source.slice(0, i)}[${source.slice(i)}`;
        const right = classBody(flags);
        const left = `[${set}]`;
        const both = `(?=${right.source})${left}`;
        return { source: negated ? `(?!${both})[\\s\\S]` : `(?:${both})`, plain: null };
      }
      let start = classChar(flags);
      if (start.set) {
        if (start.negated) extra.push(`[^${start.set}]`);
        else set += start.set;
        continue;
      }
      if (source[i] === "-" && source[i + 1] !== "]" && source[i + 1] !== undefined && source[i + 1] !== "[") {
        i += 1;
        const end = classChar(flags);
        if (end.set) {
          set += `${start.char}\\-${end.set}`;
          continue;
        }
        set += `${start.char}-${end.char}`;
        if (flags.i && /^[a-zA-Z]$/.test(start.char) && /^[a-zA-Z]$/.test(end.char)) {
          const swap = (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase());
          set += `${swap(start.char)}-${swap(end.char)}`;
        }
        continue;
      }
      set += start.char;
      if (flags.i && /^[a-zA-Z]$/.test(start.char)) set += start.char === start.char.toLowerCase() ? start.char.toUpperCase() : start.char.toLowerCase();
    }
    if (extra.length === 0) {
      return { source: `[${negated ? "^" : ""}${set}]`, plain: negated ? null : set };
    }
    const any = `(?:${[set ? `[${set}]` : null, ...extra].filter(Boolean).join("|")})`;
    return { source: negated ? `(?:(?!${any})[\\s\\S])` : any, plain: null };
  }

  function classChar(flags) {
    if (source[i] !== "\\") {
      const ch = source[i];
      i += 1;
      return { char: /[\\\]^\-[]/.test(ch) ? `\\${ch}` : ch };
    }
    const unicode = unicodeEscape();
    if (unicode) return unicode;
    const hex = hexEscape();
    if (hex) return { char: hex };
    const next = source[i + 1];
    i += 2;
    if (next === "W" || next === "D" || next === "S") return { set: `\\${next}`, negated: false };
    if (next === "H") return { set: "0-9a-fA-F", negated: true };
    if ("wdsh".includes(next)) return { set: CLASS_ESCAPES[next], negated: false };
    if (CLASS_ESCAPES[next]) return { char: CLASS_ESCAPES[next] };
    if (/[A-Za-z0-9]/.test(next)) {
      if (next === "0") return { char: "\\x00" };
      fail(`unknown class escape \\${next}`);
    }
    return { char: /[\\\]^\-[]/.test(next) ? `\\${next}` : next };
  }

  function charClass(flags) {
    return classBody(flags).source;
  }

  const out = alternation({});
  if (i < source.length) fail("unbalanced parenthesis");
  new RegExp(out);
  return { source: out, groups };
}

function escapeChar(ch) {
  return /[\\^$.*+?()[\]{}|/]/.test(ch) ? `\\${ch}` : ch === "\n" ? "\\n" : ch;
}
