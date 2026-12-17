/**
 * Pure helpers for the right-hand tab group's standalone chat tabs.
 * Kept free of `herdr` imports so request handling can be tested with Node.
 */

/**
 * Whether a `tabs.rightGroupRequests` entry asks for a mod layout block
 * (such as Agent Chat) rather than a native terminal tab.
 * @param {any} request
 * @returns {boolean}
 */
export function isModRequest(request) {
  return Boolean(request && typeof request.mod === "string" && request.mod.length > 0);
}

/**
 * Normalizes a mod request into the record kept in `tabs.rightGroupChats`.
 * @param {any} request
 * @param {string} id
 * @returns {{id: string, space: string | undefined, name: string, mod: string, props: Record<string, unknown>}}
 */
export function chatTabRecord(request, id) {
  const props = request?.props && typeof request.props === "object" && !Array.isArray(request.props)
    ? { ...request.props }
    : {};
  return {
    id,
    space: request?.space,
    name: typeof request?.name === "string" && request.name ? request.name : "Agent Chat",
    mod: request?.mod,
    props,
  };
}

/**
 * Adds or replaces a chat tab record by id, without mutating the stored list.
 * @param {any} list
 * @param {{id: string}} record
 * @returns {Array<any>}
 */
export function upsertChatTab(list, record) {
  const records = Array.isArray(list) ? list : [];
  const index = records.findIndex((chat) => chat?.id === record.id);
  if (index < 0) return [...records, record];
  return records.map((chat, i) => (i === index ? record : chat));
}

/**
 * Removes one chat tab record by id, without mutating the stored list.
 * @param {any} list
 * @param {string} id
 * @returns {Array<any>}
 */
export function removeChatTab(list, id) {
  return (Array.isArray(list) ? list : []).filter((chat) => chat?.id !== id);
}

/**
 * Builds the layout stack block for a standalone chat tab. The block id is
 * also the `layoutBlock` prop so Agent Chat can tell when its stack child is shown.
 * @param {string} slotId
 * @param {{mod?: string, props?: Record<string, unknown>}} chat
 * @returns {{id: string, type: "block", content: {mod: string, props: Record<string, unknown>}}}
 */
export function chatTabBlock(slotId, chat) {
  return {
    id: slotId,
    type: "block",
    content: {
      mod: chat?.mod || "agent-chat",
      props: { ...(chat?.props ?? {}), layoutBlock: slotId },
    },
  };
}
