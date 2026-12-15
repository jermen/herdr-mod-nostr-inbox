// What install.py has `herdr-app check` render before it touches a layout: the
// list with every kind of row, its filter popup with something chosen, and a
// message dialog with its reply field open.
// A plain check of the mod only draws the empty block. No nostr-agent runs here.

import { View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { List } from "./list.js";
import { Dialog } from "./dialog.js";
import { Filter } from "./filter.js";
import { store } from "./store.js";
import { normalize } from "./inbox.js";

const id = (char) => char.repeat(64);
const now = Math.floor(Date.now() / 1000);
const MESSAGES = [
  { id: id("a"), ref: `nostr:nevent1${"q".repeat(60)}`, direction: "in", sender_npub: `npub1${"a".repeat(58)}`, sender_alias: "alice",
    recipients: [id("9")], created_at: now - 60, subject: "Restart db02", content: "Please restart db02.\n\n    sudo reboot\n\nThanks",
    public_state: "unread", private_state: null, ticket_id: null },
  { id: id("b"), ref: `nostr:nevent1${"r".repeat(60)}`, direction: "in", sender_npub: `npub1${"b".repeat(58)}`, sender_alias: null,
    recipients: [id("9")], created_at: now - 86400 * 3, subject: null, content: "Review completed",
    public_state: "in_progress", private_state: "in_progress", ticket_id: "WEB-330" },
  { id: id("c"), ref: null, direction: "in", sender_npub: `npub1${"c".repeat(58)}`, sender_alias: "codex",
    recipients: [id("9")], created_at: now - 86400 * 400, subject: null, content: "",
    public_state: "done", private_state: "todo", ticket_id: null },
  { id: id("d"), ref: `nostr:nevent1${"s".repeat(60)}`, direction: "out", sender_npub: `npub1${"m".repeat(58)}`, sender_alias: null,
    recipients: [id("e")], created_at: now - 3600, subject: null, content: "On it",
    public_state: "read", private_state: null, ticket_id: null },
];

export default class Fixture extends View {
  init(_props, cx) {
    Object.assign(store, {
      messages: normalize(MESSAGES),
      relays: [{ ok: true }, { ok: false }],
      notes: ["1 of 2 relays unreachable, list may be incomplete"],
      conn: { on: "example", bin: "nostr-agent", limit: null, timeout: 90000 },
      loaded: true,
      loading: true,
      // Chosen, and still every row matches.
      filter: { read: ["unread", "read"], public: [], private: [] },
    });
    this.list = new List();
    this.list.init(cx);
    this.list.showSent = true;
    this.list.prepare();
    this.filter = new Filter();
    this.filter.init(cx, { filter: true, overlay: "fixture", counts: this.list.view.counts });
    this.dialog = new Dialog();
    this.dialog.init(cx, { message: id("b"), overlay: "fixture" });
    this.dialog.replying = true;
    this.dialog.confirming = true;
    this.dialog.say("A notice");
  }

  render(cx) {
    return v_flex().size_full().child(this.list.render(cx)).child(this.filter.render(cx)).child(this.dialog.render(cx));
  }
}
