import { Capacitor, registerPlugin } from "@capacitor/core";
const SecureToken = registerPlugin("SecureToken");
const app = document.querySelector("#token-app");
const ID_KEY = "nexus.guestId.v1";
const SECRET_KEY = "nexus.guestSecret.v1";
const state = { user:null, csrf:null, balance:0, ledger:[], isAdmin:false, keys:[], createdKeys:[], busy:false, notice:"", error:"", transport:Capacitor.isNativePlatform()?"bearer":"cookie", accessToken:null };
const fmt = value => new Intl.NumberFormat("ru-RU").format(Number(value)||0);
const esc = value => String(value??"").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[c]);
function randomSecret() {
  const bytes = new Uint8Array(32); crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/g,"");
}
function guestIdentity() {
  let id, secret;
  try {
    id = localStorage.getItem(ID_KEY);
    secret = localStorage.getItem(SECRET_KEY);
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(ID_KEY,id); }
    if (!secret) { secret = randomSecret(); localStorage.setItem(SECRET_KEY,secret); }
  } catch { id = id || crypto.randomUUID(); secret = secret || randomSecret(); }
  return { guestId:id, guestSecret:secret };
}
const API_BASE_URL = String(import.meta.env?.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");
function apiUrl(path){return API_BASE_URL?API_BASE_URL+(path.startsWith("/")?path:"/"+path):path;}
async function api(path, options={}) {
  if(Capacitor.isNativePlatform()&&!API_BASE_URL) throw new Error("Не настроен VITE_API_BASE_URL для Android.");
  const method = String(options.method||"GET").toUpperCase();
  const headers = { ...(options.body?{"Content-Type":"application/json"}:{}), ...(options.headers||{}) };
  if(state.transport==="bearer"&&state.accessToken) headers.Authorization="Bearer "+state.accessToken;
  if(state.transport==="cookie"&&state.csrf&&["POST","PUT","PATCH","DELETE"].includes(method)) headers["X-CSRF-Token"]=state.csrf;
  const response = await fetch(apiUrl(path),{...options,headers,credentials:state.transport==="bearer"?"omit":"include"});
  const data = await response.json().catch(()=>({}));
  if(!response.ok) throw Object.assign(new Error(data.message||"Ошибка запроса: "+response.status),{status:response.status});
  return data;
}
function message(value="",error=false) { state.notice=error?"":value; state.error=error?value:""; }
function shell(content) {
  app.innerHTML = `<header class="top"><a class="brand" href="./index.html"><span class="brand-mark">N</span><span>NEXUS <b>ULTRA</b></span></a><span class="top-label">TOKEN CENTER <i></i></span></header><section class="wrap">${content}</section><footer>SECURE CREDIT LEDGER <span>·</span> NEXUS AI PRO</footer>`;
}
function renderLoading() {
  shell(`<section class="auth-card"><div class="eyebrow">GUEST PROFILE</div><h1>Запускаем<br><span>твой кошелёк.</span></h1><p class="muted">${esc(state.error||"Создаём защищённую сессию без регистрации…")}</p></section>`);
}
function renderDashboard() {
  const admin = state.isAdmin ? `<section class="panel admin-panel">
    <div class="panel-head"><div><div class="eyebrow">ADMIN CONSOLE</div><h2>Создать ключи</h2></div><span class="admin-pill">ADMIN</span></div>
    <form id="create-form" class="create-grid">
      <label>Токенов на ключ<input name="amount" type="number" min="1" max="1000000000" value="1000000" required></label>
      <label>Количество<input name="count" type="number" min="1" max="100" value="1" required></label>
      <label>Срок, дней<input name="expiryDays" type="number" min="0" max="3650" value="0"><small>0 = без срока</small></label>
      <button class="primary create-button" type="submit">Создать ключи <span>＋</span></button>
    </form>
    ${state.createdKeys.length?`<div class="generated"><div class="generated-head"><b>Новые ключи · показаны один раз</b><button id="copy-all" class="quiet" type="button">Копировать все</button></div>${state.createdKeys.map(k=>`<div class="key-row"><code>${esc(k.code)}</code><button class="copy-one" data-code="${esc(k.code)}" type="button">⧉</button></div>`).join("")}</div>`:""}
    <div class="keys-head"><b>Последние ключи</b><span>${state.keys.length} записей</span></div>
    <div class="key-list">${state.keys.length?state.keys.map(k=>`<div class="stored-key"><div><b>${fmt(k.amount)} токенов</b><small>${new Date(k.createdAt).toLocaleString("ru-RU")} · ${k.expiresAt?"до "+new Date(k.expiresAt).toLocaleDateString("ru-RU"):"без срока"}</small></div><span class="status ${esc(k.status)}">${k.status==="active"?"Активен":k.status==="redeemed"?"Использован":k.status==="revoked"?"Отозван":"Истёк"}</span>${k.status==="active"?`<button class="revoke" data-id="${esc(k.id)}" type="button">Отозвать</button>`:""}</div>`).join(""):'<p class="muted empty">Ключей пока нет.</p>'}</div>
  </section>`:"";
  const userId = state.user?.id || "";
  shell(`<section class="hero"><div><div class="eyebrow">PERSONAL TOKEN WALLET</div><h1>Твой баланс.<br><span>Твои правила.</span></h1><p class="muted">Гостевой профиль · ID: <code>${esc(userId.slice(0,8).toUpperCase())}</code></p></div><a class="quiet" href="./index.html">← В чат</a></section>
  <section class="balance-card"><div class="balance-top"><span>ДОСТУПНЫЙ БАЛАНС</span><span class="live"><i></i> SYNCED</span></div><div class="balance-number">${fmt(state.balance)}<small> TOKENS</small></div><div class="balance-bottom"><span>NEXUS CREDITS</span><span>Пополнение через одноразовый ключ</span></div></section>
  <section class="panel redeem-panel"><div><div class="eyebrow">REDEEM CODE</div><h2>Активировать ключ</h2><p class="muted">Ключ одноразовый. После активации токены зачисляются на этот гостевой ID.</p></div><form id="redeem-form" class="redeem-form"><input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="NEXUS-XXXXXX-XXXXXX-XXXXXX" required><button class="primary" type="submit">Активировать <span>↗</span></button></form></section>
  ${admin}
  <section class="panel history-panel"><div class="panel-head"><div><div class="eyebrow">ACTIVITY</div><h2>История баланса</h2></div><span class="count">${state.ledger.length} операций</span></div>${state.ledger.length?state.ledger.map(item=>`<div class="ledger-row"><div><b>${esc(item.description)}</b><small>${new Date(item.createdAt).toLocaleString("ru-RU")}</small></div><strong>+${fmt(item.amount)} TOKENS</strong></div>`).join(""):'<p class="muted empty">Пополнения появятся здесь после активации ключа.</p>'}</section>
  <section class="panel"><div class="eyebrow">PROFILE RECOVERY</div><h2>Сохрани гостевой профиль</h2><p class="muted">ID и секрет восстановления привязаны к этому устройству. Скопируй резервные данные и храни их в безопасном месте. Не отправляй их посторонним.</p><button id="copy-recovery" class="quiet" type="button">Скопировать данные восстановления</button></section>
  <p class="message ${state.error?"error":""}">${esc(state.error||state.notice)}</p>
  <p class="fineprint">Текущий баланс показывает начисленные токены. Списание за использование моделей будет отражаться после подключения серверной тарификации. Без этого баланс не является лимитом запросов.</p>`);
  app.querySelector("#redeem-form").addEventListener("submit",async e=>{
    e.preventDefault(); const button=e.currentTarget.querySelector("button"); button.disabled=true;
    try { const code=new FormData(e.currentTarget).get("code"); const result=await api("/api/tokens/redeem",{method:"POST",body:JSON.stringify({code})}); message("Начислено "+fmt(result.added)+" токенов."); await loadDashboard(); }
    catch(err){message(err.message,true);renderDashboard();} finally{button.disabled=false;}
  });
  app.querySelector("#copy-recovery").addEventListener("click",async()=>{
    const identity=guestIdentity(); await navigator.clipboard.writeText(JSON.stringify({guestId:identity.guestId,guestSecret:identity.guestSecret},null,2));
    app.querySelector("#copy-recovery").textContent="Скопировано ✓";
  });
  if(state.isAdmin){
    app.querySelector("#create-form").addEventListener("submit",async e=>{
      e.preventDefault(); const button=e.currentTarget.querySelector("button");button.disabled=true;const data=new FormData(e.currentTarget);
      try{const result=await api("/api/tokens/admin/keys",{method:"POST",body:JSON.stringify({amount:Number(data.get("amount")),count:Number(data.get("count")),expiryDays:Number(data.get("expiryDays"))})});state.createdKeys=result.keys||[];message("Создано ключей: "+state.createdKeys.length);await loadDashboard();}
      catch(err){message(err.message,true);renderDashboard();}finally{button.disabled=false;}
    });
    app.querySelectorAll(".revoke").forEach(button=>button.addEventListener("click",async()=>{if(!confirm("Отозвать этот ключ?"))return;try{await api("/api/tokens/admin/keys/"+encodeURIComponent(button.dataset.id)+"/revoke",{method:"POST",body:"{}"});message("Ключ отозван.");await loadDashboard();}catch(err){message(err.message,true);renderDashboard();}}));
    app.querySelectorAll(".copy-one").forEach(button=>button.addEventListener("click",async()=>{await navigator.clipboard.writeText(button.dataset.code);button.textContent="✓";}));
    app.querySelector("#copy-all")?.addEventListener("click",async()=>{await navigator.clipboard.writeText(state.createdKeys.map(k=>k.code).join("\n"));app.querySelector("#copy-all").textContent="Скопировано ✓";});
  }
}
async function loadDashboard(){
  const data=await api("/api/tokens/me");state.balance=Number(data.balance)||0;state.ledger=data.ledger||[];state.isAdmin=Boolean(data.isAdmin);
  if(state.isAdmin){try{state.keys=(await api("/api/tokens/admin/keys")).keys||[];}catch{state.keys=[];}}else{state.keys=[];state.createdKeys=[];}
  renderDashboard();
}
async function boot(){
  renderLoading();
  try{
    if(state.transport==="bearer"){
      const stored=await SecureToken.get();
      state.accessToken=stored?.token||null;
    }
    let data=null;
    if(state.transport!=="bearer"||state.accessToken){
      try{data=await api("/api/auth/session");}
      catch(err){if(err.status!==401)throw err;state.accessToken=null;if(state.transport==="bearer")await SecureToken.clear().catch(()=>{});}
    }
    if(!data){
      const identity=guestIdentity();
      data=await api("/api/auth/guest",{method:"POST",body:JSON.stringify({...identity,...(state.transport==="bearer"?{transport:"bearer"}:{})})});
      if(state.transport==="bearer"){
        if(!data.accessToken)throw new Error("Сервер не выдал защищённую гостевую сессию.");
        state.accessToken=data.accessToken;await SecureToken.save({token:state.accessToken});
      }
    }
    state.user=data.user;state.csrf=data.csrfToken||null;await loadDashboard();
  }catch(err){state.error="Не удалось открыть кошелёк: "+err.message;renderLoading();}
}
boot();
