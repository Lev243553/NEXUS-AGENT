import { defineConfig } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({ root: path.resolve(process.cwd(),"client"), base:"./", build:{outDir:"../dist",emptyOutDir:true,rollupOptions:{input:{main:path.resolve(here,"index.html"),studio:path.resolve(here,"studio.html")}}}, server:{proxy:{"/api":"http://localhost:10000"}} });
