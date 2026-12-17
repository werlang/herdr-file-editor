import { appHome, layout, notify, openOverlay, panes, readTextFile, run, setShared, shared, spaces } from "herdr";
import { chatTabBlock, chatTabRecord, isModRequest, removeChatTab, upsertChatTab } from "./group-logic.js";

export const GROUP_ROOT = "right-tab-group";
export const EDITOR_SLOT = "file-editor-group";
export const TERMINAL_STACK = "right-group-terminals";
export const TERMINAL_REQUESTS = "tabs.rightGroupRequests";
const MEMBERS = "tabs.rightGroup";
const CHATS = "tabs.rightGroupChats";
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

/** Detect optional mods that support the right group's layout blocks. */
async function manifest(mod) {
  try {
    const text = await readTextFile(`${appHome()}/mods/${mod}/mod.json`);
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Create background tabs once, then show their native terminal blocks in the right group. */
export class GroupTerminals {
  constructor() {
    this.pending = [];
    this.views = null;
    this.hasChat = false;
  }

  /** Refresh the optional header and chat capabilities together. */
  async probe() {
    const [header, chat] = await Promise.all(["pane-plus", "agent-chat"].map(manifest));
    this.hasChat = Boolean(chat);
    this.views = {
      header: header?.groupView === true,
      chat: header?.groupViewRows === true && chat?.layoutBlock === true,
    };
  }

  /** Keep terminal and chat blocks at the same depth for Herdr's command bridge. */
  terminalSlot(tab, existing) {
    const id = this.slot(tab.id);
    const original = { id: `${id}:original`, type: "block", content: { terminal: tab.terminal } };
    const hasChat = this.views.chat && tab.agent;

    if (!this.views.header) {
      if (existing?.content?.terminal === tab.terminal) return existing;
      return { id, type: "block", content: original.content };
    }
    const header = existing?.children?.[0]?.content;
    const chat = existing?.children?.[2];
    if (header?.props?.groupView === id && header.props.terminal === tab.terminal
      && Boolean(chat) === hasChat) return existing;

    const chatId = `${id}:chat`;
    const showingChat = hasChat && (chat ? !chat.hidden : existing?.children?.[1]?.active === chatId);
    const children = [
      {
        id: `${id}:header`, type: "block", size: { px: 30 },
        content: { mod: "pane-plus", props: { terminal: tab.terminal, groupView: id } },
      },
      { ...original, hidden: showingChat },
    ];
    if (hasChat) {
      children.push({
        id: chatId, type: "block", hidden: !showingChat,
        content: { mod: "agent-chat", props: { terminal: tab.terminal, layoutBlock: chatId } },
      });
    }
    return { id, type: "column", resizable: false, children };
  }

  sync() {
    const opened = [];
    const openedTerminals = [];
    const requests = shared(TERMINAL_REQUESTS) ?? [];
    if (requests.length) {
      setShared(TERMINAL_REQUESTS, []);
      const tree = layout();
      if (groupNode(tree, TERMINAL_STACK)) {
        for (const request of requests) {
          if (isModRequest(request)) {
            const record = chatTabRecord(request, `chat-${Date.now()}-${++count}`);
            setShared(CHATS, upsertChatTab(shared(CHATS), record));
            opened.push(record);
            continue;
          }
          const name = TAB_STUB + Date.now() + "-" + ++count;
          this.pending.push({ ...request, marker: name, expires: Date.now() + 10000 });
          run("tab.new", { ...request, name, focus: false });
        }
      }
    }
    const members = shared(MEMBERS) ?? {};
    const tabs = spaces().flatMap((space) => space.tabs.map((tab) => ({ ...tab, space: space.id })));
    const chatTabs = this.hasChat ? (shared(CHATS) ?? []).map((chat) => ({ ...chat, chat: true })) : [];
    const paneList = panes();
    const next = { ...members };

    this.pending = this.pending.filter((req) => {
      const tab = tabs.find((candidate) => candidate.space === req.space && candidate.name === req.marker);
      const terminal = tab && paneList.find((pane) => pane.tab === tab.id && pane.terminal)?.terminal;
      if (terminal) {
        next[tab.id] = { space: req.space, terminal, name: req.name };
        opened.push({ id: tab.id, ...next[tab.id] });
        openedTerminals.push({ id: tab.id, name: req.name });
        return false;
      }
      if (Date.now() < req.expires) return true;
      notify({ title: "Could not open tab in the right group", body: req.name, level: "error" });
      return false;
    });

    if (openedTerminals.length) {
      // Hide the native backing tabs before renaming, so they never flash in the main strip.
      setShared(MEMBERS, next);
      for (const tab of openedTerminals) run("tab.rename", { id: tab.id, name: tab.name });
    }
    const available = tabs.flatMap((tab) => {
      const member = next[tab.id];
      if (!member) return [];
      const pane = paneList.find((pane) => pane.tab === tab.id && pane.terminal);
      return pane ? [{
        id: tab.id,
        ...member,
        terminal: pane.terminal,
        agent: Boolean(pane.program?.agent || pane.app),
        name: tab.name.startsWith(TAB_STUB) ? member.name : tab.name,
        status: tab.status,
      }] : [];
    });
    const all = [...available, ...chatTabs];
    const tree = layout();
    const stack = groupNode(tree, TERMINAL_STACK);
    if (!stack) return { available: [], opened: [] };

    // Keep existing children (and their view selections) until a terminal changes
    // or a companion is installed or removed. Drop blocks for closed backing tabs
    // or removed chat tabs.
    if (this.views) {
      const existing = new Map(stack.children.map((node) => [node.id, node]));
      const backed = new Set([...tabs, ...chatTabs].map((tab) => this.slot(tab.id)));
      for (const id of existing.keys()) {
        if (!backed.has(id)) existing.delete(id);
      }
      for (const tab of all) {
        const id = this.slot(tab.id);
        if (tab.chat) {
          if (!existing.has(id)) existing.set(id, chatTabBlock(id, tab));
        } else {
          existing.set(id, this.terminalSlot(tab, existing.get(id)));
        }
      }
      const children = [...existing.values()];
      if (children.length !== stack.children.length || children.some((child, index) => child !== stack.children[index])) {
        stack.children = children;
        run("layout.set", { layout: tree });
      }
    }
    return { available: all, opened };
  }

  /** Removes one standalone chat tab; the next sync drops its layout block. */
  closeChat(id) {
    setShared(CHATS, removeChatTab(shared(CHATS), id));
  }

  slot(id) {
    return TERMINAL_STACK + ":" + id;
  }

  /** Resize and select the stack child for a terminal or chat tab without changing the selected main tab. */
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
