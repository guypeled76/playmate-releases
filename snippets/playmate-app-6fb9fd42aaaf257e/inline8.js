
const sockets = new Map();
// Ids of events already handed over, since every relay sends its own copy
const had = new Set();
let me = "", deliver = () => {}, heard = () => {}, batch = [], timer = 0;

export function listen(on_events, on_heard) { deliver = on_events; heard = on_heard; }

function flush() {
  clearTimeout(timer);
  timer = 0;
  if (batch.length) deliver(batch.splice(0));
}

export function disconnect(forget) {
  for (const socket of sockets.values()) socket.close();
  sockets.clear();
  batch = [];
  if (forget) had.clear();
}

function open(url, since) {
  const socket = new WebSocket(url);
  sockets.set(url, socket);
  socket.waiting = new Map();
  socket.addEventListener("open", () => {
    socket.send(JSON.stringify(["REQ", "playmate", { kinds: [1059], "#p": [me], since, limit: 2000 }]));
  });
  socket.addEventListener("message", ({ data }) => {
    if (sockets.get(url) !== socket || data.length > 200000) return;
    let message;
    try { message = JSON.parse(data); } catch { return; }
    const [kind, first, second] = message;
    if (kind === "EVENT" && second && !had.has(second.id)) {
      had.add(second.id);
      batch.push(JSON.stringify(second));
      timer ||= setTimeout(flush, 300);
    } else if (kind === "EOSE") {
      flush();
      heard();
    } else if (kind === "OK") {
      socket.waiting.get(first)?.(second === true);
    }
  });
}

// Opens what is closed. Another key starts afresh.
export function connect(urls, key, since) {
  if (key !== me) {
    disconnect(true);
    me = key;
  }
  for (const url of urls) {
    const socket = sockets.get(url);
    if (!socket || socket.readyState > WebSocket.OPEN) open(url, since);
  }
}

// Whether any relay took the event
export function publish(event) {
  const id = JSON.parse(event).id;
  const tries = [...sockets.values()].map((socket) => new Promise((resolve, reject) => {
    const give_up = setTimeout(() => reject(new Error("no answer")), 8000);
    socket.waiting.set(id, (taken) => {
      clearTimeout(give_up);
      socket.waiting.delete(id);
      taken ? resolve(true) : reject(new Error("refused"));
    });
    const send = () => socket.send(`["EVENT",${event}]`);
    if (socket.readyState === WebSocket.OPEN) send();
    else socket.addEventListener("open", send, { once: true });
  }));
  return Promise.any(tries).catch(() => false);
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

// The Android app's web view has no navigator.share. Computers keep to copying.
export function can_send() {
  return !!window.PlaymateShare?.send || (!!navigator.share && matchMedia("(pointer: coarse)").matches);
}

export function send(text) {
  if (window.PlaymateShare?.send) window.PlaymateShare.send(text);
  // Closing the share sheet rejects, which needs no telling.
  else navigator.share({ text }).catch(() => {});
}
