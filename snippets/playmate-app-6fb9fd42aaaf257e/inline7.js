
async function get(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} from ${url}`);
  return response;
}

export async function get_text(url) { return (await get(url)).text(); }
export async function get_bytes(url) { return new Uint8Array(await (await get(url)).arrayBuffer()); }

// The extension and the Android app may fetch from any site. A web page only
// from those that allow it.
export function fetches_anywhere() {
  return location.protocol === "chrome-extension:" || location.host === "appassets.androidplatform.net";
}
