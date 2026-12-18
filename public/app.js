const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const store = {
  get(k, fallback) { try { return JSON.parse(localStorage.getItem("nexus:" + k)) ?? fallback; } catch { return fallback; } },
  set(k, v) { localStorage.setItem("nexus:" + k, JSON.stringify(v)); }
};
const state = {
  email: store.get("email", ""),
  chats: store.get("chats", []),
  activeId: store.get("activeId", null),
  page: "chat",
  attachments: [],
  deep: false,
  model: store.get("model", ""),
  memory: store.get("memory", ""),
  personality: store.get("personality", "Отвечай ясно, дружелюбно и по делу."),
  skills: store.get("skills", []),
  library: store.get("library", []),
  pinned: store.get("pinned", []),
  moreOpen: false
};
const pluginNames = [
"Поиск в интернете","Погода","Карта","Переводчик","Календарь","Планировщик задач","Заметки","Таблицы","Документы","PDF-инструменты",
"GitHub","GitLab","Code review","Генератор README","Проверка кода","JSON-инструменты","Regex-помощник","SQL-помощник","API-клиент","Webhook",
"Google Drive","Dropbox","OneDrive","Notion","Trello","Jira","Linear","Slack","Discord","Telegram",
"Gmail","Outlook","Google Calendar","Яндекс Почта","Яндекс Диск","Яндекс Карты","YouTube","Vimeo","Spotify","SoundCloud",
"Генерация изображений","Редактор изображений","OCR","Распознавание речи","Синтез речи","Субтитры","Конвертер видео","Конвертер аудио","Архиватор","Конвертер файлов",
"Excel","CSV-анализ","Диаграммы","Презентации","Графики","Математика","Единицы измерения","Валюты","Калькулятор","Статистика",
"Учёба","Карточки запоминания","Тесты","Языковая практика","Цитаты источников","Научные статьи","Книги","Словарь","Грамматика","Проверка фактов",
"Figma","Canva","Цветовые палитры","SVG-редактор","3D-ассистент","Blender","Unity","Godot","Unreal Engine","Прототипирование",
"Домашняя автоматизация","Умный дом","Список покупок","Рецепты","Фитнес-планер","Трекер привычек","Бюджет","Финансовые таблицы","Путешествия","Бронирования",
"RSS-лента","Новости","Мониторинг сайтов","Мониторинг цен","Проверка ссылок","QR-коды","Генератор паролей","Шифрование файлов","Экспорт TXT","Импорт заметок"
];
const enabledPlugins = new Set(store.get("enabledPlugins", []));
const pluginCatalog = pluginNames.map((name, i) => ({ id: "nexus-" + (i+1), name, description: "Внутренний режим-подсказка для NEXUS. Внешний сервис не подключается автоматически.", connected: enabledPlugins.has("nexus-" + (i+1)) }));
const uid = () => crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
function toast(message) { const el=$("#toast"); el.textContent=message; el.classList.add("show"); clearTimeout(toast.timer); toast.timer=setTimeout(()=>el.classList.remove("show"),2400); }
function activeChat() { return state.chats.find(c=>c.id===state.activeId); }
function saveChats() { store.set("chats",state.chats); store.set("activeId",state.activeId); renderHistory(); }
function newChat() { const c={id:uid(),title:"Новый чат",messages:[],created:Date.now()};state.chats.unshift(c);state.activeId=c.id;saveChats();renderMessages();showPage("chat");closeMenus(); }
function ensureChat() { if(!activeChat()) newChat(); return activeChat(); }
function showPage(page) {
  state.page=page;
  ["chatPage","imagesPage","libraryPage","settingsPage","pluginsPage","scheduledPage"].forEach(id=>$("#"+id).classList.toggle("hidden",id!==({chat:"chatPage",images:"imagesPage",library:"libraryPage",settings:"settingsPage",plugins:"pluginsPage",scheduled:"scheduledPage"}[page]||"chatPage")));
  $("#topTitle").textContent=({chat:"NEXUS",images:"ИЗОБРАЖЕНИЯ",library:"БИБЛИОТЕКА",settings:"НАСТРОЙКИ",plugins:"ПЛАГИНЫ",scheduled:"ЗАПЛАНИРОВАНО"}[page]||"NEXUS");
  $$(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.page===page));
  if(page==="library") renderLibrary();
  if(page==="plugins") renderPlugins();
  closeMenus();
}
function renderHistory() {
  $("#chatHistory").innerHTML="";
  state.chats.forEach(c=>{const b=document.createElement("button");b.className="history-item"+(c.id===state.activeId?" active":"");b.textContent=(state.pinned.includes(c.id)?"◆ ":"")+c.title;b.onclick=()=>{state.activeId=c.id;saveChats();renderMessages();showPage("chat");};$("#chatHistory").append(b);});
}
function safeText(text) { return String(text??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }
function renderMessages() {
  const chat=activeChat(), box=$("#messages");box.innerHTML="";
  const has=chat?.messages?.length>0;$("#welcome").classList.toggle("hidden",has);
  (chat?.messages||[]).forEach(m=>{
    const el=document.createElement("article");el.className="message "+m.role;
    if(m.role==="assistant"){const label=document.createElement("div");label.className="role-label";label.textContent="NEXUS";el.append(label);}
    const body=document.createElement("div");body.textContent=m.content||"";el.append(body);box.append(el);
  });
  box.scrollTop=box.scrollHeight;
}
function renderLibrary() {
  const box=$("#libraryList");box.innerHTML="";
  if(!state.library.length){box.innerHTML='<div class="empty-card"><span>▤</span><h2>Библиотека пока пуста</h2><p>Добавь файл или сохрани результат чата.</p></div>';return;}
  state.library.forEach((f,i)=>{const card=document.createElement("div");card.className="file-card";const b=document.createElement("b");b.textContent=f.name;const s=document.createElement("small");s.textContent=f.kind+" · "+new Date(f.date).toLocaleDateString();const d=document.createElement("button");d.textContent="Удалить";d.onclick=()=>{state.library.splice(i,1);store.set("library",state.library);renderLibrary();};card.append(b,s,d);box.append(card);});
}
function renderPlugins(filter="") {
  const box=$("#pluginList");box.innerHTML="";
  pluginCatalog.filter(p=>p.name.toLowerCase().includes(filter.toLowerCase())).forEach(p=>{
    const card=document.createElement("div");card.className="plugin-card";
    const top=document.createElement("div");top.className="plugin-top";
    const b=document.createElement("b");b.textContent=p.name;
    const status=document.createElement("small");status.textContent=p.connected?"Включён":"Выключен";status.className=p.connected?"plugin-on":"";
    top.append(b,status);
    const desc=document.createElement("small");desc.textContent=p.description;
    const btn=document.createElement("button");btn.type="button";btn.textContent=p.connected?"Отключить":"Включить";btn.className=p.connected?"plugin-enabled":"";
    btn.onclick=()=>{p.connected=!p.connected;if(p.connected)enabledPlugins.add(p.id);else enabledPlugins.delete(p.id);store.set("enabledPlugins",[...enabledPlugins]);renderPlugins($("#pluginSearch")?.value||"");toast(p.name+(p.connected?" включён для контекста NEXUS":" отключён"));};
    card.append(top,desc,btn);box.append(card);
  });
}
function closeMenus() { $("#plusMenu").classList.add("hidden");$("#chatContextMenu").classList.add("hidden"); }
function closeSidebar() { $("#sidebar").classList.remove("open");$("#scrim").classList.remove("show"); }
function openSidebar() { $("#sidebar").classList.add("open");$("#scrim").classList.add("show"); }
function renderSettingsDetail(kind) {
  const box=$("#settingsDetail");box.classList.remove("hidden");
  const saveBtn='<div class="detail-actions"><button class="small-btn" id="saveDetail">Сохранить</button></div>';
  if(kind==="memory") box.innerHTML='<h3>Память NEXUS</h3><p class="subtle">Память хранится локально в браузере этого устройства. Это не облачная вечная память.</p><textarea id="memoryText" rows="7" placeholder="Полезные факты и предпочтения..."></textarea><div class="detail-actions"><button class="small-btn" id="saveMemory">Сохранить</button><button class="outline-btn" id="exportMemory">Экспорт TXT</button><button class="outline-btn" id="clearMemory">Очистить</button></div>';
  else if(kind==="personality") box.innerHTML='<h3>Характер NEXUS</h3><p class="subtle">Короткие инструкции, которые добавляются к запросу.</p><textarea id="personalityText" rows="5"></textarea>'+saveBtn;
  else if(kind==="skills") box.innerHTML='<h3>Навыки (.nsc)</h3><p class="subtle">Навыки хранятся как данные и инструкции. Они не запускают произвольный код.</p><input id="skillName" placeholder="Название навыка"><textarea id="skillBody" rows="4" placeholder="Опиши, чему должен следовать навык..."></textarea><div class="detail-actions"><button class="small-btn" id="addSkill">Создать .nsc</button><button class="outline-btn" id="exportSkills">Экспорт навыков</button></div><div id="skillItems"></div>';
  else if(kind==="models") box.innerHTML='<h3>Модель</h3><p class="subtle">Список загружается с CLODEx, если API-ключ настроен на сервере.</p><select id="modelSelect" class="search-input"><option value="">Загрузка моделей...</option></select><div class="detail-actions"><button class="small-btn" id="saveModel">Выбрать модель</button><button class="outline-btn" id="reloadModels">Обновить</button></div>';
  else if(kind==="plugins") {box.innerHTML='<h3>Каталог плагинов</h3><p class="subtle">В каталоге около 100 направлений. Это не означает, что все сервисы уже подключены.</p><button class="small-btn" id="openPlugins">Открыть каталог</button>';}
  else if(kind==="passwords") box.innerHTML='<h3>Пароли и безопасность</h3><p class="subtle">Пароль входа хранится только в виде локального хеша в этом браузере. Не вводи здесь пароль от почты. OAuth и серверная учётная запись требуют отдельной настройки.</p><button class="outline-btn" id="resetLocalLogin">Сбросить локальный вход</button>';
  if(kind==="memory"){ $("#memoryText").value=state.memory;$("#saveMemory").onclick=()=>{state.memory=$("#memoryText").value;store.set("memory",state.memory);toast("Память сохранена");};$("#exportMemory").onclick=()=>downloadText("nexus-memory.txt",state.memory);$("#clearMemory").onclick=()=>{state.memory="";store.set("memory","");$("#memoryText").value="";toast("Память очищена");};}
  if(kind==="personality"){ $("#personalityText").value=state.personality;$("#saveDetail").onclick=()=>{state.personality=$("#personalityText").value;store.set("personality",state.personality);toast("Характер сохранён");};}
  if(kind==="skills"){renderSkillItems();$("#addSkill").onclick=()=>{const name=$("#skillName").value.trim(),body=$("#skillBody").value.trim();if(!name||!body)return toast("Заполни название и описание");const skill={name,body,created:new Date().toISOString(),extension:"nsc"};state.skills.push(skill);store.set("skills",state.skills);renderSkillItems();$("#skillName").value="";$("#skillBody").value="";toast("Навык создан");};$("#exportSkills").onclick=()=>downloadText("nexus-skills.nsc",JSON.stringify(state.skills,null,2));}
  if(kind==="models"){loadModels();$("#reloadModels").onclick=loadModels;$("#saveModel").onclick=()=>{state.model=$("#modelSelect").value;store.set("model",state.model);toast("Модель выбрана");};}
  if(kind==="plugins")$("#openPlugins").onclick=()=>showPage("plugins");
  if(kind==="passwords")$("#resetLocalLogin").onclick=()=>{localStorage.removeItem("nexus:loginHash");toast("Локальный пароль сброшен. Выйди и войди заново.");};
}
function renderSkillItems(){const box=$("#skillItems");if(!box)return;box.innerHTML="";state.skills.forEach((s,i)=>{const p=document.createElement("p");p.className="subtle";p.textContent=s.name+" · .nsc";const b=document.createElement("button");b.className="outline-btn";b.textContent="Удалить";b.onclick=()=>{state.skills.splice(i,1);store.set("skills",state.skills);renderSkillItems();};box.append(p,b);});}
function downloadText(name,text){const a=document.createElement("a"),url=URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);}
async function loadModels(){const select=$("#modelSelect");if(!select)return;try{const r=await fetch("/api/models"),data=await r.json();if(!r.ok)throw Error(data.error||"Ошибка");const models=data.data||data.models||[];select.innerHTML="";models.forEach(m=>{const o=document.createElement("option");o.value=m.id||m.name;o.textContent=m.id||m.name;select.append(o);});if(!models.length)throw Error("Провайдер не вернул список моделей");select.value=state.model||select.options[0].value;}catch(e){select.innerHTML='<option value="">Модели недоступны</option>';toast(e.message);}}
async function sendMessage(textOverride) {
  const input=$("#messageInput"),text=(textOverride??input.value).trim();if(!text&&!state.attachments.length)return;
  const chat=ensureChat();const attachmentNames=state.attachments.map(f=>f.name);
  const userText=text+(attachmentNames.length?"\n\nФайлы: "+attachmentNames.join(", "):"");
  chat.messages.push({role:"user",content:userText});if(chat.title==="Новый чат")chat.title=text.slice(0,38)||"Вложения";input.value="";input.style.height="auto";state.attachments=[];$("#attachmentPreview").innerHTML="";saveChats();renderMessages();
  const assistant={role:"assistant",content:""};chat.messages.push(assistant);renderMessages();
  const messages=[{role:"system",content:"Ты NEXUS, полезный ИИ-ассистент. Отвечай на русском, если пользователь пишет по-русски. Стиль общения: "+state.personality+"\nПамять пользователя (локальные заметки): "+state.memory+"\nНавыки: "+state.skills.map(s=>s.name+": "+s.body).join("\n")+"\nВключённые режимы NEXUS: "+pluginCatalog.filter(p=>p.connected).map(p=>p.name).join(", ")} ,...chat.messages.map(m=>({role:m.role,content:m.content}))];
  const body=$("#messages").lastElementChild?.lastElementChild;
  try{
    const response=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages,model:state.model||undefined,stream:true})});
    if(!response.ok){const err=await response.json().catch(()=>({}));throw Error(err.error||"Ошибка сервера "+response.status);}
    if(!response.body)throw Error("Потоковый ответ не поддерживается");
    const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="";
    while(true){const {done,value}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const lines=buffer.split("\n");buffer=lines.pop()||"";for(const line of lines){if(!line.startsWith("data:"))continue;const raw=line.slice(5).trim();if(raw==="[DONE]")continue;try{const data=JSON.parse(raw);const delta=data.choices?.[0]?.delta?.content??data.choices?.[0]?.text??"";if(typeof delta==="string"){assistant.content+=delta;if(body)body.textContent=assistant.content;$("#messages").scrollTop=$("#messages").scrollHeight;}}catch{}}}
    if(!assistant.content)assistant.content="Ответ завершён, но провайдер не вернул текст.";
  }catch(e){assistant.content="Не удалось получить ответ: "+e.message;}
  saveChats();renderMessages();
}
async function hashPassword(value){const bytes=new TextEncoder().encode(value);const hash=await crypto.subtle.digest("SHA-256",bytes);return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,"0")).join("");}
let authMode="login",codeSent=false;
function enterApp(email,password){return hashPassword(password).then(hash=>{store.set("loginHash",hash);store.set("email",email);state.email=email;$("#auth").classList.add("hidden");$("#app").classList.remove("hidden");$("#profileEmail").textContent=email;renderHistory();if(!state.activeId)newChat();else renderMessages();});}
$("#registerToggle").onclick=()=>{authMode=authMode==="login"?"register":"login";codeSent=false;$("#authTitle").textContent=authMode==="register"?"Создать аккаунт":"Войти в NEXUS";$("#loginPassword").placeholder=authMode==="register"?"Создай пароль NEXUS":"Пароль NEXUS";$("#authSubmit").textContent=authMode==="register"?"Подтвердить и создать":"Войти";$("#registerToggle").textContent=authMode==="register"?"Уже есть аккаунт? Войти":"Создать аккаунт";$("#sendCodeBtn").classList.toggle("hidden",authMode!=="register");$("#verificationCode").classList.add("hidden");$("#authHint").textContent=authMode==="register"?"На почту придёт код подтверждения. Пароль от почты не нужен.":"Это локальный пароль приложения, не пароль от почты.";};
$("#sendCodeBtn").onclick=async()=>{const email=$("#loginEmail").value.trim();if(!email)return toast("Сначала введи почту");try{const r=await fetch("/api/auth/send-code",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email})});const d=await r.json();if(!r.ok)throw Error(d.error||"Не удалось отправить код");codeSent=true;$("#verificationCode").classList.remove("hidden");toast("Код отправлен на "+email);}catch(e){toast(e.message);}};
$("#loginForm").addEventListener("submit",async e=>{e.preventDefault();const email=$("#loginEmail").value.trim(),password=$("#loginPassword").value;if(authMode==="register"&&password.length<8)return toast("Пароль NEXUS должен содержать минимум 8 символов");if(authMode==="register"){if(!codeSent)return toast("Сначала отправь код на почту");const code=$("#verificationCode").value.trim();if(!/^\\d{6}$/.test(code))return toast("Введи шестизначный код");try{const r=await fetch("/api/auth/verify-code",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,code})});const d=await r.json();if(!r.ok||!d.verified)throw Error(d.error||"Неверный или просроченный код");await enterApp(email,password);toast("Почта подтверждена");}catch(err){toast(err.message);}return;}const old=store.get("loginHash",null),hash=await hashPassword(password);if(old&&old!==hash)return toast("Неверный локальный пароль");await enterApp(email,password);});
function signInProvider(name){toast(name+" OAuth пока не настроен на сервере");}
$("#googleLogin").onclick=()=>signInProvider("Google");$("#yandexLogin").onclick=()=>signInProvider("Яндекс");
$("#menuBtn").onclick=openSidebar;$("#closeSidebar").onclick=closeSidebar;$("#scrim").onclick=closeSidebar;
$$(".nav-item[data-page]").forEach(b=>b.onclick=()=>{showPage(b.dataset.page);closeSidebar();});
$("#moreToggle").onclick=()=>{$("#moreItems").classList.toggle("hidden");};
$("#newChatSide").onclick=newChat;
$("#sendBtn").onclick=()=>sendMessage();
$("#messageInput").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendMessage();}});
$("#messageInput").addEventListener("input",e=>{e.target.style.height="auto";e.target.style.height=Math.min(e.target.scrollHeight,160)+"px";});
$("#plusBtn").onclick=()=>$("#plusMenu").classList.toggle("hidden");
$("#chatFiles").onchange=e=>{state.attachments=[...state.attachments,...e.target.files];$("#attachmentPreview").innerHTML="";state.attachments.forEach(f=>{const s=document.createElement("span");s.className="attachment-chip";s.textContent=f.name;$("#attachmentPreview").append(s);});e.target.value="";};
$$("[data-plus]").forEach(b=>b.onclick=()=>{const type=b.dataset.plus;closeMenus();if(type==="plugins")return showPage("plugins");if(type==="think"){state.deep=!state.deep;toast(state.deep?"Режим глубокого размышления включён":"Режим выключен");return;}if(type==="camera"||type==="photo"||type==="files")$("#chatFiles").click();});
$("#chatMenuBtn").onclick=()=>$("#chatContextMenu").classList.toggle("hidden");
$("#chatContextMenu").onclick=e=>{const action=e.target.dataset.action;if(!action)return;closeMenus();const c=activeChat();if(action==="delete"){if(c){state.chats=state.chats.filter(x=>x.id!==c.id);state.activeId=state.chats[0]?.id||null;saveChats();renderMessages();if(!state.activeId)newChat();}}else if(action==="pin"&&c){state.pinned=state.pinned.includes(c.id)?state.pinned.filter(x=>x!==c.id):[...state.pinned,c.id];store.set("pinned",state.pinned);renderHistory();}else if(action==="share"&&c){const text=c.messages.map(m=>(m.role==="user"?"Вы":"NEXUS")+": "+m.content).join("\n\n");if(navigator.share)navigator.share({title:c.title,text}).catch(()=>{});else downloadText("nexus-chat.txt",text);}else if(action==="files"){showPage("library");}else if(action==="plugins"){showPage("plugins");}else if(action==="find"){const q=prompt("Что найти в этом чате?");if(q){const found=c?.messages.filter(m=>m.content.toLowerCase().includes(q.toLowerCase())).length||0;toast("Найдено сообщений: "+found);}}else if(action==="protect")toast("Защита чата доступна локально через блокировку устройства.");else if(action==="project")toast("Проекты будут добавлены в следующем обновлении.");else if(action==="home"){if("share" in navigator)toast("Используй меню браузера → Добавить на главный экран");}else if(action==="archive")toast("Архивирование появится вместе с синхронизацией.");};
$$("[data-back]").forEach(b=>b.onclick=()=>showPage("chat"));
$$("[data-setting]").forEach(b=>b.onclick=()=>renderSettingsDetail(b.dataset.setting));
$("#libraryUpload").onchange=e=>{[...e.target.files].forEach(f=>state.library.unshift({name:f.name,kind:"Загружен",date:Date.now(),size:f.size}));store.set("library",state.library);renderLibrary();e.target.value="";};
$("#pluginSearch").oninput=e=>renderPlugins(e.target.value);
$("#imagePromptBtn").onclick=()=>{const p=$("#imagePrompt").value.trim();if(p){toast("Промпт сохранён. Подключи image-модель для генерации.");state.library.unshift({name:"image-prompt.txt",kind:"Промпт изображения",date:Date.now(),prompt:p});store.set("library",state.library);}};
let micRecognition=null,micActive=false;
function setMicActive(active){micActive=active;const b=$("#micBtn");b.classList.toggle("mic-active",active);b.setAttribute("aria-pressed",String(active));b.setAttribute("aria-label",active?"Остановить голосовой ввод":"Включить голосовой ввод");b.title=active?"Остановить запись":"Голосовой ввод";}
$("#micBtn").onclick=()=>{const SR=window.SpeechRecognition||window.webkitSpeechRecognition;if(!SR){toast("Голосовой ввод не поддерживается этим браузером");return;}if(micActive&&micRecognition){micRecognition.stop();setMicActive(false);return;}try{micRecognition=new SR();micRecognition.lang="ru-RU";micRecognition.continuous=true;micRecognition.interimResults=true;micRecognition.onresult=e=>{let finalText="";for(let i=e.resultIndex;i<e.results.length;i++){if(e.results[i].isFinal)finalText+=e.results[i][0].transcript;}if(finalText){const input=$("#messageInput");input.value+=(input.value?" ":"")+finalText;input.dispatchEvent(new Event("input"));}};micRecognition.onerror=e=>{setMicActive(false);if(e.error!=="no-speech"&&e.error!=="aborted")toast("Ошибка микрофона: "+e.error);};micRecognition.onend=()=>{micRecognition=null;setMicActive(false);};micRecognition.start();setMicActive(true);}catch(e){setMicActive(false);toast("Не удалось включить микрофон: "+e.message);}};
document.addEventListener("click",e=>{if(!e.target.closest("#plusMenu")&&!e.target.closest("#plusBtn"))$("#plusMenu").classList.add("hidden");if(!e.target.closest("#chatContextMenu")&&!e.target.closest("#chatMenuBtn"))$("#chatContextMenu").classList.add("hidden");});
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js").catch(()=>{}));
if(state.email){$("#loginEmail").value=state.email;}
