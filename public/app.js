import { h } from "./dom.js";
import { fileToJpeg, openCamera } from "./camera.js";

const app = document.getElementById("app");
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
// crypto.randomUUID bestaat alleen via https; op een lokaal http-adres is er wel getRandomValues.
const newToken = () => crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))]
  .map((b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0")).join("");
let token = store.get("pc_token");
if (!token) store.set("pc_token", (token = newToken()));

let config, timer, shown = "", generation = 0, installPrompt;
const images = new Map();
const threads = new Map(); // laatst opgehaalde reacties per woord
const openThreads = new Set(); // eerdere woorden waarvan de reacties openstaan
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; });

async function api(path, { method = "GET", json, photo } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(json && { "content-type": "application/json" }), ...(photo && { "content-type": "image/jpeg" }) },
    body: json ? JSON.stringify(json) : photo,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Er ging iets mis."), { status: res.status });
  return data;
}

let toastTimer;
function toast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 4000);
}
async function run(action) {
  try { await action(); return true; } catch (e) { toast(e.message); return false; }
}

function image(group, photo, cls) {
  const el = h("img", { class: cls, alt: "Ingestuurde foto" });
  if (!images.has(photo))
    images.set(photo, fetch(`/api/groups/${group}/photos/${photo}`, { headers: { authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => URL.createObjectURL(b)));
  images.get(photo).then((src) => (el.src = src), () => { images.delete(photo); el.alt = "Foto niet meer beschikbaar"; });
  return el;
}

const field = (placeholder, max, value = "") => h("input", { type: "text", placeholder, maxlength: max, value, autocomplete: "off" });
const section = (title, ...children) => h("section", {}, title && h("h2", {}, title), ...children);
const form = (button, onsubmit, ...children) => {
  const submit = h("button", { class: "big" }, button);
  return h("form", { onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true;
    await run(onsubmit);
    submit.disabled = false;
  } }, ...children, submit);
};
const duration = (ms) => {
  const m = Math.max(0, Math.ceil(ms / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} u ${m % 60} min` : `${m} min`;
};
const when = (ms) => new Date(ms).toLocaleString("nl-NL", { weekday: "short", hour: "2-digit", minute: "2-digit" });
// Het deelmenu van de telefoon bestaat alleen via https. Anders: link tonen en meteen kopiëren.
async function share(url, title, whatsapp = false) {
  if (navigator.share) return navigator.share({ title, url }).catch(() => {});
  const link = h("input", { type: "text", readonly: true, value: url, "aria-label": "Link", onclick: () => link.select() });
  const status = h("p", { class: "muted", role: "status" });
  const copy = () => {
    link.focus();
    link.setSelectionRange(0, url.length);
    // execCommand is verouderd, maar werkt als enige ook via http.
    status.textContent = document.execCommand("copy") ? "Link gekopieerd. Plak hem in een bericht." : "Houd de link ingedrukt om hem te kopiëren.";
  };
  const dialog = h("dialog", { onclose: () => dialog.remove() }, h("h2", {}, title), link, status,
    h("button", { class: "big", onclick: copy }, "Kopieer link"),
    whatsapp && h("a", { class: "button", href: `https://wa.me/?text=${encodeURIComponent(`${title}: ${url}`)}`, target: "_blank", rel: "noopener" }, "Stuur via WhatsApp"),
    h("button", { class: "big plain", onclick: () => dialog.close() }, "Sluiten"));
  document.body.append(dialog);
  dialog.showModal();
  copy();
}

// ---------- start ----------
// Een knop die pas na een tik plaatsmaakt voor het onderdeel zelf.
function reveal(label, cls, build) {
  const button = h("button", { class: `big reveal ${cls}`, onclick: () => {
    const panel = build(h("button", { class: "big plain", type: "button", onclick: () => { panel.replaceWith(button); button.focus(); } }, "Annuleren"));
    button.replaceWith(panel);
  } }, label);
  return button;
}

function newGroup(cancel) {
  const name = field("Jouw naam", 20, store.get("pc_name") || "");
  const groupName = field("Naam van de groep", 40);
  const isPublic = h("input", { type: "checkbox" });
  const widget = h("div");
  let turnstileToken = "", widgetId;
  const panel = section("Nieuwe groep", form("Groep aanmaken", async () => {
    store.set("pc_name", name.value.trim());
    try {
      const { id } = await api("/groups", { method: "POST", json: { name: groupName.value, player: name.value, isPublic: isPublic.checked, turnstile: turnstileToken } });
      location.hash = `#/g/${id}`;
    } catch (e) {
      if (widgetId !== undefined) window.turnstile.reset(widgetId);
      throw e;
    }
  }, name, groupName, h("label", { class: "check" }, isPublic, "Open groep: zichtbaar in de lijst, meedoen na jouw akkoord"), widget), cancel);
  if (config.turnstile) run(async () => {
    await loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit")
      .catch(() => { throw new Error("De botcontrole kon niet laden. Probeer het opnieuw."); });
    if (panel.isConnected)
      widgetId = window.turnstile.render(widget, { sitekey: config.turnstile, callback: (t) => (turnstileToken = t) });
  });
  return panel;
}

function restorePlayer(cancel) {
  const link = field("Plak hier je herstellink", 200);
  return section("Herstellen", h("p", { class: "muted" }, "Bewaar je persoonlijke link om op een ander toestel (of in de app op je beginscherm) verder te spelen. Deel hem met niemand."),
    h("button", { class: "plain small", onclick: () => run(() => share(`${location.origin}/#/herstel/${token}`, "Mijn PictureCheck-herstellink")) }, "Bewaar mijn herstellink"),
    form("Herstellen", async () => {
      const found = link.value.match(/#\/herstel\/([0-9a-f-]{36})/);
      if (!found) throw new Error("Dit is geen herstellink.");
      location.hash = `#/herstel/${found[1]}`;
    }, link), cancel);
}

async function home() {
  const gen = generation;
  const [mine, open] = await Promise.all([api("/mine"), api("/public")]);
  if (gen !== generation) return;
  const others = open.filter((g) => !mine.some((m) => m.id === g.id));
  app.replaceChildren(
    mine.length ? section("Mijn groepen", mine.map((g) => h("div", { class: "row" },
      h("a", { href: `#/g/${g.id}` }, g.name), g.status === "pending" && h("span", { class: "muted" }, "wacht op akkoord")))) : "",
    reveal("Nieuwe groep", "", newGroup),
    section("Open groepen", others.length
      ? others.map((g) => h("div", { class: "row" }, h("a", { href: `#/g/${g.id}` }, g.name), h("span", { class: "muted" }, `${g.players} spelers`)))
      : h("p", { class: "muted" }, "Er zijn nog geen open groepen.")),
    reveal("Herstellen", "plain", restorePlayer),
  );
}
const scripts = new Map();
function loadScript(src) {
  if (!scripts.has(src)) scripts.set(src, new Promise((resolve, reject) => {
    document.head.append(h("script", { src, onload: resolve, onerror: () => { scripts.delete(src); reject(); } }));
  }));
  return scripts.get(src);
}

// ---------- groep ----------
async function groupPage(id) {
  const gen = generation;
  let data;
  try {
    data = await api(`/groups/${id}`);
  } catch (e) {
    if (e.status !== 403) throw e;
    const invite = await api(`/groups/${id}/invite`);
    if (gen !== generation) return;
    return joinPage(id, invite);
  }
  if (gen !== generation) return;
  // Niet opnieuw tekenen als er niets veranderd is of iemand aan het typen is.
  const snapshot = JSON.stringify({ ...data, now: data.word ? Math.floor(data.now / 60000) : 0 });
  const typing = [...app.querySelectorAll("input[type=text]")].some((el) => el.value);
  if (snapshot === shown || (shown && typing)) return;
  shown = snapshot;
  render(id, data);
}

function joinPage(id, invite) {
  const key = `join:${invite.status}`;
  if (shown === key) return;
  shown = key;
  if (invite.status === "pending")
    return app.replaceChildren(h("h1", {}, invite.name), section("Even geduld", h("p", {}, "Je aanvraag ligt bij de spelleider.")));
  if (invite.status === "removed")
    return app.replaceChildren(h("h1", {}, invite.name), section("", h("p", {}, "Je bent uit deze groep verwijderd.")));
  const name = field("Jouw naam", 20, store.get("pc_name") || "");
  app.replaceChildren(h("h1", {}, invite.name), section("Meedoen", form(invite.isPublic ? "Vraag om mee te doen" : "Meedoen", async () => {
    store.set("pc_name", name.value.trim());
    await api(`/groups/${id}/join`, { method: "POST", json: { player: name.value } });
    shown = "";
    await refresh();
  }, name)));
}

function render(id, data) {
  const { group, me, word, players, photos, requests, history } = data;
  const nameOf = (pid) => players.find((p) => p.id === pid)?.name ?? "Oud-speler";
  const act = (path, options) => run(async () => { await api(`/groups/${id}${path}`, options); shown = ""; await refresh(); });
  const sendPhoto = (blob, hold) => act(`/photos${hold ? "?hold=1" : ""}`, { method: "POST", photo: blob });
  const picker = h("input", { type: "file", accept: "image/*", hidden: true, onchange: () =>
    picker.files[0] && run(async () => openCamera(word.word, sendPhoto, await fileToJpeg(picker.files[0]))) });
  const reportButton = (photo, maker, { reports, myReport: mine, penalty }, won) => h("button", {
    class: `small ${mine ? "on" : "plain"}`, "aria-pressed": String(mine),
    onclick: () => {
      if (mine || confirm(`Foto van ${maker} melden als fake? Bij ${data.reportsNeeded} ${data.reportsNeeded === 1 ? "melding" : "meldingen"} kost dat ${maker} ${penalty} punten${won ? " en vervallen de punten van deze foto" : ""}.`))
        act(`/photos/${photo}/report`, { method: "POST", json: { fake: !mine } });
    },
  }, `🚩 Fake ${reports}/${data.reportsNeeded}`);
  const outcome = (w) => w.status === "won" ? `${nameOf(w.winnerId)} +${w.points}`
    : w.status === "fake" ? `${nameOf(w.winnerId)}: fake! ${w.points}` : "niet gehaald";
  const thread = (wordId) => {
    const list = h("div");
    const draw = () => list.replaceChildren(...(threads.get(wordId) ?? []).map((c) => h("div", { class: "comment" },
      h("p", {}, h("strong", {}, c.name), h("span", { class: "muted" }, ` ${when(c.created)}`), h("br"), c.text),
      (c.playerId === me.id || me.isHost) && h("button", { class: "small plain", "aria-label": `Verwijder reactie van ${c.name}`, onclick: () => {
        if (confirm("Deze reactie verwijderen?")) act(`/comments/${c.id}`, { method: "DELETE" });
      } }, "✕"))));
    draw();
    api(`/groups/${id}/words/${wordId}/comments`).then((found) => { threads.set(wordId, found); draw(); }, () => {});
    const input = field("Schrijf een reactie", 300);
    return h("div", { class: "thread" }, list, form("Plaats reactie", async () => {
      await api(`/groups/${id}/words/${wordId}/comments`, { method: "POST", json: { text: input.value } });
      input.value = "";
      shown = "";
      await refresh();
    }, input));
  };
  const parts = [h("h1", {}, group.name)];

  if (requests.length) parts.push(section("Willen meedoen", requests.map((p) => h("div", { class: "row" }, h("span", {}, p.name),
    h("div", { class: "actions" },
      h("button", { class: "small", onclick: () => act(`/players/${p.id}`, { method: "POST", json: { action: "accept" } }) }, "Akkoord"),
      h("button", { class: "small plain", onclick: () => act(`/players/${p.id}`, { method: "POST", json: { action: "remove" } }) }, "Weiger"))))));

  if (word) {
    const left = word.expires - data.now;
    parts.push(section("",
      h("p", { class: "muted center" }, `Gekozen door ${nameOf(word.chosenBy)}`),
      h("p", { class: "word" }, word.word),
      h("p", { class: "muted center" }, left > 0 ? `Nog ${duration(left)}` : "De tijd is om, de foto's worden nog beoordeeld"),
      left > 0 && h("p", { class: "center" }, h("strong", {}, `Nu ${word.points} ${word.points === 1 ? "punt" : "punten"}`),
        word.next && `, over ${duration(word.next.at - data.now)} ${word.next.points}`),
      word.canSubmit && h("button", { class: "big", onclick: () => openCamera(word.word, sendPhoto) }, "📸 Maak een foto"),
      word.canSubmit && !config.cameraRequired && [picker, h("button", { class: "big plain", onclick: () => picker.click() }, "Kies een foto")],
      word.chosenBy === me.id && h("p", { class: "muted center" }, "Jouw woord: de anderen zijn aan zet.")));
    if (word.held) parts.push(section("🃏 Je pokert",
      image(id, word.held, "photo"),
      h("p", { class: "muted" }, "Alleen jij ziet deze foto. Later insturen levert meer punten op, maar wint een ander eerder of is de tijd om, dan krijg je niets."),
      left > 0 && h("button", { class: "big", onclick: () => act(`/photos/${word.held}/submit`, { method: "POST" }) }, "Nu insturen"),
      h("button", { class: "big plain", onclick: () => {
        if (confirm("Deze foto weggooien? Je kunt daarna een nieuwe maken.")) act(`/photos/${word.held}`, { method: "DELETE" });
      } }, "Weggooien")));
  } else if (data.canChoose) {
    const input = field("Bijvoorbeeld: zwaan", 40);
    parts.push(section("Jij mag het woord kiezen", form("Start", async () => {
      await api(`/groups/${id}/words`, { method: "POST", json: { word: input.value } });
      input.value = "";
      shown = "";
      await refresh();
    }, input)));
  } else {
    parts.push(section("", h("p", { class: "center" }, `Wachten op ${nameOf(group.pickerId)} voor een nieuw woord.`)));
  }

  for (const p of photos) {
    const own = p.playerId === me.id;
    const vote = (up) => act(`/photos/${p.id}/vote`, { method: "POST", json: { up } });
    parts.push(section(own ? "Jouw foto" : `Foto van ${nameOf(p.playerId)}`,
      image(id, p.id, "photo"),
      !p.inReview ? h("p", { class: "muted" }, "In de wachtrij achter een eerdere foto.")
        : [h("p", { class: "muted" }, "Zie je het woord én een pink? Zonder stemmen beslist de tijd: na 2 uur goedgekeurd."),
          own ? h("p", {}, `👍 ${p.up}   👎 ${p.down}`)
            : h("div", { class: "votes" },
              h("button", { class: p.myVote === true ? "on" : "plain", onclick: () => vote(true) }, `👍 ${p.up}`),
              h("button", { class: p.myVote === false ? "on" : "plain", onclick: () => vote(false) }, `👎 ${p.down}`))],
      own ? p.reports > 0 && h("p", { class: "muted" }, `🚩 ${p.reports} van ${data.reportsNeeded} meldingen dat dit een fake is.`)
        : h("p", {}, reportButton(p.id, nameOf(p.playerId), p))));
  }

  if (word) parts.push(section(`Reacties op "${word.word}"`, thread(word.id)));

  parts.push(section("Stand", players.map((p, i) => h("div", { class: "row" },
    h("span", {}, `${i + 1}. ${p.name}${p.id === group.hostId ? " ★" : ""}${p.id === me.id ? " (jij)" : ""}`),
    h("div", { class: "actions" }, h("strong", {}, `${p.score}`),
      me.isHost && p.id !== me.id && h("button", { class: "small plain", "aria-label": `Verwijder ${p.name}`, onclick: () => {
        if (confirm(`${p.name} uit de groep verwijderen?`)) act(`/players/${p.id}`, { method: "POST", json: { action: "remove" } });
      } }, "✕"))))));

  parts.push(section("",
    h("button", { class: "big", onclick: () => run(() => share(`${location.origin}/#/g/${id}`, `Speel mee met ${group.name}`, true)) }, "Nodig anderen uit"),
    !group.isPublic && h("p", { class: "muted" }, "Besloten groep: iedereen met de link kan meedoen."),
    h("button", { class: "big plain", onclick: () => run(async () => { await togglePush(id, me.push); shown = ""; await refresh(); }) },
      me.push ? "Meldingen uitzetten" : "🔔 Meldingen aanzetten"),
    installPrompt && h("button", { class: "big plain", onclick: () => installPrompt.prompt() }, "Zet op beginscherm")));

  if (history.length) parts.push(section("Eerdere woorden", history.map((w) => [h("div", { class: "row" },
    h("span", {}, w.word, h("br"), h("span", { class: "muted" }, outcome(w))),
    h("div", { class: "actions" },
      w.photoId && w.status === "won" && w.winnerId !== me.id && reportButton(w.photoId, nameOf(w.winnerId), w, true),
      h("button", { class: "small plain", "aria-label": `Reacties op ${w.word}: ${w.comments}`, "aria-expanded": String(openThreads.has(w.id)), onclick: () => {
        if (!openThreads.delete(w.id)) openThreads.add(w.id);
        render(id, data);
      } }, `💬 ${w.comments}`),
      w.photoId && image(id, w.photoId, "thumb"))),
    openThreads.has(w.id) && thread(w.id)]).flat()));

  if (me.isHost) parts.push(h("button", { class: "big plain", onclick: () => {
    if (confirm("Groep met alle foto's en punten verwijderen?"))
      run(async () => { await api(`/groups/${id}`, { method: "DELETE" }); location.hash = "#/"; });
  } }, "Groep verwijderen"));

  app.replaceChildren(...parts);
}

async function togglePush(id, on) {
  if (on) return api(`/groups/${id}/push`, { method: "POST", json: { subscription: null } });
  const ios = /iphone|ipad/i.test(navigator.userAgent);
  if (!("PushManager" in window) || !("serviceWorker" in navigator)) {
    throw new Error(ios
      ? "Bewaar eerst je herstellink, zet PictureCheck via Delen op je beginscherm en plak de link daar."
      : "Deze browser ondersteunt geen meldingen.");
  }
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Meldingen zijn niet toegestaan.");
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(config.vapid.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  await api(`/groups/${id}/push`, { method: "POST", json: { subscription: sub.toJSON() } });
  toast("Meldingen staan aan.");
}

// ---------- routering ----------
async function refresh() {
  const match = location.hash.match(/^#\/g\/([0-9a-f-]{36})$/);
  if (match) await groupPage(match[1]);
}
async function navigate() {
  generation++;
  clearInterval(timer);
  shown = "";
  app.replaceChildren(h("p", { class: "muted center" }, "Laden…"));
  const restore = location.hash.match(/^#\/herstel\/([0-9a-f-]{36})$/);
  if (restore) {
    if (restore[1] !== token && confirm("Dit toestel overzetten naar de speler van deze herstellink? Gebruik alleen je eigen link.")) {
      store.set("pc_token", (token = restore[1]));
      images.clear();
    }
    history.replaceState(null, "", "#/");
  }
  try {
    config ??= await api("/config");
    if (location.hash.startsWith("#/g/")) {
      await refresh();
      timer = setInterval(() => document.visibilityState === "visible" && refresh().catch(() => {}), 8000);
    } else await home();
  } catch (e) {
    app.replaceChildren(section("", h("p", {}, e.message || "Er ging iets mis."), h("a", { href: "#/" }, "Naar start")));
  }
}
addEventListener("hashchange", navigate);
addEventListener("visibilitychange", () => document.visibilityState === "visible" && refresh().catch(() => {}));
navigator.serviceWorker?.register("/sw.js");
navigate();
