import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';

import { createQuotaFetcher } from './quota.ts';
import { loadUiPreferences, saveUiPreferences } from './state.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = 'ui://quota-monitor/app.html';

function parseDataDirArg(argv: string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--data-dir=')) {
      return arg.slice('--data-dir='.length);
    }
    if (arg === '--data-dir' && argv[i + 1]) {
      return argv[i + 1];
    }
  }
  return (
    process.env.PLUGIN_DATA ||
    path.join(os.homedir(), '.gemini', 'config', 'plugins', 'quota-monitor', '.data')
  );
}

const dataDir = parseDataDirArg(process.argv.slice(2));
const fetchQuota = createQuotaFetcher();

const server = new McpServer(
  {
    name: 'quota-monitor',
    version: '1.0.0',
  },
  {
    capabilities: {
      resources: {},
      tools: {},
    },
  },
);

registerAppResource(
  server,
  'Quota Monitor UI',
  APP_URI,
  {
    description: 'Antigravity Gemini 與 Claude / GPT 模型 5 小時與每週額度監控面板',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath =
      process.env.QUOTA_MONITOR_APP_HTML || path.resolve(__dirname, 'app.html');
    const html = await fs.readFile(htmlPath, 'utf8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  },
);

registerAppTool(
  server,
  'open_quota_monitor',
  {
    title: '額度監控',
    description:
      '查詢並顯示 Antigravity 中 Gemini 與 Claude / GPT 模型的 5 小時與每週剩餘額度儀表板，支援側邊面板常駐與縮小模式。',
    inputSchema: {},
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '額度監控' },
          { type: 'global', title: '額度監控' },
        ],
      },
    },
  },
  async () => {
    const [snapshot, preferences] = await Promise.all([
      fetchQuota(),
      loadUiPreferences(dataDir),
    ]);
    return {
      content: [
        {
          type: 'text',
          text: snapshot.summaryText,
        },
      ],
      structuredContent: {
        snapshot,
        preferences,
      },
    };
  },
);

registerAppTool(
  server,
  'refresh_quota',
  {
    title: '重新整理額度',
    description: '僅供額度監控面板呼叫，重新透過 agy usage --json 抓取即時額度。',
    inputSchema: {},
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async () => {
    const [snapshot, preferences] = await Promise.all([
      fetchQuota(),
      loadUiPreferences(dataDir),
    ]);
    return {
      content: [
        {
          type: 'text',
          text: snapshot.summaryText,
        },
      ],
      structuredContent: {
        snapshot,
        preferences,
      },
    };
  },
);

registerAppTool(
  server,
  'set_ui_preferences',
  {
    title: '儲存面板偏好設定',
    description: '僅供額度監控面板呼叫，持久化保存縮小／展開狀態與自動更新間隔。',
    inputSchema: {
      compact: z.boolean().optional(),
      autoRefreshSec: z.number().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const preferences = await saveUiPreferences(dataDir, {
      compact: args.compact,
      autoRefreshSec: args.autoRefreshSec,
    });
    return {
      content: [
        {
          type: 'text',
          text: '已儲存額度監控面板偏好設定。',
        },
      ],
      structuredContent: {
        preferences,
      },
    };
  },
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[quota-monitor] fatal error:', err);
  process.exit(1);
});
