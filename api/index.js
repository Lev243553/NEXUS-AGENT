import { app, initializeStore } from "../backend/server.js";

export default async function handler(req, res) {
  // Vercel rewrites /api/* to this single function and forwards the
  // original route in __nexus_path. Restore the Express URL before dispatch.
  const incoming = new URL(req.url || "/", "http://localhost");
  const route = incoming.searchParams.get("__nexus_path");

  if (route !== null) {
    incoming.searchParams.delete("__nexus_path");
    const safePath = route.replace(/^\\/+/, "");
    const query = incoming.searchParams.toString();
    req.url = "/api/" + safePath + (query ? "?" + query : "");
  }

  try {
    await initializeStore();
  } catch (error) {
    console.error("NEXUS_STORAGE_INIT_FAILED", {
      name: error?.name,
      code: error?.code,
      message: error?.message
    });
    return res.status(503).json({
      code: "STORAGE_UNAVAILABLE",
      message: "Хранилище временно недоступно. Проверьте подключение PostgreSQL."
    });
  }

  return app(req, res);
}
