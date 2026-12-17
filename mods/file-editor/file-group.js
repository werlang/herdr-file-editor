import { div, svg } from "gpui-kit";
import { h_flex, ScrollHandle, v_flex } from "gpui-base";
import { appHome, closeOverlay, layout, openOverlay, readTextFile, run, setShared, shared, spaces, theme } from "herdr";
import { fileElementId, splitPathInfo } from "./file-logic.js";

import { EDITOR_SLOT, GROUP_ROOT, GroupTerminals, groupNode, openGroupFilePicker, TERMINAL_STACK } from "./group-terminals.js";
const REQUESTS = "file-editor.groupRequests";
let nextTabId = 0;

/** Find the configured file group and respect an ancestor's visibility. */
function isGroupVisible(node) {
  if (!node || node.hidden) return false;
  if (node.id === EDITOR_SLOT) return node.content?.mod === "file-editor" && node.content.props?.group === true;
  return (node.children ?? []).some(isGroupVisible);
}

/** Route explorer clicks to the visible group for this space. */
export function openInFileGroup(space, target) {
  if (!space || !isGroupVisible(layout())) return false;
  const requests = shared(REQUESTS) ?? [];
  setShared(REQUESTS, [...requests, { ...target, space }]);
  return true;
}

/** Owns the retained editor views and each space's active file. */
export class FileEditorGroup {
  constructor(Editor, editors, cx) {
    this.Editor = Editor;
    this.editors = editors;
    this.groups = new Map();
    this.space = null;
    this.latestEditState = "";
    this.tabScroll = ScrollHandle.new();
    this.tabsOverflow = false;
    this.terminals = new GroupTerminals();
    const probe = (cx) => cx.spawn(async (cx) => {
      await this.terminals.probe();
      try {
        const content = await readTextFile(`${appHome()}/mods/new-menu-plus/mod.json`);
        this.hasNewMenu = JSON.parse(content)?.terminalGroups === true;
      } catch {
        this.hasNewMenu = false;
      }
      cx.notify();
    });
    probe(cx);
    cx.timer.every(5000, probe);
    cx.timer.every(100, (cx) => this.sync(cx));
  }

  /** Consume explorer opens in order, including both clicks of a double-click. */
  sync(cx) {
    const space = spaces().find((candidate) => candidate.active)?.id;
    const requests = shared(REQUESTS) ?? [];
    if (requests.length) {
      setShared(REQUESTS, []);
      for (const request of requests) this.open(request, cx);
    }
    const { available, opened } = this.terminals.sync();
    for (const item of available) {
      const group = this.group(item.space);
      const previous = group.tabs.find((tab) => tab.id === item.id);
      if (previous) Object.assign(previous, item);
      else group.tabs.push(item);
      if (group.selected === null || opened.some((tab) => tab.id === item.id)) group.selected = item.id;
    }
    const stackIds = new Set(available.map((tab) => tab.id));
    for (const group of this.groups.values()) {
      group.tabs = group.tabs.filter((tab) => (!tab.terminal && !tab.chat) || stackIds.has(tab.id));
      if (!group.tabs.some((tab) => tab.id === group.selected)) group.selected = group.tabs.at(-1)?.id ?? null;
    }
    const group = this.groups.get(space);
    const active = group?.tabs.find((tab) => tab.id === group.selected);
    this.terminals.show(active?.terminal || active?.chat ? active : null);
    const editState = group?.tabs.map((tab) => {
      if (tab.terminal) return [tab.id, tab.name, tab.status, group.selected].join(":");
      if (tab.chat) return [tab.id, tab.name, group.selected].join(":");
      const editor = this.editors.get(tab.id);
      if (editor?.groupPromoted) tab.preview = false;
      return [editor?.dirty === true, editor?.file, tab.preview].join(":");
    }).join(",") ?? "";
    const width = this.tabScroll.viewport_size().width;
    const overflow = width > 0 && this.tabScroll.content_size().width - width > 1;
    if (overflow !== this.tabsOverflow) {
      this.tabsOverflow = overflow;
      cx.notify();
    }
    if (this.space !== space || requests.length || this.latestEditState !== editState) {
      this.space = space;
      this.latestEditState = editState;
      this.publishSelection(group);
      cx.notify();
    }
  }

  /** Get a space’s independent tab selection, creating it on first use. */
  group(space) {
    let group = this.groups.get(space);
    if (!group) {
      group = { tabs: [], selected: null };
      this.groups.set(space, group);
    }
    return group;
  }

  /** Retain permanent editors and replace only an untouched preview. */
  open(request, cx) {
    const group = this.group(request.space);
    const existing = group.tabs.find((tab) => !tab.terminal && !tab.chat && this.matches(tab, request));
    if (existing) {
      if (request.permanent) existing.preview = false;
      if (request.find) {
        setShared("file-editor.groupFind", { ...shared("file-editor.groupFind"), [existing.id]: request.find });
      }
      group.selected = existing.id;
      return;
    }
    if (!request.permanent) {
      const preview = group.tabs.find((tab) => tab.preview && !this.editors.get(tab.id)?.groupPromoted && !this.editors.get(tab.id)?.dirty);
      if (preview) this.closeTab(group, preview);
    }
    const tab = { ...request, id: ++nextTabId, preview: !request.permanent };
    tab.entity = cx.new(this.Editor, {
      folder: tab.folder,
      file: tab.file,
      on: tab.on,
      find: tab.find,
      groupTab: tab.id,
    });
    group.tabs.push(tab);
    group.selected = tab.id;
  }

  /** Includes pending path changes so a moved file immediately reuses its tab. */
  matches(tab, request) {
    const editor = this.editors.get(tab.id);
    const file = editor?.pendingTreeMove ?? editor?.file ?? tab.file;
    return tab.on === request.on && tab.folder === request.folder && file === request.file;
  }

  /** Release a tab only while it has no unsaved text. */
  closeTab(group, tab) {
    if (tab.terminal) {
      run("tab.close", { id: tab.id });
      return;
    }
    if (tab.chat) {
      this.terminals.closeChat(tab.id);
      const index = group.tabs.indexOf(tab);
      group.tabs.splice(index, 1);
      if (group.selected === tab.id) group.selected = group.tabs[Math.min(index, group.tabs.length - 1)]?.id ?? null;
      return;
    }
    const editor = this.editors.get(tab.id);
    if (editor?.dirty || editor?.saving) return;
    const index = group.tabs.indexOf(tab);
    group.tabs.splice(index, 1);
    if (group.selected === tab.id) group.selected = group.tabs[Math.min(index, group.tabs.length - 1)]?.id ?? null;
    editor?.releaseGroupEditor();
    this.editors.delete(tab.id);
    tab.entity.release();
  }

  /** Drop every retained view when the layout removes the group. */
  release() {
    for (const group of this.groups.values()) {
      for (const tab of group.tabs) {
        if (tab.terminal) continue;
        this.editors.get(tab.id)?.releaseGroupEditor();
        this.editors.delete(tab.id);
        tab.entity.release();
      }
    }
  }

  /** Keep the explorer's file highlight in sync with the selected group tab. */
  publishSelection(group) {
    const tab = group?.tabs.find((candidate) => candidate.id === group.selected);
    if (!tab || tab.terminal || tab.chat) return;
    const editor = this.editors.get(tab.id);
    const file = editor?.pendingTreeMove ?? editor?.file ?? tab.file;
    setShared("file-editor.activeFile", { root: tab.folder, file });
  }

  /** Render the file strip above the selected editor, keeping the others alive. */
  render() {
    const t = theme();
    const group = this.groups.get(this.space);
    const active = group?.tabs.find((tab) => tab.id === group.selected);
    return v_flex().size_full().min_w(0).min_h(0).bg(t.background)
      .child(h_flex().h(42).flex_none().gap(4).px(6).items_center().border_b(1).border_color(t.border).bg(t.chrome)
        .child(h_flex().id("file-group-tabs").flex_1().min_w(0).h_full().gap(3).items_center().overflow_x_scrollbar()
          .track_scroll(this.tabScroll)
          .children((group?.tabs ?? []).map((tab) => this.renderTab(group, tab, t)))
          .when(!this.tabsOverflow, (element) => element.child(this.renderNewTab(t))))
        .when(this.tabsOverflow, (element) => element.child(this.renderNewTab(t)))
        .child(div().id("hide-file-group").flex_none().p(5).cursor_pointer().tooltip("Hide file tab group")
          .hover((style) => style.bg(t.hover))
          .on_click(() => run("layout.hide", { id: groupNode(layout(), GROUP_ROOT) ? GROUP_ROOT : EDITOR_SLOT }))
          .child(svg("mods/file-editor/close.svg").size(12).text_color(t.muted))))
      .when(!active?.terminal && !active?.chat, (element) => element.child(div().flex_1().min_h(0).min_w(0).overflow_hidden()
        .child(active?.entity ?? div().p(12).text_size(13).text_color(t.muted).child("Use + to open a terminal, agent, or file."))));
  }

  /** Use the main creation menu with this group as the destination. */
  renderNewTab(t) {
    return div().id("file-group-new-tab").size(26).flex_none().flex().items_center().justify_center()
      .rounded(6).text_color(t.dim).cursor_pointer().tooltip("New tab in this group")
      .hover((style) => style.bg(t.hover).text_color(t.foreground))
      .on_click((event) => {
        const at = event?.position ? { x: event.position.x, y: event.position.y + 16 } : "pointer";
        if (!this.hasNewMenu || !groupNode(layout(), TERMINAL_STACK)) return openGroupFilePicker(at);
        const previous = shared("new-menu.open");
        if (previous) closeOverlay(previous);
        openOverlay({
          mod: "new-menu-plus", kind: "popup", width: 250, height: 543, at,
          props: { rightGroup: true },
        });
      })
      .child("+");
  }

  /** A single tab supports selection, preview promotion and clean close. */
  renderTab(group, tab, t) {
    const editor = this.editors.get(tab.id);
    const title = tab.terminal || tab.chat ? tab.name : splitPathInfo(editor?.file ?? tab.file).base;
    const dirty = Boolean(editor?.dirty);
    const selected = tab.id === group.selected;
    return h_flex().id(fileElementId("file-group-tab", String(tab.id))).h(29).flex_none().gap(6).px(8).rounded(5)
      .items_center().cursor_pointer().hover((style) => style.bg(t.hover))
      .when(selected, (element) => element.bg(t.selected))
      .text_color(selected ? t.foreground : t.muted).text_size(12)
      .tooltip(tab.terminal || tab.chat ? title : editor?.file ?? tab.file)
      .on_click((event, cx) => {
        group.selected = tab.id;
        if (event.click_count >= 2) tab.preview = false;
        this.publishSelection(group);
        this.terminals.show(tab.terminal || tab.chat ? tab : null);
        cx.notify();
      })
      .child(div().max_w(160).truncate().when(tab.preview, (element) => element.italic()).child(title))
      .when(dirty, (element) => element.child(div().size(6).rounded_full().bg(t.accent).tooltip("Unsaved changes")))
      .when(!dirty, (element) => element.child(div().id("close").p(2).tooltip("Close file")
        .on_click((_event, cx) => {
          cx.stop_propagation();
          this.closeTab(group, tab);
          this.publishSelection(group);
          cx.notify();
        })
        .child(svg("mods/file-editor/close.svg").size(10).text_color(t.dim))));
  }
}
