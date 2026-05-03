/**
 * Virtual Tab Groups — Constants
 */

export const GROUP_COLORS = [
  { id: 'indigo',  hex: '#6366F1', label: 'Indigo'  },
  { id: 'violet',  hex: '#8B5CF6', label: 'Violet'  },
  { id: 'rose',    hex: '#F43F5E', label: 'Rose'    },
  { id: 'amber',   hex: '#F59E0B', label: 'Amber'   },
  { id: 'emerald', hex: '#10B981', label: 'Emerald' },
  { id: 'cyan',    hex: '#06B6D4', label: 'Cyan'    },
  { id: 'sky',     hex: '#0EA5E9', label: 'Sky'     },
  { id: 'slate',   hex: '#64748B', label: 'Slate'   },
];

export const DEFAULT_SETTINGS = {
  theme: 'auto',               // 'auto' | 'dark' | 'light'
  defaultSaveAction: 'keep',   // 'keep' | 'close' — after saving to bookmarks
  confirmClose: true,
  snapshotOnExit: false,
  raindropApiKey: '',          // Raindrop.io Test Token
  defaultCollectionId: null,   // Default collection ID for quick saves
  
  // AI Tab Grouping Settings
  aiProvider: 'openai',        // 'openai' | 'ollama'
  openaiApiKey: '',
  openaiEndpoint: 'https://api.openai.com/v1',
  openaiModel: 'gpt-4o-mini',
  ollamaEndpoint: 'http://localhost:11434',
  ollamaModel: 'llama3',
  aiConsiderRaindrop: true,    // Use raindrop folders as prompt hints
  aiSystemPrompt: '',
  autoGroupCustomInstructions: '',

  // Merging Settings
  deleteLocalOnMerge: false,   // Delete local groups after saving to Raindrop
};

export const DEFAULT_AI_SYSTEM_PROMPT = `You are a logical tab grouping assistant. Here is a list of my open browser tabs:
{tabsJson}

Analyze the URLs and titles. Group them into logical categories based on topic, website, or task.
If a tab is entirely unrelated to any other tab (a singleton), DO NOT put it into a group.
{raindropFoldersInstruction}`;

export const STORAGE_KEYS = {
  GROUPS: 'vtg_groups',
  SETTINGS: 'vtg_settings',
  SNAPSHOTS: 'vtg_snapshots',
  SAVED_GROUPS: 'vtg_saved_groups',
  SCHEMA_VERSION: 'vtg_schema_version',
};

export const CURRENT_SCHEMA_VERSION = 3;

export const UNGROUPED_ID = '__ungrouped__';
