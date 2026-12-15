// The Messages block in the sidebar: who wrote, when, the first line, and what
// you've done with it. It reads the inbox, posts a toast for a new unread
// message, opens a message as a dialog and marks all of them read when asked.
// Styled after the Agents block above it.
//
// Herdr cuts a redraw off after 50 ms and redraws whenever anything in the
// window changes, so render() only draws: what it shows is worked out in
// prepare(), when the messages, the filter or the sent switch changed.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { machines, checking, props, theme, layout, notify, playSound, openOverlay, nextCommand } from "herdr";
import { settings, normalize, notes, visible, unreadCount, isUnread, newUnread, hasReferences, relaySummary, people, senderLabel, headline, printable, rowOf, noFilter, cleanFilter, isFiltering, matches, filterSummary, filterCounts, STATE_TONE } from "./inbox.js";
import { store, changed, publish, replaceMessage } from "./store.js";
import { callAgent } from "./agent.js";
import { POPUP } from "./filter.js";

const MAX_ROWS = 200;
// What is drawn before the first prepare().
const NOTHING = { rows: [], more: 0, matching: 0, pool: 0, unread: 0, references: true, filtering: false, summary: "", counts: {} };

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Like the Spaces and Agents blocks: below 160px the sidebar is a rail.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

const place = (on) => on ?? "this computer";

export class List {
  init(cx) {
    this.cfg = settings(props());
    this.showSent = this.cfg.showSent;
    try {
      const saved = localStorage.getItem("show_sent");
      if (saved != null) this.showSent = saved === "1";
    } catch { /* the setting's default stays */ }
    // Toasts are for messages that arrive while this window runs.
    this.started = Math.floor(Date.now() / 1000);
    this.announced = new Set();
    this.seeded = false;
    // { done, total } while all unread messages are being marked read.
    this.marking = null;
    // The filter belongs to the window: the popup that sets it is another copy
    // of the mod. This copy keeps it for the next start.
    if (!store.filter) {
      let kept = null;
      try {
        kept = JSON.parse(localStorage.getItem("filter") ?? "null");
      } catch { /* no filter */ }
      store.filter = cleanFilter(kept);
    }
    this.keptFilter = JSON.stringify(store.filter);
    // A row's texts by message, and a message's first line by id: its text never changes.
    this.rows = new WeakMap();
    this.headlines = new Map();
    this.sorted = [];
    this.view = NOTHING;
    if (checking()) {
      this.prepare();
      return;
    }
    // A copy that starts over messages already read (after a layout switch) prepares them as a task.
    cx.spawn(async (cx) => {
      this.prepare();
      cx.notify();
      for (;;) {
        await changed();
        this.keepFilter();
        this.prepare();
        cx.notify();
      }
    });
    // keys.json: "nostr-inbox.reload", "nostr-inbox.open", "nostr-inbox.read-all". A toast's
    // click sends "open"; Herdr's confirm dialog sends "read-all-confirmed".
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "reload") this.refresh(cx);
        else if (command === "open") this.openNewest();
        else if (command === "read-all") this.askReadAll();
        else if (command === "read-all-confirmed") this.markAllRead(cx);
      }
    });
    cx.timer.every(this.cfg.poll, (cx) => this.refresh(cx));
    this.refresh(cx);
  }

  refresh(cx) {
    // The guard is this copy's own: the store outlives a copy that was closed
    // in the middle of a read, and its flag is only what the reload button shows.
    // While messages are being marked read, a read would show some of them unread again.
    if (this.loading || this.marking) return;
    this.loading = true;
    store.loading = true;
    publish();
    cx.spawn(async (cx) => {
      try {
        await this.load();
      } finally {
        this.loading = false;
        store.loading = false;
        publish();
        this.prepare();
        cx.notify();
      }
    });
  }

  // The machine in the block's props, else the one this copy settled on, else
  // this computer and then each connected machine until nostr-agent answers.
  candidates() {
    if (this.cfg.machine !== undefined) return [this.cfg.machine || null];
    if (store.conn && this.settled) return [store.conn.on];
    return [null, ...machines().map((m) => m.name).filter(Boolean)];
  }

  async load() {
    const { bin, limit, timeout } = this.cfg;
    const tried = this.candidates();
    let failed = null;
    let unstarted = null;
    // An older nostr-agent answers without nostr: references. The window's own
    // computer may have one while the agents' machine has a current one, so the
    // search goes on, and the older one is used only if nothing better answers.
    let older = null;
    for (const on of tried) {
      const conn = { on, bin, limit, timeout };
      try {
        const result = await callAgent(conn, "inbox");
        if (hasReferences(normalize(result.messages))) {
          this.settled = true;
          this.accept(conn, result);
          return;
        }
        older ??= { conn, result };
      } catch (error) {
        if (error.unstarted) unstarted ??= error.message;
        else failed ??= { on, text: error.message };
      }
    }
    if (older) {
      this.accept(older.conn, older.result);
      return;
    }
    // A machine where nostr-agent ran says more than one where it didn't start.
    store.error = failed
      ? `${failed.text} (nostr-agent on ${place(failed.on)})`
      : `Can't run ${bin} on ${tried.map(place).join(", ")}: ${unstarted}`;
  }

  accept(conn, result) {
    store.conn = conn;
    store.messages = normalize(result.messages);
    store.relays = Array.isArray(result.relay_status) ? result.relay_status : [];
    store.notes = notes(result);
    store.loaded = true;
    store.error = null;
    if (!this.seeded) {
      // Messages already waiting at start are counted, not announced.
      for (const m of store.messages) this.announced.add(m.id);
      this.seeded = true;
      return;
    }
    const fresh = newUnread(store.messages, this.announced, this.started);
    for (const m of fresh) {
      this.announced.add(m.id);
      if (this.cfg.toast) {
        notify({ title: `Nostr: ${senderLabel(m)}`, body: printable(headline(m), 120), level: "info", action: { name: "nostr-inbox.open" } });
      }
    }
    if (fresh.length && this.cfg.toast && this.cfg.sound) playSound(this.cfg.sound);
  }

  // Everything a redraw shows. Nothing is done when nothing it depends on changed.
  prepare() {
    const { messages, filter } = store;
    const was = this.prepared;
    if (was && was.messages === messages && was.filter === filter && was.showSent === this.showSent) return;
    if (!was || was.messages !== messages) this.sorted = visible(messages, true);
    const pool = this.showSent ? this.sorted : this.sorted.filter((m) => m.direction === "in");
    const filtering = isFiltering(filter);
    const matching = filtering ? pool.filter((m) => matches(m, filter)) : pool;
    const known = people(messages);
    const now = Date.now();
    const rows = matching.slice(0, MAX_ROWS).map((m) => {
      let row = this.rows.get(m);
      if (!row) {
        row = rowOf(m, known, now, (m) => this.headlineOf(m));
        this.rows.set(m, row);
      }
      return row;
    });
    this.view = {
      rows,
      more: matching.length - rows.length,
      matching: matching.length,
      pool: pool.length,
      unread: unreadCount(messages),
      references: hasReferences(messages),
      filtering,
      summary: filterSummary(filter),
      counts: filterCounts(pool),
    };
    this.prepared = { messages, filter, showSent: this.showSent };
  }

  headlineOf(m) {
    let line = this.headlines.get(m.id);
    if (line === undefined) {
      if (this.headlines.size >= 8 * MAX_ROWS) this.headlines.clear();
      line = headline(m);
      this.headlines.set(m.id, line);
    }
    return line;
  }

  keepFilter() {
    const json = JSON.stringify(store.filter);
    if (json === this.keptFilter) return;
    this.keptFilter = json;
    try {
      localStorage.setItem("filter", json);
    } catch { /* it still applies until the window closes */ }
  }

  // The popup is another copy of this mod; it changes store.filter, which wakes this one.
  // It sets its own height; the one given here is the most Herdr lets it have.
  openFilter() {
    openOverlay({ mod: "nostr-inbox", kind: "popup", width: POPUP.width, height: POPUP.height + 4, props: { filter: true, counts: this.view.counts } });
  }

  clearFilter(cx) {
    store.filter = noFilter();
    publish();
    this.keepFilter();
    this.prepare();
    cx.notify();
  }

  open(m) {
    // The dialog is another copy of this mod. It reads the shared store; the
    // snapshot and connection are what it falls back on.
    openOverlay({ mod: "nostr-inbox", kind: "dialog", width: 720, height: 0.82, props: { message: m.id, snapshot: m, conn: store.conn } });
  }

  // Whatever the filter: the newest unread message, else the newest.
  openNewest() {
    const received = this.sorted.filter((m) => m.direction === "in");
    const m = received.find(isUnread) ?? received[0];
    if (m) this.open(m);
  }

  // Read is also what each sender is told, and it can't be taken back: Herdr's
  // own confirm dialog asks first and sends "read-all-confirmed".
  askReadAll() {
    const count = unreadCount(store.messages);
    if (!count || this.marking) return;
    openOverlay({ mod: "confirm", kind: "dialog", width: 380, props: {
      title: count === 1 ? "Mark 1 message as read?" : `Mark ${count} messages as read?`,
      detail: "Like opening each one: it is marked read for you, and its sender is told. " +
        "This can't be undone and takes a few seconds per message.",
      command: { name: "nostr-inbox.read-all-confirmed" },
    } });
  }

  // What opening does, for every unread message. nostr-agent takes one message
  // per call and reads the relays again for each, so they go one after another;
  // the rows change as they do. The first failure stops it.
  markAllRead(cx) {
    const unread = store.messages.filter(isUnread);
    const conn = store.conn;
    if (this.marking || !unread.length || !conn) return;
    const progress = { done: 0, total: unread.length };
    this.marking = progress;
    cx.notify();
    cx.spawn(async (cx) => {
      let trouble = null;
      let failed = false;
      try {
        for (const m of unread) {
          const result = await callAgent(conn, "open", { id: m.id });
          replaceMessage(normalize([result.message])[0]);
          trouble ??= result.warnings?.[0] ?? null;
          progress.done += 1;
          cx.notify();
        }
      } catch (error) {
        trouble = error.message;
        failed = true;
      }
      this.marking = null;
      if (trouble) {
        notify({ title: `Nostr: ${progress.done} of ${progress.total} marked as read`, body: printable(trouble, 200), level: failed ? "error" : "warning" });
      }
      // The reads that waited meanwhile; it also settles the rows on what the relays say.
      this.refresh(cx);
    });
  }

  toggleSent(cx) {
    this.showSent = !this.showSent;
    try {
      localStorage.setItem("show_sent", this.showSent ? "1" : "0");
    } catch { /* it still applies until the window closes */ }
    this.prepare();
    cx.notify();
  }

  // Where the list comes from and how complete it is, for the title's tooltip.
  about() {
    const relays = relaySummary(store.relays);
    const parts = [];
    if (store.conn) parts.push(`nostr-agent on ${place(store.conn.on)}`);
    if (relays.total) parts.push(`relays ${relays.ok}/${relays.total}`);
    const lines = [parts.join(" · ") || "Nostr messages via nostr-agent", ...store.notes];
    if (!this.view.references) {
      lines.push(`This nostr-agent returns no nostr: references; update nostr-agent-comms on ${place(store.conn?.on)}.`);
    }
    return lines.join("\n");
  }

  row(r, t) {
    const tone = t[STATE_TONE[r.chip?.state]] ?? t.muted;
    // A closed envelope for an unread message, an opened one for a read one, a paper plane for one you sent.
    const icon = r.sent ? "send" : r.unread ? "mail" : "mail-open";
    return v_flex()
      .id(`msg-${r.id}`)
      .h(46)
      .flex_none()
      .px(8)
      .gap(1)
      .justify_center()
      .rounded(8)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.open(r.message))
      .tooltip(r.tip)
      // A 16px icon column and a gap of 9, as in the Agents rows above: the names line up.
      .child(h_flex().gap(9).items_center()
        .child(h_flex().w(16).flex_none().justify_center()
          .child(svg(`mods/nostr-inbox/${icon}.svg`).size(14).flex_none().text_color(r.unread ? t.accent : t.dim)))
        .child(div().flex_1().min_w(0).truncate().text_color(r.unread ? t.foreground : t.muted)
          .when(r.unread, (el) => el.font_semibold()).child(r.who))
        .child(div().flex_none().text_size(11).text_color(r.unread ? t.muted : t.dim).child(r.time)))
      .child(h_flex().pl(25).gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(r.unread ? t.muted : t.dim).child(r.headline))
        .when(Boolean(r.chip), (el) => el.child(h_flex().flex_none().max_w(112).h(17).px(6).rounded(5).items_center().bg(tone + "26")
          .child(div().min_w(0).truncate().text_size(10.5).font_medium().text_color(tone).child(r.chip.text)))));
  }

  rail(t, unread) {
    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .pt(10)
      .gap(3)
      .items_center()
      .child(div().id("msg-rail").p(4).rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip(`Messages · ${unread} unread`)
        .on_click(() => this.openNewest())
        .child(svg(`mods/nostr-inbox/${unread ? "mail" : "mail-open"}.svg`).size(16).text_color(unread ? t.accent : t.dim)))
      .when(unread > 0, (el) => el.child(div().text_size(11).font_semibold().text_color(t.foreground).child(String(unread))));
  }

  render() {
    const t = theme();
    const view = this.view;
    const unread = view.unread;
    if (narrow()) return this.rail(t, unread);
    const incomplete = store.notes.length > 0;
    const problem = store.error ?? (incomplete ? store.notes.join("; ") : null);
    const empty = !store.loaded
      ? (store.error ?? "Loading messages from the Nostr relays…")
      : view.rows.length ? null
        : view.filtering && view.pool ? "No messages match the filter."
          : this.showSent ? "No messages." : "No messages. Sent ones are hidden.";
    const marking = this.marking;
    // What the turning reload button is waiting for.
    const busy = marking ? `Marking as read… ${marking.done} of ${marking.total}` : store.loading ? "Reading the relays…" : null;
    const tool = (id, icon, tip, on, action, spinning = false) => {
      const picture = svg(`mods/nostr-inbox/${icon}.svg`).size(14).flex_none();
      return div()
        .id(id)
        .p(3)
        .rounded(5)
        .text_color(on ? t.accent : t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(tip)
        .on_click((_e, cx) => action(cx))
        .child(spinning ? picture.spin(900) : picture);
    };

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .child(h_flex().px(16).h(41).pt(14).pb(5).flex_none().items_center().gap(6)
        .child(div().id("msg-title").text_size(11.5).font_medium().text_color(t.dim).tooltip(this.about()).child("Messages"))
        .when(unread > 0, (el) => el.child(h_flex().flex_none().h(16).min_w(16).px(4).rounded(8).items_center().justify_center().bg(t.accent)
          .text_size(10.5).font_semibold().text_color(t.accent_foreground).child(String(unread))))
        // A list that may be missing messages says so; the reason is in the tooltip.
        .when(Boolean(problem) && store.loaded, (el) => el.child(h_flex().id("msg-warning").size(16).flex_none().rounded(4)
          .items_center().justify_center().bg((store.error ? t.ansi1 : t.ansi3) + "26").text_size(10.5).font_bold()
          .text_color(store.error ? t.ansi1 : t.ansi3).tooltip(problem).child("!")))
        .child(div().flex_1())
        // The buttons' padding hangs into the margin: the last icon ends where the Agents block's sort icon does.
        // Mark all as read comes and goes on the left, so the others keep their places.
        .child(h_flex().flex_none().mr(-3).gap(2).items_center()
          .when(unread > 0 && !marking, (el) => el.child(tool("msg-read-all", "read-all", "Mark all as read…", false, () => this.askReadAll())))
          .child(tool("msg-filter", "filter", view.filtering ? `Filter: ${view.summary}` : "Filter messages", view.filtering, () => this.openFilter()))
          .child(tool("msg-sent", "send", this.showSent ? "Hide sent messages" : "Show sent messages", this.showSent, (cx) => this.toggleSent(cx)))
          .child(tool("msg-reload", "refresh", busy ?? "Reload from the relays", false, (cx) => this.refresh(cx), Boolean(busy)))))
      // A narrowed list says so, and how to get the rest back.
      .when(view.filtering && store.loaded, (el) => el.child(h_flex().px(16).h(22).pb(4).flex_none().items_center().gap(8).text_size(11)
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`${view.matching} of ${view.pool} · ${view.summary}`))
        .child(div().id("msg-filter-clear").flex_none().text_color(t.accent).cursor_pointer().hover((s) => s.text_color(t.foreground))
          .tooltip("Show all messages").on_click((_e, cx) => this.clearFilter(cx)).child("Clear"))))
      .when(Boolean(empty), (el) => el.child(div().px(16).pt(2).text_size(12).text_color(t.dim).child(empty)))
      .child(v_flex().id("msg-list").flex_1().min_h(0).px(8).pb(6).overflow_y_scrollbar()
        .children(view.rows.map((r) => this.row(r, t)))
        .when(view.more > 0, (el) => el.child(div().px(8).py(6).text_size(11).text_color(t.dim)
          .child(`${view.more} older messages are not listed.`))));
  }
}
