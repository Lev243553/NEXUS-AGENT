'use strict';

/*
  NEXUS AI Studio frontend.
  Production contract:
    POST /api/studio/run
    JSON: { prompt, plan, agents, attachments: [{name,type,size}] }
    Expected JSON: { ok:true, project:{id,name,files:{...},previewUrl?}, logs?:[] }
  The browser never receives the CLODEx API key. Enforce plan limits and plan
  permissions on the server; localStorage below is only a local UI preview.
*/

const PLAN_CONFIG = {
  start: { label: 'START', daily: 2, agents: 3, description: 'Всё необходимое, чтобы начать создавать.' },
  go: { label: 'GO', daily: 5, agents: 6, description: 'Больше специалистов и специализированные модели.', priceRub: 399 },
  max: { label: 'MAX', daily: 10, agents: 8, description: 'Полная команда и максимальные возможности.', priceRub: 899 }
};

const AGENTS = [
  { id:'director', name:'Director', role:'Руководитель проекта', task:'Разбивает запрос на этапы, распределяет задачи и принимает итог.', symbol:'✳', tier:'start', model:'Gemini 3.1 Flash' },
  { id:'programmer', name:'Programmer', role:'Разработчик', task:'Пишет HTML, CSS, JavaScript и логику приложения.', symbol:'</>', tier:'start', model:'Claude Code model · проверить ID CLODEx' },
  { id:'designer', name:'Designer', role:'UI/UX-дизайнер', task:'Создаёт визуальную систему, адаптивность и пользовательские сценарии.', symbol:'◒', tier:'start', model:'Gemini Flash / vision model' },
  { id:'engineer', name:'Engineer', role:'Системный инженер', task:'Проектирует структуру, API, интеграции и серверную архитектуру.', symbol:'⌘', tier:'go', model:'Claude Sonnet · проверить ID CLODEx' },
  { id:'tester', name:'Tester', role:'QA-инженер', task:'Проверяет код, находит ошибки и формирует задачи на исправление.', symbol:'✓', tier:'go', model:'Claude Sonnet · проверить ID CLODEx' },
  { id:'security', name:'Security Auditor', role:'Аудитор безопасности', task:'Ищет уязвимости, утечки секретов и небезопасные настройки.', symbol:'◇', tier:'go', model:'Security-focused model · назначить после проверки' },
  { id:'performance', name:'Performance Engineer', role:'Инженер производительности', task:'Оптимизирует скорость загрузки, ресурсы и производительность.', symbol:'ϟ', tier:'max', model:'Claude Opus / сильная coding model' },
  { id:'analyst', name:'Product Analyst', role:'Продуктовый аналитик', task:'Проверяет полноту требований, UX-сценарии и ценность результата.', symbol:'⌁', tier:'max', model:'Reasoning model · проверить ID CLODEx' }
];

const MODEL_CATALOG = [
  { name:'Gemini 3.1 Flash', vendor:'Google', role:'Быстрые базовые задачи и координация', access:'START', id:'gemini-3.1-flash' },
  { name:'Claude Code', vendor:'Anthropic', role:'Генерация и рефакторинг кода', access:'GO', id:'Проверить точный model ID в CLODEx' },
  { name:'Claude Sonnet', vendor:'Anthropic', role:'Инженерия, тестирование и сложная разработка', access:'GO', id:'Проверить точный model ID в CLODEx' },
  { name:'Claude Opus', vendor:'Anthropic', role:'Сложное планирование и оптимизация', access:'MAX', id:'Проверить точный model ID в CLODEx' },
  { name:'Gemini Vision', vendor:'Google', role:'Анализ интерфейсов и визуальных материалов', access:'GO / MAX', id:'Проверить доступность в CLODEx' },
  { name:'Reasoning model', vendor:'Provider routing', role:'Глубокий анализ требований и архитектуры', access:'MAX', id:'Выбрать из реально доступных моделей' }
];

const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
const state = {
  plan: localStorage.getItem('nexus-plan') || 'start',
  used: 0,
  projects: [],
  activePreview: null,
  attachments: []
};

function todayKey(){ return new Date().toISOString().slice(0,10); }
function loadUsage(){
  try {
    const saved = JSON.parse(localStorage.getItem('nexus-usage') || '{}');
    state.used = saved.date === todayKey() ? Number(saved.used || 0) : 0;
  } catch { state.used = 0; }
}
function saveUsage(){
  localStorage.setItem('nexus-usage', JSON.stringify({date:todayKey(),used:state.used}));
}
function currentPlan(){ return PLAN_CONFIG[state.plan] || PLAN_CONFIG.start; }
function escapeHTML(value){
  return String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function toast(message){
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(()=>node.classList.remove('show'),2800);
}
function setView(name){
  $$('.view').forEach(v=>v.classList.toggle('active',v.id===`view-${name}`));
  $$('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.view===name));
  const labels={studio:'Студия',projects:'Мои проекты',agents:'Команда агентов',models:'Модели',billing:'Подписка',settings:'Настройки'};
  $('#crumbCurrent').textContent=labels[name]||'Студия';
  closeSidebar();
  window.scrollTo({top:0,behavior:'auto'});
}
function updatePlanUI(){
  const p=currentPlan();
  const remaining=Math.max(0,p.daily-state.used);
  $('#sideUsage').textContent=`${state.used} / ${p.daily}`;
  $('#sideUsageBar').style.width=`${Math.min(100,state.used/p.daily*100)}%`;
  $('#requestCounter').textContent=`Осталось ${remaining} из ${p.daily}`;
  $('#remainingCount').textContent=remaining;
  $('#agentCount').textContent=p.agents;
  $('#mainUsageBar').style.width=`${Math.min(100,state.used/p.daily*100)}%`;
  $('#currentPlanName').textContent=p.label;
  $('#planDescription').textContent=p.description;
  $('#profilePlan').textContent=`${p.label} · ${p.daily} запросов/день`;
  $('#teamCount').textContent=`${p.agents} ${p.agents===3?'агента':'агентов'}`;
  $('#agentPreview').innerHTML=AGENTS.slice(0,p.agents).map(agentCard).join('');
  $$('.billing-card').forEach(card=>{
    const active=card.dataset.plan===state.plan;
    const button=$('[data-select-plan]',card);
    button.textContent=active?'Ваш текущий план':`Выбрать ${PLAN_CONFIG[card.dataset.plan].label}`;
    button.disabled=active;
  });
  renderAgentDirectory();
}
function agentCard(a){
  const active=a.tier==='start'||(a.tier==='go'&&['go','max'].includes(state.plan))||(a.tier==='max'&&state.plan==='max');
  return `<article class="agent-card"><span class="agent-avatar ${a.id}">${a.symbol}</span><div class="agent-info"><b>${a.name}</b><small>${a.role}</small></div><span class="agent-state ${active?'idle':'locked'}">${active?'Доступен':'Закрыт'}</span></article>`;
}
function renderAgentDirectory(){
  $('#agentDirectory').innerHTML=AGENTS.map(a=>{
    const unlocked=AGENTS.indexOf(a)<currentPlan().agents;
    return `<article class="directory-card ${unlocked?'':'locked'}"><span class="agent-avatar">${a.symbol}</span><div class="directory-copy"><b>${a.name}</b><p>${a.role}. ${a.task}</p><small>${a.model}</small></div><span class="lock-label">${unlocked?'ДОСТУПЕН':'НУЖЕН '+a.tier.toUpperCase()}</span></article>`;
  }).join('');
}
function renderModels(){
  $('#modelDirectory').innerHTML=MODEL_CATALOG.map(m=>`<article class="model-card"><div class="model-logo">${m.vendor==='Anthropic'?'A':m.vendor==='Google'?'G':'✳'}</div><div><b>${m.name}</b><p>${m.role}</p><small>${m.id}</small></div><span class="model-provider">${m.access}</span></article>`).join('');
}
function renderProjects(){
  const markup=state.projects.length?state.projects.map(p=>`<div class="project-row"><span class="project-thumb">▧</span><div class="project-row-info"><b>${escapeHTML(p.name)}</b><small>${new Date(p.createdAt).toLocaleString('ru-RU')} · ${p.filesCount||0} файлов</small></div><button data-open-project="${escapeHTML(p.id)}">Открыть</button></div>`).join(''):`<div class="empty-project"><span class="empty-icon">▧</span><div><b>Пока нет проектов</b><small>Запустите создание проекта в Студии.</small></div></div>`;
  $('#recentProjects').innerHTML=state.projects.slice(0,4).map(p=>`<div class="project-row"><span class="project-thumb">▧</span><div class="project-row-info"><b>${escapeHTML(p.name)}</b><small>${new Date(p.createdAt).toLocaleString('ru-RU')}</small></div><button data-open-project="${escapeHTML(p.id)}">Открыть</button></div>`).join('') || `<div class="empty-project"><span class="empty-icon">▧</span><div><b>Здесь появятся ваши проекты</b><small>Создайте первый проект, чтобы начать работу.</small></div></div>`;
  $('#allProjects').innerHTML=markup;
}
function setPreview(project){
  const files=project.files||{};
  const html=files['index.html']||files.html||'';
  if(!html){toast('Проект создан, но index.html не найден в ответе сервера.');return;}
  const css=files['style.css']||files.css||'';
  const js=files['script.js']||files.js||'';
  const safeDoc=html.replace('</head>',`<style>${css.replace(/<\/style/gi,'<\\/style')}</style></head>`).replace('</body>',`<script>${js.replace(/<\/script/gi,'<\\/script')}<\/script></body>`);
  const frame=$('#previewFrame');
  frame.hidden=false;$('#previewPlaceholder').hidden=true;
  frame.srcdoc=safeDoc;
  state.activePreview=project;
  $('#previewStatus').textContent=project.name||'Проект готов';
  $('#openPreview').disabled=false;
}
async function runProject(){
  const button=$('#createProject');
  const prompt=$('#projectPrompt')?.value?.trim() || '';
  if(!prompt){toast('Сначала опишите, что нужно создать.');$('#projectPrompt')?.focus();return;}
  if(button?.dataset.running==='true') return;

  const overlay=$('#runOverlay');
  const message=$('#runMessage');
  const previousLabel=button?.innerHTML;
  if(button){button.dataset.running='true';button.disabled=true;button.setAttribute('aria-busy','true');button.innerHTML='<span>Запускаем...</span><b>…</b>';}
  if(overlay) overlay.classList.add('show');
  if(message) message.textContent='Подключаемся к серверу NEXUS...';
  $$('.agent-state').forEach(el=>{el.textContent='Ожидает';el.className='agent-state idle';});

  const payload={
    prompt,
    agents:AGENTS.slice(0,currentPlan().agents).map(a=>a.id)
  };

  try{
    const response=await fetch('/api/studio/run',{
      method:'POST',
      headers:{'Content-Type':'application/json','Accept':'application/json'},
      credentials:'same-origin',
      cache:'no-store',
      body:JSON.stringify(payload),
      signal:AbortSignal.timeout(240000)
    });
    const raw=await response.text();
    let data={};
    try{data=raw?JSON.parse(raw):{};}catch{throw new Error('Сервер вернул не JSON (HTTP '+response.status+'): '+raw.slice(0,180));}
    if(!response.ok) throw new Error(data.error||('Ошибка сервера HTTP '+response.status));
    if(!data.ok||!data.project||!data.project.files) throw new Error(data.error||'Сервер не вернул файлы проекта.');

    const files=data.project.files;
    if(!files['index.html']&&!files.html) throw new Error('Ответ получен, но в проекте нет index.html.');
    state.used=Number(data.usage?.used ?? state.used+1);
    saveUsage();updatePlanUI();
    const project={
      ...data.project,
      id:data.project.id||crypto.randomUUID(),
      name:data.project.name||prompt.slice(0,70),
      createdAt:new Date().toISOString(),
      filesCount:Object.keys(files).length
    };
    state.projects.unshift(project);
    renderProjects();
    setPreview(project);
    $('#projectPrompt').value='';
    state.attachments=[];
    toast('Готово! Проект создан и передан в предпросмотр.');
  }catch(error){
    console.error('[NEXUS] Ошибка запуска проекта:',error);
    const messageText=error.name==='TimeoutError'
      ? 'Сервер не ответил за 4 минуты. Проверьте Render Logs и CLODEx.'
      : (error.message||'Неизвестная ошибка запуска.');
    toast('Не удалось создать проект: '+messageText);
    if(message) message.textContent=messageText;
  }finally{
    if(overlay) overlay.classList.remove('show');
    if(button){button.dataset.running='false';button.disabled=false;button.removeAttribute('aria-busy');button.innerHTML=previousLabel||'<span>Запустить команду</span><b>↗</b>';}
  }
}
async function selectPlan(plan){
  if(!PLAN_CONFIG[plan])return;
  if(plan===state.plan){toast('Этот тариф уже активен.');return;}
  if(plan==='start'){
    toast('START бесплатный. Для отмены платного тарифа откройте управление подпиской.');
    return;
  }
  const button=$(`[data-select-plan="${plan}"]`);
  if(button){button.classList.add('loading');button.disabled=true;}
  try{
    // Grosh token is kept server-side. The backend authenticates the user.
    const response=await fetch('/api/billing/checkout',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({plan,intervalDays:30})
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||`Ошибка оплаты: ${response.status}`);
    if(!data.url)throw new Error('Backend не вернул ссылку Grosh.');
    window.location.href=data.url;
  }catch(error){
    toast(`${error.message}. Проверьте Grosh backend.`);
  }finally{
    if(button){button.classList.remove('loading');button.disabled=false;}
  }
}
function openProject(id){
  const project=state.projects.find(p=>p.id===id);
  if(!project)return;
  setView('studio');setPreview(project);toast('Предпросмотр проекта открыт.');
}

$$('[data-view]').forEach(button=>button.addEventListener('click',()=>setView(button.dataset.view)));
$$('[data-select-plan]').forEach(button=>button.addEventListener('click',()=>selectPlan(button.dataset.selectPlan)));
document.addEventListener('click',event=>{const button=event.target.closest('#createProject');if(button){event.preventDefault();runProject();}});
$('#newProject').addEventListener('click',()=>{setView('studio');$('#projectPrompt').focus();});
function openSidebar(){
  $('#sidebar').classList.add('open');
  $('#sidebarBackdrop').classList.add('open');
  document.body.classList.add('drawer-open');
  $('#mobileMenu').setAttribute('aria-expanded','true');
}
function closeSidebar(){
  $('#sidebar').classList.remove('open');
  $('#sidebarBackdrop').classList.remove('open');
  document.body.classList.remove('drawer-open');
  $('#mobileMenu').setAttribute('aria-expanded','false');
}
$('#mobileMenu').addEventListener('click',()=>$('#sidebar').classList.contains('open')?closeSidebar():openSidebar());
$('#sidebarClose').addEventListener('click',closeSidebar);
$('#sidebarBackdrop').addEventListener('click',closeSidebar);
window.addEventListener('resize',()=>{if(window.innerWidth>850)closeSidebar();},{passive:true});
$('#attachBrief').addEventListener('click',()=>$('#briefFile').click());
$('#briefFile').addEventListener('change',e=>{
  state.attachments=[...state.attachments,...[...e.target.files]];
  if(state.attachments.length)toast(`Прикреплено файлов: ${state.attachments.length}. Backend должен принять multipart или обработать метаданные.`);
});
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-open-project]');
  if(button)openProject(button.dataset.openProject);
});
$('#openPreview').addEventListener('click',()=>{
  if(!state.activePreview)return;
  const frame=$('#previewFrame');
  const w=window.open();if(w){w.document.open();w.document.write(frame.srcdoc);w.document.close();}
});
$('#helpButton').addEventListener('click',()=>toast('NEXUS Studio: создайте проект через поле запроса. Для генерации нужен backend /api/studio/run.'));
$('#profileButton').addEventListener('click',()=>setView('settings'));

// The authenticated backend is the source of truth for paid entitlements.
async function syncSubscription(){
  try{
    const response=await fetch('/api/billing/me',{headers:{'Accept':'application/json'}});
    if(!response.ok)return;
    const data=await response.json();
    if(data.plan && PLAN_CONFIG[data.plan]){
      state.plan=data.plan;
      localStorage.setItem('nexus-plan',data.plan);
      updatePlanUI();
    }
  }catch{/* static preview can run without the billing backend */}
}
syncSubscription();
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setView('studio');$('#projectPrompt').focus();}
  if(e.key==='Escape')closeSidebar();
});
$('#todayLabel').textContent=new Intl.DateTimeFormat('ru-RU',{weekday:'long',day:'numeric',month:'long'}).format(new Date()).toUpperCase();

loadUsage();
renderModels();
renderProjects();
updatePlanUI();

/* Do not pretend client-side counters are security controls.
   The production backend must authenticate the user, check the plan,
   atomically consume one daily request and select model IDs server-side. */
