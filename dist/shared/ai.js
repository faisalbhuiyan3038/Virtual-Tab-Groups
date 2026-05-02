async function f(e,o,n=[],t=""){if(!e||e.length===0)return[];const a=m(e,n,o.aiSystemPrompt,t);let r="";o.aiProvider==="ollama"?r=await u(a,o):r=await h(a,o);const i=d(r);if(!i||!i.categories)throw new Error(`AI returned invalid format. Please try again. Raw: ${r.substring(0,100)}`);return i.categories.filter(c=>c.tabIds&&c.tabIds.length>1)}function m(e,o,n,t){const a=e.map(s=>({id:s.id,title:s.title,url:s.url})),r=JSON.stringify(a,null,2);let l=`${n||"You are a logical tab grouping assistant. Analyze the URLs and titles. Group them into logical categories based on topic, website, or task. If a tab is entirely unrelated to any other tab (a singleton), DO NOT put it into a group."}

Here is a list of my open browser tabs:
${r}`;if(t&&t.trim().length>0&&(l+=`

ADDITIONAL USER INSTRUCTIONS:
${t.trim()}`),o&&o.length>0){const s=o.map(p=>p.title).join(", ");l+=`

IMPORTANT: I also have these existing Raindrop folders: [${s}].
If the tabs logically belong to one of these existing Raindrop folders, YOU MUST use that exact folder name as the group "name". If no existing folder matches the topic, create a suitable new group name.`}return l+=`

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
Only return valid JSON, no markdown blocks or conversational text.`,l}function d(e){try{return JSON.parse(e)}catch{}const o=e.match(/```(?:json)?\s*([\s\S]*?)\s*```/);if(o&&o[1])try{return JSON.parse(o[1])}catch{}const n=e.indexOf("{"),t=e.lastIndexOf("}");if(n!==-1&&t>n)try{return JSON.parse(e.substring(n,t+1))}catch{}return null}async function u(e,o){const n=o.ollamaEndpoint.replace(/\/+$/,""),t=await fetch(`${n}/api/generate`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model:o.ollamaModel,prompt:e,stream:!1,format:"json"})});if(!t.ok){const r=await t.text().catch(()=>"");throw new Error(`Ollama error ${t.status}: ${r||t.statusText}`)}return(await t.json()).response}async function h(e,o){if(!o.openaiApiKey)throw new Error("OpenAI API Key is required. Please set it in Settings.");const n=o.openaiEndpoint||"https://api.openai.com/v1/chat/completions",t=await fetch(n,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${o.openaiApiKey}`},body:JSON.stringify({model:o.openaiModel,messages:[{role:"user",content:e}]})});if(!t.ok){const r=await t.text().catch(()=>"");throw new Error(`OpenAI error ${t.status}: ${r||t.statusText}`)}return(await t.json()).choices?.[0]?.message?.content||""}async function y(){const e=await import("./storage.js").then(n=>n.getSettings()),o="Reply 'OK'.";try{if(e.aiProvider==="openai"){if(!e.openaiApiKey)throw new Error("OpenAI API Key is missing.");const n=e.openaiEndpoint||"https://api.openai.com/v1/chat/completions",t=await fetch(n,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${e.openaiApiKey}`},body:JSON.stringify({model:e.openaiModel||"gpt-4o-mini",messages:[{role:"user",content:o}],max_tokens:10})});if(!t.ok){const a=await t.text();throw new Error(`${t.status} ${t.statusText} - ${a}`)}}else{const t=`${(e.ollamaEndpoint||"http://localhost:11434").replace(/\/+$/,"")}/api/generate`,a=await fetch(t,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({model:e.ollamaModel||"llama3",prompt:o,stream:!1})});if(!a.ok)throw new Error(`${a.status} ${a.statusText}`)}return{success:!0,message:"AI is responding properly."}}catch(n){return{error:n.message}}}export{f as generateGroupings,y as testAiConnection};
