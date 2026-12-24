import { defineConfig } from "vite";
import path from "node:path";
export default defineConfig({ root: path.resolve(process.cwd(),"client"), base:"./", build:{outDir:"../dist",emptyOutDir:true}, server:{proxy:{"/api":"http://localhost:10000"}} });
