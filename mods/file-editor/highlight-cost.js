/**
 * Whether the native Editor can afford to color a file. Herdr's highlighter
 * parses the whole file again for every edit, on the UI thread, so its cost is
 * the delay of every keystroke. Pure and testable.
 */

/** Microseconds per character, measured in Herdr 0.1.18. */
const COST = {
  js: 12, css: 18, php: 20, cpp: 24, c: 15, makefile: 13, markdown: 14, ruby: 11, python: 9, sql: 9,
  rust: 8, bash: 7, java: 6, go: 5, lua: 4, yaml: 4, html: 3, json: 2, xml: 2,
};
const DEFAULT_COST = 10;

/** A keystroke may take this long in a colored file. */
const COMFORTABLE_MS = 300;
/** Beyond this the app would freeze for too long to offer it at all. */
const POSSIBLE_MS = 4000;

/** Estimated milliseconds to color a text once. Unlisted languages are plain. */
export function highlightCost(language, length) {
  if (!language || language === "text") return 0;
  return ((COST[language] ?? DEFAULT_COST) * length) / 1000;
}

/** "on" colors by default, "ask" only on request, "off" never. */
export function highlightPolicy(language, length) {
  const cost = highlightCost(language, length);
  return cost <= COMFORTABLE_MS ? "on" : cost <= POSSIBLE_MS ? "ask" : "off";
}
