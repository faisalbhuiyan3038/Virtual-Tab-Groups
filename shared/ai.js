/**
 * Virtual Tab Groups — AI Grouping Module
 */

import { DEFAULT_AI_SYSTEM_PROMPT } from './constants.js';
import { getSettings } from './storage.js';

const OUTPUT_FORMAT_INSTRUCTION = `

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

export async function generateGroupings(tabs, settings, raindropFolders = [], customInstructions = '') {
  if (!tabs || tabs.length === 0) return [];

  const prompt = constructPrompt(tabs, settings, raindropFolders, customInstructions);

  let jsonResponse = '';

  if (settings.aiProvider === 'ollama') {
    jsonResponse = await generateWithOllama(prompt, settings);
  } else {
    jsonResponse = await generateWithOpenAI(prompt, settings);
  }

  const parsed = parseJSON(jsonResponse);
  if (!parsed || !parsed.categories) {
    throw new Error(`AI returned invalid format. Raw response:\n${jsonResponse.substring(0, 300)}`);
  }

  return parsed.categories.filter(c => c.tabIds && c.tabIds.length > 1);
}

function constructPrompt(tabs, settings, raindropFolders, customInstructions) {
  const tabsJson = JSON.stringify(
    tabs.map(t => ({ id: t.id, title: t.title, url: t.url })),
    null,
    2
  );

  const template = settings.aiSystemPrompt?.trim() || DEFAULT_AI_SYSTEM_PROMPT;
  const raindropFoldersInstruction = buildRaindropFoldersInstruction(raindropFolders);

  let prompt = template
    .replaceAll('{tabsJson}', tabsJson)
    .replaceAll('{raindropFoldersInstruction}', raindropFoldersInstruction);

  if (customInstructions?.trim()) {
    prompt += `\n\nAdditional instructions:\n${customInstructions.trim()}`;
  }

  prompt += OUTPUT_FORMAT_INSTRUCTION;
  return prompt;
}

function buildRaindropFoldersInstruction(raindropFolders) {
  if (!raindropFolders || raindropFolders.length === 0) {
    return '';
  }

  const folderNames = raindropFolders
    .map(folder => folder?.title)
    .filter(Boolean)
    .join(', ');

  if (!folderNames) {
    return '';
  }

  return `IMPORTANT: I also have these existing Raindrop folders: [${folderNames}].
If the tabs logically belong to one of these existing Raindrop folders, YOU MUST use that exact folder name as the group "name". If no existing folder matches the topic, create a suitable new group name.`;
}

function parseJSON(text) {
  try { return JSON.parse(text); } catch (_) {}

  const match = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (match?.[1]) {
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

  const data = await readJsonResponse(res, 'Ollama');
  if (!res.ok) {
    throw new Error(`Ollama error ${res.status}: ${extractApiErrorMessage(data, res.statusText)}`);
  }

  return data.response || '';
}

async function generateWithOpenAI(prompt, settings) {
  if (!settings.openaiApiKey) {
    throw new Error('OpenAI API Key is required. Please set it in Settings.');
  }

  const endpoint = normalizeOpenAIEndpoint(settings.openaiEndpoint);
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

  const data = await readJsonResponse(res, 'OpenAI-compatible API');
  if (!res.ok) {
    throw new Error(`OpenAI error ${res.status}: ${extractApiErrorMessage(data, res.statusText)}`);
  }

  return data.choices?.[0]?.message?.content || '';
}

async function readJsonResponse(response, label) {
  const contentType = response.headers.get('content-type') || '';
  const text = await response.text();

  try {
    return JSON.parse(text);
  } catch (_) {
    const typeLabel = contentType || 'unknown content type';
    const preview = summarizeResponseText(text);
    throw new Error(
      `${label} returned ${typeLabel} instead of JSON. ` +
      `This usually means the endpoint URL is incorrect or returned an HTML error page. ` +
      `Response preview: ${preview}`
    );
  }
}

function extractApiErrorMessage(data, fallback) {
  if (!data || typeof data !== 'object') {
    return fallback || 'Unknown error';
  }

  return data.error?.message
    || data.errorMessage
    || data.error
    || data.message
    || fallback
    || 'Unknown error';
}

function summarizeResponseText(text) {
  return (text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 220) || '(empty response)';
}

function normalizeOpenAIEndpoint(endpoint) {
  const trimmed = (endpoint || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  if (trimmed.endsWith('/v1')) {
    return `${trimmed}/chat/completions`;
  }
  return `${trimmed}/chat/completions`;
}

/**
 * Validates whether the AI endpoints and keys are working.
 */
export async function testAiConnection() {
  const settings = await getSettings();
  const prompt = 'Reply with OK.';

  try {
    if (settings.aiProvider === 'openai') {
      if (!settings.openaiApiKey) {
        throw new Error('OpenAI API Key is missing.');
      }

      const endpoint = normalizeOpenAIEndpoint(settings.openaiEndpoint);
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

      const data = await readJsonResponse(res, 'OpenAI-compatible API');
      if (!res.ok) {
        throw new Error(`${res.status} ${extractApiErrorMessage(data, res.statusText)}`);
      }
    } else {
      const endpoint = settings.ollamaEndpoint || 'http://localhost:11434';
      const url = `${endpoint.replace(/\/+$/, '')}/api/generate`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: settings.ollamaModel || 'llama3',
          prompt,
          stream: false
        })
      });

      const data = await readJsonResponse(res, 'Ollama');
      if (!res.ok) {
        throw new Error(`${res.status} ${extractApiErrorMessage(data, res.statusText)}`);
      }
    }

    return { success: true, message: 'AI is responding properly.' };
  } catch (err) {
    return { error: err.message };
  }
}
