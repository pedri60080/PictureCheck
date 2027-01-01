// Vervangt de Cloudflare-diensten D1 (database) en R2 (foto's) door SQLite en bestanden.
// Alleen wat de app gebruikt: prepare/bind/first/all/run, batch, en put/get/delete.
import { mkdirSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

class Statement {
  constructor(db, sql, values = []) {
    Object.assign(this, { db, sql, values });
  }
  bind(...values) {
    return new Statement(this.db, this.sql, values);
  }
  // SQLite ziet ?1 als een parameter met een naam; die moet als object worden meegegeven.
  get args() {
    return /\?\d/.test(this.sql) ? [Object.fromEntries(this.values.map((v, i) => [`?${i + 1}`, v]))] : this.values;
  }
  async first() {
    return this.db.prepare(this.sql).get(...this.args) ?? null;
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...this.args) };
  }
  runNow() {
    return { meta: { changes: Number(this.db.prepare(this.sql).run(...this.args).changes) } };
  }
  async run() {
    return this.runNow();
  }
}

export function openDatabase(dir) {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "picturecheck.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000");
  return {
    prepare: (sql) => new Statement(db, sql),
    // Net als bij D1: alles of niets. Volledig synchroon, dus er komt niets tussendoor.
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((s) => s.runNow());
        db.exec("COMMIT");
        return results;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    close: () => db.close(),
  };
}

export function openPhotos(dir) {
  mkdirSync(dir, { recursive: true });
  const file = (id) => {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Ongeldig foto-id");
    return join(dir, `${id}.jpg`);
  };
  return {
    async put(id, bytes) {
      await writeFile(`${file(id)}.tmp`, bytes);
      await rename(`${file(id)}.tmp`, file(id));
    },
    async get(id) {
      try {
        return { body: await readFile(file(id)) };
      } catch (e) {
        if (e.code === "ENOENT") return null;
        throw e;
      }
    },
    async delete(ids) {
      await Promise.all([ids].flat().map((id) => rm(file(id), { force: true })));
    },
  };
}
