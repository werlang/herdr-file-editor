import assert from "node:assert/strict";
import test from "node:test";
import {
  chatTabBlock,
  chatTabRecord,
  isModRequest,
  removeChatTab,
  upsertChatTab,
} from "../mods/file-editor/group-logic.js";

test("mod requests are told apart from terminal requests", () => {
  assert.equal(isModRequest({ name: "Claude Code", argv: ["claude"], space: "sp1" }), false);
  assert.equal(isModRequest({ name: "Agent Chat", mod: "agent-chat", props: { agnostic: true }, space: "sp1" }), true);
  assert.equal(isModRequest({ name: "Terminal", argv: [], space: "sp1" }), false);
  assert.equal(isModRequest({ name: "Terminal", mod: "", space: "sp1" }), false);
  assert.equal(isModRequest(null), false);
});

test("chat requests keep their space, name, mod and a copy of props", () => {
  const props = { agnostic: true };
  const request = { space: "sp1", name: "Agent Chat", mod: "agent-chat", props };
  const record = chatTabRecord(request, "chat-1");
  assert.deepEqual(record, {
    id: "chat-1",
    space: "sp1",
    name: "Agent Chat",
    mod: "agent-chat",
    props: { agnostic: true },
  });
  assert.notEqual(record.props, props);
  assert.equal(chatTabRecord({ space: "sp1", mod: "agent-chat" }, "chat-2").name, "Agent Chat");
  assert.deepEqual(chatTabRecord({ space: "sp1", mod: "agent-chat", props: null }, "chat-3").props, {});
});

test("chat records are appended, replaced and removed without mutating the stored list", () => {
  const first = chatTabRecord({ space: "sp1", mod: "agent-chat" }, "chat-1");
  const second = chatTabRecord({ space: "sp2", mod: "agent-chat" }, "chat-2");
  const list = upsertChatTab(undefined, first);
  assert.deepEqual(list.map((chat) => chat.id), ["chat-1"]);
  const added = upsertChatTab(list, second);
  assert.deepEqual(list.map((chat) => chat.id), ["chat-1"]);
  assert.deepEqual(added.map((chat) => chat.id), ["chat-1", "chat-2"]);
  const replaced = upsertChatTab(added, { ...first, name: "Renamed" });
  assert.equal(replaced.find((chat) => chat.id === "chat-1").name, "Renamed");
  assert.equal(added.find((chat) => chat.id === "chat-1").name, "Agent Chat");
  const removed = removeChatTab(added, "chat-1");
  assert.deepEqual(removed.map((chat) => chat.id), ["chat-2"]);
  assert.deepEqual(added.map((chat) => chat.id), ["chat-1", "chat-2"]);
  assert.deepEqual(removeChatTab(undefined, "chat-1"), []);
});

test("a standalone chat slot is a layout block reporting its own visibility", () => {
  const props = { agnostic: true, layoutBlock: "wrong" };
  const chat = { mod: "agent-chat", props };
  const slotId = "right-group-terminals:chat-1";
  const node = chatTabBlock(slotId, chat);
  assert.deepEqual(node, {
    id: slotId,
    type: "block",
    content: { mod: "agent-chat", props: { agnostic: true, layoutBlock: slotId } },
  });
  assert.equal(props.layoutBlock, "wrong");
  assert.equal(chatTabBlock("right-group-terminals:chat-2", {}).content.mod, "agent-chat");
});
