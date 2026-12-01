import { layout, notify, openOverlay, panes, run, setShared, shared, spaces } from "herdr";

export const GROUP_ROOT = "right-tab-group";
export const EDITOR_SLOT = "file-editor-group";
export const TERMINAL_STACK = "right-group-terminals";
export const TERMINAL_REQUESTS = "tabs.rightGroupRequests";
const MEMBERS = "tabs.rightGroup";
const TAB_STUB = "Right group · pending ";
let count = 0;

/** Find a group component by its stable layout ID. */
export function groupNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = groupNode(child, id);
    if (found) return found;
  }
  return null;
}

/** Reuse the group's file picker in either creation menu. */
export function openGroupFilePicker(at = "pointer") {
  openOverlay({ mod: "file-editor", kind: "popup", width: 420, height: 520, at, props: { fileGroupPicker: true } });
}

/** Create background tabs once, then show their native terminal blocks in the right group. */
export class GroupTerminals {
  constructor() {
    this.pending = [];
  }

  sync() {
    const requests = shared(TERMINAL_REQUESTS) ?? [];
    if (requests.length) {
      setShared(TERMINAL_REQUESTS, []);
      const tree = layout();
      if (groupNode(tree, TERMINAL_STACK)) {
        for (const request of requests) {
          const name = TAB_STUB + Date.now() + "-" + ++count;
          this.pending.push({ ...request, marker: name, expires: Date.now() + 10000 });
          run("tab.new", { ...request, name, focus: false });
        }
      }
    }
    const members = shared(MEMBERS) ?? {};
    const tabs = spaces().flatMap((space) => space.tabs.map((tab) => ({ ...tab, space: space.id })));
    const paneList = panes();
    const opened = [];
    const next = { ...members };

    this.pending = this.pending.filter((req) => {
      const tab = tabs.find((candidate) => candidate.space === req.space && candidate.name === req.marker);
      const terminal = tab && paneList.find((pane) => pane.tab === tab.id && pane.terminal)?.terminal;
      if (terminal) {
        next[tab.id] = { space: req.space, terminal, name: req.name };
        opened.push({ id: tab.id, ...next[tab.id] });
        return false;
      }
      if (Date.now() < req.expires) return true;
      notify({ title: "Could not open tab in the right group", body: req.name, level: "error" });
      return false;
    });

    if (opened.length) {
      // Hide the native backing tabs before renaming, so they never flash in the main strip.
      setShared(MEMBERS, next);
      for (const tab of opened) run("tab.rename", { id: tab.id, name: tab.name });
    }
    const available = tabs.flatMap((tab) => {
      const member = next[tab.id];
      if (!member) return [];
      const terminal = paneList.find((pane) => pane.tab === tab.id && pane.terminal)?.terminal;
      return terminal ? [{ id: tab.id, ...member, terminal, name: tab.name.startsWith(TAB_STUB) ? member.name : tab.name, status: tab.status }] : [];
    });
    const tree = layout();
    const stack = groupNode(tree, TERMINAL_STACK);
    if (!stack) return { available: [], opened: [] };

    // Each block is installed once. Ordinary tab switching uses layout.select.
    const existing = new Map(stack.children.map((node) => [node.id, node.content?.terminal]));
    const additions = available.filter((tab) => existing.get(this.slot(tab.id)) !== tab.terminal);
    if (additions.length) {
      const replacing = new Set(additions.map((tab) => this.slot(tab.id)));
      stack.children = [
        ...stack.children.filter((child) => !replacing.has(child.id)),
        ...additions.map((tab) => ({
          id: this.slot(tab.id), type: "block", content: { terminal: tab.terminal },
        })),
      ];
      run("layout.set", { layout: tree });
    }
    return { available, opened };
  }

  slot(id) {
    return TERMINAL_STACK + ":" + id;
  }

  /** Resize and select native content without changing the selected main tab. */
  show(tab) {
    const tree = layout();
    const stack = groupNode(tree, TERMINAL_STACK);
    const editor = groupNode(tree, EDITOR_SLOT);
    if (!stack || !editor) return;
    const target = tab ? this.slot(tab.id) : null;
    if (target && stack.children.some((child) => child.id === target)) {
      if (stack.active !== target) run("layout.select", { stack: TERMINAL_STACK, child: target });
      if (editor.size?.px !== 42) run("layout.resize", { id: EDITOR_SLOT, px: 42 });
      if (stack.hidden) run("layout.show", { id: TERMINAL_STACK });
    } else {
      if (!stack.hidden) run("layout.hide", { id: TERMINAL_STACK });
      if (editor.size?.px === 42) run("layout.resize", { id: EDITOR_SLOT, weight: 1 });
    }
  }
}
