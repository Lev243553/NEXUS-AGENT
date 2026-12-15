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
  start: { label: 'START', daily: 2, agents: 2, description: 'Два AI-специалиста для первых проектов.' },
  go: { label: 'GO', daily: 5, agents: 2, description: 'Два AI-специалиста и больше запусков.', priceRub: 399 },
  max: { label: 'MAX', daily: 10, agents: 2, description: 'Два AI-специалиста и максимальный дневной лимит.', priceRub: 899 }
};

const AGENTS = [
  { id:'builder', name:'Builder', role:'Архитектор и разработчик', task:'Проектирует продукт и создаёт полный код приложения.', symbol:'⌘', tier:'start', model:'gemini-3.1-flash-lite' },
  { id:'reviewer', name:'Reviewer', role:'Ревьюер и тест-инженер', task:'Проверяет код, адаптивность и исправляет ошибки.', symbol:'✓', tier:'start', model:'gemini-3.1-flash-lite' }
];

const MODEL_CATALOG = [
  { name:'Gemini 3.1 Flash Lite', vendor:'Google', role:'Единая модель CLODEx для двух AI-агентов', access:'ALL PLANS', id:'gemini-3.1-flash-lite' }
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
  $('#teamCount').textContent='2 AI-агента';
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
function getEntry(files, name){
  if(files[name]) return files[name];
  const key=Object.keys(files).find(path=>path.split('/').pop()===name);
  return key ? files[key] : '';
}
function makePreviewDocument(project){
  const files=project.files||{};
  let html=getEntry(files,'index.html')||getEntry(files,'html');
  if(!html) return '';
  const cssFiles=Object.entries(files).filter(([name])=>name.toLowerCase().endsWith('.css'));
  const jsFiles=Object.entries(files).filter(([name])=>name.toLowerCase().endsWith('.js')&&!name.toLowerCase().includes('service-worker'));
  let cssInserted=false,jsInserted=false;
  for(const [name,content] of cssFiles){
    const base=name.split('/').pop().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const linkPattern=new RegExp("<link\\\\b(?=[^>]*href=[\\"'][^\\"']*"+base+"[\\"'])[^>]*>","i");
    const style='<style>\\n'+content.replace(/<\\/style/gi,'<\\\\/style')+'\\n</style>';
    if(linkPattern.test(html)){html=html.replace(linkPattern,style);cssInserted=true;}
  }
  if(!cssInserted&&cssFiles.length){
    const style='<style>\\n'+cssFiles.map(([,content])=>content).join('\\n')+'\\n</style>';
    html=/<\\/head>/i.test(html)?html.replace(/<\\/head>/i,style+'\\n</head>'):style+html;
  }
  for(const [name,content] of jsFiles){
    const base=name.split('/').pop().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const scriptPattern=new RegExp("<script\\\\b(?=[^>]*src=[\\"'][^\\"']*"+base+"[\\"'])[^>]*>\\\\s*</script>","i");
    const script='<script>\\n'+content.replace(/<\\/script/gi,'<\\\\/script')+'\\n</script>';
    if(scriptPattern.test(html)){html=html.replace(scriptPattern,script);jsInserted=true;}
  }
  if(!jsInserted&&jsFiles.length){
    const script='<script>\\n'+jsFiles.map(([,content])=>content).join('\\n;\\n')+'\\n</script>';
    html=/<\\/body>/i.test(html)?html.replace(/<\\/body>/i,script+'\\n</body>'):html+script;
  }
  return html;
}
function setPreview(project){
  const html=makePreviewDocument(project);
  if(!html){toast('В проекте нет index.html. Проверьте структуру файлов.');return;}
  const frame=$('#previewFrame');
  state.activePreview=project;
  frame.hidden=false;
  $('#previewPlaceholder').hidden=true;
  $('#previewStatus').textContent='Загружаем предпросмотр…';
  frame.onload=()=>{$('#previewStatus').textContent='Предпросмотр готов';};
  frame.onerror=()=>{$('#previewStatus').textContent='Не удалось отобразить проект';};
  frame.srcdoc=html;
  $('#openPreview').disabled=false;
  $('#downloadProject').disabled=false;
  renderProjectFiles(project);
}
function downloadFile(name, content){
  const blob=new Blob([content],{type:'application/octet-stream'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download=name.split('/').pop()||'file.txt';
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
function crc32(bytes){
  let crc=-1;
  for(const byte of bytes){crc^=byte;for(let k=0;k<8;k++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  return (crc^-1)>>>0;
}
function zipFiles(files){
  const encoder=new TextEncoder(), local=[], central=[];let offset=0;
  for(const [name,content] of Object.entries(files)){
    const filename=encoder.encode(name),data=encoder.encode(content),crc=crc32(data);
    const head=new Uint8Array(30+filename.length),dv=new DataView(head.buffer);
    dv.setUint32(0,0x04034b50,true);dv.setUint16(4,20,true);dv.setUint16(6,0x800,true);dv.setUint16(8,0,true);
    dv.setUint32(14,crc,true);dv.setUint32(18,data.length,true);dv.setUint32(22,data.length,true);dv.setUint16(26,filename.length,true);head.set(filename,30);
    local.push(head,data);
    const dir=new Uint8Array(46+filename.length),dd=new DataView(dir.buffer);
    dd.setUint32(0,0x02014b50,true);dd.setUint16(4,20,true);dd.setUint16(6,20,true);dd.setUint16(8,0x800,true);dd.setUint16(10,0,true);
    dd.setUint32(16,crc,true);dd.setUint32(20,data.length,true);dd.setUint32(24,data.length,true);dd.setUint16(28,filename.length,true);dd.setUint32(42,offset,true);dir.set(filename,46);
    central.push(dir);offset+=head.length+data.length;
  }
  const centralSize=central.reduce((n,x)=>n+x.length,0),end=new Uint8Array(22),ed=new DataView(end.buffer);
  ed.setUint32(0,0x06054b50,true);ed.setUint16(8,central.length,true);ed.setUint16(10,central.length,true);ed.setUint32(12,centralSize,true);ed.setUint32(16,offset,true);
  return new Blob([...local,...central,end],{type:'application/zip'});
}
function downloadProjectZip(project){
  const files=project?.files||{};
  if(!Object.keys(files).length){toast('В проекте пока нет файлов для скачивания.');return;}
  const blob=zipFiles(files),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=(project.name||'nexus-project').replace(/[^a-z0-9а-яё_-]+/gi,'-')+'.zip';
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function renderProjectFiles(project){
  const host=$('#projectFiles');if(!host)return;
  const entries=Object.entries(project.files||{});
  host.innerHTML=entries.length?entries.map(([name,content],i)=>'<div class="file-row"><span class="file-type">'+escapeHTML(name.split('.').pop().toUpperCase()||'FILE')+'</span><span class="file-name">'+escapeHTML(name)+'</span><button type="button" data-download-file="'+i+'">Скачать</button></div>').join(''):'<p class="files-empty">Файлы появятся после генерации проекта.</p>';
  host.querySelectorAll('[data-download-file]').forEach(button=>button.addEventListener('click',()=>{
    const [name,content]=entries[Number(button.dataset.downloadFile)];downloadFile(name,content);
  }));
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
  if(message) message.textContent='Запускаем двух агентов NEXUS...';
  $$('.agent-state').forEach(el=>{el.textContent='Ожидает';el.className='agent-state idle';});

  const payload={
    prompt,
    agents:AGENTS.map(a=>a.id)
  };

  try{
    const response=await fetch('/api/studio/run',{
      method:'POST',
      headers:{'Content-Type':'application/json','Accept':'application/json'},
      credentials:'same-origin',
      cache:'no-store',
      body:JSON.stringify(payload),
      signal:AbortSignal.timeout(180000)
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
      ? 'Сервер не ответил за 3 минуты. Проверьте Render Logs и CLODEx.'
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
  setView('studio');
  if(!project.files||!Object.keys(project.files).length){
    fetch('/api/projects/'+encodeURIComponent(id),{credentials:'same-origin',cache:'no-store'})
      .then(r=>r.ok?r.json():Promise.reject(new Error('Не удалось загрузить файлы проекта')))
      .then(data=>{Object.assign(project,data.project||{});setPreview(project);toast('Проект открыт.');})
      .catch(error=>toast(error.message));
    return;
  }
  setPreview(project);toast('Предпросмотр проекта открыт.');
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
$('#downloadProject').addEventListener('click',()=>{if(state.activePreview)downloadProjectZip(state.activePreview);});
$('#openPreview').addEventListener('click',()=>{
  if(!state.activePreview?.id)return;
  const html=makePreviewDocument(state.activePreview);
  const blob=new Blob([html],{type:'text/html;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const tab=window.open(url,'_blank');
  if(!tab){const a=document.createElement('a');a.href=url;a.target='_blank';a.click();}
  setTimeout(()=>URL.revokeObjectURL(url),60000);
});
$('#helpButton').addEventListener('click',()=>toast('NEXUS Studio: создайте проект через поле запроса. Для генерации нужен backend /api/studio/run.'));
$('#profileButton').addEventListener('click',()=>setView('settings'));

// The authenticated backend is the source of truth for paid entitlements.
async function syncSubscription(){
  try{
    const response=await fetch('/api/billing/me',{headers:{'Accept':'application/json'}});
    if(!response.ok)return;
    const data=await response.json();
    if(Number.isFinite(Number(data.used))) state.used=Number(data.used);
    if(data.plan && PLAN_CONFIG[data.plan]){
      state.plan=data.plan;
      localStorage.setItem('nexus-plan',data.plan);
      updatePlanUI();
    }
    updatePlanUI();
  }catch{/* static preview can run without the billing backend */}
}
async function loadProjects(){
  try{
    const response=await fetch('/api/projects',{headers:{'Accept':'application/json'},credentials:'same-origin',cache:'no-store'});
    if(!response.ok)return;
    const data=await response.json();
    state.projects=(data.projects||[]).map(p=>({...p,filesCount:Object.keys(p.files||{}).length}));
    renderProjects();
  }catch(error){console.warn('[NEXUS] Не удалось загрузить проекты:',error);}
}
syncSubscription();
loadProjects();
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
