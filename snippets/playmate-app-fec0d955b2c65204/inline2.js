
let lock = null;

export async function stay_awake(on) {
  try {
    if (!on) { await lock?.release(); lock = null; }
    else if (document.visibilityState === "visible") lock = await navigator.wakeLock?.request("screen");
  } catch { /* A screen that dims is no reason to stop. */ }
}
