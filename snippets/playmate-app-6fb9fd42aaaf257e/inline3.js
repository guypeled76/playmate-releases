
const SCOPE = "https://www.googleapis.com/auth/drive.appdata";
// Only the files Instroomate makes: the recordings
const FILES = "https://www.googleapis.com/auth/drive.file";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const TOKEN_KEY = "playmate-token";

const android = () => window.PlaymateAuth;
const extension = () => globalThis.chrome?.identity?.getAuthToken && chrome.runtime.getManifest().oauth2;
// Google's sign-in does not work inside the desktop app's web view, so the app
// itself signs in, in the player's browser, if it was built to.
const desktop = () => window.PlaymateDesktop;
const desktopAuth = () => window.PlaymateDesktopAuth;

export function available(webClient) {
  if (android()) return true;
  if (desktop()) return !!desktopAuth();
  if (globalThis.chrome?.runtime?.id) return !!extension();
  return !!webClient;
}

// Loaded before the button is pressed: a popup must open on the press itself.
export function prepare(webClient) {
  if (android() || desktop() || globalThis.chrome?.runtime?.id || !webClient || document.getElementById("gsi")) return;
  const script = document.createElement("script");
  script.id = "gsi";
  script.src = "https://accounts.google.com/gsi/client";
  document.head.append(script);
}

// The extension gets whichever account Chrome has.
export function can_choose() {
  return !globalThis.chrome?.runtime?.id;
}

// The web app's token, kept for every tab until it expires, about an hour. One
// without the recordings' permission does not do where that is wanted.
function kept(files) {
  const held = JSON.parse(localStorage.getItem(TOKEN_KEY) || "null");
  return held && held.until > Date.now() && (!files || held.files) ? held.value : "";
}

// Whether a press anywhere could renew the token: only the web app needs one
export function renewable(webClient) {
  if (android() || desktop() || globalThis.chrome?.runtime?.id || !webClient) return false;
  return !!window.google?.accounts && !kept(false);
}

// Empty if there is none without asking the player and `ask` is false. `choose`
// lets the player pick an account, else it is that of `address`, if given.
// `files` asks for the recordings' permission too.
export function token(webClient, ask, choose, address, files) {
  if (android()) {
    // One question at a time, since there is one way for Android to answer
    const next = () => new Promise((resolve, reject) => {
      window.playmateToken = (value, error) => (error ? reject(new Error(error)) : resolve(value));
      android().token(ask, choose, address, files);
    });
    const turn = (window.playmateTurn || Promise.resolve()).then(next, next);
    window.playmateTurn = turn.catch(() => {});
    return turn;
  }
  if (desktopAuth()) {
    return desktopAuth().token(ask, choose, address, files).catch((error) => {
      throw new Error(error);
    });
  }
  if (extension()) {
    return new Promise((resolve, reject) => {
      const scopes = files ? [SCOPE, FILES] : [SCOPE];
      chrome.identity.getAuthToken({ interactive: ask, scopes }, (value) => {
        const error = chrome.runtime.lastError;
        if (value) resolve(value);
        else if (ask) reject(new Error(error?.message || "not signed in"));
        else resolve("");
      });
    });
  }
  const held = kept(files);
  if (!choose && held) return Promise.resolve(held);
  if (!ask) return Promise.resolve("");
  return new Promise((resolve, reject) => {
    if (!window.google?.accounts) return reject(new Error("Google's sign-in has not loaded"));
    google.accounts.oauth2.initTokenClient({
      client_id: webClient,
      scope: files ? `${SCOPE} ${FILES}` : SCOPE,
      ...(!choose && address && { login_hint: address }),
      callback: (answer) => {
        if (answer.error) return reject(new Error(answer.error));
        const until = Date.now() + (answer.expires_in - 60) * 1000;
        const granted = (answer.scope || "").split(" ").includes(FILES);
        const kept = { value: answer.access_token, until, files: granted };
        localStorage.setItem(TOKEN_KEY, JSON.stringify(kept));
        // The boxes of Google's question can be left unticked.
        if (files && !granted) reject(new Error("the permission for recordings was not given"));
        else resolve(answer.access_token);
      },
      error_callback: (error) => reject(new Error(error.type)),
    }).requestAccessToken(choose ? { prompt: "select_account" } : {});
  });
}

// Whether a sign-in under way can be given up here. The web's window says when it
// is closed, and the browser the desktop app opens does not.
export function cancellable() {
  return !!desktopAuth();
}

export function cancel() {
  desktopAuth()?.cancel();
}

export function forget_token(value) {
  localStorage.removeItem(TOKEN_KEY);
  if (android() && value) android().forget(value);
  // Empty when signing out without a token in hand, which forgets all the same
  desktopAuth()?.forget(value);
  if (extension() && value) chrome.identity.removeCachedAuthToken({ token: value }, () => {});
}

async function call(value, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${value}`, ...options.headers },
  });
  if (response.status === 401) forget_token(value);
  if (!response.ok) throw new Error(`Drive answered ${response.status}`);
  return response;
}

// Name, id and checksum of every file in the folder, newest first
export async function list(value) {
  const found = [];
  let page = "";
  do {
    const query = new URLSearchParams({
      spaces: "appDataFolder", pageSize: "1000", orderBy: "modifiedTime desc",
      fields: "nextPageToken,files(id,name,md5Checksum)", ...(page && { pageToken: page }),
    });
    const answer = await (await call(value, `${DRIVE}?${query}`)).json();
    for (const file of answer.files) found.push(file.name, file.id, file.md5Checksum || "");
    page = answer.nextPageToken;
  } while (page);
  return found;
}

// The account's id, address, name and picture
export async function who(value) {
  const about = await (await call(value, "https://www.googleapis.com/drive/v3/about?fields=user")).json();
  const { permissionId, emailAddress, displayName, photoLink } = about.user;
  return [permissionId, emailAddress || "", displayName || "", photoLink || ""];
}

export async function read(value, id) {
  return new Uint8Array(await (await call(value, `${DRIVE}/${id}?alt=media`)).arrayBuffer());
}

export async function create(value, name, data) {
  const metadata = JSON.stringify({ name, parents: ["appDataFolder"] });
  const body = new Blob([
    `--playmate\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    "--playmate\r\nContent-Type: application/octet-stream\r\n\r\n", data.slice(), "\r\n--playmate--",
  ]);
  const response = await call(value, `${UPLOAD}?uploadType=multipart&fields=md5Checksum`, {
    method: "POST", body, headers: { "Content-Type": "multipart/related; boundary=playmate" },
  });
  return (await response.json()).md5Checksum || "";
}

export async function update(value, id, data) {
  const url = `${UPLOAD}/${id}?uploadType=media&fields=md5Checksum`;
  const response = await call(value, url, { method: "PATCH", body: data.slice() });
  return (await response.json()).md5Checksum || "";
}

export async function remove(value, id) {
  await call(value, `${DRIVE}/${id}`, { method: "DELETE" });
}
