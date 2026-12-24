const DB_NAME = "nexus-ai-pro-local";
const DB_VERSION = 1;
const STORE = "records";

function openDatabase() {
  if (!("indexedDB" in globalThis)) return Promise.resolve(null);
  return new Promise(resolve => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

export class LocalMemory {
  constructor() {
    this.database = openDatabase();
  }

  async get(key) {
    const db = await this.database;
    if (db) {
      return new Promise(resolve => {
        const request = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
        request.onsuccess = () => resolve(request.result?.value ?? null);
        request.onerror = () => resolve(null);
      });
    }
    try {
      const value = localStorage.getItem("nexus.local." + key);
      return value ? JSON.parse(value) : null;
    } catch {
      return null;
    }
  }

  async set(key, value) {
    const db = await this.database;
    if (db) {
      return new Promise(resolve => {
        const transaction = db.transaction(STORE, "readwrite");
        transaction.objectStore(STORE).put({ key, value, updatedAt: new Date().toISOString() });
        transaction.oncomplete = () => resolve(true);
        transaction.onerror = () => resolve(false);
        transaction.onabort = () => resolve(false);
      });
    }
    try {
      localStorage.setItem("nexus.local." + key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  async setAccount(user) {
    if (!user?.id) return;
    await this.set("account:" + user.id, { id: user.id, email: user.email, cachedAt: new Date().toISOString() });
    try { localStorage.setItem("nexus.lastAccount", user.id); } catch {}
  }

  async getHistory(userId) {
    return userId ? (await this.get("history:" + userId)) || [] : [];
  }

  async setHistory(userId, conversations) {
    if (!userId || !Array.isArray(conversations)) return;
    await this.set("history:" + userId, conversations);
  }

  async getMessages(userId, conversationId) {
    if (!userId || !conversationId) return [];
    return (await this.get("messages:" + userId + ":" + conversationId)) || [];
  }

  async setMessages(userId, conversationId, messages) {
    if (!userId || !conversationId || !Array.isArray(messages)) return;
    await this.set("messages:" + userId + ":" + conversationId, messages);
  }

  async clearAccount(userId) {
    if (!userId) return;
    const db = await this.database;
    const prefix = ["history:" + userId, "account:" + userId, "messages:" + userId + ":"];
    if (db) {
      await new Promise(resolve => {
        const transaction = db.transaction(STORE, "readwrite");
        const store = transaction.objectStore(STORE);
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (prefix.some(item => cursor.key === item || (item.endsWith(":") && String(cursor.key).startsWith(item)))) cursor.delete();
          cursor.continue();
        };
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => resolve();
      });
    } else {
      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const key = localStorage.key(i);
          if (key?.startsWith("nexus.local.") && prefix.some(item => key === "nexus.local." + item || (item.endsWith(":") && key.startsWith("nexus.local." + item)))) localStorage.removeItem(key);
        }
      } catch {}
    }
  }
}
