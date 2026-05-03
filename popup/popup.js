/**
 * Virtual Tab Groups — Popup UI Logic
 * Handles tab rendering, selection, grouping, bookmarks, and snapshots.
 */

import { GROUP_COLORS, UNGROUPED_ID } from '../shared/constants.js';

const isFirefox = navigator.userAgent.includes('Firefox');

/* ═══════════════════════════════════════════════════
   State
   ═══════════════════════════════════════════════════ */
const state = {
  tabs: [],
  groups: [],
  savedGroups: [],
  settings: {},
  selectedTabIds: new Set(),
  selectionMode: false,
  activePanel: 'tabsPanel',
  searchQuery: '',
  collapsedGroups: new Set(),
  expandedSavedGroups: new Set(),
  // Folder picker
  selectedFolderId: null,
  pendingBookmarkTabs: [],
  // Group edit
  editingGroupId: null,
  selectedColor: GROUP_COLORS[0].id,
  // Bookmark target
  bookmarkTarget: 'raindrop',
  bookmarkPanelSource: 'raindrop',
  // Long-press
  longPressTimer: null,
};

/* ═══════════════════════════════════════════════════
   Messaging helper
   ═══════════════════════════════════════════════════ */
function msg(action, data = {}) {
  return chrome.runtime.sendMessage({ action, ...data });
}

/* ═══════════════════════════════════════════════════
   Init
   ═══════════════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', async () => {
  await loadData();
  renderTabs();
  renderBookmarkTree();
  renderSnapshots();
  renderSavedGroups();
  bindEvents();
  applyTheme();

  if (!isFirefox) {
    document.getElementById('btnSaveLocal').classList.remove('hidden');
    document.getElementById('menuQuickSaveLocal').classList.remove('hidden');
    document.getElementById('bookmarkSourceSelect').style.display = 'block';
  }
});

async function loadData() {
  const [tabs, groups, savedGroups, settings] = await Promise.all([
    msg('getTabs'),
    msg('getGroups'),
    msg('getSavedGroups'),
    msg('getSettings'),
  ]);
  state.tabs = tabs || [];
  state.groups = (groups || []).sort((a, b) => a.order - b.order);
  state.savedGroups = savedGroups || [];
  state.settings = settings || {};
}

/* ═══════════════════════════════════════════════════
   Theme
   ═══════════════════════════════════════════════════ */
function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.settings.theme || 'auto');
}

/* ═══════════════════════════════════════════════════
   Tab Rendering
   ═══════════════════════════════════════════════════ */
function renderTabs() {
  const container = document.getElementById('tabList');
  const emptyState = document.getElementById('emptyState');
  container.innerHTML = '';

  const tabs = getFilteredTabs();

  if (tabs.length === 0) {
    emptyState.classList.remove('hidden');
    return;
  }
  emptyState.classList.add('hidden');

  // Build grouped + ungrouped sections
  const groupedTabIds = new Set(state.groups.flatMap(g => g.tabIds));
  const tabMap = Object.fromEntries(tabs.map(t => [t.id, t]));

  // Render each group
  for (const group of state.groups) {
    const groupTabs = group.tabIds.map(id => tabMap[id]).filter(Boolean);
    if (groupTabs.length === 0 && state.searchQuery) continue; // hide empty groups during search
    renderGroupSection(container, group, groupTabs);
  }

  // Render ungrouped
  const ungroupedTabs = tabs.filter(t => !groupedTabIds.has(t.id));
  if (ungroupedTabs.length > 0) {
    renderGroupSection(container, {
      id: UNGROUPED_ID,
      name: 'Ungrouped',
      color: 'slate',
      tabIds: ungroupedTabs.map(t => t.id),
    }, ungroupedTabs);
  }
}

function renderGroupSection(container, group, tabs) {
  const color = GROUP_COLORS.find(c => c.id === group.color)?.hex || '#64748B';
  const isCollapsed = state.collapsedGroups.has(group.id);
  const isUngrouped = group.id === UNGROUPED_ID;

  const section = document.createElement('div');
  section.className = 'group-section';
  section.dataset.groupId = group.id;

  // Header
  const header = document.createElement('div');
  header.className = `group-header${isCollapsed ? ' collapsed' : ''}`;
  header.innerHTML = `
    <div class="group-color-dot" style="background:${color}"></div>
    <span class="group-name">${escapeHtml(group.name)}</span>
    <span class="group-count">${tabs.length}</span>
    ${!isUngrouped ? `<button class="group-actions-btn" data-group-id="${group.id}" title="Group options">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>
    </button>` : ''}
    <svg class="group-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
  `;

  // Toggle collapse
  header.addEventListener('click', (e) => {
    if (e.target.closest('.group-actions-btn')) return;
    toggleGroupCollapse(group.id, header, tabsContainer);
  });

  // Group context menu
  const actionsBtn = header.querySelector('.group-actions-btn');
  if (actionsBtn) {
    actionsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      showGroupContextMenu(group, e);
    });
  }

  section.appendChild(header);

  // Tabs container
  const tabsContainer = document.createElement('div');
  tabsContainer.className = `group-tabs${isCollapsed ? ' collapsed' : ''}`;

  for (const tab of tabs) {
    tabsContainer.appendChild(createTabItem(tab));
  }

  // Set max-height for animation
  if (!isCollapsed) {
    requestAnimationFrame(() => {
      tabsContainer.style.maxHeight = tabsContainer.scrollHeight + 'px';
    });
  }

  section.appendChild(tabsContainer);
  container.appendChild(section);
}

function createTabItem(tab) {
  const el = document.createElement('div');
  el.className = `tab-item${tab.active ? ' active-tab' : ''}`;
  el.dataset.tabId = tab.id;
  el.dataset.url = tab.url || '';

  const isSelected = state.selectedTabIds.has(tab.id);
  const hostname = getHostname(tab.url);

  el.innerHTML = `
    <div class="checkbox ${state.selectionMode ? 'visible' : ''} ${isSelected ? 'checked' : ''}"></div>
    ${getFaviconHtml(tab)}
    <div class="tab-info">
      <div class="tab-title">${escapeHtml(tab.title || 'Untitled')}</div>
      <div class="tab-url">${escapeHtml(hostname)}</div>
    </div>
  `;

  const faviconImg = el.querySelector('.tab-favicon[data-fallback-hostname]');
  if (faviconImg) {
    faviconImg.addEventListener('error', () => {
      faviconImg.outerHTML = getFaviconFallback(faviconImg.dataset.fallbackHostname || hostname);
    }, { once: true });
  }

  // Click handler
  el.addEventListener('click', async () => onTabClick(tab, el));

  // Long-press for selection mode
  el.addEventListener('pointerdown', (e) => {
    if (state.selectionMode) return;
    state.longPressTimer = setTimeout(() => {
      enterSelectionMode(tab.id);
    }, 500);
  });
  el.addEventListener('pointerup', () => clearTimeout(state.longPressTimer));
  el.addEventListener('pointerleave', () => clearTimeout(state.longPressTimer));
  el.addEventListener('pointercancel', () => clearTimeout(state.longPressTimer));

  // Checkbox interactions...
  return el;
}

/* ═══════════════════════════════════════════════════
   AI Formatting and Merging Logic
   ═══════════════════════════════════════════════════ */
async function triggerAutoGroup() {
  const customInstructions = document.getElementById('autoGroupInstructionsInput')?.value || '';
  closeModal(document.getElementById('autoGroupModal'));
  await msg('updateSettings', {
    updates: { autoGroupCustomInstructions: customInstructions }
  });
  state.settings.autoGroupCustomInstructions = customInstructions;

  const btn = document.getElementById('btnAutoGroup');
  const icon = btn.innerHTML;
  btn.innerHTML = '<span class="spinner"></span>';
  btn.disabled = true;
  showToast('Generating AI Groups... this may take a few seconds.');
  
  try {
    const res = await msg('autoGroupTabs', { customInstructions });
    if (res.error) throw new Error(res.error);
    showToast(`AI Grouping Complete! Created ${res.count} groups.`);
    await loadData();
    renderTabs();
  } catch (err) {
    showToast(`Failed: ${err.message}`, true);
  } finally {
    btn.innerHTML = icon;
    btn.disabled = false;
  }
}

function openAutoGroupModal() {
  const modal = document.getElementById('autoGroupModal');
  const input = document.getElementById('autoGroupInstructionsInput');
  input.value = state.settings.autoGroupCustomInstructions || '';
  modal.classList.remove('hidden');
  setTimeout(() => input.focus(), 100);
}

async function triggerMergeRaindrop() {
  closeAllOverlays();
  showConfirm('Merge all tab groups to corresponding Raindrop folders? (This attempts to match by name, creating new ones if needed, and ignores duplicates).', async () => {
    await mergeGroupsToRaindrop();
  });
}

async function mergeGroupsToRaindrop(groupIds = null, successLabel = 'groups') {
  showToast('Merging... Please wait.');
  try {
    const res = await msg('mergeGroupsWithRaindrop', { groupIds });
    if (res.error) throw new Error(res.error);
    const noun = res.count === 1 ? 'group' : successLabel;
    showToast(`Successfully merged ${res.count} ${noun} to Raindrop!`);
    await loadData();
    renderTabs();
  } catch (err) {
    showToast(`Merge Failed: ${err.message}`, true);
  }
}

async function onTabClick(tab, el) {
  if (state.selectionMode) {
    toggleTabSelection(tab.id, el);
  } else {
    // Switch to this tab
    await msg('switchToTab', { tabId: tab.id, windowId: tab.windowId });
    await loadData();
    renderTabs();
  }
}

/* ═══════════════════════════════════════════════════
   Selection Mode
   ═══════════════════════════════════════════════════ */
function enterSelectionMode(initialTabId) {
  state.selectionMode = true;
  state.selectedTabIds.clear();
  if (initialTabId) state.selectedTabIds.add(initialTabId);
  updateSelectionUI();
  renderTabs();
}

function exitSelectionMode() {
  state.selectionMode = false;
  state.selectedTabIds.clear();
  document.getElementById('selectionBar').classList.add('hidden');
  document.getElementById('bottomToolbar').classList.add('hidden');
  document.getElementById('topBar').classList.remove('hidden');
  renderTabs();
}

function toggleTabSelection(tabId, el) {
  if (state.selectedTabIds.has(tabId)) {
    state.selectedTabIds.delete(tabId);
  } else {
    state.selectedTabIds.add(tabId);
  }

  // Update checkbox visually
  const checkbox = el?.querySelector('.checkbox');
  if (checkbox) {
    checkbox.classList.toggle('checked', state.selectedTabIds.has(tabId));
  }

  updateSelectionUI();

  // Exit selection if nothing selected
  if (state.selectedTabIds.size === 0) {
    exitSelectionMode();
  }
}

function updateSelectionUI() {
  const bar = document.getElementById('selectionBar');
  const toolbar = document.getElementById('bottomToolbar');
  const topBar = document.getElementById('topBar');
  const count = state.selectedTabIds.size;

  if (state.selectionMode && count > 0) {
    bar.classList.remove('hidden');
    toolbar.classList.remove('hidden');
    topBar.classList.add('hidden');
    document.getElementById('selectionCount').textContent = `${count} selected`;
  } else {
    bar.classList.add('hidden');
    toolbar.classList.add('hidden');
    topBar.classList.remove('hidden');
  }
}

function selectAllInDomain() {
  // Find the domain from the first selected tab
  const firstSelectedId = [...state.selectedTabIds][0];
  if (!firstSelectedId) return;
  const firstTab = state.tabs.find(t => t.id === firstSelectedId);
  if (!firstTab) return;
  const domain = getHostname(firstTab.url);

  for (const tab of state.tabs) {
    if (getHostname(tab.url) === domain) {
      state.selectedTabIds.add(tab.id);
    }
  }
  updateSelectionUI();
  renderTabs();
}

function selectAll() {
  const filtered = getFilteredTabs();
  for (const tab of filtered) {
    state.selectedTabIds.add(tab.id);
  }
  updateSelectionUI();
  renderTabs();
}

/* ═══════════════════════════════════════════════════
   Group Collapse
   ═══════════════════════════════════════════════════ */
function toggleGroupCollapse(groupId, header, tabsContainer) {
  const isCollapsed = state.collapsedGroups.has(groupId);
  if (isCollapsed) {
    state.collapsedGroups.delete(groupId);
    header.classList.remove('collapsed');
    tabsContainer.classList.remove('collapsed');
    tabsContainer.style.maxHeight = tabsContainer.scrollHeight + 'px';
  } else {
    state.collapsedGroups.add(groupId);
    tabsContainer.style.maxHeight = tabsContainer.scrollHeight + 'px';
    requestAnimationFrame(() => {
      header.classList.add('collapsed');
      tabsContainer.classList.add('collapsed');
    });
  }
}

/* ═══════════════════════════════════════════════════
   Group Context Menu
   ═══════════════════════════════════════════════════ */
function showGroupContextMenu(group, event) {
  closeAllOverlays();
  const menu = document.createElement('div');
  menu.className = 'group-context-menu';

  menu.innerHTML = `
    <button class="menu-item" data-action="renameGroup">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
      Rename
    </button>
    <button class="menu-item" data-action="saveGroupBookmark">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 21l-7-5-7 5V5a2 2 0 012-2h10a2 2 0 012 2z"/></svg>
      Save to Raindrop
    </button>
    <button class="menu-item" data-action="saveAndCloseGroup">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><path d="M9 11h6"/><path d="M12 8v6"/></svg>
      Save and close group
    </button>
    <button class="menu-item" data-action="mergeGroupRaindrop">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
      Merge to Raindrop
    </button>
    ${!isFirefox ? `<button class="menu-item" data-action="saveGroupLocal">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 21l-7-5-7 5V5a2 2 0 012-2h10a2 2 0 012 2z"/></svg>
      Save to Local Bookmarks
    </button>` : ''}
    <button class="menu-item" data-action="selectGroupTabs">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg>
      Select all tabs
    </button>
    <hr class="menu-divider"/>
    <button class="menu-item danger" data-action="deleteGroup">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
      Delete group
    </button>
  `;

  // Position
  const rect = event.target.getBoundingClientRect();
  menu.style.top = `${rect.bottom + 4}px`;
  menu.style.right = `${document.body.clientWidth - rect.right}px`;

  document.body.appendChild(menu);

  // Click handlers
  menu.addEventListener('click', async (e) => {
    const action = e.target.closest('.menu-item')?.dataset.action;
    menu.remove();
    if (!action) return;

    switch (action) {
      case 'renameGroup':
        openGroupEditModal(group);
        break;
      case 'saveGroupBookmark': {
        const tabs = group.tabIds.map(id => state.tabs.find(t => t.id === id)).filter(Boolean);
        if (tabs.length === 0) { showToast('No tabs in this group'); return; }
        state.pendingBookmarkTabs = tabs;
        openFolderPicker(group.name, false, 'raindrop');
        break;
      }
      case 'saveGroupLocal': {
        const tabs = group.tabIds.map(id => state.tabs.find(t => t.id === id)).filter(Boolean);
        if (tabs.length === 0) { showToast('No tabs in this group'); return; }
        state.pendingBookmarkTabs = tabs;
        openFolderPicker(group.name, false, 'local');
        break;
      }
      case 'saveAndCloseGroup':
        showConfirm(`Save and close group "${group.name}"?`, async () => {
          const result = await msg('saveGroupForLater', { groupId: group.id });
          if (!result.success) {
            showToast(result.error || 'Failed to save group', true);
            return;
          }
          await loadData();
          renderTabs();
          renderSavedGroups();
          showToast(`Saved "${group.name}" and closed ${result.closedCount} tabs`);
        });
        break;
      case 'mergeGroupRaindrop':
        showConfirm(`Merge group "${group.name}" to the matching Raindrop folder?`, async () => {
          await mergeGroupsToRaindrop([group.id], 'group');
        });
        break;
      case 'selectGroupTabs':
        enterSelectionMode();
        for (const tabId of group.tabIds) state.selectedTabIds.add(tabId);
        updateSelectionUI();
        renderTabs();
        break;
      case 'deleteGroup':
        showConfirm(`Delete group "${group.name}"? Tabs will become ungrouped.`, async () => {
          await msg('deleteGroup', { groupId: group.id });
          await loadData();
          renderTabs();
          showToast('Group deleted');
        });
        break;
    }
  });

  // Close on backdrop click
  const closeHandler = (e) => {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('click', closeHandler);
    }
  };
  setTimeout(() => document.addEventListener('click', closeHandler), 10);
}

/* ═══════════════════════════════════════════════════
   Group Picker Modal
   ═══════════════════════════════════════════════════ */
function openGroupPicker() {
  const modal = document.getElementById('groupPickerModal');
  const list = document.getElementById('groupPickerList');
  modal.classList.remove('hidden');

  list.innerHTML = '';
  for (const group of state.groups) {
    const color = GROUP_COLORS.find(c => c.id === group.color)?.hex || '#64748B';
    const item = document.createElement('div');
    item.className = 'group-picker-item';
    item.innerHTML = `
      <div class="group-color-dot" style="background:${color}"></div>
      <span class="name">${escapeHtml(group.name)}</span>
      <span class="count">${group.tabIds.length} tabs</span>
    `;
    item.addEventListener('click', async () => {
      await msg('assignTabsToGroup', { tabIds: [...state.selectedTabIds], groupId: group.id });
      closeModal(modal);
      exitSelectionMode();
      await loadData();
      renderTabs();
      showToast(`Added to ${group.name}`);
    });
    list.appendChild(item);
  }
}

/* ═══════════════════════════════════════════════════
   Group Edit Modal (New / Rename)
   ═══════════════════════════════════════════════════ */
function openGroupEditModal(existingGroup = null) {
  const modal = document.getElementById('groupEditModal');
  const title = document.getElementById('groupEditTitle');
  const input = document.getElementById('groupNameInput');
  const saveBtn = document.getElementById('btnGroupSave');
  const colorPicker = document.getElementById('colorPicker');

  state.editingGroupId = existingGroup?.id || null;
  title.textContent = existingGroup ? 'Rename Group' : 'New Group';
  saveBtn.textContent = existingGroup ? 'Save' : 'Create';
  input.value = existingGroup?.name || '';
  state.selectedColor = existingGroup?.color || GROUP_COLORS[0].id;

  // Render color swatches
  colorPicker.innerHTML = '';
  for (const c of GROUP_COLORS) {
    const swatch = document.createElement('div');
    swatch.className = `color-swatch${c.id === state.selectedColor ? ' selected' : ''}`;
    swatch.style.background = c.hex;
    swatch.title = c.label;
    swatch.addEventListener('click', () => {
      state.selectedColor = c.id;
      colorPicker.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('selected'));
      swatch.classList.add('selected');
    });
    colorPicker.appendChild(swatch);
  }

  modal.classList.remove('hidden');
  setTimeout(() => input.focus(), 100);
}

async function saveGroup() {
  const input = document.getElementById('groupNameInput');
  const name = input.value.trim();
  if (!name) { input.focus(); return; }

  if (state.editingGroupId) {
    // Rename
    await msg('updateGroup', { groupId: state.editingGroupId, updates: { name, color: state.selectedColor } });
    showToast('Group updated');
  } else {
    // Create new
    const tabIds = [...state.selectedTabIds];
    await msg('createGroup', { name, color: state.selectedColor, tabIds });
    showToast(`Group "${name}" created`);
    exitSelectionMode();
  }

  closeModal(document.getElementById('groupEditModal'));
  await loadData();
  renderTabs();
}

/* ═══════════════════════════════════════════════════
   Settings Modal (Raindrop API & AI)
   ═══════════════════════════════════════════════════ */
function openSettingsModal() {
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  } else {
    window.open(chrome.runtime.getURL('options/options.html'));
  }
}

/* ═══════════════════════════════════════════════════
   Folder Picker Modal (Raindrop & Local Collections)
   ═══════════════════════════════════════════════════ */
async function openFolderPicker(defaultName = '', forceRefresh = false, target = 'raindrop') {
  state.bookmarkTarget = target;

  if (target === 'raindrop' && !state.settings.raindropApiKey) {
    showToast('Raindrop API Key required');
    openSettingsModal();
    return;
  }

  const modal = document.getElementById('folderPickerModal');
  const tree = document.getElementById('folderTree');
  const newFolderInput = document.getElementById('newFolderName');
  const errorEl = document.getElementById('folderPickerError');

  newFolderInput.value = defaultName;
  state.selectedFolderId = null;
  errorEl.classList.add('hidden');
  modal.classList.remove('hidden');

  // Load collections tree
  tree.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-tertiary)">Loading collections...</div>';
  
  try {
    let collectionsTree;
    if (target === 'raindrop') {
      collectionsTree = await msg('getBookmarkTree', { forceRefresh });
      if (collectionsTree.error === 'NO_API_KEY') throw new Error('NO_API_KEY');
    } else {
      collectionsTree = await msg('getLocalBookmarkTree');
    }
    
    tree.innerHTML = '';
    renderFolderTree(tree, collectionsTree, 0);

    if (!collectionsTree || collectionsTree.length === 0) {
      tree.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-tertiary)">No collections found. Create one below.</div>';
    }
  } catch (err) {
    tree.innerHTML = '';
    errorEl.textContent = 'Failed to load collections.';
    errorEl.classList.remove('hidden');
  }
}

function renderFolderTree(container, nodes, depth) {
  if (!nodes || nodes.length === 0) return;
  for (const node of nodes) {
    if (state.bookmarkTarget === 'local' && node.url) continue; // Skip pure links in Chrome bookmarks (we only want folders)

    const item = document.createElement('div');
    item.className = `bookmark-folder-item${state.selectedFolderId === node.id ? ' selected' : ''}`;
    item.style.paddingLeft = `${12 + depth * 16}px`;
    item.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
      <span class="folder-name">${escapeHtml(node.title || 'Unknown/Unsorted')}</span>
    `;
    item.addEventListener('click', () => {
      state.selectedFolderId = node.id;
      container.querySelectorAll('.bookmark-folder-item').forEach(el => el.classList.remove('selected'));
      item.classList.add('selected');
    });
    container.appendChild(item);
    
    if (node.children?.length > 0) {
      renderFolderTree(container, node.children, depth + 1);
    }
  }
}

async function saveToSelectedFolder() {
  const errorEl = document.getElementById('folderPickerError');
  errorEl.classList.add('hidden');

  const closeTabs = document.getElementById('chkCloseSaved').checked;
  let tabs = state.pendingBookmarkTabs;

  if (tabs.length === 0) {
    tabs = [...state.selectedTabIds].map(id => state.tabs.find(t => t.id === id)).filter(Boolean);
  }

  if (tabs.length === 0) {
    showToast('No tabs to save');
    return;
  }

  const newFolderName = document.getElementById('newFolderName').value.trim();
  let targetFolderId = state.selectedFolderId;

  try {
    if (newFolderName) {
      // Create new collection
      if (state.bookmarkTarget === 'raindrop') {
        const newFolder = await msg('createBookmarkFolder', { name: newFolderName, parentId: state.selectedFolderId });
        targetFolderId = newFolder._id;
      } else {
        const newFolder = await msg('createLocalBookmarkFolder', { name: newFolderName, parentId: state.selectedFolderId });
        targetFolderId = newFolder.id;
      }
    } else if (!targetFolderId) {
      // Unsorted collection ID in Raindrop is usually 0 or -1, but let's just require a selection for now
      throw new Error('Please select a collection or enter a new name');
    }

    const btn = document.getElementById('btnSaveToFolder');
    btn.textContent = 'Saving...';
    btn.disabled = true;

    if (state.bookmarkTarget === 'raindrop') {
      await msg('saveToBookmarks', {
        tabs: tabs.map(t => ({ id: t.id, title: t.title, url: t.url })),
        folderId: targetFolderId,
        options: { closeTabs },
      });
    } else {
      await msg('saveToLocalBookmarks', {
        tabs: tabs.map(t => ({ id: t.id, title: t.title, url: t.url })),
        folderId: targetFolderId,
        options: { closeTabs },
      });
    }

    closeModal(document.getElementById('folderPickerModal'));
    state.pendingBookmarkTabs = [];
    exitSelectionMode();

    if (closeTabs) {
      await loadData();
      renderTabs();
    }

    showToast(`${tabs.length} tab${tabs.length > 1 ? 's' : ''} saved to ${state.bookmarkTarget === 'local' ? 'Local Bookmarks' : 'Raindrop'}`);
  } catch (err) {
    errorEl.textContent = err.message || 'Failed to save bookmarks';
    errorEl.classList.remove('hidden');
  } finally {
    const btn = document.getElementById('btnSaveToFolder');
    btn.textContent = 'Save here';
    btn.disabled = false;
  }
}

async function createSubfolder() {
  const input = document.getElementById('newFolderName');
  const errorEl = document.getElementById('folderPickerError');
  errorEl.classList.add('hidden');

  const name = input.value.trim();
  if (!name) {
    errorEl.textContent = 'Enter a collection name';
    errorEl.classList.remove('hidden');
    return;
  }

  try {
    const btn = document.getElementById('btnCreateFolder');
    btn.textContent = '...';
    btn.disabled = true;

    let newFolder;
    if (state.bookmarkTarget === 'raindrop') {
      newFolder = await msg('createBookmarkFolder', { name, parentId: state.selectedFolderId });
      state.selectedFolderId = newFolder._id;
    } else {
      newFolder = await msg('createLocalBookmarkFolder', { name, parentId: state.selectedFolderId });
      state.selectedFolderId = newFolder.id;
    }
    input.value = '';

    // Re-render tree
    const tree = document.getElementById('folderTree');
    const collectionsTree = await msg(state.bookmarkTarget === 'local' ? 'getLocalBookmarkTree' : 'getBookmarkTree');
    tree.innerHTML = '';
    renderFolderTree(tree, collectionsTree, 0);
    showToast(`Collection "${name}" created`);
  } catch (err) {
    errorEl.textContent = err.message || 'Failed to create collection';
    errorEl.classList.remove('hidden');
  } finally {
    const btn = document.getElementById('btnCreateFolder');
    btn.textContent = 'Create';
    btn.disabled = false;
  }
}

/* ═══════════════════════════════════════════════════
   Bookmark Browser Panel
   ═══════════════════════════════════════════════════ */
async function renderBookmarkTree(forceRefresh = false, folderId = null, folderName = null) {
  const container = document.getElementById('bookmarkTree');
  const errorState = document.getElementById('bookmarkErrorState');
  const source = state.bookmarkPanelSource || 'raindrop';
  
  errorState.classList.add('hidden');
  container.innerHTML = `<div style="padding:16px;text-align:center;color:var(--text-tertiary)">Loading ${source === 'local' ? 'Local Bookmarks' : 'Raindrop collections'}...</div>`;

  try {
    let nodes = [];
    if (source === 'raindrop') {
      if (folderId) {
        // Fetch full tree to extract sub-collections
        const tree = await msg('getBookmarkTree', { forceRefresh: false });
        const findNode = (items, id) => {
          for (const item of items) {
            if (String(item.id) === String(id)) return item;
            if (item.children) {
              const res = findNode(item.children, id);
              if (res) return res;
            }
          }
          return null;
        };
        const targetNode = findNode(tree, folderId);
        const subFolders = targetNode ? (targetNode.children || []) : [];

        // Fetch raindrops (bookmarks) for this collection
        let raindrops = [];
        try {
          raindrops = await msg('getRaindrops', { collectionId: folderId });
        } catch (e) {}
        const bookmarks = raindrops.map(r => ({ id: r._id, title: r.title, url: r.link, isLink: true }));
        
        nodes = [...subFolders, ...bookmarks];
      } else {
        // Fetch root collections
        const tree = await msg('getBookmarkTree', { forceRefresh });
        if (tree && tree.error === 'NO_API_KEY') {
          container.innerHTML = '';
          errorState.classList.remove('hidden');
          return;
        }
        nodes = tree; // root collections
      }
    } else {
      // Local Bookmarks
      if (folderId) {
        // Find the specific folder nodes from tree
        const tree = await msg('getLocalBookmarkTree');
        const findNode = (items, id) => {
          for (const item of items) {
            if (String(item.id) === String(id)) return item;
            if (item.children) {
              const res = findNode(item.children, id);
              if (res) return res;
            }
          }
          return null;
        };
        const targetNode = findNode(tree, folderId);
        // Local tree already mixes folders (with children) and bookmarks (with url) in `children`
        nodes = targetNode ? (targetNode.children || []) : [];
      } else {
        nodes = await msg('getLocalBookmarkTree');
      }
    }

    container.innerHTML = '';

    // Render Back button if we are inside a folder
    if (folderId) {
      const backRow = document.createElement('div');
      backRow.className = 'bookmark-node back-btn';
      backRow.style.paddingLeft = '8px';
      backRow.style.fontWeight = '500';
      backRow.style.color = 'var(--text-primary)';
      backRow.style.cursor = 'pointer';
      backRow.style.paddingTop = '8px';
      backRow.style.paddingBottom = '8px';
      backRow.style.borderBottom = '1px solid var(--border-color)';
      backRow.style.marginBottom = '8px';
      backRow.innerHTML = `
        <div style="display:flex; align-items:center;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="margin-right:8px;"><path d="M15 18l-6-6 6-6"/></svg>
          <span style="flex:1;">Back to root</span>
        </div>
      `;
      backRow.addEventListener('click', () => {
        renderBookmarkTree(false, null, null);
      });
      container.appendChild(backRow);
    }
    
    renderBookmarkNodes(container, nodes, source);
    
    if (!nodes || nodes.length === 0) {
      container.innerHTML += `<div class="empty-state"><p>No items found inside.</p></div>`;
    }
  } catch (e) {
    container.innerHTML = `<div class="empty-state"><p>Could not load ${source === 'local' ? 'Local Bookmarks' : 'from Raindrop.io'}</p></div>`;
  }
}

function renderBookmarkNodes(container, nodes, source) {
  if (!nodes) return;
  for (const node of nodes) {
    const el = document.createElement('div');
    el.className = 'bookmark-node';
    el.style.paddingLeft = '8px'; // Flat hierarchy padding

    // Is it a direct bookmark link? (Chrome native or Raindrop link)
    if (node.url || node.isLink) {
      el.innerHTML = `
        <div class="bookmark-link">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="margin-right:8px; opacity: 0.7; flex-shrink:0;"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
          <span class="bm-title" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(node.title || node.url)}">${escapeHtml(node.title || node.url)}</span>
        </div>
      `;
      el.querySelector('.bookmark-link').addEventListener('click', () => {
        chrome.tabs.create({ url: node.url, active: false });
      });
      container.appendChild(el);
      continue;
    }

    // Folder
    const childCount = source === 'raindrop' ? (node.count || 0) : (node.children ? node.children.length : 0);
    el.innerHTML = `
      <div class="bookmark-folder-row" style="display:flex; align-items:center; cursor:pointer; padding:6px 0; border-bottom: 1px solid var(--border-color);">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="margin-right:8px; color: var(--primary)"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
        <span class="bm-title" style="flex:1;">${escapeHtml(node.title || 'Unsorted')}</span>
        <svg class="folder-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" stroke-width="2" stroke-linecap="round" style="margin-right:4px;"><path d="M9 18l6-6-6-6"/></svg>
      </div>
    `;

    // Drill down on click
    el.querySelector('.bookmark-folder-row').addEventListener('click', async (e) => {
      renderBookmarkTree(false, node.id, node.title || 'Unsorted');
    });

    container.appendChild(el);
  }
}

/* ═══════════════════════════════════════════════════
   Snapshots Panel
   ═══════════════════════════════════════════════════ */
async function renderSnapshots() {
  const container = document.getElementById('snapshotList');
  const emptyState = document.getElementById('snapshotEmpty');

  const snapshots = await msg('getSnapshots');
  container.innerHTML = '';

  if (!snapshots || snapshots.length === 0) {
    emptyState.classList.remove('hidden');
    container.classList.add('hidden');
    return;
  }

  emptyState.classList.add('hidden');
  container.classList.remove('hidden');

  // Add "Take snapshot" button at top
  const takeBtn = document.createElement('button');
  takeBtn.className = 'primary-btn';
  takeBtn.style.cssText = 'width:100%;margin-bottom:12px;';
  takeBtn.textContent = 'Take new snapshot';
  takeBtn.addEventListener('click', takeSnapshotAction);
  container.appendChild(takeBtn);

  for (const snap of snapshots) {
    const item = document.createElement('div');
    item.className = 'snapshot-item';
    const date = new Date(snap.timestamp);
    const tabCount = snap.tabs?.length || 0;
    const groupCount = snap.groups?.length || 0;

    item.innerHTML = `
      <div class="snapshot-icon">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
      </div>
      <div class="snapshot-info">
        <div class="snapshot-name">${escapeHtml(snap.name)}</div>
        <div class="snapshot-meta">${tabCount} tabs · ${groupCount} groups · ${formatDate(date)}</div>
      </div>
      <div class="snapshot-actions">
        <button class="restore" title="Restore">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 102.13-9.36L1 10"/></svg>
        </button>
        <button class="delete" title="Delete">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
        </button>
      </div>
    `;

    // Restore
    item.querySelector('.restore').addEventListener('click', async (e) => {
      e.stopPropagation();
      showConfirm(`Restore "${snap.name}"? This will open ${tabCount} tabs.`, async () => {
        const result = await msg('restoreSnapshot', { snapshotId: snap.id });
        if (result.success) {
          await loadData();
          switchPanel('tabsPanel');
          renderTabs();
          showToast(`Restored ${result.tabCount} tabs`);
        } else {
          showToast('Failed to restore snapshot');
        }
      });
    });

    // Delete
    item.querySelector('.delete').addEventListener('click', async (e) => {
      e.stopPropagation();
      showConfirm(`Delete "${snap.name}"?`, async () => {
        await msg('deleteSnapshot', { snapshotId: snap.id });
        renderSnapshots();
        showToast('Snapshot deleted');
      });
    });

    container.appendChild(item);
  }
}

async function renderSavedGroups() {
  const container = document.getElementById('savedGroupList');
  const emptyState = document.getElementById('savedGroupEmpty');

  const savedGroups = await msg('getSavedGroups');
  state.savedGroups = savedGroups || [];
  container.innerHTML = '';

  if (!savedGroups || savedGroups.length === 0) {
    emptyState.classList.remove('hidden');
    container.classList.add('hidden');
    return;
  }

  emptyState.classList.add('hidden');
  container.classList.remove('hidden');

  for (const savedGroup of savedGroups) {
    const item = document.createElement('div');
    item.className = 'saved-group-item';
    const date = new Date(savedGroup.savedAt || savedGroup.createdAt || Date.now());
    const tabCount = savedGroup.tabs?.length || 0;
    const isExpanded = state.expandedSavedGroups.has(savedGroup.id);
    const savedTabs = savedGroup.tabs || [];

    item.innerHTML = `
      <div class="saved-group-row ${isExpanded ? 'expanded' : ''}">
        <div class="snapshot-icon">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
        </div>
        <div class="saved-group-info">
          <div class="saved-group-name">${escapeHtml(savedGroup.name)}</div>
          <div class="saved-group-meta">${tabCount} tabs · Saved ${formatDate(date)}</div>
        </div>
        <div class="saved-group-actions">
          <button class="restore" title="Restore group">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 102.13-9.36L1 10"/></svg>
          </button>
          <button class="delete" title="Delete saved group">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
          </button>
          <svg class="saved-group-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
        </div>
      </div>
      <div class="saved-group-tabs ${isExpanded ? 'expanded' : ''}"></div>
    `;

    const row = item.querySelector('.saved-group-row');
    const tabsContainer = item.querySelector('.saved-group-tabs');

    row.addEventListener('click', () => {
      if (state.expandedSavedGroups.has(savedGroup.id)) {
        state.expandedSavedGroups.delete(savedGroup.id);
      } else {
        state.expandedSavedGroups.add(savedGroup.id);
      }
      renderSavedGroups();
    });

    if (isExpanded) {
      for (const tab of savedTabs) {
        const tabEl = document.createElement('button');
        tabEl.className = 'saved-group-tab-link';
        tabEl.type = 'button';
        tabEl.innerHTML = `
          <div class="saved-group-tab-title">${escapeHtml(tab.title || tab.url || 'Untitled')}</div>
          <div class="saved-group-tab-url">${escapeHtml(getHostname(tab.url) || tab.url || '')}</div>
        `;
        tabEl.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!tab.url) return;
          await chrome.tabs.create({ url: tab.url, active: false });
        });
        tabsContainer.appendChild(tabEl);
      }
    }

    item.querySelector('.restore').addEventListener('click', async (e) => {
      e.stopPropagation();
      showConfirm(`Restore saved group "${savedGroup.name}"? This will open ${tabCount} tabs.`, async () => {
        const result = await msg('restoreSavedGroup', { savedGroupId: savedGroup.id });
        if (result.success) {
          await loadData();
          switchPanel('tabsPanel');
          renderTabs();
          renderSavedGroups();
          if (result.mergedIntoExisting && result.tabCount === 0) {
            showToast(`Merged into existing "${savedGroup.name}" group`);
          } else if (result.mergedIntoExisting) {
            showToast(`Merged ${result.tabCount} tabs into "${savedGroup.name}"`);
          } else {
            showToast(`Restored ${result.tabCount} tabs`);
          }
        } else {
          showToast(result.error || 'Failed to restore group');
        }
      });
    });

    item.querySelector('.delete').addEventListener('click', async (e) => {
      e.stopPropagation();
      showConfirm(`Delete saved group "${savedGroup.name}"?`, async () => {
        await msg('deleteSavedGroup', { savedGroupId: savedGroup.id });
        state.expandedSavedGroups.delete(savedGroup.id);
        renderSavedGroups();
        showToast('Saved group deleted');
      });
    });

    container.appendChild(item);
  }
}

async function takeSnapshotAction() {
  await msg('takeSnapshot', { name: `Snapshot ${new Date().toLocaleString()}` });
  renderSnapshots();
  showToast('Snapshot saved');
}

/* ═══════════════════════════════════════════════════
   Navigation
   ═══════════════════════════════════════════════════ */
function switchPanel(panelId) {
  state.activePanel = panelId;

  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.getElementById(panelId).classList.add('active');

  document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
  document.querySelector(`.nav-tab[data-panel="${panelId}"]`).classList.add('active');

  // Move indicator
  const tabs = [...document.querySelectorAll('.nav-tab')];
  const idx = tabs.findIndex(t => t.dataset.panel === panelId);
  document.getElementById('navIndicator').style.transform = `translateX(${idx * 100}%)`;

  // Refresh panel data if needed
  if (panelId === 'bookmarksPanel') renderBookmarkTree();
  if (panelId === 'snapshotsPanel') renderSnapshots();
  if (panelId === 'savedGroupsPanel') renderSavedGroups();
}

/* ═══════════════════════════════════════════════════
   Search
   ═══════════════════════════════════════════════════ */
function getFilteredTabs() {
  if (!state.searchQuery) return state.tabs;
  const q = state.searchQuery.toLowerCase();
  return state.tabs.filter(t =>
    (t.title || '').toLowerCase().includes(q) ||
    (t.url || '').toLowerCase().includes(q)
  );
}

/* ═══════════════════════════════════════════════════
   Confirm Dialog
   ═══════════════════════════════════════════════════ */
let confirmCallback = null;

function showConfirm(message, onConfirm) {
  const modal = document.getElementById('confirmModal');
  document.getElementById('confirmMessage').textContent = message;
  confirmCallback = onConfirm;
  modal.classList.remove('hidden');
}

/* ═══════════════════════════════════════════════════
   Toast
   ═══════════════════════════════════════════════════ */
let toastTimer;
function showToast(message, isError = false) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.toggle('error', Boolean(isError));
  toast.classList.remove('hidden');
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('visible');
    setTimeout(() => toast.classList.add('hidden'), 200);
  }, 2500);
}

/* ═══════════════════════════════════════════════════
   Utilities
   ═══════════════════════════════════════════════════ */
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function getHostname(url) {
  try {
    return new URL(url).hostname.replace('www.', '');
  } catch {
    return url || '';
  }
}

function getFaviconHtml(tab) {
  if (tab.favIconUrl && !tab.favIconUrl.startsWith('chrome://')) {
    return `<img class="tab-favicon" src="${escapeHtml(tab.favIconUrl)}" alt="" loading="lazy" data-fallback-hostname="${escapeHtml(getHostname(tab.url))}" />`;
  }
  return getFaviconFallback(getHostname(tab.url));
}

function getFaviconFallback(hostname) {
  const letter = (hostname?.[0] || '?').toUpperCase();
  return `<div class="tab-favicon fallback">${letter}</div>`;
}

function formatDate(date) {
  const now = new Date();
  const diff = now - date;
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  if (diff < 604800000) return `${Math.floor(diff / 86400000)}d ago`;
  return date.toLocaleDateString();
}

function closeModal(modal) {
  modal.classList.add('hidden');
}

function closeAllOverlays() {
  document.querySelectorAll('.modal-overlay, .menu-overlay').forEach(el => el.classList.add('hidden'));
  document.querySelectorAll('.group-context-menu').forEach(el => el.remove());
}

/* ═══════════════════════════════════════════════════
   Event Binding
   ═══════════════════════════════════════════════════ */
function bindEvents() {
  // Navigation tabs
  document.querySelectorAll('.nav-tab').forEach(tab => {
    tab.addEventListener('click', () => switchPanel(tab.dataset.panel));
  });

  // Top bar actions
  document.getElementById('btnAutoGroup').addEventListener('click', openAutoGroupModal);

  // Search
  document.getElementById('btnSearch').addEventListener('click', () => {
    const bar = document.getElementById('searchBar');
    bar.classList.toggle('hidden');
    if (!bar.classList.contains('hidden')) {
      document.getElementById('searchInput').focus();
    }
  });
  document.getElementById('btnSearchClose').addEventListener('click', () => {
    document.getElementById('searchBar').classList.add('hidden');
    state.searchQuery = '';
    document.getElementById('searchInput').value = '';
    renderTabs();
  });
  document.getElementById('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderTabs();
  });

  // Selection bar
  document.getElementById('btnCancelSelect').addEventListener('click', exitSelectionMode);
  document.getElementById('btnSelectAllDomain').addEventListener('click', selectAllInDomain);
  document.getElementById('btnSelectAll').addEventListener('click', selectAll);

  // Bottom toolbar
  document.getElementById('btnAddToGroup').addEventListener('click', openGroupPicker);
  document.getElementById('btnSaveLocal').addEventListener('click', () => {
    const tabs = [...state.selectedTabIds].map(id => state.tabs.find(t => t.id === id)).filter(Boolean);
    if (tabs.length === 0) return;
    state.pendingBookmarkTabs = tabs;
    openFolderPicker('Selected Tabs', false, 'local');
  });
  document.getElementById('btnSaveBookmark').addEventListener('click', () => {
    const tabs = [...state.selectedTabIds].map(id => state.tabs.find(t => t.id === id)).filter(Boolean);
    if (tabs.length === 0) return;
    state.pendingBookmarkTabs = tabs;
    openFolderPicker('Selected Tabs', false, 'raindrop');
  });
  document.getElementById('btnCloseTabs').addEventListener('click', () => {
    const count = state.selectedTabIds.size;
    showConfirm(`Close ${count} tab${count > 1 ? 's' : ''}?`, async () => {
      await msg('closeTabs', { tabIds: [...state.selectedTabIds] });
      exitSelectionMode();
      await loadData();
      renderTabs();
      showToast(`${count} tab${count > 1 ? 's' : ''} closed`);
    });
  });

  // Overflow menu
  document.getElementById('btnOverflow').addEventListener('click', () => {
    document.getElementById('overflowMenu').classList.remove('hidden');
  });
  document.querySelector('#overflowMenu .menu-backdrop').addEventListener('click', () => {
    document.getElementById('overflowMenu').classList.add('hidden');
  });

  // Overflow menu items
  document.getElementById('menuQuickSave').addEventListener('click', async () => {
    closeAllOverlays();
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab) {
      state.pendingBookmarkTabs = [activeTab];
      openFolderPicker(activeTab.title, false, 'raindrop');
    }
  });
  document.getElementById('menuQuickSaveLocal').addEventListener('click', async () => {
    closeAllOverlays();
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab) {
      state.pendingBookmarkTabs = [activeTab];
      openFolderPicker(activeTab.title, false, 'local');
    }
  });
  document.getElementById('menuAddCurrentToGroup').addEventListener('click', async () => {
    closeAllOverlays();
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab) {
      state.selectedTabIds.clear();
      state.selectedTabIds.add(activeTab.id);
      openGroupPicker();
    }
  });
  document.getElementById('menuSnapshot').addEventListener('click', async () => {
    closeAllOverlays();
    await takeSnapshotAction();
  });
  document.getElementById('menuMergeRaindrop').addEventListener('click', triggerMergeRaindrop);
  document.getElementById('menuUngroupAll').addEventListener('click', () => {
    closeAllOverlays();
    showConfirm('Ungroup all tabs? This removes every current group but leaves tabs open.', async () => {
      await msg('ungroupAllTabs');
      await loadData();
      renderTabs();
      showToast('All tabs are now ungrouped');
    });
  });
  document.getElementById('menuSettings').addEventListener('click', () => {
    closeAllOverlays();
    openSettingsModal();
  });

  // Settings / Options
  document.getElementById('btnBookmarkOpenSettings').addEventListener('click', openSettingsModal);

  // Sync button
  document.getElementById('btnRefreshCollections').addEventListener('click', () => {
    renderBookmarkTree(true);
  });

  // Source select
  document.getElementById('bookmarkSourceSelect').addEventListener('change', (e) => {
    state.bookmarkPanelSource = e.target.value;
    renderBookmarkTree();
  });

  // Group picker modal
  document.getElementById('btnNewGroup').addEventListener('click', () => {
    closeModal(document.getElementById('groupPickerModal'));
    openGroupEditModal();
  });
  document.querySelector('#groupPickerModal .modal-close').addEventListener('click', () => {
    closeModal(document.getElementById('groupPickerModal'));
  });
  document.querySelector('#groupPickerModal .modal-backdrop').addEventListener('click', () => {
    closeModal(document.getElementById('groupPickerModal'));
  });

  // Auto group modal
  document.getElementById('btnAutoGroupSubmit').addEventListener('click', triggerAutoGroup);
  document.getElementById('btnAutoGroupCancel').addEventListener('click', () => {
    closeModal(document.getElementById('autoGroupModal'));
  });
  document.querySelector('#autoGroupModal .modal-close').addEventListener('click', () => {
    closeModal(document.getElementById('autoGroupModal'));
  });
  document.querySelector('#autoGroupModal .modal-backdrop').addEventListener('click', () => {
    closeModal(document.getElementById('autoGroupModal'));
  });
  document.getElementById('autoGroupInstructionsInput').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      triggerAutoGroup();
    }
  });

  // Group edit modal
  document.getElementById('btnGroupSave').addEventListener('click', saveGroup);
  document.getElementById('btnGroupCancel').addEventListener('click', () => {
    closeModal(document.getElementById('groupEditModal'));
  });
  document.querySelector('#groupEditModal .modal-close').addEventListener('click', () => {
    closeModal(document.getElementById('groupEditModal'));
  });
  document.querySelector('#groupEditModal .modal-backdrop').addEventListener('click', () => {
    closeModal(document.getElementById('groupEditModal'));
  });
  document.getElementById('groupNameInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveGroup();
  });

  // Folder picker modal
  document.getElementById('btnSaveToFolder').addEventListener('click', saveToSelectedFolder);
  document.getElementById('btnCreateFolder').addEventListener('click', createSubfolder);
  document.querySelector('#folderPickerModal .modal-close').addEventListener('click', () => {
    closeModal(document.getElementById('folderPickerModal'));
    state.pendingBookmarkTabs = [];
  });
  document.querySelector('#folderPickerModal .modal-backdrop').addEventListener('click', () => {
    closeModal(document.getElementById('folderPickerModal'));
    state.pendingBookmarkTabs = [];
  });

  // Confirm modal
  document.getElementById('btnConfirmOk').addEventListener('click', () => {
    closeModal(document.getElementById('confirmModal'));
    if (confirmCallback) confirmCallback();
    confirmCallback = null;
  });
  document.getElementById('btnConfirmCancel').addEventListener('click', () => {
    closeModal(document.getElementById('confirmModal'));
    confirmCallback = null;
  });
  document.querySelector('#confirmModal .modal-backdrop').addEventListener('click', () => {
    closeModal(document.getElementById('confirmModal'));
    confirmCallback = null;
  });

  // Snapshot empty state button
  document.getElementById('btnSnapshotEmptyCreate').addEventListener('click', async () => {
    await takeSnapshotAction();
  });
}
