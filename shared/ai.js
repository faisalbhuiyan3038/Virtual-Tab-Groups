/**
 * Virtual Tab Groups — AI Grouping Module
 */

export async function generateGroupings(tabs, settings, raindropFolders = [], customPrompt = '') {
  if (!tabs || tabs.length === 0) return [];

  // Group instructions: we omit singlets internally, or the AI can just skip them. 
  // We specify that singlets should ideally be skipped or left out of groups.
  const prompt = constructPrompt(tabs, raindropFolders, settings.aiSystemPrompt, customPrompt);

  let jsonResponse = '';

  if (settings.aiProvider === 'ollama') {
    jsonResponse = await generateWithOllama(prompt, settings);
  } else {
    jsonResponse = await generateWithOpenAI(prompt, settings);
  }

  const parsed = parseJSON(jsonResponse);
  if (!parsed || !parsed.categories) {
    throw new Error(`AI returned invalid format. Please try again. Raw: ${jsonResponse.substring(0, 100)}`);
  }

  // Filter out any singletons that the AI might have tried to force, if you like.
  // Or just return everything to the main app and let it create groups.
  return parsed.categories.filter(c => c.tabIds && c.tabIds.length > 1);
}

function constructPrompt(tabs, raindropFolders, aiSystemPrompt, customPrompt) {
  const tabsContext = tabs.map(t => ({ id: t.id, title: t.title, url: t.url }));
  const tabsJson = JSON.stringify(tabsContext, null, 2);
  
  const defaultSystemPrompt = 'You are a logical tab grouping assistant. Analyze the URLs and titles. Group them into logical categories based on topic, website, or task. If a tab is entirely unrelated to any other tab (a singleton), DO NOT put it into a group.';
  const baseSystemPrompt = aiSystemPrompt || defaultSystemPrompt;

  let instructions = `${baseSystemPrompt}

Here is a list of my open browser tabs:
${tabsJson}`;

  if (customPrompt && customPrompt.trim().length > 0) {
    instructions += `\n\nADDITIONAL USER INSTRUCTIONS:\n${customPrompt.trim()}`;
  }

  if (raindropFolders && raindropFolders.length > 0) {
    const folderNames = raindropFolders.map(f => f.title).join(', ');
    instructions += `\n\nIMPORTANT: I also have these existing Raindrop folders: [${folderNames}].
If the tabs logically belong to one of these existing Raindrop folders, YOU MUST use that exact folder name as the group "name". If no existing folder matches the topic, create a suitable new group name.`;
  }

  instructions += `\n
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
Only return valid JSON, no markdown blocks or conversational text.`;

  return instructions;
}

function parseJSON(text) {
  try { return JSON.parse(text); } catch (_) {}
  const match = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (match && match[1]) {
    try { return JSON.parse(match[1]); } catch (_) {}
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try { return JSON.parse(text.substring(start, end + 1)); } catch (_) {}
  }
  return null;
}

async function generateWithOllama(prompt, settings) {
  const endpoint = settings.ollamaEndpoint.replace(/\/+$/, '');
  const res = await fetch(`${endpoint}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: settings.ollamaModel,
      prompt,
      stream: false,
      format: 'json'
    })
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Ollama error ${res.status}: ${body || res.statusText}`);
  }
  const data = await res.json();
  return data.response;
}

async function generateWithOpenAI(prompt, settings) {
  if (!settings.openaiApiKey) {
    throw new Error('OpenAI API Key is required. Please set it in Settings.');
  }

  const endpoint = settings.openaiEndpoint || 'https://api.openai.com/v1/chat/completions';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${settings.openaiApiKey}`
    },
    body: JSON.stringify({
      model: settings.openaiModel,
      messages: [{ role: 'user', content: prompt }]
    })
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`OpenAI error ${res.status}: ${errBody || res.statusText}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '';
}

/**
 * Validates whether the AI endpoints and keys are working.
 */
export async function testAiConnection() {
  const settings = await import('./storage.js').then(m => m.getSettings());
  const prompt = "Reply 'OK'.";
  try {
    if (settings.aiProvider === 'openai') {
       if (!settings.openaiApiKey) throw new Error('OpenAI API Key is missing.');
       const endpoint = settings.openaiEndpoint || 'https://api.openai.com/v1/chat/completions';
       const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${settings.openaiApiKey}`
          },
          body: JSON.stringify({
            model: settings.openaiModel || 'gpt-4o-mini',
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 10
          })
       });
       if (!res.ok) {
          const body = await res.text();
          throw new Error(`${res.status} ${res.statusText} - ${body}`);
       }
    } else {
       const endpoint = settings.ollamaEndpoint || 'http://localhost:11434';
       const url = `${endpoint.replace(/\/+$/, '')}/api/generate`;
       const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
             model: settings.ollamaModel || 'llama3',
             prompt: prompt,
             stream: false
          })
       });
       if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    }
    return { success: true, message: 'AI is responding properly.' };
  } catch (err) {
    return { error: err.message };
  }
}
