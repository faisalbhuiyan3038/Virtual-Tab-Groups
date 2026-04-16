async function d(e,o,a=[]){if(!e||e.length===0)return[];const t=i(e,a);let n="";o.aiProvider==="ollama"?n=await l(t,o):n=await p(t,o);const r=c(n);if(!r||!r.categories)throw new Error(`AI returned invalid format. Please try again. Raw: ${n.substring(0,100)}`);return r.categories.filter(s=>s.tabIds&&s.tabIds.length>1)}function i(e,o){const a=e.map(r=>({id:r.id,title:r.title,url:r.url}));let n=`You are a logical tab grouping assistant. Here is a list of my open browser tabs:
${JSON.stringify(a,null,2)}

Analyze the URLs and titles. Group them into logical categories based on topic, website, or task.
If a tab is entirely unrelated to any other tab (a singleton), DO NOT put it into a group.`;if(o&&o.length>0){const r=o.map(s=>s.title).join(", ");n+=`

IMPORTANT: I also have these existing Raindrop folders: [${r}].
If the tabs logically belong to one of these existing Raindrop folders, YOU MUST use that exact folder name as the group "name". If no existing folder matches the topic, create a suitable new group name.`}return n+=`

Return a JSON object with the following structure:
{
  "categories": [
    {
      "name": "Category Name",
      "color": "blue",
      "tabIds": [1, 2, 3]
    }
  ]
}

"color" must be one of: indigo, violet, rose, amber, emerald, cyan, sky, slate.
Only group tabs that share a common theme. Do not force completely unrelated tabs together.
Only return valid JSON, no markdown blocks or conversational text.`,n}function c(e){try{return JSON.parse(e)}catch{}const o=e.match(/```(?:json)?\s*([\s\S]*?)\s*```/);if(o&&o[1])try{return JSON.parse(o[1])}catch{}const a=e.indexOf("{"),t=e.lastIndexOf("}");if(a!==-1&&t>a)try{return JSON.parse(e.substring(a,t+1))}catch{}return null}async function l(e,o){const a=o.ollamaEndpoint.replace(/\/+$/,""),t=await fetch(`${a}/api/generate`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model:o.ollamaModel,prompt:e,stream:!1,format:"json"})});if(!t.ok){const r=await t.text().catch(()=>"");throw new Error(`Ollama error ${t.status}: ${r||t.statusText}`)}return(await t.json()).response}async function p(e,o){if(!o.openaiApiKey)throw new Error("OpenAI API Key is required. Please set it in Settings.");const a=o.openaiEndpoint||"https://api.openai.com/v1/chat/completions",t=await fetch(a,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${o.openaiApiKey}`},body:JSON.stringify({model:o.openaiModel,messages:[{role:"user",content:e}]})});if(!t.ok){const r=await t.text().catch(()=>"");throw new Error(`OpenAI error ${t.status}: ${r||t.statusText}`)}return(await t.json()).choices?.[0]?.message?.content||""}async function u(){const e=await import("./storage.js").then(a=>a.getSettings()),o="Reply 'OK'.";try{if(e.aiProvider==="openai"){if(!e.openaiApiKey)throw new Error("OpenAI API Key is missing.");const a=e.openaiEndpoint||"https://api.openai.com/v1/chat/completions",t=await fetch(a,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${e.openaiApiKey}`},body:JSON.stringify({model:e.openaiModel||"gpt-4o-mini",messages:[{role:"user",content:o}],max_tokens:10})});if(!t.ok){const n=await t.text();throw new Error(`${t.status} ${t.statusText} - ${n}`)}}else{const t=`${(e.ollamaEndpoint||"http://localhost:11434").replace(/\/+$/,"")}/api/generate`,n=await fetch(t,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model:e.ollamaModel||"llama3",prompt:o,stream:!1})});if(!n.ok)throw new Error(`${n.status} ${n.statusText}`)}return{success:!0,message:"AI is responding properly."}}catch(a){return{error:a.message}}}export{d as generateGroupings,u as testAiConnection};
