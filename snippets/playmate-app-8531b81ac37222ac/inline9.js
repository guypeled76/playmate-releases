
export function can_check() { return !!window.PlaymateUpdates; }
export function check() {
  return new Promise(resolve => { window.playmateChecked = resolve; window.PlaymateUpdates.checkNow(); });
}
