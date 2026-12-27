import { app } from "../backend/server.js";

export default function handler(req, res) {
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

  return app(req, res);
}
