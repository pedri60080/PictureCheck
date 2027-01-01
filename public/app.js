import { h } from "./dom.js";
import { fileToJpeg, openCamera } from "./camera.js";
import { openViewer } from "./viewer.js";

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

let config, timer, ticker, shown = "", generation = 0, installPrompt;
const images = new Map();
const threads = new Map(); // laatst opgehaalde reacties per woord
let tab = "word"; // het gekozen tabblad in een groep
const drafts = new Map(); // tekst die nog niet verstuurd is, zodat verversen of wisselen van tabblad niets wist
const openVotes = new Set(); // foto's en woorden waarbij je ziet wie wat stemde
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

// Een foto die je groot kunt bekijken door erop te tikken.
function image(group, photo, cls, caption) {
  const el = h("img", { class: cls, alt: caption });
  if (!images.has(photo))
    images.set(photo, fetch(`/api/groups/${group}/photos/${photo}`, { headers: { authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => URL.createObjectURL(b)));
  images.get(photo).then((src) => (el.src = src), () => { images.delete(photo); el.alt = "Foto niet meer beschikbaar"; });
  return h("button", { class: "open-photo", "aria-label": `${caption}, groot bekijken`, onclick: () => el.src && openViewer(el.src, caption) }, el);
}

const field = (placeholder, max, value = "") => h("input", { type: "text", placeholder, maxlength: max, value, autocomplete: "off" });
const draft = (key, input) => {
  if (drafts.has(key)) input.value = drafts.get(key);
  input.addEventListener("input", () => drafts.set(key, input.value));
  return input;
};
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
// 6:48 minuten, of vanaf een uur 1:06:48 uur.
const countdown = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000)), pad = (n) => String(n).padStart(2, "0");
  const minutes = Math.floor(s / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(s % 60)} uur` : `${minutes}:${pad(s % 60)} minuten`;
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
function reveal(label, cls, build, close = "Annuleren") {
  const button = h("button", { class: `big reveal ${cls}`, onclick: () => {
    const panel = build(h("button", { class: "big plain", type: "button", onclick: () => { panel.replaceWith(button); button.focus(); } }, close));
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

const saveLink = () => h("button", { class: "plain small", type: "button",
  onclick: () => run(() => share(`${location.origin}/#/herstel/${token}`, "Mijn PictureCheck-herstellink")) }, "Bewaar mijn herstellink");

// Op een iPhone heeft de app op het beginscherm een eigen opslag. Wie al speelt, heeft daar de herstellink nodig.
const iphoneHelp = (playing) => (close) => section("Als app op je iPhone", h("ol", { class: "guide" },
  playing && h("li", {}, "Speel je al mee? Kopieer dan eerst je persoonlijke link. Deel hem met niemand. ", h("br"), saveLink()),
  h("li", {}, "Open deze pagina in ", h("strong", {}, "Safari"), "."),
  h("li", {}, "Tik op ", h("strong", {}, "Deel"), ", het vierkantje met de pijl omhoog. Zie je dat niet? Tik dan eerst op de drie puntjes."),
  h("li", {}, "Kies ", h("strong", {}, "Zet op beginscherm"), " en tik op ", h("strong", {}, "Voeg toe"), "."),
  playing && h("li", {}, "Open PictureCheck vanaf je beginscherm, tik onderaan op ", h("strong", {}, "Herstellen"), " en plak je link. Je groepen en punten staan er dan weer.")),
  h("p", { class: "muted" }, "Daarna open je het spel als een gewone app en kun je meldingen aanzetten."), close);

function restorePlayer(cancel) {
  const link = field("Plak hier je herstellink", 200);
  return section("Herstellen", h("p", { class: "muted" }, "Bewaar je persoonlijke link om op een ander toestel (of in de app op je beginscherm) verder te spelen. Deel hem met niemand."),
    saveLink(),
    form("Herstellen", async () => {
      const found = link.value.match(/#\/herstel\/([0-9a-f-]{36})/);
      if (!found) throw new Error("Dit is geen herstellink.");
      location.hash = `#/herstel/${found[1]}`;
    }, link), cancel);
}

const steps = () => h("ol", { class: "steps" }, [
  ["💡", "Kies een woord", "Een pen? Makkelijk. Een zwarte zwaan? Succes!"],
  ["📸", "Maak de foto", "Zoek het op en steek je pink in beeld. Zo ziet iedereen dat de foto echt van jou is."],
  ["👍", "Laat de groep stemmen", "Genoeg duimen omhoog? Dan win jij de punten en kies jij het volgende woord."],
].map(([icon, title, text]) => h("li", {}, h("span", { class: "icon", "aria-hidden": "true" }, icon), h("h3", {}, title), h("p", {}, text))));

// De voorpagina: je eigen groepen bovenaan, daaronder het spel in het kort.
async function home() {
  const installed = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  const gen = generation;
  const [mine, open] = await Promise.all([api("/mine"), api("/public").catch(() => [])]); // zoekmachines mogen /public niet lezen
  if (gen !== generation) return;
  const others = open.filter((g) => !mine.some((m) => m.id === g.id));
  app.replaceChildren(h("div", { class: "home" },
    mine.length > 0 && section("Mijn groepen", mine.map((g) => h("div", { class: "row" },
      h("a", { href: `#/g/${g.id}` }, g.name), h("span", { class: "muted now" }, g.status === "pending" ? "wacht op akkoord" : g.word ?? "nog geen woord")))),
    h("div", { class: "promo" },
      h("div", {},
        h("h1", {}, "Zie het. Schiet het.", h("br"), "Pink erbij!"),
        h("p", {}, "Het fotospel voor vrienden, familie en collega's. Eén woord, en de jacht is open."),
        reveal("Start een groep", "sun", newGroup),
        h("p", { class: "small" }, "Gratis, zonder account en zonder app store.")),
      h("figure", {},
        h("img", { src: "/voorbeeld.svg", alt: "Voorbeeld: een foto van een zwarte zwaan met een pink in beeld", width: 400, height: 260 }),
        h("figcaption", {}, h("strong", {}, "Zwarte zwaan"), h("span", {}, "👍 4"), h("span", { class: "points" }, "+41")))),
    h("h2", {}, "Zo werkt het"),
    steps(),
    h("section", { class: "gamble" },
      h("h2", {}, "Insturen of pokeren? 🃏"),
      h("p", {}, "Hoe langer een woord openstaat, hoe meer je foto waard is. Bewaar hem dus gerust nog even. Maar stuurt een ander eerder een goede foto in, dan heb jij niets."),
      h("div", { class: "bars", role: "img", "aria-label": "Direct 1 punt, na 6 uur 20, na 12 uur 33, na 20 uur 50 punten" },
        [["a", 1, "direct"], ["b", 20, "6 uur"], ["c", 33, "12 uur"], ["d", 50, "20 uur"]].map(([size, points, label]) =>
          h("div", {}, h("strong", {}, `${points}`), h("span", { class: `bar ${size}` }), h("span", { class: "muted" }, label))))),
    h("div", { class: "facts" },
      section("Kies slim 🎯", h("p", {}, "Haalt iemand jouw woord, dan krijg jij de helft van de punten. Lukt het niemand, dan kost het je er 10. Keurt de groep je woord af, dan mag iedereen een nieuw kiezen.")),
      section("Vals spelen? 🚩", h("p", {}, "Meld een foto als fake. Vindt de groep dat ook, dan kost dat de maker punten."))),
    reveal("Start een groep", "", newGroup),
    others.length > 0 && section("Of doe mee met een open groep", others.map((g) => h("div", { class: "row" },
      h("a", { href: `#/g/${g.id}` }, g.name), h("span", { class: "muted" }, `${g.players} ${g.players === 1 ? "speler" : "spelers"}`)))),
    !installed && reveal("📱 Zet als app op je iPhone", "plain", iphoneHelp(mine.length > 0), "Sluiten"),
    reveal("Herstellen", "plain", restorePlayer),
  ));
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
  const typing = [...app.querySelectorAll("input[type=text]")].some((el) => el.value !== el.defaultValue && el.offsetParent); // alleen op het zichtbare tabblad
  if (snapshot === shown || (shown && typing)) return;
  shown = snapshot;
  data.received = Date.now();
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
  const { group, me, word, players, photos, attempts, requests, history } = data;
  const nameOf = (pid) => players.find((p) => p.id === pid)?.name ?? "Oud-speler";
  const act = (path, options) => run(async () => { await api(`/groups/${id}${path}`, options); shown = ""; await refresh(); });
  const sendPhoto = (blob, hold) => act(`/photos${hold ? "?hold=1" : ""}`, { method: "POST", photo: blob });
  const picker = h("input", { type: "file", accept: "image/*", hidden: true, onchange: () =>
    picker.files[0] && run(async () => openCamera(word.word, sendPhoto, await fileToJpeg(picker.files[0]))) });
  // Wie stemde wat? Zichtbaar na een tik, en na je eigen stem meteen.
  const names = (list) => list.map(nameOf).join(", ");
  const toggleVotes = (key) => {
    if (!openVotes.delete(key)) openVotes.add(key);
    render(id, data);
  };
  const ballot = (key, rows, withdraw) => openVotes.has(key) && h("div", { class: "ballot" },
    rows.filter(([, list]) => list.length).map(([label, list]) => h("p", {}, `${label} ${names(list)}`)),
    withdraw && h("button", { class: "small plain", onclick: () => { openVotes.delete(key); withdraw(); } }, "Trek mijn stem in"));
  const thumbs = (votes) => [["👍", true], ["👎", false]].map(([label, up]) => [label, votes.filter((v) => v.up === up).map((v) => v.playerId)]);
  const silent = (maker, voted) => ["Nog niet gestemd:", players.map((p) => p.id).filter((pid) => pid !== maker && !voted.includes(pid))];
  const reportButton = (photo, maker, { reports, reporters, myReport: mine, penalty }, won) => {
    const key = `fake:${photo}`, send = (fake) => act(`/photos/${photo}/report`, { method: "POST", json: { fake } });
    return [h("button", {
      class: `small ${mine ? "on" : "plain"}`, "aria-pressed": String(mine),
      onclick: () => {
        if (reporters) return toggleVotes(key); // al gemeld, of je eigen foto
        if (!confirm(`Foto van ${maker} melden als fake? Bij ${data.reportsNeeded} ${data.reportsNeeded === 1 ? "melding" : "meldingen"} kost dat ${maker} ${penalty} punten${won ? " en vervallen de punten van deze foto" : ""}.`)) return;
        openVotes.add(key);
        send(true);
      },
    }, `🚩 Fake ${reports}/${data.reportsNeeded}`), reporters && ballot(key, [["Gemeld door", reporters]], mine && (() => send(false)))];
  };
  const outcome = (w) => w.status === "won" ? `${nameOf(w.winnerId)} +${w.points}`
    : w.status === "fake" ? `${nameOf(w.winnerId)}: fake! ${w.points}, gemeld door ${names(w.reporters)}` : w.status === "refused" ? `afgekeurd door ${names(w.refusers)}` : "niet gehaald";
  const invite = () => h("button", { class: "big", onclick: () => run(() => share(`${location.origin}/#/g/${id}`, `Speel mee met ${group.name}`, true)) }, "Nodig anderen uit");
  const toBottom = () => scrollTo(0, document.documentElement.scrollHeight);
  const thread = (wordId, follow) => {
    const list = h("div", { class: "messages" });
    const draw = () => {
      const found = threads.get(wordId);
      list.replaceChildren(...(found ?? []).map((c) => h("div", { class: `message ${c.playerId === me.id ? "own" : ""}` },
        h("p", { class: "muted" }, c.playerId === me.id ? when(c.created) : `${c.name}, ${when(c.created)}`,
          (c.playerId === me.id || me.isHost) && h("button", { class: "delete", "aria-label": `Verwijder reactie van ${c.name}`, onclick: () => {
            if (confirm("Deze reactie verwijderen?")) act(`/comments/${c.id}`, { method: "DELETE" });
          } }, "🗑️")),
        h("p", {}, c.text))));
      if (found && !found.length) list.append(h("p", { class: "muted center" }, "Nog geen reacties."));
    };
    draw();
    api(`/groups/${id}/words/${wordId}/comments`).then((found) => {
      const more = found.length > (threads.get(wordId)?.length ?? 0);
      threads.set(wordId, found);
      draw();
      if (follow && more && tab === "chat") toBottom();
    }, () => {});
    const input = draft(wordId, field("Schrijf een reactie", 300));
    const send = h("button", {}, "Stuur");
    return h("div", { class: "thread" }, list, h("form", { class: "composer", onsubmit: async (e) => {
      e.preventDefault();
      send.disabled = true;
      await run(async () => {
        await api(`/groups/${id}/words/${wordId}/comments`, { method: "POST", json: { text: input.value } });
        input.value = "";
        drafts.delete(wordId);
        shown = "";
        await refresh();
      });
      send.disabled = false;
    } }, input, send));
  };
  const parts = [], chat = [], ranking = [], settings = []; // de tabbladen

  if (requests.length) parts.push(section("Willen meedoen", requests.map((p) => h("div", { class: "row" }, h("span", {}, p.name),
    h("div", { class: "actions" },
      h("button", { class: "small", onclick: () => act(`/players/${p.id}`, { method: "POST", json: { action: "accept" } }) }, "Akkoord"),
      h("button", { class: "small plain", onclick: () => act(`/players/${p.id}`, { method: "POST", json: { action: "remove" } }) }, "Weiger"))))));

  clearInterval(ticker);
  if (word) {
    const left = word.expires - data.now;
    const timeLeft = h("strong"), nextUp = h("span", { class: "ticking" });
    const tick = () => {
      const now = data.now + Date.now() - data.received; // de klok van de server telt
      timeLeft.textContent = duration(word.expires - now);
      if (word.next) nextUp.textContent = countdown(word.next.at - now);
      if (now < Math.min(word.expires, word.next?.at ?? Infinity)) return;
      clearInterval(ticker);
      refresh().catch(() => {}); // de nieuwe punten ophalen
    };
    if (left > 0) {
      ticker = setInterval(tick, 1000);
      tick();
    }
    // Ligt er een foto, dan gaat het om het oordeel: de tijd alleen nog klein, voor wie zelf nog kan insturen.
    const judging = photos.length > 0;
    const refuse = (on) => act(`/words/${word.id}/refuse`, { method: "POST", json: { refuse: on } });
    parts.push(h("section", { class: `hero ${judging ? "compact" : ""}` },
      h("p", { class: "muted center" }, `Gekozen door ${nameOf(word.chosenBy)}`),
      h("p", { class: "word" }, word.word),
      left > 0 && judging ? (word.canSubmit || word.held) && h("p", { class: "muted center" }, `Insturen kan nog: ${word.points} ${word.points === 1 ? "punt" : "punten"}, nog `, timeLeft)
        : left > 0 ? [h("div", { class: "stats" },
        h("p", {}, h("strong", {}, `${word.points}`), word.points === 1 ? "punt waard" : "punten waard"),
        h("p", {}, timeLeft, "te gaan")),
        h("p", { class: "muted center" }, word.next ? [`${word.next.points} punten waard over `, nextUp] : "Meer punten wordt het niet")]
        : h("p", { class: "muted center" }, "De tijd is om, de foto's worden nog beoordeeld"),
      word.canSubmit && h("button", { class: `big ${judging ? "plain" : ""}`, onclick: () => openCamera(word.word, sendPhoto) }, "📸 Maak een foto"),
      word.canSubmit && !config.cameraRequired && [picker, h("button", { class: "big plain", onclick: () => picker.click() }, "Kies een foto")],
      word.chosenBy === me.id && !judging && h("p", { class: "muted center" }, `Jouw woord. Wordt het nu gehaald, dan krijg jij ${word.bonus} ${word.bonus === 1 ? "punt" : "punten"}. Lukt het niemand, dan kost het je ${word.tooHard} punten.`),
      (word.canRefuse || (word.refusers && word.refusals > 0)) && h("div", { class: "center refuse" }, h("button", { class: `small ${word.myRefusal ? "on" : "plain"}`, "aria-pressed": String(word.myRefusal), onclick: () => {
        if (word.refusers) return toggleVotes(word.id); // al gestemd, of je eigen woord
        if (!confirm(`"${word.word}" afkeuren? Bij ${word.refusalsNeeded} ${word.refusalsNeeded === 1 ? "stem" : "stemmen"} vervalt het woord en mag iedereen een nieuw woord kiezen. De eerste wint.${word.held ? " Je bewaarde foto telt dan niet meer." : ""}`)) return;
        openVotes.add(word.id);
        refuse(true);
      } }, `🚫 Woord afkeuren ${word.refusals}/${word.refusalsNeeded}`),
      word.refusers && ballot(word.id, [["Afgekeurd door", word.refusers], silent(word.chosenBy, word.refusers)], word.myRefusal && word.canRefuse && (() => refuse(false))))));
    if (word.held) parts.push(section("🃏 Je pokert",
      image(id, word.held, "photo", `Jouw bewaarde foto van "${word.word}"`),
      h("p", { class: "muted" }, "Alleen jij ziet deze foto. Later insturen levert meer punten op, maar wint een ander eerder of is de tijd om, dan krijg je niets."),
      left > 0 && h("button", { class: "big", onclick: () => act(`/photos/${word.held}/submit`, { method: "POST" }) }, "Nu insturen"),
      h("button", { class: "big plain", onclick: () => {
        if (confirm("Deze foto weggooien? Je kunt daarna een nieuwe maken.")) act(`/photos/${word.held}`, { method: "DELETE" });
      } }, "Weggooien")));
  } else if (data.canChoose) {
    const input = draft(id, field("Bijvoorbeeld: zwaan", 40));
    const done = async () => {
      input.value = "";
      drafts.delete(id);
      shown = "";
      await refresh();
    };
    parts.push(section(data.refused ? "Wie kiest het eerst?" : "Jij mag het woord kiezen",
      data.refused && h("p", {}, `"${data.refused}" is afgekeurd. Iedereen mag nu een nieuw woord kiezen. De eerste wint.`),
      form("Start", async () => {
        try {
          await api(`/groups/${id}/words`, { method: "POST", json: { word: input.value } });
        } catch (e) {
          if (e.status === 409) await done(); // een ander was eerder: toon dat woord
          throw e;
        }
        await done();
      }, input)));
  } else {
    parts.push(section("", h("p", { class: "center" }, `Wachten op ${nameOf(group.pickerId)} voor een nieuw woord.`)));
  }

  for (const p of photos) {
    const own = p.playerId === me.id;
    // Nog een keer op je eigen duim tikken toont of verbergt alleen de stemmen.
    const vote = (up) => {
      if (p.myVote === up) return toggleVotes(p.id);
      openVotes.add(p.id);
      act(`/photos/${p.id}/vote`, { method: "POST", json: { up } });
    };
    parts.push(section(own ? "Jouw foto" : `Foto van ${nameOf(p.playerId)}`,
      image(id, p.id, "photo", `"${word.word}" van ${nameOf(p.playerId)}`),
      !p.inReview ? h("p", { class: "muted" }, "In de wachtrij achter een eerdere foto.")
        : [h("p", { class: "muted" }, "Zie je het woord én een pink? Zonder stemmen beslist de tijd: na 2 uur goedgekeurd."),
          own ? h("button", { class: "small plain", "aria-label": `Wie stemde wat? ${p.up} omhoog, ${p.down} omlaag`, "aria-expanded": String(openVotes.has(p.id)), onclick: () => toggleVotes(p.id) }, `👍 ${p.up}   👎 ${p.down}`)
            : h("div", { class: "votes" },
              h("button", { class: p.myVote === true ? "on" : "plain", onclick: () => vote(true) }, `👍 ${p.up}`),
              h("button", { class: p.myVote === false ? "on" : "plain", onclick: () => vote(false) }, `👎 ${p.down}`)),
          p.votes && ballot(p.id, [...thumbs(p.votes), silent(p.playerId, p.votes.map((v) => v.playerId))])],
      (!own || p.reports > 0) && h("div", { class: "fakes" }, reportButton(p.id, nameOf(p.playerId), p))));
  }

  const topic = word ?? history[0];
  const verdicts = { approved: "🏆 Gewonnen", rejected: "👎 Afgekeurd", fake: "🚩 Fake" };
  if (attempts.length) parts.push(section(word ? "Eerdere pogingen" : `Pogingen bij "${topic.word}"`, h("div", { class: "attempts" },
    attempts.map((a) => h("div", {}, image(id, a.id, "thumb", `"${topic.word}" van ${nameOf(a.playerId)}, ${verdicts[a.status]}`),
      h("strong", {}, nameOf(a.playerId)), h("span", { class: "muted" }, verdicts[a.status]),
      a.votes.length + a.reporters.length > 0 && h("button", { class: "small plain", "aria-label": `Wie stemde wat bij ${nameOf(a.playerId)}?`, "aria-expanded": String(openVotes.has(a.id)), onclick: () => toggleVotes(a.id) },
        a.status === "fake" ? `🚩 ${a.reporters.length}` : thumbs(a.votes).map(([label, list]) => `${label} ${list.length}`).join(" ")),
      ballot(a.id, [...thumbs(a.votes), ["🚩", a.reporters]]))))));

  if (players.length < 2) parts.push(section("", h("p", { class: "center" }, "Je bent nog alleen in deze groep."), invite()));

  // Na een ronde praat je door over het laatste woord.
  chat.push(topic ? h("div", { class: "chat" }, h("h2", {}, word ? `Over "${topic.word}"` : `Over "${topic.word}", het vorige woord`), thread(topic.id, true))
    : section("", h("p", { class: "muted center" }, "Zodra er een woord is, kun je hier reageren.")));

  const rank = (p) => {
    const place = players.filter((other) => other.score > p.score).length;
    return (p.score > 0 && ["🥇", "🥈", "🥉"][place]) || `${place + 1}`;
  };
  ranking.push(section("Stand", players.map((p) => h("div", { class: `row ${p.id === me.id ? "me" : ""}` },
    h("span", { class: "rank" }, rank(p)),
    h("span", { class: "name" }, `${p.name}${p.id === group.hostId ? " ★" : ""}${p.id === me.id ? " (jij)" : ""}`),
    h("strong", { class: "score" }, `${p.score}`)))));

  if (history.length) ranking.push(section("Eerdere woorden", history.map((w) => [h("div", { class: "row past" },
    w.photoId ? image(id, w.photoId, "thumb", `"${w.word}" van ${nameOf(w.winnerId)}`) : h("span", { class: "thumb none", "aria-hidden": "true" }, "🤷"),
    h("div", {},
      h("strong", {}, w.word),
      h("p", { class: "muted" }, outcome(w), w.chooserPoints && [h("br"), `Gekozen door ${nameOf(w.chosenBy)} ${w.chooserPoints > 0 ? "+" : ""}${w.chooserPoints}`]),
      h("div", { class: "actions" },
        w.photoId && w.status === "won" && (w.winnerId !== me.id || w.reports > 0) && reportButton(w.photoId, nameOf(w.winnerId), w, true),
        h("button", { class: "small plain", "aria-label": `Reacties op ${w.word}: ${w.comments}`, "aria-expanded": String(openThreads.has(w.id)), onclick: () => {
          if (!openThreads.delete(w.id)) openThreads.add(w.id);
          render(id, data);
        } }, `💬 ${w.comments}`)))),
    openThreads.has(w.id) && thread(w.id)]).flat()));

  const myName = players.find((p) => p.id === me.id).name;
  const nameInput = draft(`name:${id}`, field("Jouw naam", 20, myName));
  settings.push(
    section("Uitnodigen",
      h("p", { class: "muted" }, group.isPublic ? "Open groep: wie mee wil doen, heeft akkoord van de spelleider nodig." : "Besloten groep: iedereen met de link kan meedoen."),
      h("input", { type: "text", readonly: true, value: `${location.origin}/#/g/${id}`, "aria-label": "Link naar de groep", onclick: (e) => e.target.select() }),
      invite()),
    section("Jouw naam in deze groep", form("Bewaar naam", async () => {
      await api(`/groups/${id}/name`, { method: "POST", json: { player: nameInput.value } });
      store.set("pc_name", nameInput.value.trim());
      drafts.delete(`name:${id}`);
      shown = "";
      nameInput.value = nameInput.defaultValue; // niet meer aan het typen
      await refresh();
      toast("Je naam is gewijzigd.");
    }, nameInput)),
    section("Op dit toestel",
      h("button", { class: "big plain", onclick: () => run(async () => { await togglePush(id, me.push); shown = ""; await refresh(); }) },
        me.push ? "Meldingen uitzetten" : "🔔 Meldingen aanzetten"),
      installPrompt && h("button", { class: "big plain", onclick: () => installPrompt.prompt() }, "Zet op beginscherm")));
  const others = players.filter((p) => p.id !== me.id);
  const leave = h("button", { class: "big plain danger", onclick: () => {
    if (confirm(others.length ? `${group.name} verlaten? Je doet dan niet meer mee.${me.isHost ? " De speler die het langst meedoet, wordt spelleider. Liever een ander? Wijs die dan eerst aan." : ""}`
      : `Je bent de laatste speler. Als je ${group.name} verlaat, verdwijnt de groep met alle foto's en punten.`))
      run(async () => { await api(`/groups/${id}/leave`, { method: "POST" }); location.hash = "#/"; });
  } }, "Groep verlaten");
  if (!me.isHost) settings.push(section("Stoppen", leave));
  else settings.push(section("Groep beheren",
    others.map((p) => h("div", { class: "row" }, h("span", {}, p.name),
      h("div", { class: "actions" },
        h("button", { class: "small plain", "aria-label": `Maak ${p.name} spelleider`, onclick: () => {
          if (confirm(`${p.name} spelleider maken? Jij bent het dan niet meer.`)) act(`/players/${p.id}`, { method: "POST", json: { action: "host" } });
        } }, "Maak spelleider"),
        h("button", { class: "small plain", "aria-label": `Verwijder ${p.name}`, onclick: () => {
          if (confirm(`${p.name} uit de groep verwijderen?`)) act(`/players/${p.id}`, { method: "POST", json: { action: "remove" } });
        } }, "Verwijder")))),
    leave,
    h("button", { class: "big plain danger", onclick: () => {
      if (confirm("Groep met alle foto's en punten verwijderen?"))
        run(async () => { await api(`/groups/${id}`, { method: "DELETE" }); location.hash = "#/"; });
    } }, "Groep verwijderen")));

  // Een stip wijst op iets nieuws op een tabblad dat je nu niet ziet.
  const seenKey = topic && `pc_seen:${id}`, [seenWord, seenCount] = (seenKey && store.get(seenKey) || "").split(":");
  const unread = topic && topic.comments > (seenWord === topic.id ? Number(seenCount) : 0);
  const todo = requests.length || data.canChoose || photos.some((p) => p.inReview && p.playerId !== me.id && p.myVote === null);
  const tabs = [["word", "📸", "Woord", parts, todo], ["chat", "💬", "Chat", chat, unread], ["ranking", "🏆", "Ranking", ranking, false], ["settings", "⚙️", "Settings", settings, false]]
    .map(([key, icon, label, content, news]) => ({
      key, news, panel: h("div", {}, ...content),
      button: h("button", { onclick: () => { tab = key; select(); if (key === "chat") toBottom(); else scrollTo(0, 0); } }, h("span", { "aria-hidden": "true" }, icon), label),
    }));
  const select = () => {
    for (const t of tabs) {
      const current = t.key === tab;
      if (current) t.news = false;
      t.panel.hidden = !current;
      t.button.setAttribute("aria-current", String(current));
      t.button.classList.toggle("news", !!t.news);
    }
    if (tab === "chat" && topic) store.set(seenKey, `${topic.id}:${topic.comments}`);
  };
  select();
  app.replaceChildren(h("h1", {}, group.name), ...tabs.map((t) => t.panel), h("nav", { "aria-label": "Menu" }, tabs.map((t) => t.button)));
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
  clearInterval(ticker);
  tab = "word";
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
