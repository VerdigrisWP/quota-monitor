import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('MCP server exposes UI resource, entrypoints, app-only tools, and persists preferences', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quota-e2e-'));
  const fakeAgyPath = path.join(tmpDir, 'fake-agy.mjs');
  const fakeScript = `#!/usr/bin/env node
console.log(JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          description: "Models within this group: Gemini 4 Neon, Gemini 4 Carbon",
          buckets: [
            { id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.92, reset_time: "2026-12-23T07:07:54Z" },
            { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.42, reset_time: "2026-12-16T17:07:54Z" }
          ]
        },
        {
          name: "Claude and GPT models",
          description: "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
          buckets: [
            { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1 },
            { id: "3p-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.12, reset_time: "2026-12-16T17:30:00Z" }
          ]
        }
      ]
    }
  }
}));
`;
  await fs.writeFile(fakeAgyPath, fakeScript, { mode: 0o755 });

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'dist', 'server.mjs'), `--data-dir=${tmpDir}`],
    env: { ...process.env, AGY_BIN: fakeAgyPath },
  });
  const client = new Client({ name: 'quota-e2e-client', version: '1.0.0' });

  try {
    await client.connect(transport);

    const toolsRes = await client.listTools();
    const byName = new Map(toolsRes.tools.map((t) => [t.name, t]));

    const openTool = byName.get('open_quota_monitor');
    assert.ok(openTool, 'open_quota_monitor tool must exist');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://quota-monitor/app.html');
    const entrypoints = openTool._meta?.['com.google.antigravity/ui']?.entrypoints;
    assert.ok(Array.isArray(entrypoints));
    assert.deepEqual(entrypoints, [
      { type: 'aux_pane', title: '額度監控' },
      { type: 'global', title: '額度監控' },
    ]);

    const refreshTool = byName.get('refresh_quota');
    assert.ok(refreshTool, 'refresh_quota tool must exist');
    assert.deepEqual(refreshTool._meta?.ui?.visibility, ['app']);

    const prefTool = byName.get('set_ui_preferences');
    assert.ok(prefTool, 'set_ui_preferences tool must exist');
    assert.deepEqual(prefTool._meta?.ui?.visibility, ['app']);

    const resList = await client.listResources();
    const uiRes = resList.resources.find((r) => r.uri === 'ui://quota-monitor/app.html');
    assert.ok(uiRes, 'UI resource must be listed');
    assert.equal(uiRes.mimeType, 'text/html;profile=mcp-app');

    const readRes = await client.readResource({ uri: 'ui://quota-monitor/app.html' });
    assert.equal(readRes.contents.length, 1);
    assert.equal(readRes.contents[0].mimeType, 'text/html;profile=mcp-app');
    const html = readRes.contents[0].text;
    assert.match(html, /<script>/);
    assert.match(html, /模型額度監控/);

    // Verify inline script is valid JavaScript with no String.replace $` corruption.
    const scriptStart = html.indexOf('<script>');
    const scriptEnd = html.lastIndexOf('</script>');
    assert.ok(scriptStart !== -1 && scriptEnd > scriptStart, 'inline script tags must exist');
    const inlineJs = html.slice(scriptStart + '<script>'.length, scriptEnd);
    assert.equal(inlineJs.includes('<!DOCTYPE html>'), false, 'script must not contain injected HTML');
    assert.equal(inlineJs.includes('<!-- INLINE_SCRIPT -->'), false, 'script must not contain placeholder');
    assert.doesNotThrow(() => new vm.Script(inlineJs), 'inline script must parse cleanly');

    const prefResult = await client.callTool({
      name: 'set_ui_preferences',
      arguments: { compact: true, autoRefreshSec: 30 },
    });
    assert.deepEqual(prefResult.structuredContent.preferences, {
      compact: true,
      autoRefreshSec: 30,
    });

    const openResult = await client.callTool({
      name: 'open_quota_monitor',
      arguments: {},
    });
    assert.equal(openResult.structuredContent.snapshot.ok, true);
    assert.equal(openResult.structuredContent.snapshot.groups.length, 2);
    assert.equal(openResult.structuredContent.snapshot.groups[0].buckets[0].level, 'yellow');
    assert.equal(openResult.structuredContent.snapshot.groups[1].buckets[0].level, 'red');
    assert.deepEqual(openResult.structuredContent.preferences, {
      compact: true,
      autoRefreshSec: 30,
    });
  } finally {
    await client.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
