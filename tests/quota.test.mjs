import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  getQuotaLevel,
  formatResetCountdown,
  parseAgyUsageOutput,
  createQuotaFetcher,
} from '../src/quota.ts';
import {
  DEFAULT_PREFERENCES,
  loadUiPreferences,
  saveUiPreferences,
} from '../src/state.ts';

const SAMPLE_AGY_OUTPUT = JSON.stringify({
  conversation_id: '',
  status: 'SUCCESS',
  response: 'Gemini Models\tWeekly Limit Remaining\t92%',
  command: {
    name: 'usage',
    data: {
      description: 'Quota summary',
      groups: [
        {
          name: 'Gemini Models',
          description:
            'Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen',
          buckets: [
            {
              id: 'gemini-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 0.9209,
              reset_time: '2026-12-23T07:07:54Z',
            },
            {
              id: 'gemini-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 0.451,
              reset_time: '2026-12-16T17:07:54Z',
            },
          ],
        },
        {
          name: 'Claude and GPT models',
          description:
            'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5',
          buckets: [
            {
              id: '3p-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 1,
            },
            {
              id: '3p-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 0.15,
              reset_time: '2026-12-16T18:00:00Z',
            },
          ],
        },
      ],
    },
  },
});

test('getQuotaLevel enforces exact 100-50 green, <50 yellow, <20 red thresholds', () => {
  assert.equal(getQuotaLevel(100), 'green');
  assert.equal(getQuotaLevel(50), 'green');
  assert.equal(getQuotaLevel(49), 'yellow');
  assert.equal(getQuotaLevel(20), 'yellow');
  assert.equal(getQuotaLevel(19), 'red');
  assert.equal(getQuotaLevel(0), 'red');
});

test('formatResetCountdown formats relative Traditional Chinese durations', () => {
  const now = Date.parse('2026-12-16T15:00:00Z');
  assert.equal(formatResetCountdown(null, now, 100), '滿額');
  assert.equal(formatResetCountdown(null, now, 80), '—');
  assert.equal(
    formatResetCountdown('2026-12-16T16:55:00Z', now, 84),
    '1 小時 55 分後重置',
  );
  assert.equal(
    formatResetCountdown('2026-12-23T06:00:00Z', now, 92),
    '6 天 15 小時後重置',
  );
  assert.equal(
    formatResetCountdown('2026-12-16T15:25:00Z', now, 50),
    '25 分鐘後重置',
  );
  assert.equal(
    formatResetCountdown('2026-12-16T15:00:20Z', now, 10),
    '不到 1 分鐘後重置',
  );
  assert.equal(
    formatResetCountdown('2026-12-16T14:59:00Z', now, 10),
    '即將重置',
  );
});

test('parseAgyUsageOutput normalizes groups, sorts 5h before weekly, and assigns levels', () => {
  const snap = parseAgyUsageOutput(SAMPLE_AGY_OUTPUT, '2026-12-16T15:10:00Z');
  assert.equal(snap.ok, true);
  assert.equal(snap.groups.length, 2);

  const gemini = snap.groups[0];
  assert.equal(gemini.id, 'gemini');
  assert.deepEqual(gemini.models, [
    'Gemini 4 Neon',
    'Gemini 4 Carbon',
    'Gemini 4 Hydrogen',
  ]);
  assert.equal(gemini.buckets[0].window, '5h');
  assert.equal(gemini.buckets[0].remainingPercent, 45);
  assert.equal(gemini.buckets[0].level, 'yellow');
  assert.equal(gemini.buckets[1].window, 'weekly');
  assert.equal(gemini.buckets[1].remainingPercent, 92);
  assert.equal(gemini.buckets[1].level, 'green');

  const thirdParty = snap.groups[1];
  assert.equal(thirdParty.id, 'claude-gpt');
  assert.equal(thirdParty.buckets[0].window, '5h');
  assert.equal(thirdParty.buckets[0].remainingPercent, 15);
  assert.equal(thirdParty.buckets[0].level, 'red');
  assert.equal(thirdParty.buckets[1].window, 'weekly');
  assert.equal(thirdParty.buckets[1].remainingPercent, 100);
  assert.equal(thirdParty.buckets[1].resetTime, null);
});

test('parseAgyUsageOutput returns graceful error on malformed payload', () => {
  const snap = parseAgyUsageOutput('not-json', '2026-12-16T15:10:00Z');
  assert.equal(snap.ok, false);
  assert.match(snap.error ?? '', /解析/);
});

test('createQuotaFetcher deduplicates concurrent calls and handles errors', async () => {
  let calls = 0;
  const fetcher = createQuotaFetcher({
    agyPath: '/fake/agy',
    execFileFn: async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { stdout: SAMPLE_AGY_OUTPUT, stderr: '' };
    },
  });

  const [r1, r2] = await Promise.all([fetcher(), fetcher()]);
  assert.equal(calls, 1);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);

  const failingFetcher = createQuotaFetcher({
    agyPath: '/fake/agy',
    execFileFn: async () => {
      const err = new Error('Please sign in');
      err.stderr = 'Error: Please sign in to view account usage.';
      throw err;
    },
  });
  const failed = await failingFetcher();
  assert.equal(failed.ok, false);
  assert.match(failed.error ?? '', /登入|sign in/i);
});

test('state store persists UI preferences and recovers from corrupt JSON', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quota-monitor-test-'));
  try {
    const initial = await loadUiPreferences(tmpDir);
    assert.deepEqual(initial, DEFAULT_PREFERENCES);

    const saved = await saveUiPreferences(tmpDir, {
      compact: true,
      autoRefreshSec: 30,
    });
    assert.deepEqual(saved, { compact: true, autoRefreshSec: 30 });

    const reloaded = await loadUiPreferences(tmpDir);
    assert.deepEqual(reloaded, { compact: true, autoRefreshSec: 30 });

    const sanitized = await saveUiPreferences(tmpDir, {
      autoRefreshSec: 999,
    });
    assert.equal(sanitized.autoRefreshSec, 60);
    assert.equal(sanitized.compact, true);

    await fs.writeFile(path.join(tmpDir, 'ui-state.json'), '{broken', 'utf8');
    const recovered = await loadUiPreferences(tmpDir);
    assert.deepEqual(recovered, DEFAULT_PREFERENCES);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
