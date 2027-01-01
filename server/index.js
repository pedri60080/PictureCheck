// Draait dezelfde app als de Cloudflare Worker, maar op gewoon Node (Docker).
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import worker from "../src/index.js";
import { translate, validLang } from "../src/i18n.js";
import { MAX_PHOTO_BYTES } from "../src/rules.js";
import { openMail } from "./mail.js";
import { openDatabase, openPhotos } from "./store.js";

const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || "data";
const VERSION = process.env.APP_VERSION || "dev";
const PUBLIC = join(import.meta.dirname, "../public");
const TYPES = {
  ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".ico": "image/x-icon", ".js": "text/javascript; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
};

const env = { ...process.env, DB: openDatabase(DATA_DIR), PHOTOS: openPhotos(join(DATA_DIR, "photos")), MAIL: openMail(process.env) };
const ctx = { waitUntil: (promise) => promise.catch((e) => console.error(e)) };

// Alleen deze vaste bestanden zijn op te vragen.
const files = new Map(readdirSync(PUBLIC).filter((name) => TYPES[extname(name)])
  .map((name) => [`/${name}`, { body: readFileSync(join(PUBLIC, name)), type: TYPES[extname(name)] }]));
// Cloudflare laat browsers scripts uren bewaren. Met de versie in het adres haalt iedereen na een release meteen de nieuwe op.
// De modules laden elkaar met een relatief adres en krijgen de versie dus vanzelf mee.
const VERSIONED = /^\/v\/[^/]+(?=\/[^/]+\.(?:js|css|svg)$)/;
{
  const page = files.get("/index.html");
  page.body = Buffer.from(page.body.toString().replace(/"(\/(?:app\.js|style\.css|icon\.svg))"/g, `"/v/${encodeURIComponent(VERSION)}$1"`));
}
// Zoekmachines en gedeelde links hebben het volledige adres nodig.
if (process.env.PUBLIC_URL) {
  const url = new URL("/", process.env.PUBLIC_URL).href;
  const page = files.get("/index.html");
  page.body = Buffer.from(page.body.toString().replace("</head>", `  <link rel="canonical" href="${url}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${url}delen.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
</head>`));
}
files.set("/", files.get("/index.html"));
// Dezelfde beveiligingsheaders als op Cloudflare.
const headers = Object.fromEntries(readFileSync(join(PUBLIC, "_headers"), "utf8").split("\n")
  .filter((line) => /^\s+\S+:/.test(line)).map((line) => [line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).trim()]));

const tooLarge = Symbol();
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_PHOTO_BYTES) throw tooLarge;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function handle(req, res) {
  const { pathname } = new URL(req.url, "http://localhost");
  if (pathname === "/api/deploy-version") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify({ version: VERSION }));
  }
  if (!pathname.startsWith("/api/")) {
    const file = (req.method === "GET" || req.method === "HEAD") && files.get(pathname.replace(VERSIONED, ""));
    if (!file) return res.writeHead(404, headers).end();
    res.writeHead(200, { ...headers, "content-type": file.type, "cache-control": "no-cache" });
    return res.end(req.method === "HEAD" ? undefined : file.body);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const request = new Request(`http://localhost${req.url}`, {
    method: req.method,
    // Zonder Cloudflare ervoor telt het adres van de verbinding voor de daglimieten.
    headers: { "cf-connecting-ip": req.socket.remoteAddress ?? "", ...req.headers },
    body: hasBody ? await readBody(req) : undefined,
  });
  const response = await worker.fetch(request, env, ctx);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}

const server = createServer((req, res) => handle(req, res).catch((e) => {
  if (e !== tooLarge) console.error(e);
  if (!res.headersSent) res.writeHead(e === tooLarge ? 413 : 500, { "content-type": "application/json", connection: "close" });
  res.end(JSON.stringify({ error: translate(validLang(req.headers["x-lang"]), e === tooLarge ? "error.photoTooBig" : "error.generic") }));
}));
server.listen(PORT, () => console.log(`PictureCheck ${VERSION} op poort ${PORT}`));

// Zelfde ritme als de cron in wrangler.jsonc.
const scheduled = () => worker.scheduled({}, env, ctx).catch((e) => console.error(e));
scheduled();
setInterval(scheduled, 5 * 60_000);

for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => { env.DB.close(); process.exit(0); });
