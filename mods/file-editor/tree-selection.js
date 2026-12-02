import { pathIsWithin } from "./file-drop.js";

/**
 * Selects the visible entries between the anchor and clicked row.
 * If the anchor was hidden by collapsing a folder, start at the clicked row.
 * @param {{path: string, isDir: boolean}[]} rows
 * @param {string | null} anchor
 * @param {string} path
 * @returns {{path: string, isDir: boolean}[]}
 */
export function treeSelectionRange(rows, anchor, path) {
  const end = rows.findIndex((row) => row.path === path);
  if (end < 0) return [];
  const start = rows.findIndex((row) => row.path === anchor);
  if (start < 0) return [rows[end]];
  return rows.slice(Math.min(start, end), Math.max(start, end) + 1);
}

/**
 * Removes redundant targets beneath selected folders, retaining selection order.
 * @param {Map<string, boolean>} selection - Selected paths and directory flags.
 * @returns {{path: string, isDir: boolean}[]}
 */
export function treeDeletionTargets(selection) {
  const directories = new Set([...selection].filter(([, isDir]) => isDir).map(([path]) => path));
  const targets = [];
  for (const [path, isDir] of selection) {
    const parts = path.split("/");
    if (parts.some((_, index) => index > 0 && directories.has(parts.slice(0, index).join("/")))) continue;
    targets.push({ path, isDir });
  }
  return targets;
}

/**
 * Removes a deleted or collapsed subtree from a selection.
 * @param {Map<string, boolean>} selection
 * @param {string} path
 * @param {boolean} includeRoot
 */
export function pruneTreeSelection(selection, path, includeRoot = true) {
  for (const picked of selection.keys()) {
    if ((includeRoot || picked !== path) && pathIsWithin(picked, path)) selection.delete(picked);
  }
}
