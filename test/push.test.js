// Controleert de eigen pushversleuteling tegen de bibliotheek http_ece.
import assert from "node:assert";
import crypto from "node:crypto";
import * as ece from "http_ece";
import { encrypt, b64u, validSubscription } from "../src/push.js";

const ua = crypto.createECDH("prime256v1");
ua.generateKeys();
const auth = crypto.randomBytes(16);
const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } };
const out = Buffer.from(await encrypt(sub, "hallo pink"));
const plain = ece.decrypt(out, { version: "aes128gcm", privateKey: ua, authSecret: b64u(auth) });
assert.equal(plain.toString(), "hallo pink");
assert.ok(validSubscription(sub));
assert.ok(!validSubscription({ ...sub, endpoint: "https://evil.example/x" }));
console.log("push: ok");
