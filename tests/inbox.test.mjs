process.env.TZ = "UTC";

import assert from "node:assert/strict";
import test from "node:test";
import { inbox, ids, keys } from "./harness.mjs";
import {
  printable, bodyLines, normalize, visible, isUnread, unreadCount, senderLabel, correspondent, headline, chip,
  stateLabel, fullTime, shortTime, relaySummary, notes, ticketValue, agentArgs, parseResult, newUnread, settings,
  referenceOf, hasReferences, people, rowOf, FILTERS, noFilter, cleanFilter, isFiltering, matches, toggled, optionLabel,
  filterSummary, filterCounts,
} from "../mods/nostr-inbox/inbox.js";

const messages = () => normalize(inbox().messages);
const one = (which) => messages().find((m) => m.id === ids[which]);

test("printable removes terminal controls and bidi overrides and keeps one line", () => {
  assert.equal(printable("a\u001b[31mb\n\tc\u202e d\u200b"), "a[31mb c d");
  assert.equal(printable("  spaced   out  "), "spaced out");
  assert.equal(printable(null), "");
  assert.equal(printable("abcdef", 4), "abc…");
  // Cut by character, never through a surrogate pair.
  assert.equal(printable("😀😀😀😀", 3), "😀😀…");
});

test("bodyLines keeps indentation and blank lines, and bounds the length", () => {
  assert.deepEqual(bodyLines("a\r\n\tb\u0007\n\n  c  ").lines, ["a", "    b", "", "  c"]);
  const long = bodyLines("x\n".repeat(30), 10);
  assert.equal(long.lines.length, 10);
  assert.equal(long.more, 21);
});

test("normalize keeps only messages with a hex id and a plain reference", () => {
  const raw = [
    { id: "nope" }, null, "text",
    { id: "A".repeat(64) },
    { id: "d".repeat(64), ref: "nostr:nevent1abc\n; rm -rf ~", direction: "sideways", recipients: "x", created_at: "soon", content: 5 },
  ];
  const kept = normalize(raw);
  assert.equal(kept.length, 1);
  assert.deepEqual(kept[0], {
    id: "d".repeat(64), ref: null, direction: "in", sender: null, sender_npub: "", sender_alias: null, recipients: [], created_at: 0,
    reply_to: null, subject: null, content: "", public_state: null, private_state: null, ticket_id: null,
  });
  assert.equal(normalize("not a list").length, 0);
  assert.equal(messages().length, 3);
  assert.match(one("alice").ref, /^nostr:nevent1s+$/);
});

test("a message without a reference is handed over by its id", () => {
  assert.match(referenceOf(one("alice")), /^nostr:nevent1s+$/);
  assert.equal(referenceOf({ ...one("alice"), ref: null }), ids.alice);
  assert.equal(hasReferences(messages()), true);
  assert.equal(hasReferences([]), true, "an empty inbox says nothing about the CLI");
  assert.equal(hasReferences(messages().map((m) => ({ ...m, ref: null }))), false);
  assert.equal(hasReferences([{ ...one("bob"), ref: null }, one("alice")]), true);
});

test("the list is newest first and hides sent messages unless asked", () => {
  assert.deepEqual(visible(messages(), false).map((m) => m.id), [ids.alice, ids.bob]);
  assert.deepEqual(visible(messages(), true).map((m) => m.id), [ids.alice, ids.sent, ids.bob]);
  assert.equal(unreadCount(messages()), 1);
  assert.equal(isUnread(one("sent")), false);
});

test("labels: alias, shortened npub, recipient, headline", () => {
  assert.equal(senderLabel(one("alice")), "alice");
  assert.equal(senderLabel(one("bob")), "npub1bobbbbb…bbbbbb");
  assert.equal(correspondent(one("sent")), "eeeeeeeeeeee…");
  assert.equal(headline(one("alice")), "Restart db02");
  assert.equal(headline(one("bob")), "Review completed");
  assert.equal(headline({ subject: null, content: "\n \n\u001b]0;x\u0007second" }), "]0;xsecond");
  assert.equal(headline({ subject: null, content: "" }), "");
});

test("a sent message's recipient gets the name their own messages show", () => {
  const known = people(messages());
  assert.deepEqual([...known], [[keys.bob, "npub1bobbbbb…bbbbbb"], [keys.alice, "alice"]]);
  const to = (key) => correspondent({ ...one("sent"), recipients: [key] }, known);
  assert.equal(to(keys.alice), "alice");
  assert.equal(to(keys.bob), "npub1bobbbbb…bbbbbb");
  assert.equal(to("e".repeat(64)), "eeeeeeeeeeee…", "a stranger keeps the key");
  assert.equal(correspondent({ ...one("sent"), recipients: [] }, known), "?");
  assert.equal(correspondent(one("alice"), known), "alice");
  // Your own key is nobody's nickname, and a malformed key names no one.
  assert.equal(known.has(keys.me), false);
  assert.equal(people([{ ...one("alice"), sender: null }]).size, 0);
});

test("chip shows your tracking for received messages and the recipient's for sent ones", () => {
  assert.equal(chip(one("alice")), null);
  assert.deepEqual(chip(one("bob")), { text: "WEB-330", state: "in_progress" });
  assert.deepEqual(chip(one("sent")), { text: "Read", state: "read" });
  assert.deepEqual(chip({ direction: "in", private_state: "todo", public_state: "read", ticket_id: null }), { text: "Todo", state: "todo" });
  assert.deepEqual(chip({ direction: "in", private_state: "read", public_state: "done", ticket_id: null }), { text: "Done", state: "done" });
  assert.equal(chip({ direction: "out", public_state: "unread" }), null);
  assert.equal(stateLabel(null), "—");
  assert.equal(stateLabel("in_progress"), "In progress");
  assert.equal(stateLabel("weird\u001b"), "weird");
});

test("times are local and as short as the day allows", () => {
  const now = Date.UTC(2026, 10, 23, 12, 0) ;
  assert.equal(fullTime(Date.UTC(2026, 10, 23, 9, 5) / 1000), "2026-11-23 09:05");
  assert.equal(shortTime(Date.UTC(2026, 10, 23, 9, 5) / 1000, now), "09:05");
  assert.equal(shortTime(Date.UTC(2026, 10, 21, 9, 5) / 1000, now), "Nov 21");
  assert.equal(shortTime(Date.UTC(2025, 11, 31, 9, 5) / 1000, now), "2025-12-31");
  assert.equal(shortTime(0, now), "");
  assert.equal(fullTime(undefined), "");
});

test("relay summary and notes say what an answer leaves out", () => {
  assert.deepEqual(relaySummary([{ ok: true }, { ok: false }, null]), { ok: 1, total: 3, partial: true });
  assert.deepEqual(relaySummary(undefined), { ok: 0, total: 0, partial: false });
  assert.deepEqual(notes(inbox()), []);
  assert.deepEqual(notes({ relay_status: [{ ok: true }, { ok: false }], errors: [{}], truncated: true }), [
    "1 of 2 relays unreachable, list may be incomplete",
    "1 invalid event(s) ignored",
    "older messages beyond the limit are not shown",
  ]);
});

test("a ticket is one printable word that can't pass for an option", () => {
  assert.equal(ticketValue("  WEB-330 "), "WEB-330");
  for (const bad of ["", "   ", "--clear-ticket", "--", "two words", "x\u001b", "T".repeat(65)]) {
    assert.throws(() => ticketValue(bad), Error, JSON.stringify(bad));
  }
});

test("agentArgs builds the nostr-agent command line", () => {
  const id = ids.alice;
  assert.deepEqual(agentArgs("inbox"), ["inbox", "--all", "--json"]);
  assert.deepEqual(agentArgs("inbox", {}, 500), ["inbox", "--all", "--limit", "500", "--json"]);
  assert.deepEqual(agentArgs("open", { id }), ["message", "open", id, "--json"]);
  assert.deepEqual(agentArgs("state", { id, scope: "public", state: "in_progress" }), ["state", "public", id, "in-progress", "--json"]);
  assert.deepEqual(agentArgs("state", { id, scope: "private", state: "in_progress", ticket: "WEB-1" }, 50),
    ["state", "private", id, "in-progress", "--ticket", "WEB-1", "--limit", "50", "--json"]);
  assert.deepEqual(agentArgs("state", { id, scope: "private", state: "todo", clearTicket: true }), ["state", "private", id, "todo", "--clear-ticket", "--json"]);
  // Reply text is one literal argument after "--", whatever it contains.
  const text = "--json $(id)\n'quoted' -- more";
  assert.deepEqual(agentArgs("reply", { id, text }), ["reply", id, "--json", "--", text]);
});

test("agentArgs refuses what nostr-agent must not be given", () => {
  const id = ids.alice;
  assert.throws(() => agentArgs("open", { id: "--json" }), /invalid message id/);
  assert.throws(() => agentArgs("open", {}), /invalid message id/);
  assert.throws(() => agentArgs("state", { id, scope: "public", state: "todo" }), /unknown public state/);
  assert.throws(() => agentArgs("state", { id, scope: "private", state: "unread" }), /unknown private state/);
  assert.throws(() => agentArgs("state", { id, scope: "shared", state: "read" }), /unknown shared state/);
  assert.throws(() => agentArgs("state", { id, scope: "private", state: "todo", ticket: "--json" }), /can't start with -/);
  assert.throws(() => agentArgs("reply", { id, text: "  \n" }), /empty/);
  assert.throws(() => agentArgs("delete", { id }), /unknown action/);
});

test("parseResult returns JSON or a one-line reason", () => {
  assert.deepEqual(parseResult({ code: 0, stdout: '{"ok":true,"count":2}', stderr: "" }), { ok: true, count: 2 });
  assert.throws(() => parseResult({ code: 0, stdout: "<html>", stderr: "" }), /invalid JSON/);
  assert.throws(() => parseResult({ code: 0, stdout: "[1]", stderr: "" }), /invalid JSON/);
  assert.throws(() => parseResult({ code: 1, stdout: "", stderr: '{"ok":false,"error":"relays unreachable\\nUsage: ..."}' }), /^Error: relays unreachable$/);
  assert.throws(() => parseResult({ code: 1, stdout: "", stderr: "plain\u001b[31m failure\nmore" }), /^Error: plain\[31m failure$/);
  assert.throws(() => parseResult({ code: 3, stdout: "", stderr: "" }), /exited with status 3/);
  assert.throws(() => parseResult({ code: 1, stdout: "", stderr: '{"error":"unknown command \'state\'\\n\\nagent-nostr - ..."}' }), /too old/);
});

test("only unread messages newer than the window's start are announced, once", () => {
  const list = messages();
  const since = 1794999000;
  assert.deepEqual(newUnread(list, new Set(), since).map((m) => m.id), [ids.alice]);
  assert.deepEqual(newUnread(list, new Set([ids.alice]), since), []);
  assert.deepEqual(newUnread(list, new Set(), 1795000001), []);
});

test("settings fill in defaults and keep numbers in range", () => {
  assert.deepEqual(settings(null), {
    machine: undefined, bin: "nostr-agent", limit: null, timeout: 90000, poll: 120000, toast: true, sound: null, showSent: false,
  });
  assert.deepEqual(settings({ machine: "", nostr_agent: "/opt/na", limit: 300, timeout: 5000, poll: 1, toast: false, sound: "done", show_sent: true }), {
    machine: "", bin: "/opt/na", limit: 300, timeout: 600000, poll: 30000, toast: false, sound: "done", showSent: true,
  });
  assert.equal(settings({ machine: "gw" }).machine, "gw");
  assert.equal(settings({ machine: 7, limit: -1, sound: "none" }).machine, undefined);
  assert.equal(settings({ limit: -1 }).limit, null);
  assert.equal(settings({ sound: "none" }).sound, null);
});

test("only the start of a long text is cleaned, and it still ends in an ellipsis", () => {
  const start = "Deploy\u001b[31m finished \u202ewith warnings ";
  const long = start + "x ".repeat(200000);
  assert.equal(printable(long, 40), printable(start + "x ".repeat(100), 40));
  assert.equal(Array.from(printable(long, 40)).length, 40);
  assert.ok(printable(long, 40).endsWith("…"));
  // Mostly spaces at the start: fewer characters than the limit, and more follows.
  assert.equal(printable("a" + " ".repeat(5000) + "b", 40), "a…");
  // Without a limit everything is cleaned, as a tooltip or a dialog title needs it.
  assert.equal(printable(long), ("Deploy[31m finished with warnings " + "x ".repeat(200000)).trim());
  assert.equal(printable("short", 40), "short");
});

test("the headline is the first line that says something, however long the message", () => {
  const [m] = messages();
  assert.equal(headline({ ...m, subject: null, content: "\n \n\t\nThird line\nFourth" }), "Third line");
  assert.equal(headline({ ...m, subject: null, content: "" }), "");
  assert.equal(headline({ ...m, subject: null, content: "\n\n" }), "");
  assert.equal(headline({ ...m, subject: "  Subject\u0007 ", content: "Body" }), "Subject");
  const line = headline({ ...m, subject: null, content: "word ".repeat(100000) });
  assert.equal(Array.from(line).length, 120);
  assert.ok(line.startsWith("word word") && line.endsWith("…"));
});

test("people are worked out once for a list of messages", () => {
  const list = messages();
  assert.equal(people(list), people(list));
  assert.notEqual(people(list), people(messages()));
  assert.equal(people(list).get(keys.alice), "alice");
});

test("a row's texts are what the list drew before: who, when, the first line, the state, the tooltip", () => {
  const list = messages();
  const known = people(list);
  const now = Date.UTC(2026, 10, 19, 12);
  const byId = (id) => list.find((m) => m.id === id);
  const alice = rowOf(byId(ids.alice), known, now);
  assert.deepEqual({ ...alice, message: null }, {
    id: ids.alice, message: null, sent: false, unread: true, who: "alice", time: "Nov 18", headline: "Restart db02", chip: null,
    tip: "From alice\n2026-11-18 11:06 · public Unread · private —",
  });
  assert.equal(alice.message, byId(ids.alice));
  const bob = rowOf(byId(ids.bob), known, now);
  assert.deepEqual([bob.unread, bob.who, bob.headline, bob.chip], [false, "npub1bobbbbb…bbbbbb", "Review completed", { text: "WEB-330", state: "in_progress" }]);
  assert.ok(bob.tip.endsWith("public In progress · private In progress · WEB-330"));
  const sent = rowOf(byId(ids.sent), known, now);
  assert.deepEqual([sent.sent, sent.unread, sent.who, sent.tip.split("\n")[0]], [true, false, "eeeeeeeeeeee…", `To ${"e".repeat(64)}`]);
  assert.equal(rowOf({ ...byId(ids.alice), subject: null, content: "" }, known, now).headline, "(empty)");
  // The list keeps first lines from one read to the next.
  assert.equal(rowOf(byId(ids.alice), known, now, () => "kept").headline, "kept");
});

test("a filter: any chosen value in a group, every group, and nothing chosen means all", () => {
  assert.deepEqual(FILTERS.map((f) => [f.key, f.options]), [
    ["read", ["unread", "read"]],
    ["public", ["unread", "read", "in_progress", "done"]],
    ["private", ["none", "read", "todo", "in_progress", "done"]],
  ]);
  const list = messages();
  const which = (filter) => list.filter((m) => matches(m, cleanFilter(filter))).map((m) => Object.keys(ids).find((k) => ids[k] === m.id));
  assert.deepEqual(which({}), ["bob", "sent", "alice"]);
  assert.deepEqual(which({ read: ["unread"] }), ["alice"]);
  // Read is everything after unread; a sent message has what its recipient reported.
  assert.deepEqual(which({ read: ["read"] }), ["bob", "sent"]);
  assert.deepEqual(which({ read: ["unread", "read"] }), ["bob", "sent", "alice"]);
  assert.deepEqual(which({ public: ["read"] }), ["sent"]);
  assert.deepEqual(which({ public: ["unread", "in_progress"] }), ["bob", "alice"]);
  assert.deepEqual(which({ private: ["none"] }), ["sent", "alice"]);
  assert.deepEqual(which({ private: ["in_progress", "todo"] }), ["bob"]);
  assert.deepEqual(which({ read: ["read"], private: ["none"] }), ["sent"]);
  assert.deepEqual(which({ read: ["unread"], public: ["done"] }), []);
  // A state this version doesn't know matches no value, and shows while its group is open.
  const odd = { ...list[0], public_state: "archived", private_state: "later" };
  assert.deepEqual([matches(odd, noFilter()), matches(odd, cleanFilter({ read: ["read"] })), matches(odd, cleanFilter({ public: ["done"] })),
    matches(odd, cleanFilter({ private: ["none"] }))], [true, true, false, false]);
});

test("a kept filter is reduced to values that exist, in their order", () => {
  assert.deepEqual(cleanFilter(null), noFilter());
  assert.deepEqual(cleanFilter("unread"), noFilter());
  assert.deepEqual(cleanFilter({ read: "unread", public: ["done", "nope", "unread", "done"], private: [null, "todo", "none"], other: ["x"] }),
    { read: [], public: ["unread", "done"], private: ["none", "todo"] });
  assert.deepEqual([isFiltering(noFilter()), isFiltering(cleanFilter({ private: ["todo"] }))], [false, true]);
});

test("a value is switched on and off without changing the filter it came from", () => {
  const none = noFilter();
  const todo = toggled(none, "private", "todo");
  assert.deepEqual([none, todo], [noFilter(), { read: [], public: [], private: ["todo"] }]);
  assert.deepEqual(toggled(toggled(todo, "private", "none"), "read", "unread"), { read: ["unread"], public: [], private: ["none", "todo"] });
  assert.deepEqual(toggled(todo, "private", "todo"), noFilter());
  assert.deepEqual(toggled(todo, "private", "nope"), todo);
});

test("the filter in words, and how many messages each value has", () => {
  assert.equal(filterSummary(noFilter()), "");
  assert.equal(filterSummary(cleanFilter({ read: ["unread"] })), "Unread");
  assert.equal(filterSummary(cleanFilter({ read: ["read"], public: ["in_progress", "done"], private: ["none", "todo"] })),
    "Read · Public: In progress, Done · Private: None, Todo");
  assert.deepEqual(["none", "in_progress", "unread"].map(optionLabel), ["None", "In progress", "Unread"]);
  assert.deepEqual(filterCounts(messages()), {
    read: { unread: 1, read: 2 },
    public: { unread: 1, read: 1, in_progress: 1, done: 0 },
    private: { none: 2, read: 0, todo: 0, in_progress: 1, done: 0 },
  });
  assert.deepEqual(filterCounts([]).read, { unread: 0, read: 0 });
});
