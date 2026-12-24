import express from "express";
import helmet from "helmet";
import argon2 from "argon2";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { StorageRepository } from "./storage.js";

const app = express(); const store = new StorageRepository();
const PORT = Number(process.env.PORT || 10000);
const CLODEX_BASE = (process.env.CLODEX_BASE_URL || "https://clodex.xyz/v1").replace(/\/$/, "");
const MODEL = process.env.CLODEX_MODEL || "gemini-3.1-flash-lite";
const activeStreams = new Map();
const origins = new Set((process.env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean));
app.disable("x-powered-by"); app.use(helmet({ crossOriginEmbedderPolicy: false })); app.use(express.json({ limit: "256kb" }));
const hash = value => createHash("sha256").update(value).digest("hex");
const cookie = (req, key) => { const raw = req.headers.cookie || ""; for (const part of raw.split(";")) { const i = part.indexOf("="); if (i > 0 && part.slice(0,i).trim() === key) return decodeURIComponent(part.slice(i+1).trim()); } return null; };
const publicUser = u => ({ id: u.id, email: u.email, createdAt: u.createdAt });
function apiError(res, status, code, message) { return res.status(status).json({ code, httpStatus: status, message }); }
async function auth(req, res, next) {
  try {
    const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : null;
    const sessionCookie = cookie(req, "nexus_session");
    if (bearer && sessionCookie) return apiError(res,400,"VALIDATION_ERROR","Используй только один способ авторизации.");
    const token = bearer || sessionCookie; if (!token) return apiError(res,401,"UNAUTHORIZED","Требуется вход.");
    const sessions = await store.read("sessions"); const s = sessions.find(x => x.tokenHash === hash(token) && !x.revokedAt);
    const now = Date.now(); if (!s || Date.parse(s.expiresAt) <= now || Date.parse(s.idleExpiresAt) <= now) return apiError(res,401,"UNAUTHORIZED","Сессия истекла.");
    const users = await store.read("users"); const user = users.find(x => x.id === s.userId && x.status === "active");
    if (!user) return apiError(res,401,"UNAUTHORIZED","Сессия недействительна.");
    if (!bearer && ["POST","PUT","PATCH","DELETE"].includes(req.method)) {
      const origin = req.headers.origin; if (!origin || !origins.has(origin)) return apiError(res,403,"FORBIDDEN","Источник запроса не разрешён.");
      if (!req.headers["x-csrf-token"] || req.headers["x-csrf-token"] !== s.csrfToken) return apiError(res,403,"FORBIDDEN","Проверка CSRF не пройдена.");
    }
    s.idleExpiresAt = new Date(Math.min(now + 1800000, Date.parse(s.expiresAt))).toISOString();
    await store.update("sessions", "session:" + s.id, rows => { const i=rows.findIndex(x=>x.id===s.id); if(i>=0) rows[i]=s; });
    req.user=user; req.session=s; req.transport=bearer ? "bearer" : "cookie"; next();
  } catch { apiError(res,500,"INTERNAL_ERROR","Внутренняя ошибка сервера."); }
}
function setSessionCookie(res, token) { const secure = process.env.NODE_ENV === "production" ? "; Secure" : ""; res.setHeader("Set-Cookie", "nexus_session="+encodeURIComponent(token)+"; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800"+secure); }
async function createSession(user, req, res) {
  const token=randomBytes(32).toString("base64url"), csrfToken=randomBytes(24).toString("base64url"), now=Date.now();
  const s={id:randomUUID(),userId:user.id,tokenHash:hash(token),csrfToken,createdAt:new Date(now).toISOString(),expiresAt:new Date(now+604800000).toISOString(),idleExpiresAt:new Date(now+1800000).toISOString()};
  await store.update("sessions","sessions",rows=>rows.push(s));
  if (req.body?.transport === "bearer") return res.json({ user:publicUser(user), accessToken:token, tokenType:"Bearer" });
  setSessionCookie(res,token); return res.json({user:publicUser(user),csrfToken});
}
app.post("/api/auth/register", async (req,res) => {
  const email=String(req.body?.email||"").trim().toLowerCase(), password=String(req.body?.password||"");
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<12) return apiError(res,400,"VALIDATION_ERROR","Укажи корректную почту и пароль не короче 12 символов.");
  try { const users=await store.read("users"); if(users.some(u=>u.email===email)) return apiError(res,409,"CONFLICT","Не удалось создать аккаунт с этими данными.");
    const user={id:randomUUID(),email,passwordHash:await argon2.hash(password,{type:argon2.argon2id}),status:"active",createdAt:new Date().toISOString()};
    await store.update("users","users",rows=>rows.push(user)); return createSession(user,req,res);
  } catch { return apiError(res,500,"INTERNAL_ERROR","Не удалось создать аккаунт."); }
});
app.post("/api/auth/login", async (req,res) => {
  const email=String(req.body?.email||"").trim().toLowerCase(), password=String(req.body?.password||"");
  try { const user=(await store.read("users")).find(u=>u.email===email); if(!user || !(await argon2.verify(user.passwordHash,password))) return apiError(res,401,"UNAUTHORIZED","Неверные учётные данные."); return createSession(user,req,res); }
  catch { return apiError(res,500,"INTERNAL_ERROR","Не удалось выполнить вход."); }
});
app.get("/api/auth/session",auth,(req,res)=>res.json({user:publicUser(req.user),csrfToken:req.transport==="cookie"?req.session.csrfToken:null}));
app.post("/api/auth/logout",auth,async(req,res)=>{ await store.update("sessions","session:"+req.session.id,rows=>{const s=rows.find(x=>x.id===req.session.id);if(s)s.revokedAt=new Date().toISOString();}); res.setHeader("Set-Cookie","nexus_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"); res.json({ok:true}); });
app.get("/api/health",(_req,res)=>res.json({ok:true,service:"nexus-api",version:"vertical-slice-1"}));
app.post("/api/chat",auth,async(req,res)=>{
  const text=String(req.body?.text||"").trim(), operationId=String(req.body?.operationId||""), conversationId=String(req.body?.conversationId||"");
  if(!text||text.length>30000||!operationId||operationId.length>100) return apiError(res,400,"VALIDATION_ERROR","Проверь текст и operationId.");
  if(!process.env.CLODEX_API_KEY) return apiError(res,503,"PROVIDER_UNAVAILABLE","Провайдер временно недоступен.");
  const existing=(await store.read("operations")).find(o=>o.userId===req.user.id&&o.operationId===operationId);
  if(existing) return apiError(res,409,"CONFLICT","Операция уже существует. Проверь её статус перед повтором.");
  let conv=conversationId?(await store.read("conversations")).find(c=>c.id===conversationId&&c.userId===req.user.id):null;
  if(conversationId&&!conv) return apiError(res,404,"NOT_FOUND","Диалог не найден.");
  if(!conv){conv={id:randomUUID(),userId:req.user.id,title:text.slice(0,80),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};await store.update("conversations","conversation:"+conv.id,rows=>rows.push(conv));}
  const op={id:randomUUID(),operationId,userId:req.user.id,conversationId:conv.id,lifecycle:"CREATED",reconciliationStatus:"none",createdAt:new Date().toISOString()};
  await store.update("operations","operation:"+operationId,rows=>rows.push(op));
  const userMessage={id:randomUUID(),conversationId:conv.id,userId:req.user.id,operationId,role:"user",content:text,sequence:Date.now(),createdAt:new Date().toISOString()};
  await store.update("messages","conversation:"+conv.id,rows=>rows.push(userMessage));
  op.lifecycle="RESERVED"; await store.update("operations","operation:"+operationId,rows=>{const x=rows.find(o=>o.id===op.id);Object.assign(x,op);});
  const controller=new AbortController(); activeStreams.set(operationId,{controller,userId:req.user.id}); res.on("close",()=>{if(!res.writableEnded)controller.abort(); activeStreams.delete(operationId);});
  try {
    op.lifecycle="PREPARED"; op.lifecycle="DISPATCHING"; await store.update("operations","operation:"+operationId,rows=>{const x=rows.find(o=>o.id===op.id);Object.assign(x,op);});
    const upstream=await fetch(CLODEX_BASE+"/chat/completions",{method:"POST",headers:{Authorization:"Bearer "+process.env.CLODEX_API_KEY,"Content-Type":"application/json",Accept:"text/event-stream"},body:JSON.stringify({model:process.env.CLODEX_MODEL||"gemini-3.1-flash-lite",stream:true,messages:[{role:"user",content:text}]}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(45000)])});
    if(!upstream.ok) { op.lifecycle="failed"; op.errorCode="PROVIDER_UNAVAILABLE"; await store.update("operations","operation:"+operationId,rows=>{const x=rows.find(o=>o.id===op.id);Object.assign(x,op);}); return apiError(res,503,"PROVIDER_UNAVAILABLE","Провайдер не принял запрос."); }
    res.status(200);res.setHeader("Content-Type","text/event-stream; charset=utf-8");res.setHeader("Cache-Control","no-cache, no-transform");res.setHeader("X-Accel-Buffering","no");res.flushHeaders?.();
    const emit=(event,data)=>res.write("event: "+event+"\ndata: "+JSON.stringify(data)+"\n\n");
    emit("start",{operationId,conversationId:conv.id,modelId:process.env.CLODEX_MODEL||"gemini-3.1-flash-lite"});
    const reader=upstream.body.getReader(),decoder=new TextDecoder();let buffer="",answer="",sequence=0;
    while(true){const {done,value}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const frames=buffer.split(/\r?\n\r?\n/);buffer=frames.pop()||"";
      for(const frame of frames){const line=frame.split(/\r?\n/).find(x=>x.startsWith("data:"));if(!line)continue;const payload=line.slice(5).trim();if(payload==="[DONE]")continue;let data;try{data=JSON.parse(payload);}catch{continue;}const delta=data.choices?.[0]?.delta?.content;if(typeof delta==="string"&&delta){answer+=delta;emit("delta",{sequence:++sequence,text:delta});}}
    }
    op.lifecycle="completing";await store.update("operations","operation:"+operationId,rows=>{const x=rows.find(o=>o.id===op.id);Object.assign(x,op);});
    const assistant={id:randomUUID(),conversationId:conv.id,userId:req.user.id,operationId,role:"assistant",content:answer,sequence:Date.now()+1,createdAt:new Date().toISOString()};
    await store.update("messages","conversation:"+conv.id,rows=>rows.push(assistant));op.lifecycle="completed";op.completedAt=new Date().toISOString();
    await store.update("operations","operation:"+operationId,rows=>{const x=rows.find(o=>o.id===op.id);Object.assign(x,op);});emit("done",{operationId,messageId:assistant.id});res.end();
  } catch { op.lifecycle="RECONCILIATION_REQUIRED";op.reconciliationStatus="pending";await store.update("operations","operation:"+operationId,rows=>{const x=rows.find(o=>o.id===op.id);Object.assign(x,op);});if(!res.headersSent)apiError(res,503,"PROVIDER_UNAVAILABLE","Не удалось завершить запрос.");else if(!res.destroyed){res.write("event: error\ndata: "+JSON.stringify({code:"PROVIDER_UNAVAILABLE",message:"Поток прерван."})+"\n\n");res.end();} }
});
app.get("/api/conversations",auth,async(req,res)=>{const conversations=(await store.read("conversations")).filter(x=>x.userId===req.user.id).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||b.id.localeCompare(a.id));res.json({conversations:conversations.slice(0,20),nextCursor:null,hasMore:false});});
app.post("/api/chat/stop",auth,async(req,res)=>{const id=String(req.body?.operationId||"");const stream=activeStreams.get(id);if(stream&&stream.userId===req.user.id){stream.controller.abort();return res.json({ok:true,status:"aborting"});}const op=(await store.read("operations")).find(x=>x.operationId===id&&x.userId===req.user.id);if(!op)return apiError(res,404,"NOT_FOUND","Операция не найдена.");return res.json({ok:true,status:op.lifecycle.toLowerCase()});});
app.get("/api/operations/:id",auth,async(req,res)=>{const op=(await store.read("operations")).find(o=>o.operationId===req.params.id&&o.userId===req.user.id);if(!op)return apiError(res,404,"NOT_FOUND","Операция не найдена.");res.json({operationId:op.operationId,conversationId:op.conversationId,status:op.lifecycle.toLowerCase(),reconciliationStatus:op.reconciliationStatus,createdAt:op.createdAt,completedAt:op.completedAt||null});});
app.get("/api/conversations/:id/messages",auth,async(req,res)=>{const c=(await store.read("conversations")).find(x=>x.id===req.params.id&&x.userId===req.user.id);if(!c)return apiError(res,404,"NOT_FOUND","Диалог не найден.");const messages=(await store.read("messages")).filter(m=>m.conversationId===c.id&&m.userId===req.user.id).sort((a,b)=>a.sequence-b.sequence);res.json({messages});});
await store.init(); app.listen(PORT,"0.0.0.0",()=>console.log("NEXUS vertical API listening on "+PORT));