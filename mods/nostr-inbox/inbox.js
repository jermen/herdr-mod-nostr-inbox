// What the Messages mod knows about nostr-agent's JSON, without Herdr or GPUI:
// Node can import and test this file. Message text is untrusted, so everything
// shown goes through printable() or bodyLines(), and everything handed back to
// nostr-agent or a terminal is checked first (message ids, references, tickets).

export const PUBLIC_STATES = ["read", "in_progress", "done"];
export const PRIVATE_STATES = ["read", "todo", "in_progress", "done"];

const LABELS = { unread: "Unread", read: "Read", todo: "Todo", in_progress: "In progress", done: "Done" };
/** The theme color of a state that asks for attention, by Herdr's own status names. */
export const STATE_TONE = { todo: "blocked", in_progress: "working", done: "done" };
const HEX64 = /^[0-9a-f]{64}$/;
const REF = /^nostr:nevent1[0-9a-z]{20,1000}$/;
// Controls, format characters (bidi overrides, zero width), line and paragraph
// separators, private use and lone surrogates.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]/gu;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const text = (value) => (typeof value === "string" ? value : null);
const pad = (n) => String(n).padStart(2, "0");

/** Untrusted text on one line, without anything that isn't a visible character. */
export function printable(value, limit) {
  let raw = String(value ?? "");
  // Only the start of a long text can end up within the limit: the rest isn't cleaned.
  const cut = Boolean(limit) && raw.length > limit * 4 + 64;
  if (cut) raw = raw.slice(0, limit * 4 + 64);
  const line = raw.replace(/[\n\t\r]/g, " ").replace(HIDDEN, "").split(/\s+/).filter(Boolean).join(" ");
  if (!limit) return line;
  const chars = Array.from(line);
  return chars.length > limit || cut ? chars.slice(0, Math.max(limit - 1, 0)).join("") + "…" : line;
}

/** A message body as display lines: indentation kept, controls removed. */
export function bodyLines(value, maxLines = 2000) {
  const raw = String(value ?? "").replace(/\r\n?/g, "\n").split("\n");
  const lines = raw.slice(0, maxLines).map((line) => line.replace(/\t/g, "    ").replace(HIDDEN, "").trimEnd());
  return { lines, more: Math.max(raw.length - maxLines, 0) };
}

/** Keeps the messages nostr-agent returned that have the shape the mod relies on. */
export function normalize(raw) {
  const messages = [];
  for (const m of Array.isArray(raw) ? raw : []) {
    if (!m || typeof m !== "object" || !HEX64.test(m.id)) continue;
    messages.push({
      id: m.id,
      // Pasted into a terminal later: only a plain bech32 reference passes.
      ref: REF.test(m.ref) ? m.ref : null,
      direction: m.direction === "out" ? "out" : "in",
      sender: HEX64.test(m.sender) ? m.sender : null,
      sender_npub: text(m.sender_npub) ?? "",
      sender_alias: text(m.sender_alias),
      recipients: Array.isArray(m.recipients) ? m.recipients.filter((r) => typeof r === "string") : [],
      created_at: Number.isSafeInteger(m.created_at) && m.created_at > 0 ? m.created_at : 0,
      reply_to: text(m.reply_to),
      subject: text(m.subject),
      content: text(m.content) ?? "",
      public_state: text(m.public_state),
      private_state: text(m.private_state),
      ticket_id: text(m.ticket_id),
    });
  }
  return messages;
}

/**
 * What to hand an agent for a message: its nostr: reference, or its id when
 * this nostr-agent returns none (an older one). nostr-agent accepts either
 * wherever it takes a message.
 */
export const referenceOf = (m) => m.ref ?? m.id;

/** False when messages came back and not one of them has a reference. */
export const hasReferences = (messages) => messages.length === 0 || messages.some((m) => m.ref);

export const isUnread = (m) => m.direction === "in" && m.public_state === "unread";
export const unreadCount = (messages) => messages.filter(isUnread).length;

/** Newest first; sent messages only when asked for. */
export function visible(messages, showSent) {
  return messages
    .filter((m) => showSent || m.direction === "in")
    .sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

const shortKey = (key) => (key.length > 20 ? `${key.slice(0, 12)}…${key.slice(-6)}` : key);

export function senderLabel(m) {
  return printable(m.sender_alias, 40) || shortKey(printable(m.sender_npub)) || "unknown";
}

const peopleOf = new WeakMap();

/**
 * Everyone who has written to you, by public key, under the name their messages
 * show. nostr-agent names a sent message's recipient only by key; this is how
 * that key gets its nickname. Worked out once for a list of messages: a list
 * that was read is replaced, never changed.
 */
export function people(messages) {
  let known = peopleOf.get(messages);
  if (!known) {
    known = new Map();
    for (const m of messages) if (m.direction === "in" && m.sender) known.set(m.sender, senderLabel(m));
    peopleOf.set(messages, known);
  }
  return known;
}

/** Who the message is with: its sender, or its recipient for one you sent (the row's icon says which). */
export function correspondent(m, known) {
  if (m.direction !== "out") return senderLabel(m);
  const to = printable(m.recipients[0]);
  return known?.get(to) ?? (to ? `${to.slice(0, 12)}…` : "?");
}

/** The subject, else the first line that says something; a row and a toast show less than `limit` anyway. */
export function headline(m, limit = 120) {
  const subject = printable(m.subject, limit);
  if (subject) return subject;
  // Line by line from the top, without cutting a long message into all of its lines.
  for (let start = 0; start < m.content.length;) {
    let end = m.content.indexOf("\n", start);
    if (end === -1) end = m.content.length;
    const shown = printable(m.content.slice(start, end), limit);
    if (shown) return shown;
    start = end + 1;
  }
  return "";
}

export function stateLabel(state) {
  if (state == null) return "—";
  return LABELS[state] ?? printable(state, 16);
}

/**
 * The one state worth a word in the list. A sent message shows what its
 * recipient reported; a received one shows your own tracking (todo, in
 * progress, done), with its ticket in place of the word when it has one.
 */
export function chip(m) {
  if (m.direction === "out") {
    return m.public_state && m.public_state !== "unread" ? { text: stateLabel(m.public_state), state: m.public_state } : null;
  }
  const ticket = printable(m.ticket_id, 64);
  const state = ["todo", "in_progress", "done"].includes(m.private_state)
    ? m.private_state
    : ["in_progress", "done"].includes(m.public_state) ? m.public_state : null;
  if (!state && !ticket) return null;
  return { text: ticket || stateLabel(state), state: state ?? m.private_state };
}

/**
 * A row of the list as text. Cleaning message text is the slow part of showing
 * it and Herdr cuts a redraw off after 50 ms, so rows are made when the inbox
 * was read and a redraw only draws them. `headlineOf` lets the list keep a
 * message's first line from one read to the next.
 */
export function rowOf(m, known, now, headlineOf = headline) {
  const sent = m.direction === "out";
  return {
    id: m.id,
    message: m,
    sent,
    unread: isUnread(m),
    who: correspondent(m, known),
    time: shortTime(m.created_at, now),
    headline: headlineOf(m) || "(empty)",
    chip: chip(m),
    tip: [
      sent
        ? `To ${known.get(m.recipients[0]) ?? (printable(m.recipients[0]) || "?")}`
        : `From ${printable(m.sender_alias, 40) || printable(m.sender_npub)}`,
      `${fullTime(m.created_at)} · public ${stateLabel(m.public_state)} · private ${stateLabel(m.private_state)}` +
        (m.ticket_id ? ` · ${printable(m.ticket_id, 64)}` : ""),
    ].join("\n"),
  };
}

// What the list can be narrowed to. Within one group any chosen value matches;
// a group with nothing chosen matches everything; all three have to match.
// "read" is the envelope: unread, or anything after it. A sent message has the
// public state its recipient reported.
export const FILTERS = [
  { key: "read", title: "Show", options: ["unread", "read"] },
  { key: "public", title: "Public state", options: ["unread", ...PUBLIC_STATES] },
  { key: "private", title: "Private state", options: ["none", ...PRIVATE_STATES] },
];

export const noFilter = () => ({ read: [], public: [], private: [] });

/** A kept or handed-over filter, reduced to the values that exist. */
export function cleanFilter(raw) {
  const filter = noFilter();
  for (const { key, options } of FILTERS) {
    const chosen = Array.isArray(raw?.[key]) ? raw[key] : [];
    filter[key] = options.filter((option) => chosen.includes(option));
  }
  return filter;
}

export const isFiltering = (filter) => FILTERS.some(({ key }) => filter[key].length > 0);

const filterValues = (m) => ({
  read: m.public_state === "unread" ? "unread" : "read",
  public: m.public_state,
  private: m.private_state ?? "none",
});

export function matches(m, filter) {
  const value = filterValues(m);
  return FILTERS.every(({ key }) => filter[key].length === 0 || filter[key].includes(value[key]));
}

/** The filter with one value switched on or off. */
export function toggled(filter, key, option) {
  const chosen = filter[key].includes(option) ? filter[key].filter((o) => o !== option) : [...filter[key], option];
  return cleanFilter({ ...filter, [key]: chosen });
}

export const optionLabel = (option) => (option === "none" ? "None" : stateLabel(option));

/** The filter in words, e.g. "Unread · Private: Todo, In progress". Empty when nothing is chosen. */
export function filterSummary(filter) {
  const prefix = { read: "", public: "Public: ", private: "Private: " };
  return FILTERS.filter(({ key }) => filter[key].length)
    .map(({ key }) => prefix[key] + filter[key].map(optionLabel).join(", "))
    .join(" · ");
}

/** How many of these messages each value of each group has. */
export function filterCounts(messages) {
  const counts = {};
  for (const { key, options } of FILTERS) counts[key] = Object.fromEntries(options.map((option) => [option, 0]));
  for (const m of messages) {
    const value = filterValues(m);
    for (const { key } of FILTERS) if (value[key] in counts[key]) counts[key][value[key]] += 1;
  }
  return counts;
}

/** Local date and time, as the old popup wrote it. */
export function fullTime(seconds) {
  const d = new Date(seconds * 1000);
  if (!seconds || Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** As short as the day allows: 14:05 today, Nov 21 this year, else the date. */
export function shortTime(seconds, now = Date.now()) {
  const d = new Date(seconds * 1000);
  const today = new Date(now);
  if (!seconds || Number.isNaN(d.getTime())) return "";
  if (d.toDateString() === today.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.getFullYear() === today.getFullYear()) return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function relaySummary(relays) {
  const list = Array.isArray(relays) ? relays : [];
  const ok = list.filter((r) => r && r.ok).length;
  return { ok, total: list.length, partial: ok < list.length };
}

/** What an inbox answer leaves out, in words. Empty when it is complete. */
export function notes(result) {
  const out = [];
  const relays = relaySummary(result?.relay_status);
  if (relays.partial) out.push(`${relays.total - relays.ok} of ${relays.total} relays unreachable, list may be incomplete`);
  if (Array.isArray(result?.errors) && result.errors.length) out.push(`${result.errors.length} invalid event(s) ignored`);
  if (result?.truncated) out.push("older messages beyond the limit are not shown");
  return out;
}

/** A ticket nostr-agent accepts and its option parser can't mistake for an option. */
export function ticketValue(value) {
  const ticket = String(value ?? "").trim();
  if (!ticket) throw new Error("Enter a ticket first");
  if (Array.from(ticket).length > 64) throw new Error("A ticket has at most 64 characters");
  if (ticket.startsWith("-")) throw new Error("A ticket can't start with -");
  if (ticket.search(HIDDEN) !== -1 || /\s/.test(ticket)) throw new Error("A ticket is one word of printable characters");
  return ticket;
}

/**
 * nostr-agent's arguments for one action. They are passed as an argument
 * vector (no shell); reply text goes after "--", where the CLI reads it
 * literally.
 */
export function agentArgs(action, o = {}, limit) {
  const lim = Number.isSafeInteger(limit) && limit > 0 ? ["--limit", String(limit)] : [];
  const id = () => {
    if (!HEX64.test(o.id ?? "")) throw new Error("invalid message id");
    return o.id;
  };
  if (action === "inbox") return ["inbox", "--all", ...lim, "--json"];
  if (action === "open") return ["message", "open", id(), ...lim, "--json"];
  if (action === "state") {
    const allowed = o.scope === "public" ? PUBLIC_STATES : o.scope === "private" ? PRIVATE_STATES : [];
    if (!allowed.includes(o.state)) throw new Error(`unknown ${o.scope} state ${o.state}`);
    const args = ["state", o.scope, id(), o.state.replace(/_/g, "-")];
    if (o.ticket != null && o.scope === "private") args.push("--ticket", ticketValue(o.ticket));
    else if (o.clearTicket && o.scope === "private") args.push("--clear-ticket");
    return [...args, ...lim, "--json"];
  }
  if (action === "reply") {
    if (!String(o.text ?? "").trim()) throw new Error("The reply is empty");
    return ["reply", id(), ...lim, "--json", "--", String(o.text)];
  }
  throw new Error(`unknown action ${action}`);
}

/** The JSON of a finished nostr-agent run, or an Error with its one-line reason. */
export function parseResult(run) {
  if (run.code !== 0) {
    let message = String(run.stderr ?? "").trim() || `nostr-agent exited with status ${run.code}`;
    try {
      const parsed = JSON.parse(run.stderr);
      if (typeof parsed?.error === "string" && parsed.error) message = parsed.error;
    } catch { /* plain text stays as it is */ }
    // The CLI's usage text, if any, follows the first line.
    message = message.split("\n")[0];
    // The agent-nostr CLI from before the rename has no message or state commands.
    if (message.startsWith("unknown command")) message = "this nostr-agent is too old for that; update nostr-agent-comms";
    throw new Error(printable(message, 300));
  }
  try {
    const parsed = JSON.parse(run.stdout);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch { /* reported below */ }
  throw new Error("nostr-agent returned invalid JSON");
}

/**
 * Unread incoming messages worth a toast: not announced yet and not older
 * than this window's start, so a relay that comes back doesn't replay old ones.
 */
export function newUnread(messages, announced, since) {
  return messages.filter((m) => isUnread(m) && !announced.has(m.id) && m.created_at >= since);
}

/** Settings from the layout block's props, with the defaults for what's left out. */
export function settings(p) {
  const number = (value, fallback, min, max) =>
    (typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback);
  return {
    // undefined: find it; "": this computer; a name: that machine from `hc machine ls`.
    machine: typeof p?.machine === "string" ? p.machine : undefined,
    bin: typeof p?.nostr_agent === "string" && p.nostr_agent ? p.nostr_agent : "nostr-agent",
    limit: Number.isSafeInteger(p?.limit) && p.limit > 0 ? p.limit : null,
    timeout: number(p?.timeout, 90, 5, 600) * 1000,
    poll: number(p?.poll, 120, 30, 86400) * 1000,
    toast: p?.toast !== false,
    sound: typeof p?.sound === "string" && p.sound && p.sound !== "none" ? p.sound : null,
    showSent: p?.show_sent === true,
  };
}
