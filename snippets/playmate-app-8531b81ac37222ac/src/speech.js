// Listens for short spoken phrases and writes them down with Whisper, on the
// device. The library and the model are fetched only once this is turned on.

const LIBRARY = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

const WORKER = `
import { pipeline } from "${LIBRARY}";
let recogniser;
const files = new Map();
onmessage = async ({ data }) => {
  try {
    if (data.load) {
      recogniser = await pipeline("automatic-speech-recognition", "onnx-community/whisper-" + data.load, {
        device: "wasm",
        dtype: "q8",
        progress_callback: (p) => {
          if (p.status !== "progress" || !p.total) return;
          files.set(p.file, [p.loaded, p.total]);
          const sum = [...files.values()].reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
          postMessage({ progress: sum });
        },
      });
      postMessage({ ready: true });
    } else {
      const { text } = await recogniser(data.audio, {
        language: data.language,
        task: "transcribe",
        max_new_tokens: 16,
      });
      postMessage({ text });
    }
  } catch (error) {
    postMessage({ failed: String(error) });
  }
};`;

// Cuts the microphone into blocks of a tenth of a second
const TAP = `registerProcessor("speech-tap", class extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Float32Array(1600); this.n = 0; }
  process([input]) {
    for (const sample of input[0] ?? []) {
      this.block[this.n++] = sample;
      if (this.n === 1600) { this.port.postMessage(this.block.slice()); this.n = 0; }
    }
    return true;
  }
});`;

const url = (code) => URL.createObjectURL(new Blob([code], { type: "text/javascript" }));

let running = null;
let failure = "";

// Why listening last failed, in the words of the browser
export const why = () => failure;

export function stop() {
  const run = running;
  running = null;
  run?.worker?.terminate();
  run?.stream?.getTracks().forEach((track) => track.stop());
  run?.context?.close().catch(() => {});
}

// `state` is told "loading" with the bytes so far and in all, "ready" or
// "failed". `muted` is true while the app itself is making sound.
export async function start(model, device, language, muted, heard, state) {
  stop();
  const run = (running = { busy: false, waiting: null });
  const fail = (why) => {
    if (running !== run) return;
    console.error("Voice commands:", why);
    failure = String(why?.message ?? why).slice(0, 200);
    stop();
    state("failed", 0, 0);
  };
  const send = () => {
    if (!run.ready || run.busy || !run.waiting) return;
    const audio = run.waiting;
    [run.busy, run.waiting] = [true, null];
    run.worker.postMessage({ audio, language }, [audio.buffer]);
  };
  state("loading", 0, 0);
  try {
    run.worker = new Worker(url(WORKER), { type: "module" });
    run.worker.onerror = (event) => fail(event.message || "the library could not be loaded");
    run.worker.onmessage = ({ data }) => {
      if (running !== run) return;
      if (data.progress) {
        state("loading", ...data.progress);
      } else if (data.ready) {
        run.ready = true;
        state("ready", 0, 0);
      } else if (data.failed) {
        fail(data.failed);
      } else {
        run.busy = false;
        heard(data.text);
        send();
      }
    };
    run.worker.postMessage({ load: model });

    // The same kind of microphone as the app plays with, so that neither
    // changes what the other hears
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    if (device) audio.deviceId = device;
    const stream = await navigator.mediaDevices.getUserMedia({ audio });
    if (running !== run) return stream.getTracks().forEach((track) => track.stop());
    run.stream = stream;
    const context = (run.context = new AudioContext({ sampleRate: 16000 }));
    await context.audioWorklet.addModule(url(TAP));
    if (running !== run) return;
    const tap = new AudioWorkletNode(context, "speech-tap");
    let before = [], blocks = [], quiet = 0, floor = 0.005, spoiled = false;
    tap.port.onmessage = ({ data }) => {
      const level = Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length);
      // Speech stands out from the room, whatever the room is like.
      const loud = level > Math.max(0.015, floor * 3);
      if (!blocks.length) {
        if (!loud) floor = floor * 0.95 + level * 0.05;
        before = [...before.slice(-2), data];
        if (loud && !muted()) [blocks, quiet, spoiled] = [[...before], 0, false];
        return;
      }
      blocks.push(data);
      spoiled ||= muted();
      quiet = loud ? 0 : quiet + 1;
      // A long sound is playing, not a command, and need not all be kept.
      if (blocks.length > 40) [spoiled, blocks] = [true, blocks.slice(-10)];
      if (quiet < 5) return;
      const spoken = (blocks.length - quiet) / 10;
      if (!spoiled && spoken >= 0.3 && spoken <= 3) {
        const audio = new Float32Array(blocks.length * 1600);
        blocks.forEach((block, i) => audio.set(block, i * 1600));
        // Only the latest is worth waiting for.
        run.waiting = audio;
        send();
      }
      [blocks, before] = [[], []];
    };
    context.createMediaStreamSource(stream).connect(tap);
    // A page not yet touched may not be allowed sound until it is.
    const wake = () => context.state === "suspended" && context.resume();
    addEventListener("pointerdown", wake);
    wake();
  } catch (error) {
    fail(error);
  }
}

// What was understood, over whatever is on the screen
export function show(text) {
  document.querySelector(".voice-heard")?.remove();
  const note = document.createElement("p");
  note.className = "notice voice-heard";
  note.setAttribute("role", "status");
  note.textContent = text;
  document.body.append(note);
  setTimeout(() => note.remove(), 2000);
}
