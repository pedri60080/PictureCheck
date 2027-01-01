import { h } from "./dom.js";
import { LANGUAGES, chooseLang, intl, lang, t, tn } from "./i18n.js";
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

// Een iPad doet zich voor als Mac, maar een Mac heeft geen aanraakscherm. Op een computer is er geen uitleg om de app te installeren.
const ANDROID = /android/i.test(navigator.userAgent);
const APPLE = /iphone|ipad/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let config, timer, ticker, shown = "", generation = 0, installPrompt;
const images = new Map();
const threads = new Map(); // laatst opgehaalde reacties per woord
const chats = new Map(); // laatst opgehaalde chat per groep
const chatSize = new Map(); // hoeveel woorden de chat terugkijkt
let tab = "word"; // het gekozen tabblad in een groep
const drafts = new Map(); // tekst die nog niet verstuurd is, zodat verversen of wisselen van tabblad niets wist
const openVotes = new Set(); // waar je ziet wie een woord afkeurde of een foto als fake meldde
const openThreads = new Set(); // eerdere woorden waarvan de reacties openstaan
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; });

async function api(path, { method = "GET", json, photo } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "x-lang": lang(), "x-zone": Intl.DateTimeFormat().resolvedOptions().timeZone, ...(json && { "content-type": "application/json" }), ...(photo && { "content-type": "image/jpeg" }) },
    body: json ? JSON.stringify(json) : photo,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || t("error")), { status: res.status });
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
  images.get(photo).then((src) => (el.src = src), () => { images.delete(photo); el.alt = t("photo.gone"); });
  return h("button", { class: "open-photo", "aria-label": t("photo.view", { caption }), onclick: () => el.src && openViewer(el.src, caption) }, el);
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
  return m >= 60 ? t("time.hm", { h: Math.floor(m / 60), m: m % 60 }) : t("time.m", { m });
};
// 6:48 minuten, of vanaf een uur 1:06:48 uur.
const countdown = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000)), pad = (n) => String(n).padStart(2, "0");
  const minutes = Math.floor(s / 60);
  return minutes >= 60 ? t("time.hours", { time: `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(s % 60)}` }) : t("time.minutes", { time: `${minutes}:${pad(s % 60)}` });
};
const when = (ms) => new Date(ms).toLocaleString(intl(), { weekday: "short", hour: "2-digit", minute: "2-digit" });
// Het deelmenu van de telefoon bestaat alleen via https. Anders: link tonen en meteen kopiëren.
async function share(url, title, whatsapp = false) {
  if (navigator.share) return navigator.share({ title, url }).catch(() => {});
  const link = h("input", { type: "text", readonly: true, value: url, "aria-label": t("share.link"), onclick: () => link.select() });
  const status = h("p", { class: "muted", role: "status" });
  const copy = () => {
    link.focus();
    link.setSelectionRange(0, url.length);
    // execCommand is verouderd, maar werkt als enige ook via http.
    status.textContent = document.execCommand("copy") ? t("share.copied") : t("share.holdToCopy");
  };
  const dialog = h("dialog", { onclose: () => dialog.remove() }, h("h2", {}, title), link, status,
    h("button", { class: "big", onclick: copy }, t("share.copy")),
    whatsapp && h("a", { class: "button", href: `https://wa.me/?text=${encodeURIComponent(`${title}: ${url}`)}`, target: "_blank", rel: "noopener" }, t("share.whatsapp")),
    h("button", { class: "big plain", onclick: () => dialog.close() }, t("close")));
  document.body.append(dialog);
  dialog.showModal();
  copy();
}

// ---------- start ----------
// Een knop die pas na een tik plaatsmaakt voor het onderdeel zelf.
function reveal(label, cls, build, close = t("cancel")) {
  const button = h("button", { class: `big reveal ${cls}`, onclick: () => {
    button.replaceWith(build(h("button", { class: "big plain", type: "button",
      onclick: (e) => { e.target.closest("section").replaceWith(button); button.focus(); } }, close)));
  } }, label);
  return button;
}

function newGroup(cancel) {
  const name = field(t("name"), 20, store.get("pc_name") || "");
  const groupName = field(t("newGroup.name"), 40);
  const isPublic = h("input", { type: "checkbox" });
  const widget = h("div");
  let turnstileToken = "", widgetId;
  const panel = section(t("newGroup.title"), form(t("newGroup.create"), async () => {
    store.set("pc_name", name.value.trim());
    try {
      const { id } = await api("/groups", { method: "POST", json: { name: groupName.value, player: name.value, isPublic: isPublic.checked, turnstile: turnstileToken } });
      location.hash = `#/g/${id}`;
    } catch (e) {
      if (widgetId !== undefined) window.turnstile.reset(widgetId);
      throw e;
    }
  }, name, groupName, h("label", { class: "check" }, isPublic, t("newGroup.public")), widget), cancel);
  if (config.turnstile) run(async () => {
    await loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit")
      .catch(() => { throw new Error(t("newGroup.botFailed")); });
    if (panel.isConnected)
      widgetId = window.turnstile.render(widget, { sitekey: config.turnstile, callback: (value) => (turnstileToken = value) });
  });
  return panel;
}

const saveLink = () => h("button", { class: "plain small", type: "button",
  onclick: () => run(() => share(`${location.origin}/#/herstel/${token}`, t("restore.share"))) }, t("restore.save"));

// De browser geeft per aanbod één kans om te installeren; daarna blijft de uitleg over.
const installButton = () => h("button", { class: "big", onclick: (e) => {
  e.currentTarget.remove();
  installPrompt?.prompt();
  installPrompt = undefined;
} }, t("device.install"));

// Op een iPhone heeft de app op het beginscherm een eigen opslag. Wie al speelt, heeft daar zijn account of herstellink nodig. Op Android niet.
const rich = (key) => t(key).split("**").map((part, i) => (i % 2 ? h("strong", {}, part) : part)); // **vet**
const installHelp = (playing, email) => (close) => section(t("install.title"),
  ANDROID && installPrompt && installButton(),
  h("ol", { class: "guide" }, ANDROID ? [
    h("li", {}, rich("android.chrome")),
    h("li", {}, rich("android.menu")),
    h("li", {}, rich("android.add")),
  ] : [
    config.mail ? playing && !email && h("li", {}, t("iphone.account")) : playing && h("li", {}, t("iphone.copy"), h("br"), saveLink()),
    h("li", {}, rich("iphone.safari")),
    h("li", {}, rich("iphone.share")),
    h("li", {}, rich("iphone.add")),
    config.mail ? (playing || email) && h("li", {}, rich("iphone.login")) : playing && h("li", {}, rich("iphone.restore")),
  ]),
  h("p", { class: "muted" }, t("install.done")), close);

function restorePlayer(cancel) {
  const link = field(t("restore.paste"), 200);
  return section(t("restore.title"), !config.mail && [h("p", { class: "muted" }, t("restore.info")), saveLink()],
    form(t("restore.title"), async () => {
      const found = link.value.match(/#\/herstel\/([0-9a-f-]{36})/);
      if (!found) throw new Error(t("restore.invalid"));
      location.hash = `#/herstel/${found[1]}`;
    }, link), cancel);
}

// Inloggen met een code per e-mail. Een iPhone kan de app sluiten terwijl je je mail opent, dus de stap wordt bewaard.
const CODE_TIME = 10 * 60_000;
let codeFor = "";
{
  const [sent, email] = (store.get("pc_login") || "").split(" ");
  if (email && Date.now() - sent < CODE_TIME) codeFor = email;
}
const waitForCode = (email) => {
  codeFor = email;
  store.set("pc_login", email && `${Date.now()} ${email}`);
};
function forgetPlayer() {
  images.clear();
  chats.clear();
  threads.clear();
  drafts.clear();
}
function loginSection(done, cancel) {
  const again = () => panel.replaceWith(panel = loginSection(done, cancel));
  const input = (key, label, max, options) => {
    const el = draft(key, field(label, max));
    for (const [name, value] of Object.entries({ "aria-label": label, autocapitalize: "off", spellcheck: "false", ...options })) el.setAttribute(name, value);
    return el;
  };
  let panel;
  if (codeFor) {
    const code = input("login:code", t("account.code"), 7, { inputmode: "numeric", autocomplete: "one-time-code" });
    panel = section(t("account.title"), h("p", {}, t("account.sent", { email: codeFor })),
      form(t("account.login"), async () => {
        const { dropped } = await api("/login/verify", { method: "POST", json: { email: codeFor, code: code.value } });
        waitForCode("");
        code.value = "";
        forgetPlayer();
        await done();
        toast(dropped.length ? t("account.dropped", { groups: dropped.join(", ") }) : t("account.welcome"));
      }, code),
      h("button", { class: "big plain", onclick: () => { waitForCode(""); drafts.delete("login:code"); again(); } }, t("account.other")));
  } else {
    const address = input("login:email", t("account.email"), 254, { inputmode: "email", autocomplete: "email" });
    panel = section(t("account.title"), h("p", { class: "muted" }, t("account.info")),
      form(t("account.send"), async () => {
        await api("/login", { method: "POST", json: { email: address.value } });
        waitForCode(address.value.trim());
        again();
      }, address), cancel);
  }
  return panel;
}
const toHome = () => (location.hash && location.hash !== "#/" ? (location.hash = "#/") : navigate());

const steps = () => h("ol", { class: "steps" }, [
  ["💡", t("home.step1"), t("word.anything")],
  ["📸", t("home.step2"), t("home.step2text")],
  ["👍", t("home.step3"), t("home.step3text")],
].map(([icon, title, text]) => h("li", {}, h("span", { class: "icon", "aria-hidden": "true" }, icon), h("h3", {}, title), h("p", {}, text))));

// Een spelregel van één regel hoog; tik erop voor de uitleg. Door de gelijke naam staat er steeds één open.
const rule = (title, ...text) => h("details", { name: "rule" }, h("summary", {}, title), text);

// De voorpagina: je eigen groepen bovenaan, daaronder het spel in het kort.
async function home() {
  const installed = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  const gen = generation;
  const [mine, open, { email }] = await Promise.all([api("/mine"), api("/public").catch(() => []), loadAccount()]); // zoekmachines mogen /public niet lezen
  if (gen !== generation) return;
  const others = open.filter((g) => !mine.some((m) => m.id === g.id));
  app.replaceChildren(h("div", { class: "home" },
    mine.length > 0 && section(t("home.mine"), mine.map((g) => h("div", { class: "row" },
      h("a", { href: `#/g/${g.id}` }, g.name), h("span", { class: "muted now" }, g.status === "pending" ? t("home.pending") : g.word ?? t("home.noWord"))))),
    h("div", { class: "promo" },
      h("div", {},
        h("h1", {}, t("home.head1"), h("br"), t("home.head2")),
        h("p", {}, t("home.intro")),
        reveal(t("home.start"), "sun", newGroup),
        h("p", { class: "small" }, t("home.free"))),
      h("figure", {},
        h("img", { src: new URL("voorbeeld.svg", import.meta.url).href, alt: t("home.exampleAlt"), width: 400, height: 260 }),
        h("figcaption", {}, h("strong", {}, t("home.exampleWord")), h("span", {}, "👍 4"), h("span", { class: "points" }, "+41")))),
    h("h2", {}, t("home.how")),
    steps(),
    h("section", { class: "rules" },
      rule(t("home.hold"), h("p", {}, t("home.holdText")),
        h("div", { class: "bars", role: "img", "aria-label": t("home.bars") },
          [["a", 1, t("home.now")], ["b", 20, t("home.hours", { n: 4 })], ["c", 33, t("home.hours", { n: 8 })], ["d", 50, t("home.hours", { n: 13 })]].map(([size, points, label]) =>
            h("div", {}, h("strong", {}, `${points}`), h("span", { class: `bar ${size}` }), h("span", { class: "muted" }, label))))),
      rule(t("home.smart"), h("p", {}, t("home.smartText"))),
      rule(t("home.cheat"), h("p", {}, t("home.cheatText"))),
      rule(t("home.goal"), h("p", {}, t("home.goalText"))),
      rule(t("home.night"), h("p", {}, t("home.nightText")))),
    reveal(t("home.start"), "", newGroup),
    others.length > 0 && section(t("home.open"), others.map((g) => h("div", { class: "row" },
      h("a", { href: `#/g/${g.id}` }, g.name), h("span", { class: "muted" }, tn("home.players", g.players))))),
    (ANDROID || APPLE) && !installed && reveal(t("install.button"), "plain", installHelp(mine.length > 0, email), t("close")),
    config.mail ? [
      !email && (codeFor ? loginSection(navigate)
        : reveal(mine.length ? t("account.save") : t("account.login"), "plain", (cancel) => loginSection(navigate, cancel))),
      !email && !mine.length && reveal(t("restore.old"), "plain", restorePlayer),
    ] : reveal(t("restore.title"), "plain", restorePlayer),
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
    return app.replaceChildren(h("h1", {}, invite.name), section(t("join.wait"), h("p", {}, t("join.waitText"))));
  if (invite.status === "removed")
    return app.replaceChildren(h("h1", {}, invite.name), section("", h("p", {}, t("join.removed"))));
  const name = field(t("name"), 20, store.get("pc_name") || "");
  app.replaceChildren(h("h1", {}, invite.name), section(t("join.title"), form(invite.isPublic ? t("join.ask") : t("join.title"), async () => {
    store.set("pc_name", name.value.trim());
    await api(`/groups/${id}/join`, { method: "POST", json: { player: name.value } });
    shown = "";
    await refresh();
  }, name)));
}

function render(id, data) {
  const { group, me, word, players, photos, attempts, requests, history } = data;
  const nameOf = (pid) => players.find((p) => p.id === pid)?.name ?? t("formerPlayer");
  const act = (path, options) => run(async () => { await api(`/groups/${id}${path}`, options); shown = ""; await refresh(); });
  const sendPhoto = (blob, hold) => act(`/photos${hold ? "?hold=1" : ""}`, { method: "POST", photo: blob });
  const picker = h("input", { type: "file", accept: "image/*", hidden: true, onchange: () =>
    picker.files[0] && run(async () => openCamera(word.word, sendPhoto, await fileToJpeg(picker.files[0]))) });
  // Wie op een foto stemde, staat er altijd bij. Meldingen en afkeuringen zie je na een tik.
  const names = (list) => list.map(nameOf).join(", ");
  const toggleVotes = (key) => {
    if (!openVotes.delete(key)) openVotes.add(key);
    render(id, data);
  };
  const voters = (rows) => rows.filter(([, list]) => list.length).map(([label, list]) => h("p", {}, `${label} ${names(list)}`));
  const ballot = (key, rows, withdraw) => openVotes.has(key) && h("div", { class: "ballot" }, voters(rows),
    withdraw && h("button", { class: "small plain", onclick: () => { openVotes.delete(key); withdraw(); } }, t("votes.withdraw")));
  const thumbs = (votes) => [["👍", true], ["👎", false]].map(([label, up]) => [label, votes.filter((v) => v.up === up).map((v) => v.playerId)]);
  const reportButton = (photo, maker, { reports, reporters, myReport: mine, penalty }, won) => {
    const key = `fake:${photo}`, send = (fake) => act(`/photos/${photo}/report`, { method: "POST", json: { fake } });
    return [h("button", {
      class: `small ${mine ? "on" : "plain"}`, "aria-pressed": String(mine),
      onclick: () => {
        if (reporters) return toggleVotes(key); // al gemeld, of je eigen foto
        if (!confirm(`${tn("fake.confirm", data.reportsNeeded, { name: maker, penalty })}${won ? ` ${t("fake.confirmWon")}` : ""}`)) return;
        openVotes.add(key);
        send(true);
      },
    }, t("fake.button", { n: reports, needed: data.reportsNeeded })), reporters && ballot(key, [[t("votes.reportedBy"), reporters]], mine && (() => send(false)))];
  };
  const verdicts = { approved: t("verdict.approved"), rejected: t("verdict.rejected"), fake: t("verdict.fake") };
  const outcome = (w) => w.status === "won" ? `${nameOf(w.winnerId)} +${w.points}`
    : w.status === "fake" ? t("outcome.fake", { name: nameOf(w.winnerId), points: w.points, names: names(w.reporters) }) : w.status === "refused" ? t("outcome.refused", { names: names(w.refusers) }) : t("outcome.expired");
  const invite = () => h("button", { class: "big", onclick: () => run(() => share(`${location.origin}/#/g/${id}`, t("invite.share", { group: group.name }), true)) }, t("invite.button"));
  const toBottom = () => scrollTo(0, document.documentElement.scrollHeight);
  const bubble = (c) => h("div", { class: `message ${c.playerId === me.id ? "own" : ""}` },
    h("p", { class: "muted" }, c.playerId === me.id ? when(c.created) : `${c.name}, ${when(c.created)}`,
      (c.playerId === me.id || me.isHost) && h("button", { class: "delete", "aria-label": t("chat.delete", { name: c.name }), onclick: () => {
        if (confirm(t("chat.deleteConfirm"))) act(`/comments/${c.id}`, { method: "DELETE" });
      } }, "🗑️")),
    h("p", {}, c.text));
  const nothing = () => h("p", { class: "muted center" }, t("chat.empty"));
  // Reacties bij één eerder woord, onder Ranking.
  const thread = (wordId) => {
    const list = h("div", { class: "messages" });
    const draw = () => {
      const found = threads.get(wordId);
      list.replaceChildren(...(found ?? []).map(bubble));
      if (found && !found.length) list.append(nothing());
    };
    draw();
    api(`/groups/${id}/words/${wordId}/comments`).then((found) => { threads.set(wordId, found); draw(); }, () => {});
    return h("div", { class: "thread" }, list, composer(wordId));
  };
  // Eén doorlopend gesprek: elk woord begint met een kaart, daaronder de reacties bij dat woord.
  const conversation = (wordId) => {
    const list = h("div", { class: "messages" });
    const card = (w) => {
      const photo = w.photoId && image(id, w.photoId, "pic", t("photo.caption", { word: w.word, name: w.winner }));
      const [icon, result] = {
        won: ["🏆", t("chat.won", { name: w.winner, points: w.points })], fake: ["🚩", t("chat.fake", { name: w.winner })],
        refused: ["🚫", t("chat.refused")], expired: ["⌛", t("chat.expired")], open: ["📸", t("chat.open")],
      }[w.status];
      return h("div", { class: `topic ${w.status === "open" ? "current" : ""}` },
        photo || h("span", { class: "pic", "aria-hidden": "true" }, icon),
        h("div", {}, h("h2", {}, w.word),
          h("p", { class: "muted" }, result, w.chosenBy && ` · ${t("chat.by", { name: w.chosenBy })}`)));
    };
    const miss = (f) => h("div", { class: "topic miss" },
      image(id, f.id, "pic", `${t("photo.of", { name: f.name })}, ${verdicts[f.status]}`),
      h("div", {}, h("p", {}, h("strong", {}, t("photo.of", { name: f.name }))),
        h("p", { class: "muted" }, `${verdicts[f.status]}, ${when(f.created)}`),
        voters([...thumbs(f.votes), ["🚩", f.reporters]])));
    // Reacties en afgekeurde foto's door elkaar, op tijd.
    const talk = (w) => [...w.comments.map((c) => [c.created, bubble(c)]), ...w.misses.map((f) => [f.created, miss(f)])]
      .sort((a, b) => a[0] - b[0]).map(([, el]) => el);
    const draw = () => {
      const found = chats.get(id);
      if (!found) return;
      list.replaceChildren(...[
        found.more && h("button", { class: "small plain", onclick: () => { chatSize.set(id, found.words.length + 20); run(() => load(true)); } }, t("chat.older")),
        ...found.words.flatMap((w) => [card(w), ...talk(w)]),
        !found.words.at(-1)?.comments.length && !found.words.at(-1)?.misses.length && nothing(),
      ].filter(Boolean));
    };
    const load = (older) => api(`/groups/${id}/chat?words=${chatSize.get(id) ?? 20}`).then((found) => {
      const before = chats.get(id), last = found.words.at(-1)?.comments.at(-1);
      const page = document.documentElement, left = page.scrollHeight - scrollY; // afstand tot de onderkant
      const mine = last?.playerId === me.id && last.id !== before?.words.at(-1)?.comments.at(-1)?.id;
      chats.set(id, found);
      draw();
      if (tab !== "chat" || !list.isConnected) return;
      if (older) scrollTo(0, page.scrollHeight - left); // je blijft bij hetzelfde bericht
      else if (!before || mine || left - innerHeight < 80) toBottom(); // wie terugleest, blijft waar hij is
    });
    draw();
    load().catch(() => {});
    return h("div", { class: "thread" }, list, composer(wordId));
  };
  const composer = (wordId) => {
    const input = draft(wordId, field(t("chat.write"), 300));
    const send = h("button", {}, t("chat.send"));
    return h("form", { class: "composer", onsubmit: async (e) => {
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
    } }, input, send);
  };
  const parts = [], chat = [], ranking = [], settings = []; // de tabbladen

  if (requests.length) parts.push(section(t("requests.title"), requests.map((p) => h("div", { class: "row" }, h("span", {}, p.name),
    h("div", { class: "actions" },
      h("button", { class: "small", onclick: () => act(`/players/${p.id}`, { method: "POST", json: { action: "accept" } }) }, t("requests.accept")),
      h("button", { class: "small plain", onclick: () => act(`/players/${p.id}`, { method: "POST", json: { action: "remove" } }) }, t("requests.refuse")))))));

  if (data.night) parts.push(h("p", { class: "muted night" }, t("word.night", { time: when(data.night) })));
  if (data.champion) parts.push(h("section", { class: "champion" }, h("h2", {}, t("champion.title", { name: data.champion.name })),
    h("p", { class: "muted" }, t("champion.text", { points: data.champion.points }))));

  clearInterval(ticker);
  if (word) {
    const left = word.expires - data.now;
    const timeLeft = h("strong"), nextUp = h("span", { class: "ticking" });
    const tick = () => {
      const now = data.now + Date.now() - data.received; // de klok van de server telt
      // Speeltijd tot een moment: 's nachts staat de klok stil.
      const until = (at) => at - now - word.nights.reduce((sum, [from, to]) => sum + Math.max(0, Math.min(to, at) - Math.max(from, now)), 0);
      timeLeft.textContent = duration(until(word.expires));
      if (word.next) nextUp.textContent = countdown(until(word.next.at));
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
      h("p", { class: "muted center" }, t("word.chosenBy", { name: nameOf(word.chosenBy) })),
      h("p", { class: "word" }, word.word),
      left > 0 && judging ? (word.canSubmit || word.held) && h("p", { class: "muted center" }, t("word.canStill", { points: tn("points", word.points) }), timeLeft)
        : left > 0 ? [h("div", { class: "stats" },
        h("p", {}, h("strong", {}, `${word.points}`), tn("word.worth", word.points)),
        h("p", {}, timeLeft, t("word.left", { time: when(word.expires) }))),
        h("p", { class: "muted center" }, word.next ? [t("word.next", { n: word.next.points }), nextUp] : t("word.max"))]
        : h("p", { class: "muted center" }, t("word.over")),
      word.canSubmit && h("button", { class: `big ${judging ? "plain" : ""}`, onclick: () => openCamera(word.word, sendPhoto) }, t("word.shoot")),
      word.canSubmit && !config.cameraRequired && [picker, h("button", { class: "big plain", onclick: () => picker.click() }, t("word.pick"))],
      word.canSubmit && (!judging || word.attemptsLeft < 3) && h("p", { class: "muted center" }, tn("word.attempts", word.attemptsLeft, { penalty: word.rejectedPenalty })),
      left > 0 && word.chosenBy !== me.id && (word.attemptsLeft === 0 ? h("p", { class: "muted center" }, t("word.noAttempts"))
        : word.blocked && h("p", { class: "muted center" }, t("word.blocked", { time: when(word.blocked) }))),
      word.chosenBy === me.id && !judging && h("p", { class: "muted center" }, t("word.yours", { points: tn("points", word.bonus), penalty: word.tooHard })),
      (word.canRefuse || (word.refusers && word.refusals > 0)) && h("div", { class: "center refuse" }, h("button", { class: `small ${word.myRefusal ? "on" : "plain"}`, "aria-pressed": String(word.myRefusal), onclick: () => {
        if (word.refusers) return toggleVotes(word.id); // al gestemd, of je eigen woord
        if (!confirm(`${tn("word.refuseConfirm", word.refusalsNeeded, { word: word.word, name: nameOf(word.chosenBy) })}${word.held ? ` ${t("word.refuseHeld")}` : ""}`)) return;
        openVotes.add(word.id);
        refuse(true);
      } }, t("word.refuse", { n: word.refusals, needed: word.refusalsNeeded })),
      word.refusers && ballot(word.id, [[t("votes.refusedBy"), word.refusers]], word.myRefusal && word.canRefuse && (() => refuse(false))))));
    if (word.held) parts.push(section(t("held.title"),
      image(id, word.held, "photo", t("held.caption", { word: word.word })),
      h("p", { class: "muted" }, t("held.info")),
      left > 0 && !word.blocked && h("button", { class: "big", onclick: () => act(`/photos/${word.held}/submit`, { method: "POST" }) }, t("held.submit")),
      h("button", { class: "big plain", onclick: () => {
        if (confirm(t("held.discardConfirm"))) act(`/photos/${word.held}`, { method: "DELETE" });
      } }, t("held.discard"))));
  } else if (data.canChoose) {
    const input = draft(id, field(t("word.example"), 40));
    const done = async () => {
      input.value = "";
      drafts.delete(id);
      shown = "";
      await refresh();
    };
    const race = data.race && { refused: () => t("word.raceText", { word: data.race.word }), expired: () => t("word.raceExpired", { word: data.race.word }),
      late: () => t("word.raceLate", { name: nameOf(group.pickerId) }) }[data.race.why]();
    parts.push(section(race ? t("word.race") : t("word.choose"),
      h("p", {}, race || (data.anyoneAt ? t("word.chooseBefore", { time: when(data.anyoneAt) }) : t("word.chooseLate"))),
      h("p", { class: "muted" }, `💡 ${t("word.anything")}`),
      form(t("word.start"), async () => {
        try {
          await api(`/groups/${id}/words`, { method: "POST", json: { word: input.value } });
        } catch (e) {
          if (e.status === 409) await done(); // een ander was eerder: toon dat woord
          throw e;
        }
        await done();
      }, input)));
  } else {
    parts.push(section("", h("p", { class: "center" }, t("word.waiting", { name: nameOf(group.pickerId) })),
      h("p", { class: "muted center" }, t("word.waitingUntil", { time: when(data.anyoneAt) }))));
  }

  for (const p of photos) {
    const own = p.playerId === me.id;
    const vote = (up) => p.myVote !== up && act(`/photos/${p.id}/vote`, { method: "POST", json: { up } });
    parts.push(section(own ? t("photo.yours") : t("photo.of", { name: nameOf(p.playerId) }),
      image(id, p.id, "photo", t("photo.caption", { word: word.word, name: nameOf(p.playerId) })),
      !p.inReview ? h("p", { class: "muted" }, t("review.queue"))
        : [h("p", { class: "muted" }, t("review.question")),
          own ? h("p", {}, `👍 ${p.up}   👎 ${p.down}`)
            : h("div", { class: "votes" },
              h("button", { class: p.myVote === true ? "on" : "plain", onclick: () => vote(true) }, `👍 ${p.up}`),
              h("button", { class: p.myVote === false ? "on" : "plain", onclick: () => vote(false) }, `👎 ${p.down}`)),
          h("div", { class: "ballot" }, voters(thumbs(p.votes)))],
      (!own || p.reports > 0) && h("div", { class: "fakes" }, reportButton(p.id, nameOf(p.playerId), p))));
  }

  const topic = word ?? history[0];
  if (attempts.length) parts.push(section(word ? t("attempts.earlier") : t("attempts.title", { word: topic.word }), h("div", { class: "attempts" },
    attempts.map((a) => h("div", {}, image(id, a.id, "thumb", `${t("photo.caption", { word: topic.word, name: nameOf(a.playerId) })}, ${verdicts[a.status]}`),
      h("strong", {}, nameOf(a.playerId)), h("span", { class: "muted" }, verdicts[a.status]),
      h("div", { class: "ballot" }, voters([...thumbs(a.votes), ["🚩", a.reporters]])))))));

  if (players.length < 2) parts.push(section("", h("p", { class: "center" }, t("alone")), invite()));

  // Na een ronde praat je door over het laatste woord.
  chat.push(topic ? h("div", { class: "chat" }, conversation(topic.id))
    : section("", h("p", { class: "muted center" }, t("chat.none"))));

  const rank = (p) => {
    const place = players.filter((other) => other.score > p.score).length;
    return (p.score > 0 && ["🥇", "🥈", "🥉"][place]) || `${place + 1}`;
  };
  ranking.push(section(t("ranking.title"), h("p", { class: "muted" }, t("ranking.goal", { goal: data.goal })), players.map((p) => h("div", { class: `row ${p.id === me.id ? "me" : ""}` },
    h("span", { class: "rank" }, rank(p)),
    h("span", { class: "name" }, `${p.name}${p.id === group.hostId ? " ★" : ""}${p.id === me.id ? ` ${t("ranking.you")}` : ""}`,
      p.wins > 0 && h("span", { role: "img", "aria-label": tn("ranking.wins", p.wins) }, ` 🏆${p.wins > 1 ? ` ${p.wins}` : ""}`)),
    h("strong", { class: "score" }, `${p.score}`)))));

  if (history.length) ranking.push(section(t("ranking.words"), history.map((w) => [h("div", { class: "row past" },
    w.photoId ? image(id, w.photoId, "thumb", t("photo.caption", { word: w.word, name: nameOf(w.winnerId) })) : h("span", { class: "thumb none", "aria-hidden": "true" }, "🤷"),
    h("div", {},
      h("strong", {}, w.word),
      h("p", { class: "muted" }, outcome(w), w.chooserPoints && [h("br"), `${t("word.chosenBy", { name: nameOf(w.chosenBy) })} ${w.chooserPoints > 0 ? "+" : ""}${w.chooserPoints}`]),
      h("div", { class: "actions" },
        w.photoId && w.canReport && (w.winnerId !== me.id || w.reports > 0) && reportButton(w.photoId, nameOf(w.winnerId), w, true),
        h("button", { class: "small plain", "aria-label": t("chat.count", { word: w.word, n: w.comments }), "aria-expanded": String(openThreads.has(w.id)), onclick: () => {
          if (!openThreads.delete(w.id)) openThreads.add(w.id);
          render(id, data);
        } }, `💬 ${w.comments}`)))),
    openThreads.has(w.id) && thread(w.id)]).flat()));

  const myName = players.find((p) => p.id === me.id).name;
  const nameInput = draft(`name:${id}`, field(t("name"), 20, myName));
  settings.push(
    section(t("invite.title"),
      h("p", { class: "muted" }, group.isPublic ? t("invite.public") : t("invite.private")),
      h("input", { type: "text", readonly: true, value: `${location.origin}/#/g/${id}`, "aria-label": t("invite.link"), onclick: (e) => e.target.select() }),
      invite()),
    section(t("myName.title"), form(t("myName.save"), async () => {
      await api(`/groups/${id}/name`, { method: "POST", json: { player: nameInput.value } });
      store.set("pc_name", nameInput.value.trim());
      drafts.delete(`name:${id}`);
      shown = "";
      nameInput.value = nameInput.defaultValue; // niet meer aan het typen
      await refresh();
      loadAccount().catch(() => {}); // de naam staat ook in het menu
      toast(t("myName.saved"));
    }, nameInput)),
    section(t("device.title"),
      h("button", { class: "big plain", onclick: () => run(async () => { await togglePush(id, me.push); shown = ""; await refresh(); }) },
        me.push ? t("device.pushOff") : t("device.pushOn")),
      ANDROID && installPrompt && installButton()));
  if (config.mail && !me.email) settings.push(loginSection(async () => { shown = ""; await Promise.all([loadAccount(), refresh()]); }));
  const others = players.filter((p) => p.id !== me.id);
  const leave = h("button", { class: "big plain danger", onclick: () => {
    if (confirm(others.length ? `${t("leave.confirm", { group: group.name })}${me.isHost ? ` ${t("leave.confirmHost")}` : ""}`
      : t("leave.confirmLast", { group: group.name })))
      run(async () => { await api(`/groups/${id}/leave`, { method: "POST" }); location.hash = "#/"; });
  } }, t("leave.button"));
  if (!me.isHost) settings.push(section(t("leave.title"), leave));
  else settings.push(section(t("manage.title"),
    others.map((p) => h("div", { class: "row" }, h("span", {}, p.name),
      h("div", { class: "actions" },
        h("button", { class: "small plain", "aria-label": t("manage.hostFor", { name: p.name }), onclick: () => {
          if (confirm(t("manage.hostConfirm", { name: p.name }))) act(`/players/${p.id}`, { method: "POST", json: { action: "host" } });
        } }, t("manage.host")),
        h("button", { class: "small plain", "aria-label": t("manage.removeFor", { name: p.name }), onclick: () => {
          if (confirm(t("manage.removeConfirm", { name: p.name }))) act(`/players/${p.id}`, { method: "POST", json: { action: "remove" } });
        } }, t("manage.remove"))))),
    h("button", { class: "big plain", onclick: () => {
      if (confirm(t("manage.restartConfirm"))) act("/restart", { method: "POST" });
    } }, t("manage.restart")),
    leave,
    h("button", { class: "big plain danger", onclick: () => {
      if (confirm(t("manage.deleteConfirm")))
        run(async () => { await api(`/groups/${id}`, { method: "DELETE" }); location.hash = "#/"; });
    } }, t("manage.deleteGroup"))));

  // Een stip wijst op iets nieuws op een tabblad dat je nu niet ziet.
  const seenKey = topic && `pc_seen:${id}`, [seenWord, seenCount] = (seenKey && store.get(seenKey) || "").split(":");
  const unread = topic && topic.comments > (seenWord === topic.id ? Number(seenCount) : 0);
  const todo = requests.length || data.canChoose || photos.some((p) => p.inReview && p.playerId !== me.id && p.myVote === null);
  const tabs = [["word", "📸", t("tab.word"), parts, todo], ["chat", "💬", t("tab.chat"), chat, unread], ["ranking", "🏆", t("tab.ranking"), ranking, false], ["settings", "⚙️", t("tab.settings"), settings, false]]
    .map(([key, icon, label, content, news]) => ({
      key, news, panel: h("div", {}, ...content),
      button: h("button", { onclick: () => { tab = key; select(); if (key === "chat") toBottom(); else scrollTo(0, 0); } }, h("span", { "aria-hidden": "true" }, icon), label),
    }));
  const select = () => {
    for (const item of tabs) {
      const current = item.key === tab;
      if (current) item.news = false;
      item.panel.hidden = !current;
      item.button.setAttribute("aria-current", String(current));
      item.button.classList.toggle("news", !!item.news);
    }
    if (tab === "chat" && topic) store.set(seenKey, `${topic.id}:${topic.comments}`);
  };
  select();
  app.replaceChildren(h("h1", {}, group.name), ...tabs.map((item) => item.panel), h("nav", { "aria-label": t("tab.menu") }, tabs.map((item) => item.button)));
}

async function togglePush(id, on) {
  if (on) return api(`/groups/${id}/push`, { method: "POST", json: { subscription: null } });
  if (!("PushManager" in window) || !("serviceWorker" in navigator)) {
    throw new Error(APPLE
      ? config.mail ? t("push.iosAccount") : t("push.ios")
      : t("push.unsupported"));
  }
  if ((await Notification.requestPermission()) !== "granted") throw new Error(t("push.denied"));
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(config.vapid.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  await api(`/groups/${id}/push`, { method: "POST", json: { subscription: sub.toJSON() } });
  toast(t("push.on"));
}

// ---------- kopbalk ----------
// Vlag en code in de kopbalk, net als in IJsclubklassement. Ben je ingelogd, dan staat de taalkeuze in het gebruikersmenu.
const flag = (code) => h("img", { class: "flag", src: `/flag-${code}.svg`, alt: "" });
const languageName = () => LANGUAGES.find(([code]) => code === lang())[1];
const languages = () => LANGUAGES.map(([code, name]) => h("button", { lang: code, "aria-current": code === lang() ? "true" : null, onclick: () => run(async () => {
  await chooseLang(code);
  showMenu();
  api("/language", { method: "POST" }).catch(() => {}); // meldingen in dezelfde taal
  shown = "";
  if (location.hash.startsWith("#/g/")) await refresh(); // zelfde tabblad
  else await navigate();
}) }, flag(code), name));
const languageMenu = () => h("details", { class: "menu" },
  h("summary", { "aria-label": `${t("language")}: ${languageName()}` }, flag(lang()), lang().toUpperCase()),
  h("div", {}, languages()));

// Het gebruikersmenu uit Concepts (libs/shared-ui/ui/user-menu), zonder Angular: zelfde opbouw, maten en initialen.
function initials(name) {
  const parts = name.trim().split(/\s+/).map((part) => [...part]);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2).join("")).toUpperCase();
}
function userMenu({ email, name }) {
  const label = name || email.split("@")[0];
  const avatar = () => h("span", { class: "avatar", "aria-hidden": "true" }, initials(label));
  const item = (icon, text, onclick, cls) => h("button", { class: cls, onclick: () => { menu.open = false; onclick(); } }, h("span", { class: "item-icon", "aria-hidden": "true" }, icon), text);
  // Na uitloggen of verwijderen begint dit toestel als nieuwe speler.
  const leaveAccount = async (path, options) => {
    await api(path, options);
    store.set("pc_token", (token = newToken()));
    forgetPlayer();
    toHome();
  };
  const menu = h("details", { class: "menu user" },
    h("summary", { "aria-label": `${t("account.title")}: ${label}` }, avatar(), h("span", { class: "user-label" }, label), h("span", { class: "chevron", "aria-hidden": "true" })),
    h("div", {},
      h("div", { class: "user-head" }, avatar(), h("div", {}, h("strong", {}, label), h("span", { class: "muted" }, email))),
      item("👥", t("home.mine"), toHome),
      h("details", {}, h("summary", {}, h("span", { class: "item-icon" }, flag(lang())), languageName(), h("span", { class: "chevron", "aria-hidden": "true" })), languages()),
      item("🗑️", t("account.delete"), () => confirm(t("account.deleteConfirm")) && run(async () => {
        await leaveAccount("/account", { method: "DELETE" });
        toast(t("account.deleted"));
      }), "danger"),
      h("hr"),
      item("🚪", t("account.logout"), () => run(async () => {
        const reg = await navigator.serviceWorker?.getRegistration();
        const sub = await reg?.pushManager?.getSubscription();
        await leaveAccount("/logout", { method: "POST", json: { endpoint: sub?.endpoint } });
      }))));
  return menu;
}
let account = {}, menuFor;
function showMenu() {
  const key = JSON.stringify([account.email, account.name, lang()]);
  if (key === menuFor) return; // een open menu niet dichtklappen
  menuFor = key;
  document.querySelector("header .menu")?.remove();
  document.querySelector("header").append(account.email ? userMenu(account) : languageMenu());
}
async function loadAccount() {
  const asked = token;
  const found = config.mail ? await api("/me") : {};
  if (asked === token) { account = found; showMenu(); }
  return found;
}
showMenu();
addEventListener("click", (e) => { for (const open of document.querySelectorAll("header details[open]")) if (!open.contains(e.target)) open.open = false; });
addEventListener("keydown", (e) => {
  const open = e.key === "Escape" && document.querySelector("header .menu[open]");
  if (open) { open.open = false; open.querySelector("summary").focus(); }
});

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
  app.replaceChildren(h("p", { class: "muted center" }, t("loading")));
  const restore = location.hash.match(/^#\/herstel\/([0-9a-f-]{36})$/);
  if (restore) {
    if (restore[1] !== token && confirm(t("restore.confirm"))) {
      store.set("pc_token", (token = restore[1]));
      images.clear();
    }
    history.replaceState(null, "", "#/");
  }
  try {
    config ??= await api("/config");
    if (location.hash.startsWith("#/g/")) {
      loadAccount().catch(() => {});
      await refresh();
      timer = setInterval(() => document.visibilityState === "visible" && refresh().catch(() => {}), 8000);
    } else await home();
  } catch (e) {
    app.replaceChildren(section("", h("p", {}, e.message || t("error")), h("a", { href: "#/" }, t("toStart"))));
  }
}
addEventListener("hashchange", navigate);
addEventListener("visibilitychange", () => document.visibilityState === "visible" && refresh().catch(() => {}));
navigator.serviceWorker?.register("/sw.js");
navigate();
