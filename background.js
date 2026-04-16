/**
 * Virtual Tab Groups — Background Service Worker
 * Tab tracking, bookmark operations, snapshot creation, message handling.
 */

import {
  ensureSchema,
  getGroups,
  createGroup,
  updateGroup,
  deleteGroup,
  reorderGroups,
  assignTabsToGroup,
  removeTabFromGroups,
  getUngroupedTabIds,
  getSettings,
  updateSettings,
  getSnapshots,
  createSnapshot,
  deleteSnapshot,
} from './shared/storage.js';

import * as Raindrop from './shared/raindrop.js';
import { generateGroupings, testAiConnection } from './shared/ai.js';

/* ─── Initialization ─── */

chrome.runtime.onInstalled.addListener(async () => {
  await ensureSchema();
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureSchema();
  await cleanupStaleTabIds();
});

/* ─── Tab event listeners ─── */

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await removeTabFromGroups(tabId);
});

// When a tab is replaced (e.g. prerender), update references
chrome.tabs.onReplaced.addListener(async (addedTabId, removedTabId) => {
  const groups = await getGroups();
  let changed = false;
  for (const g of groups) {
    const idx = g.tabIds.indexOf(removedTabId);
    if (idx !== -1) {
      g.tabIds[idx] = addedTabId;
      changed = true;
    }
  }
  if (changed) {
    await chrome.storage.local.set({ vtg_groups: groups });
  }
});

/* ─── Cleanup ─── */

async function cleanupStaleTabIds() {
  try {
    const tabs = await chrome.tabs.query({});
    const liveIds = new Set(tabs.map(t => t.id));
    const groups = await getGroups();
    let changed = false;
    for (const g of groups) {
      const before = g.tabIds.length;
      g.tabIds = g.tabIds.filter(id => liveIds.has(id));
      if (g.tabIds.length !== before) changed = true;
    }
    if (changed) {
      await chrome.storage.local.set({ vtg_groups: groups });
    }
  } catch (e) {
    console.warn('[VTG] cleanupStaleTabIds error:', e);
  }
}

/* ─── Bookmark operations (Raindrop) ─── */

let cachedCollectionTree = null;
let lastTreeFetchTime = 0;
const TREE_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

async function getFullCollectionTree(forceRefresh = false) {
  if (!forceRefresh && cachedCollectionTree && (Date.now() - lastTreeFetchTime < TREE_CACHE_TTL)) {
    return cachedCollectionTree;
  }

  // Fetch root and child collections, then combine into a tree
  try {
    const [roots, children] = await Promise.all([
      Raindrop.getRootCollections(),
      Raindrop.getChildCollections()
    ]);

    const buildTree = (parentId = null) => {
      const parentNodes = parentId === null
        ? roots.map(r => ({ ...r, id: r._id, title: r.title }))
        : children.filter(c => c.parent?.$id === parentId).map(c => ({ ...c, id: c._id, title: c.title }));
      
      return parentNodes.map(node => ({
        ...node,
        children: buildTree(node.id)
      }));
    };

    const tree = buildTree();
    cachedCollectionTree = tree;
    lastTreeFetchTime = Date.now();
    return tree;
  } catch (err) {
    if (err.message === 'NO_API_KEY') {
      return { error: 'NO_API_KEY' };
    }
    throw err;
  }
}

async function saveTabsToRaindrop(tabs, collectionId, options = {}) {
  const { closeTabs = false } = options;

  await Raindrop.saveBookmarks(tabs, collectionId);

  // Optionally close tabs
  if (closeTabs) {
    const tabIds = tabs.map(t => t.id).filter(Boolean);
    if (tabIds.length > 0) {
      await chrome.tabs.remove(tabIds);
    }
  }
}

/* ─── Bookmark operations (Local) ─── */

async function saveTabsToLocalBookmarkFolder(tabs, folderId, options = {}) {
  const { replace = false, closeTabs = false } = options;

  // If replacing, remove existing children first
  if (replace) {
    const children = await chrome.bookmarks.getChildren(folderId);
    for (const child of children) {
      await chrome.bookmarks.removeTree(child.id);
    }
  }

  // Create bookmarks
  for (const tab of tabs) {
    await chrome.bookmarks.create({
      parentId: folderId,
      title: tab.title || tab.url,
      url: tab.url,
    });
  }

  // Optionally close tabs
  if (closeTabs) {
    const tabIds = tabs.map(t => t.id).filter(Boolean);
    if (tabIds.length > 0) {
      await chrome.tabs.remove(tabIds);
    }
  }
}

/* ─── Snapshot operations ─── */

async function takeSnapshot(name) {
  const tabs = await chrome.tabs.query({});
  const groups = await getGroups();
  const snapshotName = name || `Snapshot ${new Date().toLocaleString()}`;
  return createSnapshot(snapshotName, groups, tabs);
}

async function restoreSnapshot(snapshotId) {
  const snapshots = await getSnapshots();
  const snapshot = snapshots.find(s => s.id === snapshotId);
  if (!snapshot) return { success: false, error: 'Snapshot not found' };

  // Open all tabs from the snapshot
  const tabIdMap = {}; // old tab id → new tab id
  for (const tab of snapshot.tabs) {
    try {
      const newTab = await chrome.tabs.create({ url: tab.url, active: false });
      tabIdMap[tab.id] = newTab.id;
    } catch (e) {
      console.warn('[VTG] Failed to restore tab:', tab.url, e);
    }
  }

  // Recreate groups with new tab ids
  for (const group of snapshot.groups) {
    const newTabIds = group.tabIds
      .map(oldId => tabIdMap[oldId])
      .filter(Boolean);
    if (newTabIds.length > 0) {
      await createGroup(group.name, group.color, newTabIds);
    }
  }

  return { success: true, tabCount: Object.keys(tabIdMap).length };
}

/* ─── Message handler ─── */

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'autoGroupTabs') {
    handleAutoGroupTabs().then(sendResponse).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (message.action === 'testAiConnection') {
    testAiConnection().then(sendResponse).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  handleMessage(message).then(sendResponse).catch(err => {
    console.error('[VTG] Message handler error:', err);
    sendResponse({ error: err.message });
  });
  return true; // keep channel open for async response
});

async function handleMessage(msg) {
  switch (msg.action) {
    /* ── Tab queries ── */
    case 'getTabs':
      return chrome.tabs.query({});

    case 'switchToTab':
      await chrome.tabs.update(msg.tabId, { active: true });
      if (msg.windowId) await chrome.windows.update(msg.windowId, { focused: true });
      return { success: true };

    case 'closeTabs':
      await chrome.tabs.remove(msg.tabIds);
      return { success: true };

    /* ── Groups ── */
    case 'getGroups':
      return getGroups();

    case 'createGroup':
      return createGroup(msg.name, msg.color, msg.tabIds || []);

    case 'updateGroup':
      return updateGroup(msg.groupId, msg.updates);

    case 'deleteGroup':
      await deleteGroup(msg.groupId);
      return { success: true };

    case 'reorderGroups':
      await reorderGroups(msg.orderedIds);
      return { success: true };

    case 'assignTabsToGroup':
      await assignTabsToGroup(msg.tabIds, msg.groupId);
      return { success: true };

    case 'getUngroupedTabIds': {
      const tabs = await chrome.tabs.query({});
      return getUngroupedTabIds(tabs.map(t => t.id));
    }

    /* ── AI Features ── */
    case 'autoGroupTabs':
      return handleAutoGroupTabs();

    case 'mergeGroupsWithRaindrop':
      return handleMergeWithRaindrop();

    /* ── Bookmarks (Raindrop) ── */
    case 'saveToBookmarks':
      await saveTabsToRaindrop(msg.tabs, msg.folderId, msg.options || {});
      return { success: true };

    case 'saveToLocalBookmarks':
      await saveTabsToLocalBookmarkFolder(msg.tabs, msg.folderId, msg.options || {});
      return { success: true };

    case 'createLocalBookmarkFolder':
      return chrome.bookmarks.create({
        parentId: msg.parentId || '1', // default to "Bookmarks Bar"
        title: msg.name,
      });

    case 'getLocalBookmarkTree':
      // The native getTree returns [{ id: '0', children: [...] }], we usually want the children of root
      const tree = await chrome.bookmarks.getTree();
      return tree[0].children || tree;

    case 'createBookmarkFolder':
      const newCollection = await Raindrop.createCollection(msg.name, msg.parentId);
      cachedCollectionTree = null; // Clear cache on new collection
      return newCollection;

    case 'getBookmarkTree':
      return getFullCollectionTree(msg.forceRefresh);

    case 'getRaindrops':
      return Raindrop.getBookmarks(msg.collectionId);

    case 'checkRaindropAuth':
      return Raindrop.checkAuth();

    /* ── Snapshots ── */
    case 'takeSnapshot':
      return takeSnapshot(msg.name);

    case 'getSnapshots':
      return getSnapshots();

    case 'restoreSnapshot':
      return restoreSnapshot(msg.snapshotId);

    case 'deleteSnapshot':
      await deleteSnapshot(msg.snapshotId);
      return { success: true };

    /* ── Settings ── */
    case 'getSettings':
      return getSettings();

    case 'updateSettings':
      return updateSettings(msg.updates);

    default:
      return { error: `Unknown action: ${msg.action}` };
  }
}

/* ─── AI Feature Handlers ─── */

async function handleAutoGroupTabs() {
  const tabs = await chrome.tabs.query({});
  const settings = await getSettings();
  
  let raindropFolders = [];
  if (settings.aiConsiderRaindrop && settings.raindropApiKey) {
    try {
      const tree = await getFullCollectionTree(false);
      if (!tree.error) {
        // Flatten the tree into a list of name/id objects
        const flatten = (nodes) => {
          let list = [];
          for (const n of nodes) {
            list.push({ id: n.id, title: n.title });
            if (n.children) list.push(...flatten(n.children));
          }
          return list;
        };
        raindropFolders = flatten(tree);
      }
    } catch (err) {
      console.warn('Failed to fetch Raindrop folders for AI grouping context:', err);
    }
  }

  const generatedCategories = await generateGroupings(tabs, settings, raindropFolders);

  if (!generatedCategories || generatedCategories.length === 0) {
    return { success: true, count: 0 };
  }

  // Create groups based on returned JSON
  for (const cat of generatedCategories) {
    if (cat.tabIds && cat.tabIds.length > 0) {
      // Validate tabIds against actual active tab ids 
      const activeIds = cat.tabIds.filter(id => tabs.some(t => t.id === id));
      if (activeIds.length > 0) {
        await createGroup(cat.name, cat.color || 'slate', activeIds);
      }
    }
  }

  return { success: true, count: generatedCategories.length };
}

async function handleMergeWithRaindrop() {
  const settings = await getSettings();
  if (!settings.raindropApiKey) {
    throw new Error('Raindrop API key is required');
  }

  const groups = await getGroups();
  if (groups.length === 0) {
    return { success: false, error: 'No virtual tab groups to merge' };
  }

  const tabs = await chrome.tabs.query({});
  
  // Get existing raindrop collections
  const tree = await getFullCollectionTree(true);
  if (tree.error) {
    throw new Error(tree.error === 'NO_API_KEY' ? 'Invalid API Key' : tree.error);
  }

  const flatten = (nodes) => {
    let list = [];
    for (const n of nodes) {
      list.push({ id: n.id || n._id, title: n.title, children: n.children });
      if (n.children) list.push(...flatten(n.children));
    }
    return list;
  };
  const flatCollections = flatten(tree);
  
  for (const group of groups) {
    const groupTabs = group.tabIds.map(id => tabs.find(t => t.id === id)).filter(Boolean);
    if (groupTabs.length === 0) continue;

    let targetCollectionId = null;
    const existingCollection = flatCollections.find(c => c.title.toLowerCase() === group.name.toLowerCase());
    
    if (existingCollection) {
      targetCollectionId = existingCollection.id;
    } else {
      // Create new
      const newCol = await Raindrop.createCollection(group.name);
      targetCollectionId = newCol._id;
    }

    // Deduplicate logic
    const existingRaindrops = await Raindrop.getBookmarks(targetCollectionId);
    const existingUrls = new Set(existingRaindrops.map(r => r.link));
    
    const newTabsToSave = groupTabs.filter(t => !existingUrls.has(t.url));

    if (newTabsToSave.length > 0) {
      await saveTabsToRaindrop(newTabsToSave, targetCollectionId, { closeTabs: false });
    }
  }

  if (settings.deleteLocalOnMerge) {
    for (const group of groups) {
      await deleteGroup(group.id);
    }
  }

  return { success: true, count: groups.length };
}
