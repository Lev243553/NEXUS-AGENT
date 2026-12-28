import express from "express";
const providers={
 clodex:{id:"clodex",name:"CLODEx",protocol:"openai",base:process.env.CLODEX_BASE_URL||"https://clodex.xyz/v1",docs:"https://clodex.xyz"},
 openai:{id:"openai",name:"OpenAI",protocol:"openai",base:"https://api.openai.com/v1",docs:"https://platform.openai.com/docs"},
 anthropic:{id:"anthropic",name:"Anthropic",protocol:"anthropic",base:"https://api.anthropic.com/v1",docs:"https://docs.anthropic.com"},
 gemini:{id:"gemini",name:"Google Gemini",protocol:"gemini",base:"https://generativelanguage.googleapis.com/v1beta",docs:"https://ai.google.dev/gemini-api/docs"},
 deepseek:{id:"deepseek",name:"DeepSeek",protocol:"openai",base:"https://api.deepseek.com",docs:"https://api-docs.deepseek.com"},
 openrouter:{id:"openrouter",name:"OpenRouter",protocol:"openai",base:"https://openrouter.ai/api/v1",docs:"https://openrouter.ai/docs"},
 groq:{id:"groq",name:"Groq",protocol:"openai",base:"https://api.groq.com/openai/v1",docs:"https://console.groq.com/docs"},
 mistral:{id:"mistral",name:"Mistral",protocol:"openai",base:"https://api.mistral.ai/v1",docs:"https://docs.mistral.ai"},
 xai:{id:"xai",name:"xAI",protocol:"openai",base:"https://api.x.ai/v1",docs:"https://docs.x.ai"},
 together:{id:"together",name:"Together AI",protocol:"openai",base:"https://api.together.xyz/v1",docs:"https://docs.together.ai"},
 fireworks:{id:"fireworks",name:"Fireworks AI",protocol:"openai",base:"https://api.fireworks.ai/inference/v1",docs:"https://docs.fireworks.ai"},
 perplexity:{id:"perplexity",name:"Perplexity",protocol:"openai",base:"https://api.perplexity.ai",docs:"https://docs.perplexity.ai"},
 cerebras:{id:"cerebras",name:"Cerebras",protocol:"openai",base:"https://api.cerebras.ai/v1",docs:"https://inference-docs.cerebras.ai"},
 nvidia:{id:"nvidia",name:"NVIDIA NIM",protocol:"openai",base:"https://integrate.api.nvidia.com/v1",docs:"https://build.nvidia.com"}
};
const key=req=>String(req.headers["x-provider-api-key"]||"").trim();
const headers=(p,k)=>p.protocol==="anthropic"?{"x-api-key":k,"anthropic-version":"2023-06-01","content-type":"application/json"}:p.protocol==="gemini"?{"x-goog-api-key":k,"content-type":"application/json"}:{authorization:"Bearer "+k,"content-type":"application/json"};
async function readJson(r){const t=await r.text();if(t.length>2000000)throw new Error("Слишком большой ответ API.");return JSON.parse(t);}
export function createAiRouter(auth){
 const router=express.Router();
 router.get("/providers",(_q,res)=>res.json({providers:Object.values(providers).map(({id,name,protocol,base,docs})=>({id,name,protocol,baseUrl:base,docs}))}));
 router.get("/models/:id",async(req,res)=>{
  const p=providers[req.params.id],k=key(req);if(!p)return res.status(404).json({message:"Провайдер не найден."});if(!k)return res.status(400).json({message:"Нужен API-ключ."});
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
   const url=p.base+(p.protocol==="gemini"?"/models":p.protocol==="anthropic"?"/models?limit=100":"/models");
   const r=await fetch(url,{headers:headers(p,k),signal:controller.signal});if(!r.ok)return res.status(r.status>=500?502:r.status).json({message:"Каталог моделей недоступен ("+r.status+")."});
   const data=await readJson(r),list=data.models||data.data||[];
   const models=list.map(x=>{const id=String(x.id||x.name||"").replace(/^models\//,"");return{id,name:x.displayName||x.name||id,contextWindow:x.inputTokenLimit||x.context_length||x.context_window||null};}).filter(x=>x.id);
   res.json({providerId:p.id,models,source:"live"});
  }catch(err){res.status(502).json({message:err.name==="AbortError"?"Тайм-аут каталога моделей.":err.message||"Ошибка провайдера."});}finally{clearTimeout(timer);}
 });
 router.post("/chat",auth,async(req,res)=>{
  const p=providers[req.body?.providerId],k=key(req),model=String(req.body?.model||"").trim(),messages=Array.isArray(req.body?.messages)?req.body.messages:[];
  if(!p||!k||k.length>4096||!model||model.length>200||!messages.length||messages.length>80)return res.status(400).json({message:"Проверь провайдера, API-ключ, модель и сообщения."});
  const clean=messages.map(m=>({role:["system","user","assistant"].includes(m.role)?m.role:"user",content:typeof m.content==="string"?m.content.slice(0,30000):String(m.content||"")}));
  let url,body;
  if(p.protocol==="anthropic"){url=p.base+"/messages";const system=clean.filter(m=>m.role==="system").map(m=>m.content).join("\n\n");body={model,max_tokens:4096,stream:true,messages:clean.filter(m=>m.role!=="system")};if(system)body.system=system;}
  else if(p.protocol==="gemini"){url=p.base+"/models/"+encodeURIComponent(model)+":streamGenerateContent?alt=sse";const system=clean.filter(m=>m.role==="system").map(m=>m.content).join("\n\n");body={contents:clean.filter(m=>m.role!=="system").map(m=>({role:m.role==="assistant"?"model":"user",parts:[{text:m.content}]}))};if(system)body.systemInstruction={parts:[{text:system}]};}
  else{url=p.base.replace(/\/$/,"")+"/chat/completions";body={model,stream:true,messages:clean,temperature:.7};}
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),180000);
  try{
   const upstream=await fetch(url,{method:"POST",headers:headers(p,k),body:JSON.stringify(body),signal:controller.signal});
   if(!upstream.ok){const detail=(await upstream.text()).slice(0,800);return res.status(upstream.status>=500?502:upstream.status).json({message:"Провайдер вернул ошибку "+upstream.status+".",detail});}
   if(!upstream.body)return res.status(502).json({message:"Пустой поток провайдера."});
   res.status(200).set({"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-cache, no-transform","X-Accel-Buffering":"no"});res.flushHeaders?.();
   const send=(event,data)=>{if(!res.destroyed&&!res.writableEnded)res.write("event: "+event+"\ndata: "+JSON.stringify(data)+"\n\n");};
   send("start",{providerId:p.id,model});
   const reader=upstream.body.getReader(),decoder=new TextDecoder();let buffer="",finished=false;
   const consume=frame=>{
    const event=frame.match(/^event:\s*(.+)$/m)?.[1]||"",data=frame.split(/\r?\n/).filter(x=>x.startsWith("data:")).map(x=>x.slice(5).trim()).join("\n");if(!data)return;
    if(data==="[DONE]"){finished=true;return;}
    try{const j=JSON.parse(data);let text="";
     if(p.protocol==="openai")text=j.choices?.[0]?.delta?.content||"";
     else if(p.protocol==="anthropic"){if(event==="content_block_delta")text=j.delta?.text||"";if(event==="message_stop")finished=true;}
     else{text=(j.candidates||[]).flatMap(c=>c.content?.parts||[]).map(x=>x.text||"").join("");if(j.candidates?.[0]?.finishReason)finished=true;}
     if(text)send("delta",{text});
    }catch{}
   };
   try{while(!finished){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const frames=buffer.split(/\r?\n\r?\n/);buffer=frames.pop()||"";for(const f of frames)consume(f);}if(buffer.trim())consume(buffer);send("done",{ok:true});if(!res.writableEnded)res.end();}
   catch(err){send("error",{message:err.name==="AbortError"?"Превышено время выполнения.":"Поток прерван."});if(!res.writableEnded)res.end();}
   finally{reader.releaseLock?.();}
  }catch(err){if(!res.headersSent)res.status(502).json({message:err.message||"Ошибка соединения."});}finally{clearTimeout(timer);}
 });
 return router;
}
