
const NAME = "playmate", STORE = "files";

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = work(transaction.objectStore(STORE));
    transaction.oncomplete = () => { db.close(); resolve(request && request.result); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}

export function put_file(id, data) {
  // A view of the app's memory, which may move while the database is opened
  const copy = data.slice();
  return run("readwrite", (s) => s.put(copy, id));
}
export function get_file(id) { return run("readonly", (s) => s.get(id)); }
export function delete_file(id) { return run("readwrite", (s) => s.delete(id)); }

// So that the browser does not clear the library when the disk runs low
export async function persist() {
  if (!navigator.storage || !navigator.storage.persist) return false;
  return (await navigator.storage.persisted()) || navigator.storage.persist();
}

function encode(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

function decode(text) {
  const raw = atob(text), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export async function export_backup(snapshot, name) {
  const db = await open();
  const all = await new Promise((resolve, reject) => {
    const store = db.transaction(STORE).objectStore(STORE), keys = store.getAllKeys(), values = store.getAll();
    values.onsuccess = () => resolve(keys.result.map((key, i) => [key, values.result[i]]));
    values.onerror = () => reject(values.error);
  });
  db.close();
  const data = JSON.parse(snapshot), files = {};
  // Only this library's: the store is shared by every account on the device.
  const mine = new Set(data.library.own.map((own) => own.id));
  for (const [key, value] of all) if (mine.has(key)) files[key] = encode(new Uint8Array(value));
  const text = JSON.stringify({ ...data, files });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

// Stores the backup's files, those that are not here yet, and gives back the
// rest of it.
export async function import_backup(file) {
  const { files, ...backup } = JSON.parse(await file.text());
  if (backup.playmate !== 1) throw new Error("not a Instroomate library");
  for (const [key, value] of Object.entries(files || {})) {
    if ((await get_file(key)) === undefined) await put_file(key, decode(value));
  }
  return JSON.stringify(backup);
}
