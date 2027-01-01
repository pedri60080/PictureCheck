export class HttpError extends Error {
  constructor(status, key, params) {
    super(key); // tekst staat in src/lang, onder error.<key>
    Object.assign(this, { status, key, params });
  }
}
export const fail = (status, key, params) => { throw new HttpError(status, key, params); };
export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
export const uuid = () => crypto.randomUUID();
export async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function clean(value, max, field) {
  const s = String(value ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().replace(/\s+/g, " ");
  if (!s) fail(400, `empty.${field}`);
  if (s.length > max) fail(400, "tooLong", { max });
  return s;
}
