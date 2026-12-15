// Stand-ins for "gpui-kit" and "gpui-base" under Node. An element records what
// was called on it. A method the shipped Herdr mods never call throws, which is
// the nearest thing to `herdr-app check` where the app is not installed.

const BUILDERS = new Set([
  "id", "size", "size_full", "w", "w_full", "h", "h_full", "min_w", "min_h", "max_w", "max_h",
  "flex", "flex_1", "flex_none", "flex_shrink", "gap", "p", "px", "py", "pt", "pb", "pl", "pr", "mt", "mr", "mx",
  "items_center", "justify_center", "justify_between", "justify_end", "self_start", "relative", "absolute",
  "rounded", "border", "border_1", "border_t", "border_b", "border_l", "border_color", "bg", "opacity",
  "text_size", "text_color", "text_right", "line_height", "font_family", "font_medium", "font_semibold", "font_bold",
  "truncate", "whitespace_nowrap", "overflow_hidden", "overflow_y_scrollbar", "mode", "cursor_pointer",
  "hover", "on_click", "on_hover", "on_mouse_down", "on_key_down", "on_size_change", "track_focus",
  "tooltip", "accessibility_label", "when", "child", "children", "spin", "frames", "loop",
]);

function element(kind, source) {
  const el = { kind, source, calls: [], args: {}, kids: [], handlers: {}, props: {} };
  const proxy = new Proxy(el, {
    get(target, name) {
      if (typeof name === "symbol" || name in target) return target[name];
      if (!BUILDERS.has(name)) throw new Error(`.${name}() is not a method the shipped mods use`);
      return (...args) => {
        target.calls.push(name);
        target.args[name] = args;
        if (name === "child") {
          if (args[0] == null) throw new Error(".child() needs a child");
          target.kids.push(args[0]);
        } else if (name === "children") {
          if (!Array.isArray(args[0])) throw new Error(".children() needs a list");
          target.kids.push(...args[0]);
        } else if (name === "when") {
          return args[0] ? args[1](proxy) : proxy;
        } else if (name === "hover") {
          args[0](element("style"));
        } else if (name.startsWith("on_")) {
          target.handlers[name] = name === "on_mouse_down" ? args[1] : args[0];
        } else if (name === "id" || name === "tooltip") {
          if (typeof args[0] !== "string" || !args[0]) throw new Error(`.${name}() needs text`);
          target.props[name] = args[0];
        }
        return proxy;
      };
    },
  });
  return proxy;
}

export class View {}
export const div = () => element("div");
export const h_flex = () => element("h_flex");
export const v_flex = () => element("v_flex");
export const svg = (path) => element("svg", path);
export const image = (path) => element("image", path);

class TextState {
  constructor(options = {}) {
    this.text = options.value ?? "";
    this.listeners = {};
  }
  on(event, handler) {
    this.listeners[event] = handler;
    return true;
  }
  value() {
    return this.text;
  }
  set_value(next) {
    this.text = next;
  }
  focus() {}
}
export const InputState = { new: (options) => new TextState(options) };
export const TextareaState = { new: (options) => new TextState(options) };
export const Input = { new: (state) => inputOf("input", state) };
export const Textarea = { new: (state) => inputOf("textarea", state) };

function inputOf(kind, state) {
  const el = element(kind);
  el.props.state = state;
  return el;
}
