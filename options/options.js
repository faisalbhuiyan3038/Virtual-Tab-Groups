import { getSettings, updateSettings, exportAppData, importAppData } from '../shared/storage.js';
import * as Raindrop from '../shared/raindrop.js';

document.addEventListener('DOMContentLoaded', async () => {
  await loadSettingsIntoForm();
  toggleProviderSettings();
  
  document.getElementById('aiProviderSelect').addEventListener('change', toggleProviderSettings);
  document.getElementById('btnSaveSettings').addEventListener('click', saveSettings);
  document.getElementById('btnTestApi').addEventListener('click', testApiKey);
  document.getElementById('btnTestAi').addEventListener('click', testAiConnection);
  document.getElementById('btnExportData').addEventListener('click', exportData);
  document.getElementById('btnImportData').addEventListener('click', () => {
    document.getElementById('importFileInput').click();
  });
  document.getElementById('importFileInput').addEventListener('change', importData);
});

async function loadSettingsIntoForm() {
  const settings = await getSettings();

  document.getElementById('raindropTokenInput').value = settings.raindropApiKey || '';
  document.getElementById('aiProviderSelect').value = settings.aiProvider || 'openai';
  document.getElementById('openaiEndpointInput').value = settings.openaiEndpoint || 'https://api.openai.com/v1/chat/completions';
  document.getElementById('openaiApiKeyInput').value = settings.openaiApiKey || '';
  document.getElementById('openaiModelInput').value = settings.openaiModel || 'gpt-4o-mini';
  document.getElementById('ollamaEndpointInput').value = settings.ollamaEndpoint || 'http://localhost:11434';
  document.getElementById('ollamaModelInput').value = settings.ollamaModel || 'llama3';
  document.getElementById('chkAiConsiderRaindrop').checked = settings.aiConsiderRaindrop ?? true;
  document.getElementById('aiSystemPromptInput').value = settings.aiSystemPrompt || 'You are a logical tab grouping assistant. Analyze the URLs and titles. Group them into logical categories based on topic, website, or task. If a tab is entirely unrelated to any other tab (a singleton), DO NOT put it into a group.';
  document.getElementById('chkDeleteLocalOnMerge').checked = settings.deleteLocalOnMerge ?? false;
}

function toggleProviderSettings() {
  const provider = document.getElementById('aiProviderSelect').value;
  if (provider === 'openai') {
    document.getElementById('openaiSettings').classList.remove('hidden');
    document.getElementById('ollamaSettings').classList.add('hidden');
  } else {
    document.getElementById('openaiSettings').classList.add('hidden');
    document.getElementById('ollamaSettings').classList.remove('hidden');
  }
}

async function testApiKey() {
  const token = document.getElementById('raindropTokenInput').value.trim();
  const statusEl = document.getElementById('apiStatusMessage');
  
  if (!token) {
    statusEl.textContent = 'Please enter a token first.';
    statusEl.className = 'status-msg error';
    statusEl.classList.remove('hidden');
    return;
  }

  // Temporarily update storage to let Raindrop module use it
  await updateSettings({ raindropApiKey: token });
  
  try {
    const user = await Raindrop.checkAuth();
    statusEl.textContent = `Connected! Logged in as ${user.fullName || user.name}`;
    statusEl.className = 'status-msg success';
    statusEl.classList.remove('hidden');
  } catch (err) {
    statusEl.textContent = `Error: Invalid token or network issue.`;
    statusEl.className = 'status-msg error';
    statusEl.classList.remove('hidden');
  }
}

async function testAiConnection() {
  const statusEl = document.getElementById('aiStatusMessage');
  statusEl.textContent = 'Testing connection...';
  statusEl.className = 'status-msg';
  statusEl.classList.remove('hidden');

  // Need to save settings first so background uses the latest
  await saveSettingsSilently();

  try {
    const res = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: 'testAiConnection' }, resolve);
    });

    if (res && res.error) {
      throw new Error(res.error);
    }
    
    statusEl.textContent = 'Connection successful! ' + (res.message || '');
    statusEl.className = 'status-msg success';
  } catch (err) {
    statusEl.textContent = 'Connection failed: ' + err.message;
    statusEl.className = 'status-msg error';
  }
}

async function saveSettingsSilently() {
  const updates = {
    raindropApiKey: document.getElementById('raindropTokenInput').value.trim(),
    aiProvider: document.getElementById('aiProviderSelect').value,
    openaiEndpoint: document.getElementById('openaiEndpointInput').value.trim() || 'https://api.openai.com/v1/chat/completions',
    openaiApiKey: document.getElementById('openaiApiKeyInput').value.trim(),
    openaiModel: document.getElementById('openaiModelInput').value.trim(),
    ollamaEndpoint: document.getElementById('ollamaEndpointInput').value.trim(),
    ollamaModel: document.getElementById('ollamaModelInput').value.trim(),
    aiConsiderRaindrop: document.getElementById('chkAiConsiderRaindrop').checked,
    aiSystemPrompt: document.getElementById('aiSystemPromptInput').value.trim(),
    deleteLocalOnMerge: document.getElementById('chkDeleteLocalOnMerge').checked
  };
  await updateSettings(updates);
}

async function saveSettings() {
  await saveSettingsSilently();
  
  const statusEl = document.getElementById('saveStatus');
  statusEl.textContent = 'Settings saved successfully!';
  statusEl.className = 'status-msg success';
  statusEl.classList.remove('hidden');
  
  setTimeout(() => statusEl.classList.add('hidden'), 3000);
}

async function exportData() {
  try {
    await saveSettingsSilently();
    const backup = await exportAppData();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    a.href = url;
    a.download = `virtual-tab-groups-backup-${timestamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showBackupStatus('Exported backup successfully.', 'success');
  } catch (err) {
    showBackupStatus(`Export failed: ${err.message}`, 'error');
  }
}

async function importData(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const backup = JSON.parse(text);
    await importAppData(backup);
    await loadSettingsIntoForm();
    toggleProviderSettings();
    showBackupStatus('Imported backup successfully.', 'success');
  } catch (err) {
    showBackupStatus(`Import failed: ${err.message}`, 'error');
  } finally {
    event.target.value = '';
  }
}

function showBackupStatus(message, type) {
  const statusEl = document.getElementById('backupStatus');
  statusEl.textContent = message;
  statusEl.className = `status-msg ${type}`;
  statusEl.classList.remove('hidden');
}
