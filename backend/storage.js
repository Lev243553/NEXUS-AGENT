import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
const FILES = ["users","sessions","conversations","messages","usage","operations"];
export class KeyedMutex {
  #tails = new Map();
  async run(keys, fn) {
    const ordered = [...new Set(Array.isArray(keys) ? keys : [keys])].sort();
    const releases = [];
    try {
      for (const key of ordered) {
        const previous = this.#tails.get(key) || Promise.resolve();
        let release; const gate = new Promise(resolve => { release = resolve; });
        const tail = previous.then(() => gate); this.#tails.set(key, tail);
        await previous; releases.push(() => { release(); if (this.#tails.get(key) === tail) this.#tails.delete(key); });
      }
      return await fn();
    } finally { for (const release of releases.reverse()) release(); }
  }
}
export class StorageRepository {
  constructor(directory = process.env.DATA_DIR || "./data") { this.directory = path.resolve(directory); this.mutex = new KeyedMutex(); }
  async init() {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const name of FILES) { const file = path.join(this.directory, name + ".json"); try { await fs.access(file); } catch { await this.write(name, []); } }
    await this.recover();
  }
  async read(name) { if (!FILES.includes(name)) throw new Error("Unknown storage collection"); const value = JSON.parse(await fs.readFile(path.join(this.directory, name + ".json"), "utf8")); if (!Array.isArray(value)) throw new Error("STORAGE_CORRUPTED"); return value; }
  async write(name, value) {
    if (!FILES.includes(name) || !Array.isArray(value)) throw new Error("Invalid storage payload");
    const target = path.join(this.directory, name + ".json"); const temp = path.join(this.directory, "." + name + "." + randomUUID() + ".tmp");
    const handle = await fs.open(temp, "wx", 0o600); try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); } finally { await handle.close(); }
    await fs.rename(temp, target);
    try { const dir = await fs.open(this.directory, "r"); try { await dir.sync(); } finally { await dir.close(); } } catch { /* Directory fsync is platform-dependent. */ }
  }
  async update(name, keys, fn) { return this.mutex.run(["storage:" + name, ...(Array.isArray(keys) ? keys : [keys])], async () => { const rows = await this.read(name); const result = await fn(rows); await this.write(name, rows); return result; }); }
  async recover() {
    for (const entry of await fs.readdir(this.directory)) if (entry.endsWith(".tmp")) await fs.rm(path.join(this.directory, entry), { force: true });
    for (const name of FILES) await this.read(name);
    await this.update("operations", "recovery:operations", rows => { for (const op of rows) {\n      if (op.lifecycle === "CREATED") { op.lifecycle = "failed"; op.reconciliationStatus = "none"; op.deliveryUncertain = false; op.completedAt = new Date().toISOString(); op.error = { code: "INTERRUPTED_BEFORE_DISPATCH", message: "Операция прервана до отправки провайдеру." }; op.recoveredAt = new Date().toISOString(); }\n      else if (["RESERVED","PREPARED","DISPATCHING","completing"].includes(op.lifecycle)) { op.lifecycle = "RECONCILIATION_REQUIRED"; op.reconciliationStatus = "pending"; op.deliveryUncertain = true; op.recoveredAt = new Date().toISOString(); }\n    } });
  }
}