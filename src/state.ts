import fs from 'node:fs/promises';
import path from 'node:path';

export interface UiPreferences {
  compact: boolean;
  autoRefreshSec: number;
}

export const ALLOWED_REFRESH_INTERVALS = new Set([0, 30, 60, 300]);

export const DEFAULT_PREFERENCES: UiPreferences = {
  compact: false,
  autoRefreshSec: 60,
};

const STATE_FILENAME = 'ui-state.json';

function sanitizePreferences(raw: unknown): UiPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PREFERENCES };
  }
  const obj = raw as Record<string, unknown>;
  const compact = typeof obj.compact === 'boolean' ? obj.compact : DEFAULT_PREFERENCES.compact;
  const autoRefreshSec =
    typeof obj.autoRefreshSec === 'number' && ALLOWED_REFRESH_INTERVALS.has(obj.autoRefreshSec)
      ? obj.autoRefreshSec
      : DEFAULT_PREFERENCES.autoRefreshSec;
  return { compact, autoRefreshSec };
}

export async function loadUiPreferences(dataDir: string): Promise<UiPreferences> {
  if (!dataDir) {
    return { ...DEFAULT_PREFERENCES };
  }
  const filePath = path.join(dataDir, STATE_FILENAME);
  try {
    const content = await fs.readFile(filePath, 'utf8');
    return sanitizePreferences(JSON.parse(content));
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export async function saveUiPreferences(
  dataDir: string,
  patch: Partial<UiPreferences>,
): Promise<UiPreferences> {
  const current = await loadUiPreferences(dataDir);
  const next = sanitizePreferences({
    compact: patch.compact !== undefined ? patch.compact : current.compact,
    autoRefreshSec:
      patch.autoRefreshSec !== undefined
        ? patch.autoRefreshSec
        : current.autoRefreshSec,
  });

  if (!dataDir) {
    return next;
  }

  await fs.mkdir(dataDir, { recursive: true });
  const filePath = path.join(dataDir, STATE_FILENAME);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  await fs.rename(tmpPath, filePath);
  return next;
}
