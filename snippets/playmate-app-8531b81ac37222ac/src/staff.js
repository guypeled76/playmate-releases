// Draws a staff with Verovio, which is a file of its own and large, so it is
// fetched once, after the app has started.

const ENGINE = "verovio/verovio-6.5.0.js";
const SVG = "http://www.w3.org/2000/svg";
// The library's units between two lines of the staff
const SPACE = 180;

let engine;

export function load() {
  engine ??= new Promise((done, failed) => {
    const script = document.createElement("script");
    script.src = ENGINE;
    script.onload = () => {
      const { module, toolkit } = window.verovio;
      const ready = () => {
        const kit = new toolkit();
        kit.setOptions({
          breaks: "none",
          header: "none",
          footer: "none",
          adjustPageWidth: true,
          adjustPageHeight: true,
          svgViewBox: true,
          pageMarginLeft: 0,
          pageMarginRight: 0,
          pageMarginTop: 20,
          pageMarginBottom: 30,
          lyricSize: 4.5,
          lyricTopMinMargin: 3,
          lyricWordSpace: 3.5,
          fingeringScale: 1,
        });
        done(kit);
      };
      if (module.calledRun) ready();
      else module.onRuntimeInitialized = ready;
    };
    script.onerror = () => {
      // The next staff tries again.
      engine = undefined;
      script.remove();
      failed(new Error("the staff could not be loaded"));
    };
    document.head.append(script);
  });
  return engine;
}

// Puts the music into `host`, as a page that stands still. False if the host
// has gone meanwhile.
export async function draw(host, xml, pictures) {
  const kit = await load();
  if (!host.isConnected) return false;
  if (!host.following) {
    host.following = true;
    run(host);
  }
  host.staff = undefined;
  host.resized?.disconnect();
  page(host, kit, xml, pictures);
  // Laid out again when the screen changes, as when the phone is turned, or
  // when much of the room is taken. Small changes leave the music as it is.
  const room = () => [host.clientWidth, window.innerWidth, window.innerHeight, host.clientHeight];
  let had = room();
  let waiting;
  host.resized = new ResizeObserver(() => {
    // Drawing a long song takes a while, so not before the size has settled.
    clearTimeout(waiting);
    waiting = setTimeout(() => {
      const has = room();
      if (!host.isConnected || has.every((size, i) => Math.abs(size - had[i]) <= (i === 3 ? 40 : 0))) return;
      had = has;
      const now = host.staff?.now ?? -1;
      page(host, kit, xml, pictures);
      mark(host, now);
    }, 250);
  });
  host.resized.observe(host);
  return true;
}

// Drawings are wider than notes, which then stand further apart.
const roomy = (pictures) => ({ spacingLinear: pictures.some(Boolean) ? 0.45 : 0.25 });

// Draws the music, and leaves it in `view`.
function engrave(kit, xml, options) {
  kit.setOptions(options);
  kit.loadData(xml);
  const view = document.createElement("div");
  view.className = "staff-view";
  view.innerHTML = kit.renderToSVG(1);
  view.firstElementChild.classList.add("staff-music");
  return view;
}

// Each note with what belongs to it: what is tied to it, and its fingering
function dress(inner, xml, pictures) {
  const notes = [];
  for (const part of inner.querySelectorAll("g.note")) {
    const id = /^n(\d+)/.exec(part.id);
    if (id) (notes[+id[1]] ??= []).push(part);
  }
  // Fingerings are apart from their notes, but in the same order, and a note
  // may have several.
  const fingered = [...new DOMParser().parseFromString(xml, "text/xml").querySelectorAll("note")].flatMap(
    (note) => [...note.querySelectorAll("fingering")].map(() => +note.id.slice(1)),
  );
  const ways = [];
  inner.querySelectorAll("g.fing").forEach((way, i) => (ways[fingered[i]] ??= []).push(way));

  // Everything is measured before anything is changed, or the browser would
  // lay the music out again for every note.
  const staves = new Map();
  const measured = notes.map(([first], index) => {
    const staff = first.closest("g.staff");
    if (!staves.has(staff)) staves.set(staff, staff.querySelector(":scope > path").getBBox().y);
    return {
      box: first.querySelector("g.notehead").getBBox(),
      top: staves.get(staff),
      bottom: pictures[index] && Math.max(...ways[index].map((line) => line.getBBox()).map((box) => box.y + box.height)),
    };
  });

  const drawings = new Map();
  measured.forEach(({ box, top, bottom }, index) => {
    const [first] = notes[index];
    if (pictures[index]) {
      if (!drawings.has(pictures[index])) drawings.set(pictures[index], drawing(pictures[index]));
      hang(first, box, bottom, drawings.get(pictures[index]));
      ways[index].forEach((line) => line.remove());
    } else {
      notes[index].push(...(ways[index] ?? []));
    }
    const ask = document.createElementNS(SVG, "text");
    ask.setAttribute("class", "ask");
    ask.setAttribute("x", box.x + box.width / 2);
    ask.setAttribute("y", top + SPACE * 2.7);
    ask.setAttribute("text-anchor", "middle");
    ask.textContent = "?";
    first.append(ask);
    // The name, and the number after it, which is quieter. The library splits
    // a text at its accidentals.
    const text = first.querySelector("g.verse tspan.text");
    if (text) {
      const parts = [...text.children];
      const [name, ...number] = parts.map((part) => part.textContent).join("").split(/\s+/);
      const way = document.createElementNS(SVG, "tspan");
      way.setAttribute("class", "way");
      way.textContent = number.length ? "\u00a0" + number.join(" ") : "";
      parts[0].replaceChildren(name, way);
      parts.slice(1).forEach((part) => part.remove());
    }
    // One under the other
    const words = [...first.querySelectorAll("g.verse text")];
    for (const word of words) word.setAttribute("x", words[0].getAttribute("x"));
  });
  return notes;
}

// A drawing read once, to be copied to each note that has it
function drawing(picture) {
  const parsed = new DOMParser().parseFromString(picture, "image/svg+xml").documentElement;
  return document.importNode(parsed, true);
}

// Puts a drawing where the lines of text that held its place were.
function hang(note, head, bottom, picture) {
  const copy = picture.cloneNode(true);
  const [, , width, height] = copy.getAttribute("viewBox").split(" ").map(Number);
  // A hundred of its units are a space of the staff.
  const scale = SPACE / 100;
  copy.setAttribute("class", "picture");
  copy.setAttribute("x", head.x + head.width / 2 - (width * scale) / 2);
  // Clear of the note under it
  copy.setAttribute("y", bottom - height * scale - SPACE * 0.3);
  copy.setAttribute("width", width * scale);
  copy.setAttribute("height", height * scale);
  note.append(copy);
}

// Draws the music into `host` with `gap` pixels between two lines of the staff,
// and measures what came of it.
function lay(host, kit, xml, pictures, gap) {
  // The library's page is measured in tenths of the units inside it.
  const unit = SPACE / 10;
  const view = engrave(kit, xml, {
    breaks: "auto",
    pageWidth: Math.max(300, Math.round((host.clientWidth / gap) * unit)),
    pageHeight: 60000,
    ...roomy(pictures),
    // Tablature stands close under its staff.
    spacingStaff: xml.includes("<staves>") ? 4 : 12,
    spacingSystem: 3,
  });
  const outer = view.firstElementChild;
  host.replaceChildren(view);
  const inner = outer.querySelector("svg.definition-scale");
  const [width, height] = outer.getAttribute("viewBox").split(" ").slice(2).map(Number);
  const [, , innerWidth] = inner.getAttribute("viewBox").split(" ").map(Number);
  const scale = gap / unit;
  const size = (tall) => {
    outer.setAttribute("viewBox", `0 0 ${width} ${tall}`);
    outer.setAttribute("width", width * scale);
    outer.setAttribute("height", tall * scale);
  };
  // Keeps its size when the outer drawing is cut shorter.
  inner.setAttribute("width", width);
  inner.setAttribute("height", height);
  size(height);
  const notes = dress(inner, xml, pictures);
  const systems = [...inner.querySelectorAll("g.system")];
  const origin = outer.getBoundingClientRect().top;
  // A drawing may stand higher than the box of its line tells.
  const top = (part) => part.getBoundingClientRect().top - origin;
  const starts = systems.map((system) => Math.min(...[system, ...system.querySelectorAll(".picture")].map(top)));
  const all = height * scale;
  const ends = [...starts.slice(1), all];
  const tallest = Math.max(...ends.map((end, line) => end - starts[line]));
  // From pixels to the units the lines are placed in
  const units = scale / (innerWidth / width);
  return { gap, view, inner, notes, systems, starts, all, tallest, scale, size, units };
}

// As many lines as the width asks for, smaller if that makes all of it fit.
// Music too long for that is read in pages: nothing changes until the last note
// of a page, and the line that comes next shows faintly below it.
function page(host, kit, xml, pictures) {
  const usual = Math.min(20, Math.max(11, Math.min(window.innerWidth, window.innerHeight) * 0.029));
  let laid = lay(host, kit, xml, pictures, usual);
  // A card grows with its tablature, so all of it shows and there are no pages.
  const room = host.closest(".card-staff.tab") ? Infinity : host.clientHeight || window.innerHeight / 2;
  // Each drawing takes a while for a long song, so the size is reckoned from
  // the one before rather than searched for. Short music that is nearly there
  // is tried smaller: its height goes with the square of the size.
  if (laid.all > room && laid.all <= room * 2.2 && laid.notes.length <= 80) {
    const smaller = lay(host, kit, xml, pictures, Math.max(9, usual * Math.sqrt(room / laid.all) * 0.95));
    if (smaller.all <= room) laid = smaller;
    else host.replaceChildren(laid.view);
  }
  // Long music needs two lines in view, to read ahead; one line has to fit
  // whatever else does. The height of a line goes with the size.
  if (laid.all > room && laid.tallest * 2 > room) {
    const gap = Math.max(9, ((laid.gap * room) / (laid.tallest * 2)) * 0.97);
    if (gap < laid.gap) laid = lay(host, kit, xml, pictures, gap);
  }
  if (laid.tallest > room && laid.gap > 8) {
    laid = lay(host, kit, xml, pictures, Math.max(8, ((laid.gap * room) / laid.tallest) * 0.97));
  }

  const { view, inner, notes, systems, starts, all, tallest, scale, size, units } = laid;
  const places = notes.map(([first]) => systems.indexOf(first.closest("g.system")));
  host.staff = { notes, places, at: 0, now: -1 };
  if (all <= room) return;

  // The lines of a page, and below them the first of the next one
  const count = Math.max(1, Math.floor(room / tallest) - 1);
  size(Math.min(room, tallest * (count + 1)) / scale);
  // A line moved up or down may leave the drawing as it was made.
  inner.style.overflow = "visible";
  host.staff.show = (line) => {
    const first = Math.floor(line / count) * count;
    systems.forEach((system, i) => {
      const slot = i - first;
      const on = slot >= 0 && slot <= count;
      system.style.display = on ? "" : "none";
      system.style.opacity = slot === count ? 0.3 : "";
      if (on) system.setAttribute("transform", `translate(0, ${(slot * tallest - starts[i]) / units})`);
    });
  };
  host.staff.show(0);
}

// Sends the line from note `note` to the next one, over `seconds`. -1 takes it
// away. What it already does goes on undisturbed.
export function follow(host, note, seconds, delay) {
  const had = host.head;
  if (had && had.note === note && had.seconds === seconds) return;
  host.head = { note, seconds, since: performance.now() + delay * 1000 };
}

// Moves the line, for as long as the staff is there.
function run(host) {
  if (!host.isConnected) return;
  requestAnimationFrame(() => run(host));
  const { staff, head } = host;
  if (!staff) return;
  staff.line ??= playhead();
  const from = head && staff.notes[head.note]?.[0];
  if (!from) {
    staff.line.remove();
    return;
  }
  // A line of music runs from its first staff line to its last.
  const system = from.closest("g.system");
  const bars = [...system.querySelectorAll("g.staff > path")].map((path) => path.getBBox());
  const top = Math.min(...bars.map((box) => box.y));
  const bottom = Math.max(...bars.map((box) => box.y));
  const middle = (note) => {
    const box = note.querySelector("g.notehead").getBBox();
    return box.x + box.width / 2;
  };
  const next = staff.notes[head.note + 1]?.[0];
  // The last of a line leads to its end.
  const end =
    next && next.closest("g.system") === system ? middle(next) : Math.max(...bars.map((box) => box.x + box.width));
  const passed = head.seconds ? (performance.now() - head.since) / (head.seconds * 1000) : 0;
  const x = middle(from) + (end - middle(from)) * Math.min(1, Math.max(0, passed));
  staff.line.setAttribute("x", x - SPACE * 0.1);
  staff.line.setAttribute("y", top - SPACE);
  staff.line.setAttribute("height", bottom - top + SPACE * 2);
  if (staff.line.parentNode !== system) system.append(staff.line);
}

function playhead() {
  const line = document.createElementNS(SVG, "rect");
  line.setAttribute("class", "playhead");
  line.setAttribute("width", SPACE * 0.2);
  line.setAttribute("rx", SPACE * 0.1);
  return line;
}

// Colours the notes before `at`, and `at` itself. -1 marks none, and the page
// stays as it is.
export function mark(host, at) {
  const staff = host.staff;
  if (!staff) return;
  const { notes, places } = staff;
  const each = (index, name, on) => notes[index]?.forEach((part) => part.classList.toggle(name, on));
  const got = Math.max(at, 0);
  for (let i = Math.min(got, staff.at); i < Math.max(got, staff.at); i++) each(i, "got", i < got);
  each(staff.now, "now", false);
  each(at, "now", true);
  staff.at = got;
  staff.now = at;
  if (at >= 0) staff.show?.(places[Math.min(at, places.length - 1)] ?? 0);
}
