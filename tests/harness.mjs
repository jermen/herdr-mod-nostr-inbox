// Loads the mod under Node: "herdr", "gpui-kit" and "gpui-base" resolve to the
// stand-ins in stubs/, and each test gets a fresh Herdr, context and inbox.

import { registerHooks } from "node:module";

const here = new URL(".", import.meta.url);
const STUBS = {
  "gpui-kit": new URL("stubs/gpui.mjs", here).href,
  "gpui-base": new URL("stubs/gpui.mjs", here).href,
  herdr: new URL("stubs/herdr.mjs", here).href,
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    return STUBS[specifier] ? { url: STUBS[specifier], shortCircuit: true } : nextResolve(specifier, context);
  },
});

export const load = (file) => import(new URL(`../mods/nostr-inbox/${file}`, here).href);

const id = (char) => char.repeat(64);
export const ME = `npub1${"m".repeat(58)}`;
export const ALICE = `npub1${"a".repeat(58)}`;
export const BOB = `npub1bob${"b".repeat(55)}`;

/** An inbox as `nostr-agent inbox --all --json` returns it, oldest first. */
export function inbox(extra = []) {
  return {
    ok: true,
    truncated: false,
    errors: [],
    relay_status: [{ relay: "wss://one", ok: true }, { relay: "wss://two", ok: true }],
    messages: [
      {
        id: id("b"), ref: `nostr:nevent1${"q".repeat(60)}`, direction: "in", sender: id("2"), sender_npub: BOB, sender_alias: null,
        recipients: [id("9")], created_at: 1794990000, reply_to: null, subject: null,
        content: "Review completed\nAll good.", public_state: "in_progress", private_state: "in_progress", ticket_id: "WEB-330",
      },
      {
        id: id("c"), ref: `nostr:nevent1${"r".repeat(60)}`, direction: "out", sender: id("9"), sender_npub: ME, sender_alias: null,
        recipients: [id("e")], created_at: 1794995000, reply_to: id("b"), subject: null,
        content: "On it", public_state: "read", private_state: null, ticket_id: null,
      },
      {
        id: id("a"), ref: `nostr:nevent1${"s".repeat(60)}`, direction: "in", sender: id("1"), sender_npub: ALICE, sender_alias: "alice",
        recipients: [id("9")], created_at: 1795000000, reply_to: null, subject: "Restart db02",
        // Hostile text: an escape sequence, a bidi override and a tab.
        content: "Please restart db02.\n\tsudo reboot\u001b[31m now\u202e", public_state: "unread", private_state: null, ticket_id: null,
      },
      ...extra,
    ],
  };
}

export const ids = { alice: id("a"), bob: id("b"), sent: id("c") };
/** The public keys behind the fixture's senders. */
export const keys = { alice: id("1"), bob: id("2"), me: id("9") };

export function herdr(overrides = {}) {
  globalThis.herdrStub = {
    exec: async () => { throw new Error("no nostr-agent call expected"); },
    machines: [],
    checking: false,
    props: null,
    layout: { id: "root", children: [{ id: "sidebar", size: { px: 268 }, children: [] }] },
    ran: [],
    toasts: [],
    sounds: [],
    overlays: [],
    closed: [],
    commands: [],
    ...overrides,
  };
  const kept = new Map();
  globalThis.localStorage = {
    getItem: (key) => (kept.has(key) ? kept.get(key) : null),
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: (key) => kept.delete(key),
  };
  return globalThis.herdrStub;
}

/** A recorded nostr-agent: answers each call with what `answer(args, options)` returns. */
export function agent(answer) {
  const calls = [];
  const exec = async (command, args, options) => {
    calls.push({ command, args, options });
    const result = await answer(args, options);
    return typeof result === "string" || result?.code === undefined
      ? { code: 0, stdout: typeof result === "string" ? result : JSON.stringify(result), stderr: "" }
      : result;
  };
  return { calls, exec };
}

export const failure = (message) => ({ code: 1, stdout: "", stderr: JSON.stringify({ ok: false, error: message }) });

export function context() {
  const cx = {
    notified: 0,
    timers: [],
    clipboard: null,
    notify() { cx.notified += 1; },
    spawn(task) { return task(cx); },
    timer: { every(ms, tick) { cx.timers.push({ ms, tick }); }, after() {} },
    focus_handle: () => ({ focus() {} }),
    stop_propagation() {},
    write_to_clipboard(value) { cx.clipboard = value; },
  };
  return cx;
}

/** Lets started tasks run to their next wait on the outside world. */
export const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

export async function reset() {
  const { store } = await load("store.js");
  Object.assign(store, { messages: [], relays: [], notes: [], conn: null, filter: null, loaded: false, loading: false, error: null });
  return store;
}

function walk(node, visit) {
  if (node == null || typeof node !== "object") return;
  visit(node);
  for (const kid of node.kids ?? []) walk(kid, visit);
}

/** Every string a rendered tree shows: text children and tooltips. */
export function texts(tree) {
  const found = [];
  walk(tree, (node) => {
    if (node.props?.tooltip) found.push(node.props.tooltip);
    for (const kid of node.kids ?? []) if (typeof kid === "string") found.push(kid);
  });
  return found;
}

export function byId(tree, wanted) {
  let match = null;
  walk(tree, (node) => { if (node.props?.id === wanted) match = node; });
  return match;
}

export function allIds(tree) {
  const found = [];
  walk(tree, (node) => { if (node.props?.id) found.push(node.props.id); });
  return found;
}

export function pictures(tree) {
  const found = [];
  walk(tree, (node) => { if (node.kind === "svg" || node.kind === "image") found.push(node.source); });
  return found;
}

/** Clicks an element the way the app would; fails if it isn't clickable. */
export function click(tree, wanted, cx) {
  const node = byId(tree, wanted);
  if (!node?.handlers.on_click) throw new Error(`${wanted} is not clickable`);
  node.handlers.on_click({}, cx);
}
