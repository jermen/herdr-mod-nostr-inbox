// Nostr messages below Agents: the list in the sidebar, one message as a dialog
// when a row is clicked, and the list's filter as a popup (the same mod, opened
// with the message or `filter` in its props).

import { View } from "gpui-kit";
import { props } from "herdr";
import { List } from "./list.js";
import { Dialog } from "./dialog.js";
import { Filter } from "./filter.js";

export default class Messages extends View {
  init(_props, cx) {
    const given = props();
    this.part = given?.message ? new Dialog() : given?.filter ? new Filter() : new List();
    this.part.init(cx);
  }

  render(cx) {
    return this.part.render(cx);
  }
}
