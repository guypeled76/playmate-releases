
export function take_shared() { return window.PlaymateShare?.take() ?? ""; }
export function on_shared(run) { window.playmateShared = run; }
