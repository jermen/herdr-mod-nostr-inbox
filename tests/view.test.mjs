process.env.TZ = "UTC";

import assert from "node:assert/strict";
import test from "node:test";
import { load, herdr, agent, failure, context, settle, reset, inbox, ids, keys, texts, byId, allIds, pictures, click, ALICE } from "./harness.mjs";

const { default: Messages } = await load("main.js");
const { List } = await load("list.js");
const { Dialog } = await load("dialog.js");

// Anything a terminal or a bidi-aware renderer would act on.
const HOSTILE = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

async function shownList(overrides = {}, answer = () => inbox()) {
  const store = await reset();
  const nostr = agent(answer);
  const app = herdr({ exec: nostr.exec, ...overrides });
  const cx = context();
  const list = new List();
  list.init(cx);
  await settle();
  return { store, nostr, app, cx, list };
}

async function shownDialog(which, answer, overrides = {}) {
  const { store, list, cx: listCx } = await shownList();
  const nostr = agent(answer);
  const snapshot = store.messages.find((m) => m.id === ids[which]);
  const app = herdr({ exec: nostr.exec, props: { message: snapshot.id, snapshot, conn: store.conn, overlay: "overlay-7" }, ...overrides });
  const cx = context();
  const dialog = new Dialog();
  dialog.init(cx);
  await settle();
  return { store, nostr, app, cx, dialog, list, listCx };
}

const opened = (message) => ({ ok: true, changed: true, updates: [], warnings: [], message });
/** The lit segments of a state control in the dialog ("pub" or "priv"): the message's current state. */
const lit = (tree, prefix) => allIds(tree).filter((id) => id.startsWith(`${prefix}-`) && id !== `${prefix}-states` && byId(tree, id).calls.includes("bg"));

test("the block lists received messages like the Agents block lists agents", async () => {
  const { list, nostr, store } = await shownList();
  assert.deepEqual(nostr.calls.map((c) => [c.command, c.args, c.options]), [["nostr-agent", ["inbox", "--all", "--json"], { on: null, timeout: 90000 }]]);
  assert.deepEqual(store.conn, { on: null, bin: "nostr-agent", limit: null, timeout: 90000 });
  const tree = list.render();
  const shown = texts(tree);
  for (const expected of ["Messages", "1", "alice", "Restart db02", "npub1bobbbbb…bbbbbb", "Review completed", "WEB-330"]) {
    assert.ok(shown.includes(expected), `${expected} in ${JSON.stringify(shown)}`);
  }
  assert.ok(!shown.includes("On it"), "sent messages are hidden until asked for");
  assert.ok(shown.some((s) => s.includes("nostr-agent on this computer · relays 2/2")));
  assert.ok(shown.some((s) => s.includes(`From alice\n`) && s.includes("public Unread · private —")));
  assert.equal(byId(tree, "msg-warning"), null);
  const seen = allIds(tree);
  assert.equal(new Set(seen).size, seen.length, "element ids are unique");
  for (const s of shown) assert.ok(!HOSTILE.test(s), JSON.stringify(s));
  for (const path of pictures(tree)) assert.match(path, /^mods\/nostr-inbox\/(mail|mail-open|read-all|filter|refresh|send)\.svg$/);
});

test("an unread message has a closed envelope, a read one an opened one, a sent one a paper plane", async () => {
  const { list } = await shownList({ props: { show_sent: true } });
  const tree = list.render();
  assert.deepEqual(pictures(byId(tree, `msg-${ids.alice}`)), ["mods/nostr-inbox/mail.svg"]);
  assert.deepEqual(pictures(byId(tree, `msg-${ids.bob}`)), ["mods/nostr-inbox/mail-open.svg"]);
  assert.deepEqual(pictures(byId(tree, `msg-${ids.sent}`)), ["mods/nostr-inbox/send.svg"]);
});

test("the sent toggle shows sent messages and is remembered", async () => {
  const { list, cx } = await shownList();
  click(list.render(), "msg-sent", cx);
  const shown = texts(list.render());
  assert.ok(shown.includes("On it") && shown.includes("eeeeeeeeeeee…") && shown.includes("Read"));
  assert.equal(globalThis.localStorage.getItem("show_sent"), "1");
  const again = new List();
  again.init(context());
  assert.equal(again.showSent, true);
});

test("a sent message names its recipient by nickname when they have written to you", async () => {
  const reply = { ...inbox().messages[1], id: "7".repeat(64), recipients: [keys.alice], content: "Restarting now" };
  const { list, store, cx } = await shownList({ props: { show_sent: true } }, () => inbox([reply]));
  const tree = list.render();
  const shown = texts(tree);
  assert.ok(texts(byId(tree, `msg-${reply.id}`)).includes("alice") && texts(byId(tree, `msg-${ids.sent}`)).includes("eeeeeeeeeeee…"));
  assert.ok(byId(tree, `msg-${reply.id}`).props.tooltip.startsWith("To alice\n"));
  // The dialog of that message says the same, and a reply is confirmed by that name.
  herdr({ checking: true, props: { message: reply.id, snapshot: store.messages.find((m) => m.id === reply.id), conn: store.conn, overlay: "o" } });
  const dialog = new Dialog();
  dialog.init(cx);
  dialog.replying = true;
  dialog.confirming = true;
  const inDialog = texts(dialog.render());
  assert.ok(inDialog.includes("To") && inDialog.includes("alice") && inDialog.includes("Confirm: send to alice"));
});

test("a narrow sidebar gets a rail: an envelope and the unread count", async () => {
  const { list, app } = await shownList();
  app.layout = { id: "root", children: [{ id: "sidebar", size: { px: 44 } }] };
  const tree = list.render();
  assert.deepEqual(texts(tree), ["Messages · 1 unread", "1"]);
  assert.deepEqual(pictures(tree), ["mods/nostr-inbox/mail.svg"]);
  click(tree, "msg-rail", context());
  assert.equal(app.overlays[0].props.message, ids.alice);
});

test("the rail's envelope is opened when nothing is unread", async () => {
  const read = () => ({ ...inbox(), messages: inbox().messages.map((m) => ({ ...m, public_state: m.public_state === "unread" ? "read" : m.public_state })) });
  const { list, app } = await shownList({}, read);
  app.layout = { id: "root", children: [{ id: "sidebar", size: { px: 44 } }] };
  const tree = list.render();
  assert.deepEqual(texts(tree), ["Messages · 0 unread"]);
  assert.deepEqual(pictures(tree), ["mods/nostr-inbox/mail-open.svg"]);
});

test("nostr-agent is found on a connected machine when this computer has none", async () => {
  const { store, nostr, list } = await shownList({ machines: [{ name: null, layout: "ready" }, { name: "gateway", layout: "ready" }] }, (_args, options) => {
    if (options.on !== "gateway") throw new Error("No such file or directory (os error 2)");
    return inbox();
  });
  assert.deepEqual(nostr.calls.map((c) => c.options.on), [null, "gateway"]);
  assert.equal(store.conn.on, "gateway");
  assert.equal(store.error, null);
  assert.ok(texts(list.render()).some((s) => s.includes("nostr-agent on gateway")));
  // The machine that answered is asked again; the others are left alone.
  list.refresh(context());
  await settle();
  assert.deepEqual(nostr.calls.map((c) => c.options.on), [null, "gateway", "gateway"]);
});

// What nostr-agent returned before it had message references.
const older = () => {
  const answer = inbox();
  for (const m of answer.messages) delete m.ref;
  return answer;
};

test("a machine whose nostr-agent returns references wins over an older one that answers first", async () => {
  const { store, nostr, list } = await shownList({ machines: [{ name: "gateway" }] }, (_args, options) => (options.on === null ? older() : inbox()));
  assert.deepEqual(nostr.calls.map((c) => c.options.on), [null, "gateway"]);
  assert.equal(store.conn.on, "gateway");
  assert.ok(store.messages.every((m) => m.ref));
  assert.ok(!texts(list.render()).some((s) => s.includes("no nostr: references")));
  list.refresh(context());
  await settle();
  assert.deepEqual(nostr.calls.map((c) => c.options.on), [null, "gateway", "gateway"], "the older one is not asked again");
});

test("an older nostr-agent is used when nothing newer answers, and the search goes on", async () => {
  let reachable = false;
  const { store, nostr, list, cx } = await shownList({ machines: [{ name: "gateway" }] }, (_args, options) => {
    if (options.on === null) return older();
    if (!reachable) throw new Error("machine unreachable");
    return inbox();
  });
  assert.equal(store.conn.on, null);
  assert.equal(store.error, null);
  assert.equal(store.messages.length, 3);
  assert.ok(texts(list.render()).some((s) => s.includes("This nostr-agent returns no nostr: references; update nostr-agent-comms on this computer.")));
  reachable = true;
  list.refresh(cx);
  await settle();
  assert.deepEqual(nostr.calls.map((c) => c.options.on), [null, "gateway", null, "gateway"]);
  assert.equal(store.conn.on, "gateway");
});

test("a machine named in the block's props is used even if its nostr-agent is an older one", async () => {
  const { store, nostr } = await shownList({ props: { machine: "" }, machines: [{ name: "gateway" }] }, () => older());
  assert.deepEqual(nostr.calls.map((c) => c.options.on), [null]);
  assert.equal(store.conn.on, null);
});

test("a machine named in the block's props is the only one asked", async () => {
  const { nostr } = await shownList({ props: { machine: "gw", nostr_agent: "/opt/nostr-agent", limit: 300, timeout: 20 }, machines: [{ name: "other" }] });
  assert.deepEqual(nostr.calls.map((c) => [c.command, c.args, c.options]), [["/opt/nostr-agent", ["inbox", "--all", "--limit", "300", "--json"], { on: "gw", timeout: 20000 }]]);
});

test("a failure says where and why, and an older list stays with a warning", async () => {
  let fail = true;
  const { store, list, cx } = await shownList({ machines: [{ name: "gw" }] }, (_args, options) => {
    if (options.on === null) throw new Error("not installed");
    return fail ? failure("relays unreachable\nUsage: nostr-agent ...") : inbox();
  });
  assert.equal(store.error, "relays unreachable (nostr-agent on gw)");
  assert.equal(store.loaded, false);
  assert.ok(texts(list.render()).includes("relays unreachable (nostr-agent on gw)"));

  fail = false;
  click(list.render(), "msg-reload", cx);
  await settle();
  assert.equal(store.error, null);
  assert.equal(store.conn.on, "gw");

  fail = true;
  list.refresh(cx);
  await settle();
  assert.equal(store.messages.length, 3, "the last list read is kept");
  assert.equal(byId(list.render(), "msg-warning").props.tooltip, "relays unreachable (nostr-agent on gw)");
});

test("nowhere to run nostr-agent is said plainly", async () => {
  const { store } = await shownList({ machines: [{ name: "gw" }] }, () => { throw new Error("not installed"); });
  assert.equal(store.error, "Can't run nostr-agent on this computer, gw: not installed");
});

test("an incomplete answer is marked", async () => {
  const { list } = await shownList({}, () => ({ ...inbox(), relay_status: [{ ok: true }, { ok: false }] }));
  assert.equal(byId(list.render(), "msg-warning").props.tooltip, "1 of 2 relays unreachable, list may be incomplete");
});

test("a toast announces a message that arrives while the window runs, once", async () => {
  const fresh = (id, created_at, public_state = "unread") => ({
    id: id.repeat(64), ref: null, direction: "in", sender_npub: ALICE, sender_alias: "alice\u001b[2J", recipients: [], created_at,
    subject: null, content: "\u001b]0;pwn\u0007Deploy finished\nsecond line", public_state, private_state: null, ticket_id: null,
  });
  let extra = [];
  const { list, app, cx } = await shownList({ props: { sound: "done" } }, () => inbox(extra));
  list.started = 1795000100;
  assert.equal(app.toasts.length, 0, "messages waiting at start are counted, not announced");

  extra = [fresh("1", 1795000200), fresh("2", 1795000050), fresh("3", 1795000300, "read")];
  list.refresh(cx);
  await settle();
  assert.deepEqual(app.toasts, [{ title: "Nostr: alice[2J", body: "]0;pwnDeploy finished", level: "info", action: { name: "nostr-inbox.open" } }]);
  assert.deepEqual(app.sounds, ["done"]);

  list.refresh(cx);
  await settle();
  assert.equal(app.toasts.length, 1);
});

test("unread messages already waiting at the first read are never announced", async () => {
  await reset();
  const nostr = agent(() => inbox());
  // A check leaves the block idle, so the test decides when it first reads.
  const app = herdr({ checking: true, exec: nostr.exec });
  const cx = context();
  const list = new List();
  list.init(cx);
  list.started = 0;
  list.refresh(cx);
  await settle();
  list.refresh(cx);
  await settle();
  assert.equal(nostr.calls.length, 2);
  assert.deepEqual(app.toasts, []);
});

test("toasts can be turned off", async () => {
  let extra = [];
  const { list, app, cx } = await shownList({ props: { toast: false, sound: "done" } }, () => inbox(extra));
  list.started = 0;
  extra = [{ ...inbox().messages[2], id: "1".repeat(64) }];
  list.refresh(cx);
  await settle();
  assert.deepEqual([app.toasts, app.sounds], [[], []]);
});

test("the timer, the reload command and a toast's click reach the list", async () => {
  const { list, app, cx, nostr } = await shownList({ props: { poll: 60 } });
  assert.deepEqual(cx.timers.map((t) => t.ms), [60000]);
  cx.timers[0].tick(cx);
  await settle();
  assert.equal(nostr.calls.length, 2);
  app.commands.shift()("reload");
  await settle();
  assert.equal(nostr.calls.length, 3);
  app.commands.shift()("open");
  await settle();
  assert.equal(app.overlays.length, 1);
  assert.equal(app.overlays[0].props.message, ids.alice, "the newest unread message");
  assert.equal(list.loading, false);
});

test("a click on a row opens that message as a dialog of the same mod", async () => {
  const { list, app, store, cx } = await shownList();
  click(list.render(), `msg-${ids.bob}`, cx);
  assert.equal(app.overlays.length, 1);
  const { props, ...spec } = app.overlays[0];
  assert.deepEqual(spec, { mod: "nostr-inbox", kind: "dialog", width: 720, height: 0.82 });
  assert.equal(props.message, ids.bob);
  assert.equal(props.snapshot.id, ids.bob);
  assert.equal(props.conn, store.conn);
});

// Two more unread messages beside alice's, and a nostr-agent that keeps what was opened.
const unreadOnes = () => [
  { ...inbox().messages[2], id: "1".repeat(64), created_at: 1795000100, subject: "Second" },
  { ...inbox().messages[0], id: "3".repeat(64), created_at: 1795000200, public_state: "unread", private_state: "todo", ticket_id: null },
];
// In the order nostr-agent lists them, which is the order they are marked in.
const UNREAD = [ids.alice, "1".repeat(64), "3".repeat(64)];

function relays({ fail = null, warn = null, hold = null } = {}) {
  const seen = new Map();
  const now = () => inbox(unreadOnes()).messages.map((m) => ({ ...m, ...seen.get(m.id) }));
  return async (args) => {
    if (args[0] === "inbox") return { ...inbox(), messages: now() };
    assert.deepEqual([args[0], args[1], args.length], ["message", "open", 4]);
    if (hold) await new Promise((resolve) => hold.push(resolve));
    if (args[2] === fail) return failure("relays unreachable\nUsage: nostr-agent ...");
    const before = now().find((m) => m.id === args[2]);
    // As nostr-agent does it: read in both, without overwriting a more advanced state.
    seen.set(args[2], { public_state: "read", private_state: before.private_state ?? "read" });
    return { ...opened(now().find((m) => m.id === args[2])), warnings: args[2] === warn ? ["1 relay did not take the state\u001b[2J"] : [] };
  };
}

const opens = (nostr) => nostr.calls.map((c) => (c.args[0] === "inbox" ? "inbox" : c.args[2]));

test("Mark all as read asks first, then opens every unread message", async () => {
  const { list, app, nostr, store, cx } = await shownList({}, relays());
  assert.equal(byId(list.render(), "msg-read-all").props.tooltip, "Mark all as read…");
  click(list.render(), "msg-read-all", cx);
  await settle();
  // Herdr's own confirm dialog, as Herdr opens it; nothing has been sent yet.
  assert.deepEqual(app.overlays, [{ mod: "confirm", kind: "dialog", width: 380, props: {
    title: "Mark 3 messages as read?",
    detail: "Like opening each one: it is marked read for you, and its sender is told. This can't be undone and takes a few seconds per message.",
    command: { name: "nostr-inbox.read-all-confirmed" },
  } }]);
  assert.deepEqual(opens(nostr), ["inbox"]);

  app.commands.shift()("read-all-confirmed");
  await settle();
  // One call per message, then one read of the relays.
  assert.deepEqual(opens(nostr), ["inbox", ...UNREAD, "inbox"]);
  assert.deepEqual(nostr.calls[1].args, ["message", "open", ids.alice, "--json"]);
  assert.deepEqual(store.messages.filter((m) => m.direction === "in").map((m) => [m.public_state, m.private_state]),
    [["in_progress", "in_progress"], ["read", "read"], ["read", "read"], ["read", "todo"]]);
  const tree = list.render();
  assert.equal(byId(tree, "msg-read-all"), null, "nothing is left to mark");
  for (const id of UNREAD) assert.deepEqual(pictures(byId(tree, `msg-${id}`)), ["mods/nostr-inbox/mail-open.svg"]);
  assert.equal(byId(tree, "msg-reload").props.tooltip, "Reload from the relays");
  assert.deepEqual([list.marking, list.loading, app.toasts], [null, false, []]);
});

test("the read-all command asks the same question, and nothing is asked when nothing is unread", async () => {
  const { list, app, nostr } = await shownList({}, relays());
  app.commands.shift()("read-all");
  await settle();
  assert.equal(app.overlays[0].props.title, "Mark 3 messages as read?");
  app.commands.shift()("read-all-confirmed");
  await settle();
  // Everything is read now: neither command does anything.
  app.commands.shift()("read-all");
  await settle();
  app.commands.shift()("read-all-confirmed");
  await settle();
  assert.equal(app.overlays.length, 1);
  assert.equal(opens(nostr).length, 5, "and nothing more is sent");
  const one = await shownList();
  click(one.list.render(), "msg-read-all", one.cx);
  assert.equal(one.app.overlays[0].props.title, "Mark 1 message as read?");
});

test("while messages are marked the reload button says how far it is, and the relays are not read in between", async () => {
  const hold = [];
  const { list, app, nostr, cx } = await shownList({}, relays({ hold }));
  app.commands.shift()("read-all-confirmed");
  await settle();
  assert.deepEqual(opens(nostr), ["inbox", ids.alice]);
  let tree = list.render();
  assert.equal(byId(tree, "msg-read-all"), null);
  assert.equal(byId(tree, "msg-reload").props.tooltip, "Marking as read… 0 of 3");
  assert.ok(byId(tree, "msg-reload").kids[0].calls.includes("spin"));
  // The timer, the button and a second confirmation all wait.
  cx.timers[0].tick(cx);
  click(tree, "msg-reload", cx);
  app.commands.shift()("read-all-confirmed");
  await settle();
  assert.deepEqual(opens(nostr), ["inbox", ids.alice]);

  hold.shift()();
  await settle();
  tree = list.render();
  assert.equal(byId(tree, "msg-reload").props.tooltip, "Marking as read… 1 of 3");
  assert.deepEqual(pictures(byId(tree, `msg-${ids.alice}`)), ["mods/nostr-inbox/mail-open.svg"], "the rows change as they go");
  assert.deepEqual(pictures(byId(tree, `msg-${UNREAD[1]}`)), ["mods/nostr-inbox/mail.svg"]);
  assert.ok(texts(tree).includes("2"), "and so does the count");
  for (let i = 0; i < 2; i += 1) {
    hold.shift()();
    await settle();
  }
  assert.deepEqual(opens(nostr), ["inbox", ...UNREAD, "inbox"]);
  assert.equal(list.marking, null);
});

test("marking stops at the first failure and says how far it got", async () => {
  const { list, app, nostr, store } = await shownList({}, relays({ fail: UNREAD[1] }));
  app.commands.shift()("read-all-confirmed");
  await settle();
  assert.deepEqual(opens(nostr), ["inbox", UNREAD[0], UNREAD[1], "inbox"], "the third is not tried");
  assert.deepEqual(app.toasts, [{ title: "Nostr: 1 of 3 marked as read", body: "relays unreachable", level: "error" }]);
  assert.deepEqual(store.messages.filter((m) => m.public_state === "unread").map((m) => m.id), [UNREAD[1], UNREAD[2]]);
  assert.ok(byId(list.render(), "msg-read-all"), "what is left can be marked again");
  assert.equal(list.marking, null);
});

test("a warning from nostr-agent is passed on after everything was marked", async () => {
  const { app, nostr } = await shownList({}, relays({ warn: UNREAD[0] }));
  app.commands.shift()("read-all-confirmed");
  await settle();
  assert.deepEqual(opens(nostr), ["inbox", ...UNREAD, "inbox"]);
  assert.deepEqual(app.toasts, [{ title: "Nostr: 3 of 3 marked as read", body: "1 relay did not take the state[2J", level: "warning" }]);
});

// Herdr cuts a redraw off after 50 ms. Cleaning text and sorting are what took the list over it.
function textWork(render) {
  const real = { replace: String.prototype.replace, split: String.prototype.split, sort: Array.prototype.sort, from: Array.from };
  const calls = { replace: 0, split: 0, sort: 0, from: 0 };
  String.prototype.replace = function (...args) { calls.replace += 1; return real.replace.apply(this, args); };
  String.prototype.split = function (...args) { calls.split += 1; return real.split.apply(this, args); };
  Array.prototype.sort = function (...args) { calls.sort += 1; return real.sort.apply(this, args); };
  Array.from = function (...args) { calls.from += 1; return real.from.apply(this, args); };
  try {
    render();
  } finally {
    String.prototype.replace = real.replace;
    String.prototype.split = real.split;
    Array.prototype.sort = real.sort;
    Array.from = real.from;
  }
  return calls;
}

const many = (count) => Array.from({ length: count }, (_, i) => ({
  ...inbox().messages[i % 3], id: (i + 1000).toString(16).padStart(64, "0"), created_at: 1795100000 + i,
  subject: null, content: `Message ${i} ${"long text ".repeat(300)}`,
}));

test("a redraw only draws: no text is cleaned and nothing is sorted in it", async () => {
  const { list, cx, store } = await shownList({ props: { show_sent: true } }, () => inbox(many(400)));
  const nothing = { replace: 0, split: 0, sort: 0, from: 0 };
  assert.deepEqual(textWork(() => list.render()), nothing);
  const tree = list.render();
  assert.equal(allIds(tree).filter((id) => id.startsWith("msg-") && id.length === 68).length, 200, "the newest 200 are listed");
  assert.ok(texts(tree).includes("203 older messages are not listed."));
  assert.ok(texts(tree).includes(`${`Message 399 ${"long text ".repeat(20)}`.slice(0, 119)}…`), "a first line of 120 characters");
  // The same after each thing that changes what is shown.
  click(tree, "msg-sent", cx);
  assert.deepEqual(textWork(() => list.render()), nothing);
  store.filter = { read: ["read"], public: [], private: ["in_progress"] };
  (await load("store.js")).publish();
  await settle();
  assert.deepEqual(textWork(() => list.render()), nothing);
  // Sent ones are hidden again: 269 received, of which bob's 135 are in progress.
  assert.ok(texts(list.render()).includes("135 of 269 · Read · Private: In progress"));
  // A dialog of a sent message names its recipient without going through every message again.
  const sent = store.messages.find((m) => m.direction === "out");
  herdr({ checking: true, props: { message: sent.id, snapshot: sent, conn: store.conn, overlay: "o" } });
  const dialog = new Dialog();
  dialog.init(cx);
  dialog.render();
  assert.ok(textWork(() => dialog.render()).replace < 20, "only this message's own text");
});

test("a message's first line is cleaned once, not at every read of the relays", async () => {
  const { list, cx } = await shownList({}, () => inbox(many(30)));
  const first = list.view.rows.map((r) => r.headline);
  let work;
  const reads = textWork(() => { work = list.refresh(cx); });
  await settle();
  const view = list.view;
  const again = textWork(() => list.prepare());
  assert.equal(list.view, view, "nothing it depends on changed: nothing is prepared");
  assert.deepEqual(list.view.rows.map((r) => r.headline), first);
  assert.equal(list.headlines.size, 22, "one per listed message");
  assert.deepEqual([reads.sort, again], [0, { replace: 0, split: 0, sort: 0, from: 0 }], "and nothing is prepared twice");
  assert.equal(work, undefined);
});

test("a list that starts over messages already read shows them while it reads the relays again", async () => {
  const { store } = await shownList();
  // After a layout switch: a new copy, the same store, and a read that hasn't answered yet.
  herdr({ exec: () => new Promise(() => {}) });
  const again = new List();
  // Tasks that start only after init has returned: nothing tells them of what happened before.
  const cx = context();
  cx.spawn = (task) => { queueMicrotask(() => task(cx)); };
  again.init(cx);
  await settle();
  assert.equal(again.loading, true);
  assert.equal(again.view.rows.length, 2);
  assert.ok(texts(again.render()).includes("Restart db02"));
  assert.equal(store.messages.length, 3);
});

async function shownFilter(list, app) {
  click(list.render(), "msg-filter", context());
  const spec = app.overlays.at(-1);
  // The popup is another copy of the mod with these props; it shares the store.
  const before = globalThis.herdrStub.props;
  globalThis.herdrStub.props = { ...spec.props, overlay: "popup-1" };
  const view = new Messages();
  const cx = context();
  view.init(null, cx);
  globalThis.herdrStub.props = before;
  return { spec, view, cx };
}

test("the funnel opens the filter as a popup of the same mod, with a count for every value", async () => {
  const { list, app } = await shownList();
  assert.equal(byId(list.render(), "msg-filter").props.tooltip, "Filter messages");
  assert.equal(byId(list.render(), "msg-filter-clear"), null);
  const { spec, view } = await shownFilter(list, app);
  assert.deepEqual(spec, { mod: "nostr-inbox", kind: "popup", width: 220, height: 404, props: { filter: true, counts: {
    read: { unread: 1, read: 1 },
    public: { unread: 1, read: 0, in_progress: 1, done: 0 },
    private: { none: 1, read: 0, todo: 0, in_progress: 1, done: 0 },
  } } });
  const tree = view.render();
  const shown = texts(tree);
  for (const expected of ["Filter messages", "Show", "Unread", "Read", "Public state", "In progress", "Done", "Private state", "None", "Todo", "1", "0"]) {
    assert.ok(shown.includes(expected), `${expected} in ${JSON.stringify(shown)}`);
  }
  assert.deepEqual(allIds(tree).filter((id) => id.startsWith("filter-") && id !== "filter-options"), [
    "filter-read-unread", "filter-read-read", "filter-public-unread", "filter-public-read", "filter-public-in_progress", "filter-public-done",
    "filter-private-none", "filter-private-read", "filter-private-todo", "filter-private-in_progress", "filter-private-done"]);
  assert.deepEqual(pictures(tree), [], "nothing is chosen yet");
  assert.equal(byId(tree, "filter-clear"), null);
});

test("the popup gives itself its height: Herdr makes a popup only as tall as its content", async () => {
  const { list, app } = await shownList();
  const { spec, view } = await shownFilter(list, app);
  const root = byId(view.render(), "filter");
  // Not the size of what holds it: in a popup that is nothing, and only the title was left to see.
  assert.ok(!root.calls.includes("size_full") && !root.calls.includes("h_full"));
  const [title, options] = root.kids;
  const lines = [title, ...options.kids];
  assert.equal(lines.length, 15, "the title, three group names and eleven values");
  for (const line of lines) assert.deepEqual([line.args.h, line.calls.includes("flex_none")], [[26], true]);
  assert.deepEqual(root.args.h, [10 + 26 * lines.length]);
  assert.ok(options.calls.includes("flex_1") && options.calls.includes("overflow_y_scrollbar"));
  // What Herdr is asked for is the most the popup may be, with room for its border.
  assert.equal(spec.height, root.args.h[0] + 4);
});

test("a value chosen in the popup narrows the list at once, and Clear brings everything back", async () => {
  const { list, app, store, cx } = await shownList({ props: { show_sent: true } });
  const popup = await shownFilter(list, app);
  const rows = () => allIds(list.render()).filter((id) => id.startsWith("msg-") && id.length === 68).map((id) => id.slice(4));
  assert.deepEqual(rows(), [ids.alice, ids.sent, ids.bob]);

  click(popup.view.render(), "filter-read-read", popup.cx);
  await settle();
  assert.deepEqual(store.filter, { read: ["read"], public: [], private: [] });
  assert.deepEqual(rows(), [ids.sent, ids.bob]);
  assert.deepEqual(pictures(byId(popup.view.render(), "filter-read-read")), ["mods/nostr-inbox/check.svg"]);
  let tree = list.render();
  assert.equal(byId(tree, "msg-filter").props.tooltip, "Filter: Read");
  assert.ok(texts(tree).includes("2 of 3 · Read"));
  assert.ok(texts(tree).includes("1"), "the unread count is of all messages");

  click(popup.view.render(), "filter-private-in_progress", popup.cx);
  click(popup.view.render(), "filter-private-todo", popup.cx);
  await settle();
  assert.deepEqual(rows(), [ids.bob]);
  assert.ok(texts(list.render()).includes("1 of 3 · Read · Private: Todo, In progress"));
  click(popup.view.render(), "filter-read-read", popup.cx);
  click(popup.view.render(), "filter-read-unread", popup.cx);
  await settle();
  assert.deepEqual(rows(), []);
  assert.ok(texts(list.render()).includes("No messages match the filter."));
  assert.equal(globalThis.localStorage.getItem("filter"), JSON.stringify({ read: ["unread"], public: [], private: ["todo", "in_progress"] }));

  // Either Clear: the popup's, or the one under the list's title.
  click(popup.view.render(), "filter-clear", popup.cx);
  await settle();
  assert.deepEqual(rows(), [ids.alice, ids.sent, ids.bob]);
  assert.equal(byId(popup.view.render(), "filter-clear"), null);
  click(popup.view.render(), "filter-public-done", popup.cx);
  await settle();
  click(list.render(), "msg-filter-clear", cx);
  tree = list.render();
  assert.deepEqual(rows(), [ids.alice, ids.sent, ids.bob]);
  assert.equal(byId(tree, "msg-filter-clear"), null);
  assert.equal(globalThis.localStorage.getItem("filter"), JSON.stringify({ read: [], public: [], private: [] }));
});

test("the filter is kept for the next start, and what was kept is checked", async () => {
  await reset();
  const nostr = agent(() => inbox());
  herdr({ exec: nostr.exec });
  globalThis.localStorage.setItem("filter", JSON.stringify({ read: ["unread", "bogus"], private: "todo" }));
  const list = new List();
  list.init(context());
  await settle();
  assert.deepEqual((await load("store.js")).store.filter, { read: ["unread"], public: [], private: [] });
  assert.deepEqual(list.view.rows.map((r) => r.id), [ids.alice]);
  await reset();
  herdr({ exec: nostr.exec });
  globalThis.localStorage.setItem("filter", "{not json");
  const other = new List();
  other.init(context());
  await settle();
  assert.equal(other.view.rows.length, 2);
});

test("a filter hides rows only: the newest unread message still opens and all unread are marked", async () => {
  const { list, app, nostr, store } = await shownList({}, relays());
  store.filter = { read: [], public: ["done"], private: [] };
  (await load("store.js")).publish();
  await settle();
  assert.equal(list.view.rows.length, 0);
  app.commands.shift()("open");
  await settle();
  assert.equal(app.overlays[0].props.message, UNREAD[2], "the newest unread one");
  app.commands.shift()("read-all");
  await settle();
  assert.equal(app.overlays[1].props.title, "Mark 3 messages as read?");
  app.commands.shift()("read-all-confirmed");
  await settle();
  assert.deepEqual(opens(nostr), ["inbox", ...UNREAD, "inbox"]);
});

test("a check renders the block without running anything", async () => {
  await reset();
  const app = herdr({ checking: true });
  const cx = context();
  const view = new Messages();
  view.init(null, cx);
  await settle();
  assert.ok(texts(view.render(cx)).includes("Messages"));
  assert.deepEqual([cx.timers.length, app.commands.length], [0, 0]);
});

test("the mod's props decide between the block and the dialog", async () => {
  const { store } = await shownList();
  herdr({ checking: true, props: { message: ids.bob, snapshot: store.messages[0], conn: store.conn, overlay: "o" } });
  const view = new Messages();
  view.init(null, context());
  assert.ok(byId(view.render(), "message"));
  assert.ok(byId(view.render(), "msg-body"));
});

test("opening an unread message marks it read, here and in the list", async () => {
  const read = { ...inbox().messages[2], public_state: "read", private_state: "read" };
  const { nostr, store, dialog, list } = await shownDialog("alice", () => opened(read));
  assert.deepEqual(nostr.calls.map((c) => [c.command, c.args]), [["nostr-agent", ["message", "open", ids.alice, "--json"]]]);
  assert.equal(store.messages.find((m) => m.id === ids.alice).public_state, "read");
  const shown = texts(dialog.render());
  for (const expected of ["From", "alice", ALICE, "Restart db02", "Please restart db02.", "    sudo reboot[31m now", "Marked as read"]) {
    assert.ok(shown.includes(expected), `${expected} in ${JSON.stringify(shown)}`);
  }
  assert.deepEqual([lit(dialog.render(), "pub"), lit(dialog.render(), "priv")], [["pub-read"], ["priv-read"]]);
  for (const s of shown) assert.ok(!HOSTILE.test(s), JSON.stringify(s));
  assert.ok(!texts(list.render()).includes("1"), "the unread count is gone from the list");
  const seen = allIds(dialog.render());
  assert.equal(new Set(seen).size, seen.length, "element ids are unique");
});

test("a message that was read already is opened without a call", async () => {
  const { nostr, dialog } = await shownDialog("bob", () => { throw new Error("unexpected"); });
  assert.equal(nostr.calls.length, 0);
  const shown = texts(dialog.render());
  assert.ok(shown.includes("Review completed") && shown.includes("All good."));
  assert.ok(texts(byId(dialog.render(), "msg-ticket")).includes("WEB-330"));
  assert.deepEqual([lit(dialog.render(), "pub"), lit(dialog.render(), "priv")], [["pub-in_progress"], ["priv-in_progress"]]);
});

test("public state moves forward only; private state moves freely", async () => {
  // The fake applies the requested state to bob's message, as nostr-agent would.
  const current = { ...inbox().messages[0] };
  const { nostr, dialog, cx, store } = await shownDialog("bob", (args) => {
    current[`${args[1]}_state`] = args[3].replace(/-/g, "_");
    return { ok: true, changed: true, scope: args[1], state: current[`${args[1]}_state`], warnings: [], message: { ...current } };
  });
  let tree = dialog.render();
  assert.throws(() => click(tree, "pub-read", cx), /not clickable/);
  assert.throws(() => click(tree, "pub-in_progress", cx), /not clickable/);
  click(tree, "pub-done", cx);
  assert.ok(texts(dialog.render()).includes("Setting public state…"));
  assert.throws(() => click(dialog.render(), "priv-todo", cx), /not clickable/, "one change at a time");
  assert.ok(byId(dialog.render(), "msg-close").handlers.on_click, "Close works while a change runs");
  await settle();
  assert.deepEqual(nostr.calls[0].args, ["state", "public", ids.bob, "done", "--json"]);
  assert.equal(store.messages.find((m) => m.id === ids.bob).public_state, "done");
  assert.ok(texts(dialog.render()).includes("Public state: Done"));

  tree = dialog.render();
  assert.throws(() => click(tree, "pub-done", cx), /not clickable/, "done is the last public state");
  assert.throws(() => click(tree, "priv-in_progress", cx), /not clickable/, "the current private state");
  click(tree, "priv-todo", cx);
  await settle();
  assert.deepEqual(nostr.calls[1].args, ["state", "private", ids.bob, "todo", "--json"]);
  assert.equal(store.messages.find((m) => m.id === ids.bob).private_state, "todo");
  // Private state can go back as well.
  click(dialog.render(), "priv-read", cx);
  await settle();
  assert.deepEqual(nostr.calls[2].args, ["state", "private", ids.bob, "read", "--json"]);
});

test("a sent message's public state belongs to its recipient", async () => {
  const { dialog } = await shownDialog("sent", () => { throw new Error("unexpected"); });
  const tree = dialog.render();
  assert.equal(byId(tree, "pub-read"), null);
  const shown = texts(tree);
  assert.ok(shown.includes("To") && shown.includes("eeeeeeeeeeee…") && shown.includes("Set by the recipient of a message you sent."));
});

test("a ticket sets private in progress; clearing keeps the state", async () => {
  const answer = (args) => ({ ok: true, changed: true, scope: "private", state: "in_progress", warnings: [],
    message: { ...inbox().messages[0], ticket_id: args.includes("--clear-ticket") ? null : "OPS-7" } });
  const { nostr, dialog, cx } = await shownDialog("bob", answer);

  dialog.ticket.set_value("--json");
  click(dialog.render(), "ticket-set", cx);
  await settle();
  assert.equal(nostr.calls.length, 0);
  assert.ok(texts(dialog.render()).includes("A ticket can't start with -"));

  dialog.ticket.set_value(" OPS-7 ");
  dialog.ticket.listeners.submit({}, cx);
  await settle();
  assert.deepEqual(nostr.calls[0].args, ["state", "private", ids.bob, "in-progress", "--ticket", "OPS-7", "--json"]);
  assert.equal(dialog.ticket.value(), "");
  assert.ok(texts(byId(dialog.render(), "msg-ticket")).includes("OPS-7"));

  click(dialog.render(), "ticket-clear", cx);
  await settle();
  assert.deepEqual(nostr.calls[1].args, ["state", "private", ids.bob, "in-progress", "--clear-ticket", "--json"]);
  assert.equal(byId(dialog.render(), "ticket-clear"), null);
});

test("a reply is confirmed before it is sent, then the list reloads", async () => {
  const { nostr, dialog, cx, app } = await shownDialog("bob", () => ({ ok: true, message_id: "f".repeat(64), recipient_relays: [{ url: "wss://one", ok: true }, { url: "wss://two", ok: false }] }));
  assert.equal(byId(dialog.render(), "reply-send"), null);
  click(dialog.render(), "reply", cx);

  click(dialog.render(), "reply-send", cx);
  await settle();
  assert.ok(texts(dialog.render()).includes("The reply is empty"));

  const text = "Done.\n--json $(reboot) 'x'";
  dialog.reply.set_value(text);
  click(dialog.render(), "reply-send", cx);
  await settle();
  assert.equal(nostr.calls.length, 0, "the first click only asks");
  assert.ok(texts(dialog.render()).includes("Confirm: send to npub1bobbbbb…bbbbbb"));

  // Editing the text takes the confirmation back.
  dialog.reply.listeners.change({}, cx);
  assert.ok(texts(dialog.render()).includes("Send reply"));
  click(dialog.render(), "reply-send", cx);
  click(dialog.render(), "reply-send", cx);
  await settle();
  assert.deepEqual(nostr.calls.map((c) => c.args), [["reply", ids.bob, "--json", "--", text]]);
  assert.ok(texts(dialog.render()).includes("Reply sent; accepted by 1 of 2 relays"));
  assert.deepEqual(app.ran, [["nostr-inbox.reload", undefined]]);
  assert.equal(byId(dialog.render(), "reply-send"), null);
  assert.equal(dialog.reply.value(), "");
});

test("a failed change says why and leaves the message as it was", async () => {
  const { dialog, cx, store } = await shownDialog("bob", () => failure("public state is forward-only"));
  click(dialog.render(), "priv-done", cx);
  await settle();
  assert.ok(texts(dialog.render()).includes("public state is forward-only"));
  assert.equal(store.messages.find((m) => m.id === ids.bob).private_state, "in_progress");
  click(dialog.render(), "priv-done", cx);
});

test("the reference is pasted into the focused terminal, or copied", async () => {
  const { dialog, cx, app } = await shownDialog("bob", () => { throw new Error("unexpected"); });
  const ref = `nostr:nevent1${"q".repeat(60)}`;
  click(dialog.render(), "ref-copy", cx);
  assert.equal(cx.clipboard, ref);
  assert.ok(texts(dialog.render()).includes("Reference copied"));
  click(dialog.render(), "text-copy", cx);
  assert.equal(cx.clipboard, "Review completed\nAll good.");

  click(dialog.render(), "ref-insert", cx);
  assert.equal(cx.clipboard, `${ref} `);
  assert.deepEqual(app.closed, ["overlay-7"]);
  assert.deepEqual(app.ran, [["terminal.paste", undefined]]);
});

test("without a reference the same two buttons hand over the message id", async () => {
  const { store } = await shownList({}, () => older());
  const snapshot = store.messages.find((m) => m.id === ids.bob);
  assert.equal(snapshot.ref, null);
  const app = herdr({ props: { message: snapshot.id, snapshot, conn: store.conn, overlay: "overlay-9" } });
  const cx = context();
  const dialog = new Dialog();
  dialog.init(cx);
  await settle();
  const tree = dialog.render();
  const shown = texts(tree);
  assert.ok(shown.includes("Insert message id") && shown.includes("Copy message id"));
  assert.ok(!shown.includes("Insert reference") && !shown.includes("Copy reference"));
  assert.match(byId(tree, "ref-insert").props.tooltip, /nostr-agent on this computer returns no nostr:nevent1… references \(update nostr-agent-comms there\)/);
  click(tree, "ref-copy", cx);
  assert.equal(cx.clipboard, ids.bob);
  assert.ok(texts(dialog.render()).includes("Message id copied"));
  click(dialog.render(), "ref-insert", cx);
  assert.equal(cx.clipboard, `${ids.bob} `);
  assert.deepEqual([app.closed, app.ran], [["overlay-9"], [["terminal.paste", undefined]]]);
});

test("escape and Close close the dialog", async () => {
  const { dialog, cx, app } = await shownDialog("bob", () => { throw new Error("unexpected"); });
  const tree = dialog.render();
  tree.handlers.on_key_down({ key: "a" }, cx);
  assert.deepEqual(app.closed, []);
  tree.handlers.on_key_down({ key: "escape" }, cx);
  click(tree, "msg-close", cx);
  assert.deepEqual(app.closed, ["overlay-7", "overlay-7"]);
});

test("a message that left the inbox is said to be gone", async () => {
  await reset();
  herdr({ checking: true, props: { message: "0".repeat(64), overlay: "o" } });
  const dialog = new Dialog();
  dialog.init(context());
  assert.ok(texts(dialog.render()).includes("Message not found"));
});

test("the installer's fixture draws populated rows and a dialog", async () => {
  const { mkdtemp, cp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { pathToFileURL, fileURLToPath } = await import("node:url");
  // As install.py does it: the mod's files with tests/fixture/main.js as main.js.
  const folder = await mkdtemp(join(tmpdir(), "nostr-inbox-fixture-"));
  try {
    await cp(fileURLToPath(new URL("../mods/nostr-inbox/", import.meta.url)), folder, { recursive: true });
    await cp(fileURLToPath(new URL("fixture/main.js", import.meta.url)), join(folder, "main.js"));
    await writeFile(join(folder, "package.json"), '{"type":"module"}');
    const { default: Fixture } = await import(pathToFileURL(join(folder, "main.js")).href);
    const app = herdr({ checking: true });
    const cx = context();
    const view = new Fixture();
    view.init(null, cx);
    await settle();
    const shown = texts(view.render(cx));
    for (const expected of ["Messages", "Mark all as read…", "alice", "Restart db02", "WEB-330", "Todo", "(empty)", "eeeeeeeeeeee…", "Read",
      "Review completed", "Ticket", "Confirm: send to npub1bbbbbbb…bbbbbb", "A notice", "1 of 2 relays unreachable, list may be incomplete",
      "Filter: Unread, Read", "4 of 4 · Unread, Read", "Filter messages", "Show", "Public state", "Private state", "None", "Clear"]) {
      assert.ok(shown.includes(expected), `${expected} in ${JSON.stringify(shown)}`);
    }
    assert.deepEqual([cx.timers.length, app.commands.length, app.toasts.length], [0, 0, 0], "a check starts nothing");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
