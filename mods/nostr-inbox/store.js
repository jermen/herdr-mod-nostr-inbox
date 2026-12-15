// The inbox as last read, shared by every copy of the mod in this window: the
// sidebar block and an open message dialog import this module once. It lives in
// memory only. Nothing about messages is written to disk; the relays are the store.

export const store = {
  messages: [],
  relays: [],
  notes: [],
  // Where nostr-agent answered: { on, bin, limit, timeout }; null until it has.
  conn: null,
  // What the list is narrowed to (see FILTERS in inbox.js); null until the list has started.
  // The filter popup replaces it and the list keeps it for the next start.
  filter: null,
  loaded: false,
  loading: false,
  error: null,
};

let waiters = [];

/** Resolves on the next publish(). A copy awaits it in a loop and redraws itself. */
export const changed = () => new Promise((resolve) => waiters.push(resolve));

export function publish() {
  const woken = waiters;
  waiters = [];
  for (const resolve of woken) resolve();
}

/** Puts a changed message in place of the one with its id. */
export function replaceMessage(message) {
  if (!message) return;
  store.messages = store.messages.map((m) => (m.id === message.id ? message : m));
  publish();
}
