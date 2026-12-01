/** Records logical line contents without their separators or the document BOM. */
function editorLines(text) {
  const lines = [];
  let start = text.startsWith("\uFEFF") ? 1 : 0;
  for (const newline of text.matchAll(/\r?\n/g)) {
    lines.push({ start, end: newline.index });
    start = newline.index + newline[0].length;
  }
  lines.push({ start, end: text.length });
  return lines;
}

/** Resolves a one-based line or line:column to a UTF-16 editor offset. */
export function editorPosition(text, input) {
  const match = /^([1-9]\d*)(?::([1-9]\d*))?$/.exec(input.trim());
  if (!match) return null;
  const line = editorLines(text)[Number(match[1]) - 1];
  const column = Number(match[2] ?? 1) - 1;
  if (!line || column > line.end - line.start) return null;
  const offset = line.start + column;
  const splitsSurrogate = /[\uDC00-\uDFFF]/.test(text[offset]) && /[\uD800-\uDBFF]/.test(text[offset - 1]);
  return splitsSurrogate ? offset - 1 : offset;
}

/** Plans one native undoable replacement around the selected logical lines. */
export function planLineEdit(text, selection, operation, direction) {
  const lines = editorLines(text);
  const first = lines.findLastIndex((line) => line.start <= Math.max(selection.start, lines[0].start));
  // A selection ending at the start of the next line does not include that line.
  const lastOffset = Math.max(selection.start, selection.end - 1, lines[0].start);
  const last = lines.findLastIndex((line) => line.start <= lastOffset);
  const { start } = lines[first];
  const { end } = lines[last];
  const previous = lines[first - 1];
  const next = lines[last + 1];
  const separatorAfter = next ? text.slice(end, next.start) : "";
  const separatorBefore = previous ? text.slice(previous.end, start) : "";

  if (operation === "delete") {
    const from = next ? start : previous?.end ?? start;
    return { range: { start: from, end: next?.start ?? end }, text: "", selection: { start: from, end: from } };
  }

  const block = text.slice(start, end);
  if (operation === "duplicate") {
    const separator = separatorAfter || separatorBefore || "\n";
    const insertAt = direction < 0 ? start : end;
    return {
      range: { start: insertAt, end: insertAt },
      text: direction < 0 ? block + separator : separator + block,
      selection: shiftLineSelection(selection, start, end, direction < 0 ? 0 : separator.length + block.length),
    };
  }

  if (direction < 0 && previous) {
    const neighbor = text.slice(previous.start, previous.end);
    return {
      range: { start: previous.start, end },
      text: block + separatorBefore + neighbor,
      selection: shiftLineSelection(selection, start, end, previous.start - start),
    };
  }
  if (direction > 0 && next) {
    const neighbor = text.slice(next.start, next.end);
    return {
      range: { start, end: next.end },
      text: neighbor + separatorAfter + block,
      selection: shiftLineSelection(selection, start, end, neighbor.length + separatorAfter.length),
    };
  }
  return null;
}

/** Keeps caret and selection offsets relative to the affected lines. */
function shiftLineSelection(selection, start, end, delta) {
  return {
    start: Math.min(Math.max(selection.start, start), end) + delta,
    end: Math.min(Math.max(selection.end, start), end) + delta,
  };
}

const HASH_LANGUAGES = new Set([
  "python", "py", "bash", "sh", "zsh", "fish", "shell", "yaml", "yml", "toml",
  "ruby", "rb", "perl", "pl", "pm", "makefile", "dockerfile", "cmake", "r",
  "elixir", "ex", "exs", "nix", "conf", "cfg", "properties", "env", "dotenv",
  "gitignore", "npmignore", "dockerignore", "editorconfig", "tf", "hcl",
  "ps1", "awk", "graphql", "gql", "nim", "cr", "jl", "coffee",
]);
const DASH_LANGUAGES = new Set(["sql", "lua", "haskell", "hs", "elm", "ada", "vhd", "vhdl"]);
const SEMI_LANGUAGES = new Set(["ini", "lisp", "clj", "cljs", "cljc", "scm", "asm", "s"]);
const PERCENT_LANGUAGES = new Set(["tex", "latex", "bib", "erl", "hrl"]);
const HTML_LANGUAGES = new Set(["html", "htm", "xml", "svg", "markdown", "md", "mdx", "vue", "svelte"]);

/**
 * Returns the comment delimiter for a detected language and optional file path.
 *
 * @param {string} [language]
 * @param {string} [filePath]
 * @returns {{ line?: string, open?: string, close?: string }}
 */
export function commentSyntaxForLanguage(language, filePath = "") {
  const base = String(filePath ?? "").replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot + 1) : dot === 0 ? base.slice(1) : "";
  const lang = String(language ?? "").toLowerCase();

  if (base.startsWith(".env") || base === ".gitignore" || base === ".npmignore" || base === ".dockerignore" || base === ".editorconfig") {
    return { line: "#" };
  }
  if (ext === "scss" || ext === "sass" || ext === "less") return { line: "//" };
  if (ext === "bat" || ext === "cmd") return { line: "REM" };
  if (ext === "vim") return { line: '"' };

  for (const key of [ext, lang]) {
    if (!key) continue;
    if (HASH_LANGUAGES.has(key)) return { line: "#" };
    if (DASH_LANGUAGES.has(key)) return { line: "--" };
    if (SEMI_LANGUAGES.has(key)) return { line: ";" };
    if (PERCENT_LANGUAGES.has(key)) return { line: "%" };
    if (key === "css") return { open: "/*", close: "*/" };
    if (HTML_LANGUAGES.has(key)) return { open: "<!--", close: "-->" };
  }
  return { line: "//" };
}

/**
 * Plans a VS Code-style toggle-line-comment replacement as one native undoable edit.
 *
 * @param {string} text
 * @param {{ start: number, end: number }} selection
 * @param {string} [language]
 * @param {string} [filePath]
 */
export function planCommentToggle(text, selection, language, filePath = "") {
  const lines = editorLines(text);
  const first = lines.findLastIndex((line) => line.start <= Math.max(selection.start, lines[0].start));
  const lastOffset = Math.max(selection.start, selection.end - 1, lines[0].start);
  const last = lines.findLastIndex((line) => line.start <= lastOffset);
  const { start } = lines[first];
  const { end } = lines[last];

  const syntax = commentSyntaxForLanguage(language, filePath);
  const items = [];
  for (let i = first; i <= last; i += 1) {
    const { start: lineStart, end: lineEnd } = lines[i];
    const sep = i < last ? text.slice(lineEnd, lines[i + 1].start) : "";
    const content = text.slice(lineStart, lineEnd);
    const indentLen = content.match(/^[ \t]*/)[0].length;
    items.push({
      lineStart,
      lineEnd,
      sep,
      content,
      indentLen,
      blank: indentLen === content.length,
    });
  }

  const targets = items.filter((item) => !item.blank);
  const allBlank = targets.length === 0;
  const active = allBlank ? items : targets;

  let uncomment = false;
  if (syntax.line) {
    uncomment = !allBlank && active.every((item) => item.content.slice(item.indentLen).startsWith(syntax.line));
  } else {
    uncomment = !allBlank && active.every((item) => {
      const trimmed = item.content.trim();
      return trimmed.startsWith(syntax.open) && trimmed.endsWith(syntax.close) && trimmed.length >= syntax.open.length + syntax.close.length;
    });
  }

  const minIndent = allBlank ? 0 : Math.min(...active.map((item) => item.indentLen));
  let newStart = selection.start;
  let newEnd = selection.end;
  let deltaSoFar = 0;

  const mapOffset = (offset, editAt, editDelta) => {
    if (offset > editAt) return offset + editDelta;
    if (offset === editAt && editDelta > 0) return offset + editDelta;
    return offset;
  };

  let out = "";
  for (const item of items) {
    if (!allBlank && item.blank) {
      out += item.content + item.sep;
      continue;
    }

    if (syntax.line) {
      const prefix = syntax.line;
      if (uncomment) {
        const afterIndent = item.content.slice(item.indentLen);
        const removeLen = afterIndent.startsWith(`${prefix} `) ? prefix.length + 1 : prefix.length;
        const editAt = item.lineStart + item.indentLen;
        const editDelta = -removeLen;
        newStart = Math.max(editAt + deltaSoFar, mapOffset(newStart, editAt + deltaSoFar, editDelta));
        newEnd = Math.max(editAt + deltaSoFar, mapOffset(newEnd, editAt + deltaSoFar, editDelta));
        deltaSoFar += editDelta;
        out += item.content.slice(0, item.indentLen) + item.content.slice(item.indentLen + removeLen) + item.sep;
      } else {
        const insert = `${prefix} `;
        const insertAt = allBlank ? item.lineStart + item.indentLen : item.lineStart + minIndent;
        const editDelta = insert.length;
        newStart = mapOffset(newStart, insertAt + deltaSoFar, editDelta);
        newEnd = mapOffset(newEnd, insertAt + deltaSoFar, editDelta);
        deltaSoFar += editDelta;
        const col = allBlank ? item.indentLen : minIndent;
        out += item.content.slice(0, col) + insert + item.content.slice(col) + item.sep;
      }
    } else {
      const { open, close } = syntax;
      const trimmedRight = item.content.trimEnd();
      const trailing = item.content.slice(trimmedRight.length);
      if (uncomment) {
        const inner = trimmedRight.slice(item.indentLen);
        const openLen = inner.startsWith(`${open} `) ? open.length + 1 : open.length;
        const closeLen = inner.endsWith(` ${close}`) ? close.length + 1 : close.length;
        const body = inner.slice(openLen, Math.max(openLen, inner.length - closeLen));
        const openAt = item.lineStart + item.indentLen;
        newStart = Math.max(openAt + deltaSoFar, mapOffset(newStart, openAt + deltaSoFar, -openLen));
        newEnd = Math.max(openAt + deltaSoFar, mapOffset(newEnd, openAt + deltaSoFar, -openLen));
        deltaSoFar -= openLen;
        const closeAt = item.lineStart + trimmedRight.length - closeLen;
        newStart = Math.max(closeAt + deltaSoFar, mapOffset(newStart, closeAt + deltaSoFar, -closeLen));
        newEnd = Math.max(closeAt + deltaSoFar, mapOffset(newEnd, closeAt + deltaSoFar, -closeLen));
        deltaSoFar -= closeLen;
        out += item.content.slice(0, item.indentLen) + body + trailing + item.sep;
      } else {
        const openStr = `${open} `;
        const closeStr = ` ${close}`;
        const openAt = item.lineStart + item.indentLen;
        newStart = mapOffset(newStart, openAt + deltaSoFar, openStr.length);
        newEnd = mapOffset(newEnd, openAt + deltaSoFar, openStr.length);
        deltaSoFar += openStr.length;
        const closeAt = item.lineStart + trimmedRight.length;
        newStart = mapOffset(newStart, closeAt + deltaSoFar, closeStr.length);
        newEnd = mapOffset(newEnd, closeAt + deltaSoFar, closeStr.length);
        deltaSoFar += closeStr.length;
        out += item.content.slice(0, item.indentLen) + openStr + trimmedRight.slice(item.indentLen) + closeStr + trailing + item.sep;
      }
    }
  }

  return {
    range: { start, end },
    text: out,
    selection: { start: newStart, end: newEnd },
  };
}
