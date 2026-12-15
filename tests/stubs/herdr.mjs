// Stand-in for the "herdr" module: each test sets globalThis.herdrStub.
const stub = () => globalThis.herdrStub;

export const exec = (...args) => stub().exec(...args);
export const machines = () => stub().machines;
export const checking = () => stub().checking;
export const props = () => stub().props;
export const theme = () => new Proxy({}, { get: (_t, name) => `#${String(name)}` });
export const layout = () => stub().layout;
export const run = (name, args) => { stub().ran.push([name, args]); return null; };
export const notify = (n) => { stub().toasts.push(n); return "toast"; };
export const playSound = (sound) => { stub().sounds.push(sound); return null; };
export const openOverlay = (spec) => { stub().overlays.push(spec); return "overlay-1"; };
export const closeOverlay = (id) => { stub().closed.push(id); return null; };
export const nextCommand = () => new Promise((resolve) => stub().commands.push(resolve));
