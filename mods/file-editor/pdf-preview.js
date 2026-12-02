import { mkdir, readFile, unlink } from "fs/promises";
import { appHome, exec, window } from "herdr";
import { imageHeaderSize } from "./file-logic.js";

const PDF_CACHE = "cache/file-editor";
const MAX_PAGE_PIXELS = 2400;
const RENDER_TIMEOUT_MS = 20_000;
let nextPageImage = 0;

// JXA calls the system PDFKit renderer without requiring a compiler or package.
const PDFKIT_RENDERER = `
ObjC.import("AppKit");
ObjC.import("PDFKit");

function run(args) {
  var document = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(args[0]));
  if (document.isNil()) throw Error("Could not open this PDF.");
  if (document.isLocked) throw Error("This PDF is password-protected.");
  var count = Number(document.pageCount);
  if (count < 1) throw Error("This PDF has no readable pages.");
  var index = Math.min(Number(args[1]), count);
  var output = document.pageAtIndex(index - 1).thumbnailOfSizeForBox(
    $.NSMakeSize(${MAX_PAGE_PIXELS}, ${MAX_PAGE_PIXELS}), $.kPDFDisplayBoxCropBox
  );
  var bitmap = $.NSBitmapImageRep.imageRepWithData(output.TIFFRepresentation);
  var png = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
  if (!png.writeToFileAtomically(args[2], true)) throw Error("Could not write the rendered PDF page.");
  return JSON.stringify({
    page: index, count: count, width: Number(bitmap.pixelsWide), height: Number(bitmap.pixelsHigh)
  });
}
`;

/**
 * Renders one page to a bounded PNG. The renderer clamps the page to the
 * document's current count, including after an external edit shortens it.
 * @param {string} file
 * @param {number} requestedPage
 * @param {string} output - Absolute PNG cache path.
 * @returns {Promise<{page: number, count: number, width: number, height: number}>}
 */
async function renderPage(file, requestedPage, output) {
  const options = { timeout: RENDER_TIMEOUT_MS };
  if (window()?.platform === "macos") {
    const result = await exec("/usr/bin/osascript", [
      "-l", "JavaScript", "-e", PDFKIT_RENDERER, file, String(requestedPage), output,
    ], options);
    if (result.code !== 0) {
      if (result.stderr?.includes("password-protected")) throw new Error("This PDF is password-protected.");
      throw new Error("Could not render this PDF.");
    }
    const metadata = JSON.parse(result.stdout);
    if (![metadata.page, metadata.count, metadata.width, metadata.height].every((n) => Number.isInteger(n) && n > 0)) {
      throw new Error("Could not read the rendered PDF page.");
    }
    return metadata;
  }

  // Poppler supplies the same local preview on Linux and Windows when installed.
  const runPoppler = (command, args) => exec(command, args, options).catch(() => {
    throw new Error("PDF preview requires Poppler (pdfinfo and pdftoppm) on this platform.");
  });
  const info = await runPoppler("pdfinfo", [file]);
  if (info.code !== 0 && info.stderr?.toLowerCase().includes("password")) {
    throw new Error("This PDF is password-protected.");
  }
  const count = Number(info.stdout?.match(/^Pages:\s+(\d+)\s*$/m)?.[1]);
  if (info.code !== 0 || !Number.isSafeInteger(count) || count < 1) throw new Error("Could not open this PDF.");
  const page = Math.min(requestedPage, count);
  const result = await runPoppler("pdftoppm", [
    "-f", String(page), "-l", String(page), "-scale-to", String(MAX_PAGE_PIXELS),
    "-cropbox", "-png", "-singlefile", file, output.slice(0, -4),
  ]);
  if (result.code !== 0) throw new Error("Could not render this PDF page.");
  const size = imageHeaderSize(await readFile(output));
  if (!size) throw new Error("Could not read the rendered PDF page.");
  return { page, count, ...size };
}

/** Owns one tab's current PDF page and coalesces overlapping render requests. */
export class PdfPreview {
  /** @param {number} [page] Last page stored by the editor tab. */
  constructor(page = 1) {
    this.page = Number.isSafeInteger(page) && page > 0 ? page : 1;
    this.count = 0;
    this.image = null;
    this.pending = null;
    this.loading = false;
    this.error = null;
    this.closed = false;
  }

  /**
   * Queues a render and publishes only the latest request's result.
   * @param {string} file - Absolute local PDF path.
   * @param {number} page - One-based page number.
   * @param {import("gpui-kit").Context} cx
   * @param {(pageChanged: boolean) => void} onReady
   */
  load(file, page, cx, onReady) {
    if (this.closed) return;
    this.pending = { file, page, onReady };
    this.error = null;
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        while (this.pending && !this.closed) {
          const request = this.pending;
          this.pending = null;
          await this.loadPage(request);
        }
      } finally {
        this.loading = false;
        if (!this.closed) cx.notify();
      }
    });
  }

  /** Renders to a unique cache path so GPUI cannot reuse pixels from a prior page. */
  async loadPage({ file, page, onReady }) {
    const home = appHome();
    const token = `${Date.now()}-${++nextPageImage}-${Math.random().toString(36).slice(2, 8)}`;
    const path = `${PDF_CACHE}/pdf-${token}.png`;
    const output = `${home}/${path}`;
    let keep = false;
    try {
      await mkdir(`${home}/${PDF_CACHE}`, { recursive: true });
      const rendered = await renderPage(file, page, output);
      if (this.closed || this.pending) return;
      const changed = this.page !== rendered.page;
      const cleanup = this.clearImage();
      this.page = rendered.page;
      this.count = rendered.count;
      this.image = { path, output, size: { width: rendered.width, height: rendered.height } };
      keep = true;
      onReady(changed);
      await cleanup;
    } catch (error) {
      if (this.closed || this.pending) return;
      const cleanup = this.clearImage();
      this.count = 0;
      this.error = error?.message || "Could not render this PDF.";
      await cleanup;
    } finally {
      if (!keep) await unlink(output).catch(() => {});
    }
  }

  /** Releases the last displayed page; in-flight work discards itself. */
  close() {
    this.closed = true;
    this.pending = null;
    return this.clearImage();
  }

  /** Removes this preview's private cache image. */
  clearImage() {
    const output = this.image?.output;
    this.image = null;
    if (output) return unlink(output).catch(() => {});
  }
}
