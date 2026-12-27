import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";

const FILES = ["users", "sessions", "conversations", "messages", "usage", "operations", "token_store"];
const { Pool } = pg;

export class KeyedMutex {
  #tails = new Map();
  async run(keys, fn) {
    const ordered = [...new Set(Array.isArray(keys) ? keys : [keys])].sort();
    const releases = [];
    try {
      for (const key of ordered) {
        const previous = this.#tails.get(key) || Promise.resolve();
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const tail = previous.then(() => gate);
        this.#tails.set(key, tail);
        await previous;
        releases.push(() => { release(); if (this.#tails.get(key) === tail) this.#tails.delete(key); });
      }
      return await fn();
    } finally { for (const release of releases.reverse()) release(); }
  }
}

export class StorageRepository {
  constructor(directory = process.env.DATA_DIR || "./data") {
    this.directory = path.resolve(directory);
    this.mutex = new KeyedMutex();
    const databaseUrl = process.env.STORAGE_POSTGRES_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL;
    // pg-connection-string can override the explicit SSL object when sslmode is
    // present in the URL. Supabase pooler URLs commonly include sslmode=require;
    // remove URL SSL flags and apply the intended TLS policy below.
    let normalizedDatabaseUrl = databaseUrl;
    if (databaseUrl) {
      const parsedDatabaseUrl = new URL(databaseUrl);
      parsedDatabaseUrl.searchParams.delete("sslmode");
      parsedDatabaseUrl.searchParams.delete("ssl");
      normalizedDatabaseUrl = parsedDatabaseUrl.toString();
    }
    this.pool = databaseUrl
      ? new Pool({
          connectionString: normalizedDatabaseUrl,
          ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false },
          max: Number(process.env.DB_POOL_MAX || 1),
          idleTimeoutMillis: 10000,
          connectionTimeoutMillis: 10000
        })
      : null;
  }

  async init() {
    if (this.pool) {
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS nexus_collections (
          name text PRIMARY KEY,
          data jsonb NOT NULL DEFAULT '[]'::jsonb,
          updated_at timestamptz NOT NULL DEFAULT now()
        )
      `);
      for (const name of FILES) {
        await this.pool.query(
          "INSERT INTO nexus_collections(name, data) VALUES($1, '[]'::jsonb) ON CONFLICT(name) DO NOTHING",
          [name]
        );
      }
      await this.recover();
      return;
    }
    if (process.env.VERCEL) throw new Error("DATABASE_URL_REQUIRED: persistent PostgreSQL is required on Vercel");
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const name of FILES) {
      const file = path.join(this.directory, name + ".json");
      try { await fs.access(file); } catch { await this.write(name, []); }
    }
    await this.recover();
  }

  async read(name) {
    if (!FILES.includes(name)) throw new Error("Unknown storage collection");
    if (this.pool) {
      const result = await this.pool.query("SELECT data FROM nexus_collections WHERE name = $1", [name]);
      if (!result.rows[0] || !Array.isArray(result.rows[0].data)) throw new Error("STORAGE_CORRUPTED");
      return result.rows[0].data;
    }
    const value = JSON.parse(await fs.readFile(path.join(this.directory, name + ".json"), "utf8"));
    if (!Array.isArray(value)) throw new Error("STORAGE_CORRUPTED");
    return value;
  }

  async write(name, value) {
    if (!FILES.includes(name) || !Array.isArray(value)) throw new Error("Invalid storage payload");
    if (this.pool) {
      await this.pool.query(
        "INSERT INTO nexus_collections(name, data, updated_at) VALUES($1, $2::jsonb, now()) ON CONFLICT(name) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
        [name, JSON.stringify(value)]
      );
      return;
    }
    const target = path.join(this.directory, name + ".json");
    const temp = path.join(this.directory, "." + name + "." + randomUUID() + ".tmp");
    const handle = await fs.open(temp, "wx", 0o600);
    try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(temp, target);
    try {
      const dir = await fs.open(this.directory, "r");
      try { await dir.sync(); } finally { await dir.close(); }
    } catch { /* Directory fsync is platform-dependent. */ }
  }

  async update(name, keys, fn) {
    if (!FILES.includes(name)) throw new Error("Unknown storage collection");
    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        const selected = await client.query(
          "SELECT data FROM nexus_collections WHERE name = $1 FOR UPDATE",
          [name]
        );
        const rows = selected.rows[0]?.data;
        if (!Array.isArray(rows)) throw new Error("STORAGE_CORRUPTED");
        const result = await fn(rows);
        await client.query(
          "UPDATE nexus_collections SET data = $2::jsonb, updated_at = now() WHERE name = $1",
          [name, JSON.stringify(rows)]
        );
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
    }
    return this.mutex.run(["storage:" + name, ...(Array.isArray(keys) ? keys : [keys])], async () => {
      const rows = await this.read(name);
      const result = await fn(rows);
      await this.write(name, rows);
      return result;
    });
  }

  async recover() {
    if (!this.pool) {
      for (const entry of await fs.readdir(this.directory)) {
        if (entry.endsWith(".tmp")) await fs.rm(path.join(this.directory, entry), { force: true });
      }
    }
    for (const name of FILES) await this.read(name);
    await this.update("operations", "recovery:operations", rows => {
      for (const op of rows) {
        if (op.lifecycle === "CREATED") {
          op.lifecycle = "failed";
          op.reconciliationStatus = "none";
          op.deliveryUncertain = false;
          op.completedAt = new Date().toISOString();
          op.error = { code: "INTERRUPTED_BEFORE_DISPATCH", message: "Операция прервана до отправки провайдеру." };
          op.recoveredAt = new Date().toISOString();
        } else if (["RESERVED", "PREPARED", "DISPATCHING", "completing"].includes(op.lifecycle)) {
          op.lifecycle = "RECONCILIATION_REQUIRED";
          op.reconciliationStatus = "pending";
          op.deliveryUncertain = true;
          op.recoveredAt = new Date().toISOString();
        }
      }
    });
  }
}
