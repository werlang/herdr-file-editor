/** Schedules one visible Mermaid diagram at a time and caches the rendered SVGs. */

import { appHome, checking, exec, readTextFile, window, writeTextFile } from "herdr";
import { Buffer } from "buffer";
import { flattenMermaidSvg, mermaidKey, mermaidSourceFits, readMermaidSvgSize } from "./mermaid-svg.js";

const CACHE_DIR = "cache/file-editor/mermaid";
const MAX_RECENT_DRAWINGS = 200;
const MAX_SVG_BYTES = 1024 * 1024;
const PENDING = { status: "pending" };
const DIAGRAM_TOO_LARGE = { status: "error", message: "Diagram is too large to render in the preview." };
let pruning;

export class MermaidDiagrams {
  /** Starts with an empty drawing cache for this view. */
  constructor() {
    this.entries = new Map();
    this.beginFrame();
    this.inFlight = null;
    this.closed = false;
  }

  /** Discards requests from the previous viewport while keeping completed drawings. */
  beginFrame() {
    this.visible = new Set();
    this.next = null;
  }

  /**
   * Returns the drawing for a visible fence and marks the first missing one for work.
   * @param {string} source
   * @param {Record<string, string>} colors
   */
  get(source, colors) {
    if (!mermaidSourceFits(source)) return DIAGRAM_TOO_LARGE;
    const key = mermaidKey(source, colors);
    this.visible.add(key);
    const drawing = this.entries.get(key);
    if (drawing) {
      this.entries.delete(key);
      this.entries.set(key, drawing);
      return drawing;
    }
    if (key !== this.inFlight) this.next ??= { key, source, colors };
    return PENDING;
  }

  /**
   * Retains visible drawings and starts one task. Its redraw requests the next
   * diagram from the latest viewport, so scrolling never leaves a backlog.
   * @param {import("gpui-kit").ViewContext} cx
   */
  pump(cx) {
    if (this.entries.size > MAX_RECENT_DRAWINGS) {
      for (const key of this.entries.keys()) {
        if (!this.visible.has(key)) this.entries.delete(key);
        if (this.entries.size <= MAX_RECENT_DRAWINGS) break;
      }
    }
    if (this.closed || this.inFlight || !this.next || checking()) return;
    const job = this.next;
    this.inFlight = job.key;
    cx.spawn(async (taskCx) => {
      try {
        const result = await drawDiagram(job);
        if (!this.closed) this.entries.set(job.key, result);
      } finally {
        this.inFlight = null;
        if (!this.closed) taskCx.notify();
      }
    });
  }

  /** Suppresses updates from a task that finishes after the tab closes. */
  close() {
    this.closed = true;
    this.entries.clear();
    this.beginFrame();
  }
}

/**
 * Reads the persisted SVG or loads the renderer and writes a new drawing.
 * @param {{ key: string, source: string, colors: Record<string, string> }} job
 */
async function drawDiagram({ key, source, colors }) {
  const src = `${CACHE_DIR}/${key}.svg`;
  try {
    const home = appHome();
    const path = `${home}/${src}`;
    await pruneOldDrawings(`${home}/${CACHE_DIR}`);
    const snapshot = await readTextFile(path);
    const cachedSize = readMermaidSvgSize(snapshot);
    if (cachedSize) return { status: "ready", src, ...cachedSize };

    const { renderMermaidSVG } = await import("./vendor/beautiful-mermaid.js");
    const svg = flattenMermaidSvg(renderMermaidSVG(source, { ...colors, transparent: true }));
    if (Buffer.from(svg.text, "utf8").length > MAX_SVG_BYTES) return DIAGRAM_TOO_LARGE;
    try {
      // The expected snapshot lets a partial cache entry recover and makes
      // concurrent creation of an identical drawing safe.
      await writeTextFile(path, svg.text, snapshot);
    } catch (error) {
      const size = readMermaidSvgSize(await readTextFile(path).catch(() => null));
      if (!size) throw error;
      return { status: "ready", src, ...size };
    }
    return { status: "ready", src, width: svg.width, height: svg.height };
  } catch (error) {
    const message = String(error?.message ?? error).trim().split("\n")[0].slice(0, 300);
    return { status: "error", message: message || "Could not draw this diagram." };
  }
}

/** Cleans old cache files once before any view starts using them. */
function pruneOldDrawings(dir) {
  if (window()?.platform === "windows") return;
  pruning ??= exec("find", [dir, "-name", "*.svg", "-type", "f", "-mtime", "+30", "-delete"]).catch(() => null);
  return pruning;
}
