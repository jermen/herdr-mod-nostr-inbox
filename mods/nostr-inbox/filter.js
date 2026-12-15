// The filter of the Messages list, opened from its funnel as a popup: another
// copy of this mod, sharing the list's store. A click switches one value on or
// off and the list follows at once; Esc or a click beside the popup closes it.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, theme } from "herdr";
import { FILTERS, noFilter, toggled, isFiltering, optionLabel } from "./inbox.js";
import { store, publish } from "./store.js";

// Herdr makes a popup as tall as its content (the height it is opened with is
// the most), and a scrolling area has no height of its own in there. So the
// popup gives itself one, as Herdr's new-tab menu does: the title, each
// group's name and each value are one line of ROW.
const ROW = 26;
const LINES = 1 + FILTERS.reduce((lines, group) => lines + 1 + group.options.length, 0);
export const POPUP = { width: 220, height: 10 + ROW * LINES };

export class Filter {
  init(_cx, given = props() ?? {}) {
    // How many listed messages have each value, as the list counted them when it opened this.
    this.counts = given.counts ?? {};
  }

  set(cx, filter) {
    store.filter = filter;
    publish();
    cx.notify();
  }

  render() {
    const t = theme();
    const filter = store.filter ?? noFilter();
    const option = (group, value) => {
      const on = filter[group.key].includes(value);
      const count = this.counts[group.key]?.[value];
      return h_flex()
        .id(`filter-${group.key}-${value}`)
        .h(ROW)
        .flex_none()
        .px(8)
        .gap(8)
        .rounded(6)
        .items_center()
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.set(cx, toggled(filter, group.key, value)))
        .child(h_flex().size(14).flex_none().rounded(4).border_1().border_color(on ? t.accent : t.input).bg(on ? t.accent : t.popover)
          .items_center().justify_center()
          .when(on, (el) => el.child(svg("mods/nostr-inbox/check.svg").size(10).flex_none().text_color(t.accent_foreground))))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(optionLabel(value)))
        .when(Number.isFinite(count), (el) => el.child(div().flex_none().min_w(20).text_right().text_size(11)
          .text_color(count > 0 ? t.muted : t.dim).child(String(count))));
    };

    return v_flex()
      .id("filter")
      .w_full()
      .min_h(0)
      .h(POPUP.height)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(h_flex().h(ROW).px(8).flex_none().items_center()
        .child(div().flex_1().text_size(11).text_color(t.dim).child("Filter messages"))
        .when(isFiltering(filter), (el) => el.child(div().id("filter-clear").flex_none().text_size(11).text_color(t.accent).cursor_pointer()
          .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => this.set(cx, noFilter())).child("Clear"))))
      .child(v_flex().id("filter-options").flex_1().min_h(0).overflow_y_scrollbar()
        .children(FILTERS.flatMap((group) => [
          h_flex().h(ROW).px(8).pt(6).flex_none().items_center().text_size(11).font_medium().text_color(t.dim).child(group.title),
          ...group.options.map((value) => option(group, value)),
        ])));
  }
}
