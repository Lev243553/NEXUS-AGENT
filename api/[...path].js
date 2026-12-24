import { app } from "../backend/server.js";

export const config = { api: { bodyParser: { sizeLimit: "256kb" } } };
export default app;
