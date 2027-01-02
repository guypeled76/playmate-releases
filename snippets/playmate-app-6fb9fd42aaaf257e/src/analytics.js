// Google Analytics, unless the player turned it off. The site and the Android
// app load Google's tag. The Mac app's address is not a web one, which the tag
// will not send from, so it posts to the Measurement Protocol itself.
// See docs/ANALYTICS.md.

// Sent in place of the real address, which can name a song or a friend
const PAGE = "https://guypeled76.github.io/playmate-releases/";
const SHOWN = { page_location: PAGE, page_referrer: "", page_title: "Instroomate" };
const CLIENT = "playmate-analytics-client";

let id = "", secret = "", loaded = false, session = 0;

function how() {
  if (!id) return null;
  const { protocol, hostname } = location;
  if (protocol === "tauri:") return secret ? "direct" : null;
  // Not while developing, nor in the browser extension, which may not load scripts
  const web = protocol === "https:" || protocol === "http:";
  return web && hostname !== "localhost" && hostname !== "127.0.0.1" ? "tag" : null;
}

// Whether this build, running here, can send anything
export function setup(measurement, api) {
  id = measurement;
  secret = api;
  return !!how();
}

function load() {
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag("consent", "default", {
    analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied",
  });
  // Before "js", so it covers the page view the tag sends by itself, whatever
  // send_page_view says
  window.gtag("set", SHOWN);
  window.gtag("js", new Date());
  window.gtag("config", id, {
    ...SHOWN, send_page_view: false,
    allow_google_signals: false, allow_ad_personalization_signals: false,
  });
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://www.googletagmanager.com/gtag/js?id=" + id;
  document.head.appendChild(script);
  loaded = true;
}

export function send(name, params) {
  const way = how();
  if (way === "tag") {
    window["ga-disable-" + id] = false;
    if (!loaded) load();
    window.gtag("event", name, { ...JSON.parse(params), ...SHOWN });
  } else if (way === "direct") {
    let client = localStorage.getItem(CLIENT);
    if (!client) localStorage.setItem(CLIENT, (client = crypto.randomUUID()));
    session = session || Math.floor(Date.now() / 1000);
    const event = {
      name,
      // The last two are what Google needs to count a user as active
      params: { ...JSON.parse(params), page_location: PAGE, session_id: session, engagement_time_msec: 1 },
    };
    const query = new URLSearchParams({ measurement_id: id, api_secret: secret });
    fetch("https://www.google-analytics.com/mp/collect?" + query, {
      method: "POST", mode: "no-cors", keepalive: true,
      body: JSON.stringify({ client_id: client, events: [event] }),
    }).catch(() => {}); // Lost when offline
  }
}

// Stops sending, and forgets who this device was
export function stop() {
  window["ga-disable-" + id] = true;
  localStorage.removeItem(CLIENT);
  session = 0;
  const domains = ["", "; domain=" + location.hostname, "; domain=." + location.hostname];
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0].trim();
    if (name !== "_ga" && !name.startsWith("_ga_")) continue;
    for (const domain of domains) document.cookie = name + "=; max-age=0; path=/" + domain;
  }
}
