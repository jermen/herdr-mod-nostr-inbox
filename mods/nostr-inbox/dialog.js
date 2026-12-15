// One message, opened from the list as a dialog: read it, answer it, set its
// public and private state and its ticket, or hand its reference to an agent.
// Every change goes through nostr-agent, which reads the relays again first,
// so each takes a few seconds; the line above the buttons says what is going on.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { checking, props, theme, run, closeOverlay } from "herdr";
import { PUBLIC_STATES, PRIVATE_STATES, STATE_TONE, normalize, bodyLines, correspondent, senderLabel, stateLabel, fullTime, printable, ticketValue, referenceOf, people } from "./inbox.js";
import { store, changed, replaceMessage } from "./store.js";
import { callAgent } from "./agent.js";

// Public state only moves forward.
const RANK = { unread: 0, read: 1, in_progress: 2, done: 3 };

export class Dialog {
  init(cx, given = props() ?? {}) {
    this.overlay = given.overlay;
    this.id = given.message;
    this.snapshot = normalize([given.snapshot])[0] ?? null;
    this.conn = store.conn ?? given.conn ?? null;
    this.busy = null;
    this.notice = null;
    this.replying = false;
    this.confirming = false;
    this.ticket = InputState.new({ placeholder: "Ticket, e.g. WEB-330" });
    this.ticket.on("submit", (_e, cx) => this.setTicket(cx));
    this.reply = TextareaState.new({ placeholder: "Your reply", rows: 5 });
    // An edited reply has to be confirmed again.
    this.reply.on("change", (_e, cx) => {
      if (!this.confirming) return;
      this.confirming = false;
      cx.notify();
    });
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        await changed();
        cx.notify();
      }
    });
    this.markRead(cx);
  }

  message() {
    return store.messages.find((m) => m.id === this.id) ?? this.snapshot;
  }

  close() {
    closeOverlay(this.overlay);
  }

  say(text, error = false) {
    this.notice = { text: printable(text, 300), error };
  }

  // Keeps the message nostr-agent returned, here and in the list.
  take(result) {
    const message = normalize([result?.message])[0];
    if (!message) return;
    this.snapshot = message;
    replaceMessage(message);
  }

  act(cx, busy, action, options, done) {
    if (this.busy) return;
    if (!this.conn) {
      this.say("The inbox hasn't been read yet; reload the Messages list first", true);
      cx.notify();
      return;
    }
    this.busy = busy;
    this.notice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        done(await callAgent(this.conn, action, options));
      } catch (error) {
        this.say(error.message, true);
      }
      this.busy = null;
      cx.notify();
    });
  }

  // Opening an unread message marks it read in both dimensions; nostr-agent
  // never downgrades a more advanced state. Nothing else changes state by itself.
  markRead(cx) {
    const m = this.message();
    if (!m || m.direction !== "in" || (m.public_state !== "unread" && m.private_state)) return;
    this.act(cx, "Marking as read…", "open", { id: m.id }, (result) => {
      this.take(result);
      const warning = result.warnings?.[0];
      this.say(warning ?? "Marked as read", Boolean(warning));
    });
  }

  setState(cx, scope, state, extra = {}) {
    const m = this.message();
    if (!m) return;
    this.act(cx, `Setting ${scope} state…`, "state", { id: m.id, scope, state, ...extra }, (result) => {
      this.take(result);
      const warning = result.warnings?.[0];
      if (warning) this.say(warning, true);
      else this.say(result.changed ? `${scope === "public" ? "Public" : "Private"} state: ${stateLabel(result.state)}` : "No change");
    });
  }

  // A ticket means work in progress, as in the old popup.
  setTicket(cx) {
    // Enter in the field arrives here even while another change is running.
    if (this.busy) return;
    let ticket;
    try {
      ticket = ticketValue(this.ticket.value());
    } catch (error) {
      this.say(error.message, true);
      cx.notify();
      return;
    }
    this.setState(cx, "private", "in_progress", { ticket });
    this.ticket.set_value("");
  }

  clearTicket(cx) {
    const m = this.message();
    if (!m?.ticket_id) return;
    const state = PRIVATE_STATES.includes(m.private_state) ? m.private_state : "read";
    this.setState(cx, "private", state, { clearTicket: true });
  }

  send(cx) {
    const m = this.message();
    const text = this.reply.value();
    if (!m) return;
    if (!text.trim()) {
      this.say("The reply is empty", true);
      cx.notify();
      return;
    }
    if (!this.confirming) {
      this.confirming = true;
      cx.notify();
      return;
    }
    this.confirming = false;
    this.act(cx, "Sending reply…", "reply", { id: m.id, text }, (result) => {
      const relays = Array.isArray(result.recipient_relays) ? result.recipient_relays : [];
      this.say(`Reply sent; accepted by ${relays.filter((r) => r?.ok).length} of ${relays.length} relays`);
      this.replying = false;
      this.reply.set_value("");
      // The sent message is on the relays now: let the list read it.
      run("nostr-inbox.reload");
    });
  }

  // The reference goes to the clipboard and is pasted into the terminal that
  // had the keyboard before the dialog, without Enter: "Process message " in a
  // prompt becomes "Process message nostr:nevent1… ". Without a reference
  // (an older nostr-agent) the message id goes there instead.
  insertRef(cx) {
    const m = this.message();
    if (!m) return;
    cx.write_to_clipboard(`${referenceOf(m)} `);
    this.close();
    run("terminal.paste");
  }

  copy(cx, text, what) {
    cx.write_to_clipboard(text);
    this.say(`${what} copied`);
    cx.notify();
  }

  render() {
    const t = theme();
    const m = this.message();
    const busy = Boolean(this.busy);
    // Every control in the dialog is one height, so the rows line up.
    const HEIGHT = 30;
    // A button waits while a change is running, unless it is marked `always`.
    const button = (id, label, action, { primary = false, disabled = false, always = false, tip = null } = {}) => {
      const off = disabled || (busy && !always);
      return h_flex()
        .id(id)
        .h(HEIGHT)
        .px(12)
        .flex_none()
        .items_center()
        .rounded(7)
        .border_1()
        .border_color(primary && !off ? t.solid : t.input)
        .bg(primary && !off ? t.solid : t.raised)
        .text_size(12)
        .font_medium()
        .text_color(primary && !off ? t.solid_foreground : off ? t.dim : t.foreground)
        .when(!off, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => action(cx)))
        .when(Boolean(tip), (el) => el.tooltip(tip))
        .child(label);
    };
    // A state in its color, as the list's rows show it: Todo, In progress and Done stand out.
    const tone = (state) => t[STATE_TONE[state]] ?? t.foreground;
    const chip = (text, color) => h_flex().flex_none().max_w(200).h(20).px(7).rounded(5).items_center().bg(color + "26")
      .child(div().min_w(0).truncate().text_size(11.5).font_medium().text_color(color).child(text));
    // A choice of states as one segmented control; the current one is lit, and one that can't be chosen is dim.
    const states = (id, prefix, values, current, pick, { locked = () => false, tip }) => h_flex()
      .id(id)
      .flex_none()
      .h(HEIGHT)
      .p(2)
      .gap(2)
      .rounded(8)
      .border_1()
      .border_color(t.input)
      .bg(t.background)
      .tooltip(tip)
      .children(values.map((s) => {
        const on = current === s;
        const off = !on && (busy || locked(s));
        return h_flex()
          .id(`${prefix}-${s}`)
          .h(HEIGHT - 6)
          .px(10)
          .rounded(6)
          .items_center()
          .text_size(12)
          .font_medium()
          .when(on, (el) => el.bg(tone(s) + "26").text_color(tone(s)))
          .when(!on, (el) => el.text_color(off ? t.dim : t.muted))
          .when(!on && !off, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => pick(cx, s)))
          .child(stateLabel(s));
      }));
    const field = (name, control) => h_flex().h(HEIGHT).gap(6).items_center()
      .child(div().w(64).flex_none().text_size(12).text_color(t.dim).child(name))
      .child(control);
    const root = v_flex()
      .id("message")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        this.close();
        cx.stop_propagation();
      })
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_size(13)
      .text_color(t.foreground);

    if (!m) {
      return root.p(20).gap(12)
        .child(div().text_size(15).font_semibold().child("Message not found"))
        .child(div().flex_1().text_color(t.muted).child("It is no longer in the inbox nostr-agent returned. Reload the Messages list."))
        .child(h_flex().justify_end().child(button("msg-close", "Close", () => this.close(), { always: true })));
    }

    const sent = m.direction === "out";
    // The other side of the conversation: a reply goes there either way.
    const who = sent ? correspondent(m, people(store.messages)) : senderLabel(m);
    const body = bodyLines(m.content);
    const subject = printable(m.subject);
    const ticket = printable(m.ticket_id, 64);
    // The two reference buttons always work: they say what they hand over and why.
    const noRef = !m.ref;
    const noRefTip = `nostr-agent on ${this.conn?.on ?? "this computer"} returns no nostr:nevent1… references (update nostr-agent-comms there), ` +
      "so the message id is used. nostr-agent accepts it the same way.";
    // What is going on, or how the last change went: a turning arrow, a tick or a warning before the words.
    const failed = !this.busy && this.notice?.error;
    const said = this.busy ?? this.notice?.text ?? "";
    const mark = this.busy
      ? svg("mods/nostr-inbox/refresh.svg").size(12).flex_none().text_color(t.muted).spin(900)
      : failed
        ? h_flex().size(14).flex_none().rounded(4).items_center().justify_center().bg(t.ansi1 + "26").text_size(10.5).font_bold().text_color(t.ansi1).child("!")
        : svg("mods/nostr-inbox/check.svg").size(12).flex_none().text_color(t.ansi2);

    return root
      .child(v_flex().flex_none().px(20).pt(16).pb(14).gap(3).border_b(1).border_color(t.border)
        .child(h_flex().items_center().gap(8)
          .child(div().flex_none().text_size(12).text_color(t.dim).child(sent ? "To" : "From"))
          .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(who))
          .child(div().flex_none().text_size(11).text_color(t.dim).child("Esc")))
        .when(!sent, (el) => el.child(div().truncate().text_size(11.5).text_color(t.dim).child(printable(m.sender_npub))))
        .child(h_flex().pt(3).gap(8).items_center().text_size(12).text_color(t.muted)
          .child(div().flex_none().child(fullTime(m.created_at)))
          .when(Boolean(ticket), (el) => el.child(h_flex().id("msg-ticket").flex_none().tooltip("Ticket").child(chip(ticket, tone("in_progress"))))))
        .when(Boolean(subject), (el) => el.child(div().pt(6).truncate().text_size(14).font_semibold().child(subject))))
      .child(v_flex().id("msg-body").flex_1().min_h(0).overflow_y_scrollbar().px(20).py(14)
        // A blank line keeps its height.
        .children(body.lines.map((line) => div().w_full().child(line || " ")))
        .when(body.more > 0, (el) => el.child(div().pt(8).text_color(t.dim).child(`${body.more} more lines are not shown.`))))
      .child(v_flex().flex_none().px(20).pt(14).pb(14).gap(8).border_t(1).border_color(t.border)
        .when(Boolean(said), (el) => el.child(h_flex().h(18).gap(7).items_center().text_size(12)
          .child(h_flex().w(14).flex_none().justify_center().child(mark))
          .child(div().flex_1().min_w(0).truncate().text_color(failed ? t.ansi1 : t.muted).child(said))))
        .child(field("Public", sent
          ? h_flex().gap(8).items_center()
            .child(chip(stateLabel(m.public_state), tone(m.public_state)))
            .child(div().text_size(12).text_color(t.dim).child("Set by the recipient of a message you sent."))
          : states("pub-states", "pub", PUBLIC_STATES, m.public_state, (cx, s) => this.setState(cx, "public", s), {
            // Public state only moves forward.
            locked: (s) => (RANK[s] ?? 0) <= (RANK[m.public_state] ?? 0),
            tip: "Shared with the sender, like a read receipt. It only moves forward.",
          })))
        .child(field("Private", states("priv-states", "priv", PRIVATE_STATES, m.private_state, (cx, s) => this.setState(cx, "private", s), {
          tip: "Visible only to you.",
        })))
        .child(field("Ticket", h_flex().gap(6).items_center()
          .child(Input.new(this.ticket).w(200).h(HEIGHT).px(10).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground))
          .child(button("ticket-set", "Set ticket", (cx) => this.setTicket(cx), { tip: "Sets private state In progress with this ticket." }))
          .when(Boolean(ticket), (el) => el.child(button("ticket-clear", "Clear ticket", (cx) => this.clearTicket(cx), { tip: "Keeps the private state." })))))
        .when(this.replying, (el) => el.child(Textarea.new(this.reply).w_full().h(120).mt(4).p(10).rounded(8).border_1()
          .border_color(t.input).bg(t.background).text_size(13).text_color(t.foreground))))
      .child(h_flex().flex_none().px(20).py(12).gap(6).items_center().border_t(1).border_color(t.border)
        .when(!this.replying, (el) => el
          .child(button("reply", "Reply", (cx) => {
            this.replying = true;
            this.reply.focus();
            cx.notify();
          }, { primary: true }))
          .child(button("ref-insert", noRef ? "Insert message id" : "Insert reference", (cx) => this.insertRef(cx), {
            tip: noRef ? noRefTip : "Copies nostr:nevent1… and pastes it into the focused terminal, without Enter.",
          }))
          .child(button("ref-copy", noRef ? "Copy message id" : "Copy reference",
            (cx) => this.copy(cx, referenceOf(m), noRef ? "Message id" : "Reference"), { tip: noRef ? noRefTip : null }))
          .child(button("text-copy", "Copy text", (cx) => this.copy(cx, body.lines.join("\n"), "Text"))))
        .when(this.replying, (el) => el
          .child(button("reply-send", this.confirming ? `Confirm: send to ${who}` : "Send reply", (cx) => this.send(cx), { primary: true }))
          .child(button("reply-cancel", "Cancel reply", (cx) => {
            this.replying = false;
            this.confirming = false;
            cx.notify();
          })))
        .child(div().flex_1())
        .child(button("msg-close", "Close", () => this.close(), { always: true })));
  }
}
