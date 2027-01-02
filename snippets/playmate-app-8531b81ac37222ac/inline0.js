
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

export async function capture(context, source, take) {
  await context.audioWorklet.addModule("capture.js");
  const node = new AudioWorkletNode(context, "capture", {
    numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit",
  });
  node.port.onmessage = ({ data }) => take(data);
  source.connect(node);
}

// The status, then the answer as text
async function ask(token, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...options.headers },
  });
  return [String(response.status), await response.text()];
}

export function drive(token, method, path, body) {
  return ask(token, DRIVE + path, {
    method,
    ...(body && { body, headers: { "Content-Type": "application/json" } }),
  });
}

export async function upload(token, metadata, data) {
  // A copy: the app's memory may move meanwhile
  const bytes = data.slice();
  const start = await fetch(`${UPLOAD}?uploadType=resumable&fields=id,name`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": "audio/mpeg",
    },
    body: metadata,
  });
  const session = start.headers.get("Location");
  if (!start.ok || !session) return [String(start.status), ""];
  const done = await fetch(session, { method: "PUT", body: bytes });
  return [String(done.status), await done.text()];
}

export async function download(token, id) {
  const response = await fetch(`${DRIVE}/${encodeURIComponent(id)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return [String(response.status), response.ok ? new Uint8Array(await response.arrayBuffer()) : null];
}

// A file open to anyone with its link, asked for without signing in
export async function download_shared(id, key) {
  const query = `alt=media&key=${encodeURIComponent(key)}`;
  const response = await fetch(`${DRIVE}/${encodeURIComponent(id)}?${query}`);
  return [String(response.status), response.ok ? new Uint8Array(await response.arrayBuffer()) : null];
}

export function address_of(data) {
  return URL.createObjectURL(new Blob([data.slice()], { type: "audio/mpeg" }));
}

export function revoke(address) { URL.revokeObjectURL(address); }

export function pause(ms) { return new Promise((done) => setTimeout(done, ms)); }

// The loudness of each part of an MP3, the loudest being 255
export async function peaks(data, count) {
  try {
    const audio = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(data.slice().buffer);
    const samples = audio.getChannelData(0);
    const size = Math.max(1, Math.floor(samples.length / count));
    const loudness = Array.from({ length: count }, (_, i) => {
      let sum = 0;
      for (let j = i * size; j < (i + 1) * size; j++) sum += (samples[j] || 0) ** 2;
      return Math.sqrt(sum / size);
    });
    const most = Math.max(...loudness) || 1;
    return Uint8Array.from(loudness, (v) => Math.round((255 * v) / most));
  } catch {
    return new Uint8Array(0);
  }
}

// Hands the file to another app, or else saves it where downloads go.
export async function send_file(name, data) {
  const bytes = data.slice();
  if (window.PlaymateShare?.sendFile) {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    window.PlaymateShare.sendFile(name, btoa(text));
    return "";
  }
  const file = new File([bytes], name, { type: "audio/mpeg" });
  if (navigator.canShare?.({ files: [file] }) && matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ files: [file] });
      return "";
    } catch (error) {
      if (error.name === "AbortError") return "";
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  return "Saved with your downloads.";
}
