// Verstuurt mail via SMTP met TLS (bijvoorbeeld Gmail of Resend). Zonder SMTP_HOST staat inloggen met e-mail uit.
import { randomUUID } from "node:crypto";
import { connect as connectPlain } from "node:net";
import { connect as connectTls } from "node:tls";

const TIMEOUT = 15_000;
const b64 = (text) => Buffer.from(text).toString("base64");

export function openMail({ SMTP_HOST: host, SMTP_PORT, SMTP_USER: user, SMTP_PASS, MAIL_FROM, SMTP_TLS }) {
  const pass = SMTP_PASS?.replace(/\s/g, ""); // Google toont een app-wachtwoord met spaties
  if (!host || !user || !pass) return null;
  const from = MAIL_FROM || user;
  const port = Number(SMTP_PORT || 465);
  // Zonder TLS gaat het wachtwoord leesbaar over de lijn, dus dat kan alleen voor een test op deze machine.
  const plain = SMTP_TLS === "false" && host === "127.0.0.1";

  return {
    async send({ to, subject, text }) {
      const socket = plain ? connectPlain({ host, port }) : connectTls({ host, port, servername: host });
      socket.setEncoding("utf8");
      socket.setTimeout(TIMEOUT, () => socket.destroy(new Error("SMTP: geen antwoord")));
      // Een antwoord kan uit meer regels bestaan; de laatste heeft een spatie na de code.
      const reply = (async function* () {
        let buffer = "";
        for await (const chunk of socket) {
          buffer += chunk;
          for (let end; (end = buffer.search(/^\d{3}(?: .*)?\r?\n/m)) >= 0;) {
            const stop = buffer.indexOf("\n", end) + 1;
            yield buffer.slice(end, end + 3);
            buffer = buffer.slice(stop);
          }
        }
      })();
      const expect = async (code, step) => {
        const { value, done } = await reply.next();
        if (done || value !== code) throw new Error(`SMTP: ${step} gaf ${value ?? "geen antwoord"}`);
      };
      const say = (line, code, step) => { socket.write(`${line}\r\n`); return expect(code, step); };
      try {
        await expect("220", "verbinding");
        await say("EHLO picturecheck", "250", "EHLO");
        await say(`AUTH PLAIN ${b64(`\0${user}\0${pass}`)}`, "235", "aanmelden");
        await say(`MAIL FROM:<${from}>`, "250", "afzender");
        await say(`RCPT TO:<${to}>`, "250", "ontvanger");
        await say("DATA", "354", "DATA");
        await say([
          `From: PictureCheck <${from}>`, `To: <${to}>`, `Subject: =?UTF-8?B?${b64(subject)}?=`,
          `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`, `Message-ID: <${randomUUID()}@${from.split("@")[1]}>`,
          "Auto-Submitted: auto-generated", "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64",
          "", ...b64(text).match(/.{1,76}/g), ".",
        ].join("\r\n"), "250", "bericht");
        socket.end("QUIT\r\n");
      } finally {
        setTimeout(() => socket.destroy(), 1000).unref();
      }
    },
  };
}
