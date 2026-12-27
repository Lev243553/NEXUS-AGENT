import { defineConfig } from "vite";
import path from "node:path";
export default defineConfig({ root: path.resolve(process.cwd(),"client"), base:"./", build:{outDir:"../dist",emptyOutDir:true,rollupOptions:{input:{main:path.resolve(process.cwd(),"client/index.html"),tokens:path.resolve(process.cwd(),"client/token-center.html")}}}, server:{proxy:{"/api":"http://localhost:10000"}} });
