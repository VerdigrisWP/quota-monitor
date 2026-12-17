import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type QuotaLevel = 'green' | 'yellow' | 'red';

export interface QuotaBucket {
  id: string;
  name: string;
  label: string;
  window: string;
  remainingFraction: number;
  remainingPercent: number;
  level: QuotaLevel;
  resetTime: string | null;
  description?: string;
}

export interface QuotaGroup {
  id: string;
  name: string;
  displayName: string;
  shortName: string;
  models: string[];
  description?: string;
  buckets: QuotaBucket[];
}

export interface QuotaSnapshot {
  ok: boolean;
  fetchedAt: string;
  groups: QuotaGroup[];
  summaryText: string;
  error?: string;
  agyPath?: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
}

export type ExecFileLike = (
  file: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; env?: NodeJS.ProcessEnv },
) => Promise<ExecResult>;

export function getQuotaLevel(remainingPercent: number): QuotaLevel {
  if (remainingPercent >= 50) return 'green';
  if (remainingPercent >= 20) return 'yellow';
  return 'red';
}

export function formatResetCountdown(
  resetTime: string | null,
  nowMs: number = Date.now(),
  remainingPercent?: number,
): string {
  if (!resetTime) {
    if (remainingPercent !== undefined && remainingPercent >= 100) {
      return '滿額';
    }
    return '—';
  }

  const targetMs = Date.parse(resetTime);
  if (Number.isNaN(targetMs)) {
    return '—';
  }

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return '即將重置';
  }

  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) {
    return '不到 1 分鐘後重置';
  }

  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return hours > 0 ? `${days} 天 ${hours} 小時後重置` : `${days} 天後重置`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours} 小時 ${minutes} 分後重置` : `${hours} 小時後重置`;
  }
  return `${minutes} 分鐘後重置`;
}

function normalizeGroupMeta(rawName: string): {
  id: string;
  displayName: string;
  shortName: string;
} {
  if (/gemini/i.test(rawName)) {
    return { id: 'gemini', displayName: 'Gemini Models', shortName: 'Gemini' };
  }
  if (/claude|gpt/i.test(rawName)) {
    return {
      id: 'claude-gpt',
      displayName: 'Claude & GPT Models',
      shortName: 'Claude/GPT',
    };
  }
  const slug = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return { id: slug || 'other', displayName: rawName, shortName: rawName };
}

function extractModels(description?: string): string[] {
  if (!description) return [];
  const cleaned = description.replace(/^Models within this group:\s*/i, '').trim();
  if (!cleaned) return [];
  return cleaned
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
}

function windowOrder(windowName: string): number {
  if (windowName === '5h') return 0;
  if (windowName === 'weekly') return 1;
  return 2;
}

function windowLabel(windowName: string, fallbackName: string): string {
  if (windowName === '5h') return '5 小時額度';
  if (windowName === 'weekly') return '每週額度';
  return fallbackName;
}

function buildSummaryText(groups: QuotaGroup[], nowMs: number): string {
  if (groups.length === 0) {
    return '目前沒有可用的模型額度資料。';
  }

  const lines: string[] = [];
  for (const group of groups) {
    const bucketParts = group.buckets.map((b) => {
      const reset = formatResetCountdown(b.resetTime, nowMs, b.remainingPercent);
      return `${b.label} ${b.remainingPercent}%（${reset}）`;
    });
    lines.push(`- ${group.displayName}：${bucketParts.join('｜')}`);
  }
  return lines.join('\n');
}

export function parseAgyUsageOutput(
  rawJson: string,
  nowIso: string = new Date().toISOString(),
): QuotaSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      fetchedAt: nowIso,
      groups: [],
      summaryText: '無法解析 agy usage --json 回傳的資料格式。',
      error: '無法解析 agy usage --json 回傳的資料格式。',
    };
  }

  const root = parsed as Record<string, unknown>;
  const command = root?.command as Record<string, unknown> | undefined;
  const data = command?.data as Record<string, unknown> | undefined;
  const rawGroups = Array.isArray(data?.groups) ? data.groups : null;

  if (root?.status !== 'SUCCESS' || !rawGroups) {
    const errText =
      typeof root?.error === 'string' && root.error.trim()
        ? root.error.trim()
        : 'agy usage 未回傳有效的額度資料。';
    return {
      ok: false,
      fetchedAt: nowIso,
      groups: [],
      summaryText: errText,
      error: errText,
    };
  }

  const groups: QuotaGroup[] = rawGroups.map((item) => {
    const g = item as Record<string, unknown>;
    const rawName = typeof g.name === 'string' ? g.name : 'Unknown';
    const meta = normalizeGroupMeta(rawName);
    const description = typeof g.description === 'string' ? g.description : undefined;
    const rawBuckets = Array.isArray(g.buckets) ? g.buckets : [];

    const buckets: QuotaBucket[] = rawBuckets
      .map((bItem) => {
        const b = bItem as Record<string, unknown>;
        const rawFraction =
          typeof b.remaining_fraction === 'number' && Number.isFinite(b.remaining_fraction)
            ? b.remaining_fraction
            : 0;
        const clamped = Math.max(0, Math.min(1, rawFraction));
        const remainingPercent = Math.round(clamped * 100);
        const win = typeof b.window === 'string' ? b.window : 'other';
        const rawBucketName = typeof b.name === 'string' ? b.name : win;
        const resetTime =
          typeof b.reset_time === 'string' && b.reset_time.trim()
            ? b.reset_time.trim()
            : null;

        return {
          id: typeof b.id === 'string' ? b.id : `${meta.id}-${win}`,
          name: rawBucketName,
          label: windowLabel(win, rawBucketName),
          window: win,
          remainingFraction: clamped,
          remainingPercent,
          level: getQuotaLevel(remainingPercent),
          resetTime,
          description: typeof b.description === 'string' ? b.description : undefined,
        };
      })
      .sort((a, b) => windowOrder(a.window) - windowOrder(b.window));

    return {
      id: meta.id,
      name: rawName,
      displayName: meta.displayName,
      shortName: meta.shortName,
      models: extractModels(description),
      description,
      buckets,
    };
  });

  const nowMs = Date.parse(nowIso) || Date.now();
  return {
    ok: true,
    fetchedAt: nowIso,
    groups,
    summaryText: buildSummaryText(groups, nowMs),
  };
}

export function resolveAgyBinary(
  env: NodeJS.ProcessEnv = process.env,
  existsFn: (p: string) => boolean = existsSync,
): string {
  const candidates = [
    env.AGY_BIN,
    path.join(os.homedir(), '.local', 'bin', 'agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ].filter((c): c is string => Boolean(c && c.trim()));

  for (const candidate of candidates) {
    if (existsFn(candidate)) {
      return candidate;
    }
  }
  return 'agy';
}

export function createQuotaFetcher(options?: {
  execFileFn?: ExecFileLike;
  agyPath?: string;
  timeoutMs?: number;
}): () => Promise<QuotaSnapshot> {
  const execFn: ExecFileLike =
    options?.execFileFn ??
    (async (file, args, execOpts) => {
      const res = await execFileAsync(file, args, execOpts);
      return {
        stdout: String(res.stdout ?? ''),
        stderr: String(res.stderr ?? ''),
      };
    });
  const timeoutMs = options?.timeoutMs ?? 15_000;
  let inFlight: Promise<QuotaSnapshot> | null = null;

  return () => {
    if (inFlight) {
      return inFlight;
    }

    const agyPath = options?.agyPath ?? resolveAgyBinary();
    inFlight = (async () => {
      const fetchedAt = new Date().toISOString();
      try {
        const { stdout } = await execFn(agyPath, ['usage', '--json'], {
          timeout: timeoutMs,
          maxBuffer: 2 * 1024 * 1024,
          env: process.env,
        });
        const snap = parseAgyUsageOutput(stdout, fetchedAt);
        return { ...snap, agyPath };
      } catch (err: unknown) {
        const e = err as {
          code?: string;
          stderr?: string;
          stdout?: string;
          message?: string;
        };
        const rawDetail = `${e?.stderr ?? ''} ${e?.stdout ?? ''} ${e?.message ?? ''}`.trim();
        let friendly = '無法取得額度資料，請稍後重試。';
        if (e?.code === 'ENOENT') {
          friendly = `找不到 agy 指令（${agyPath}），請先安裝 Antigravity CLI。`;
        } else if (/sign in|login|authenticate/i.test(rawDetail)) {
          friendly = '尚未登入 Antigravity 帳號，請先在終端機執行 agy 完成登入。';
        } else if (/API key/i.test(rawDetail)) {
          friendly = '目前使用純 Gemini API Key，不支援查詢帳號額度。';
        } else if (/timed? out|ETIMEDOUT/i.test(rawDetail)) {
          friendly = '查詢額度逾時，請檢查網路後重試。';
        } else if (rawDetail) {
          friendly = `查詢額度失敗：${rawDetail.slice(0, 160)}`;
        }
        return {
          ok: false,
          fetchedAt,
          groups: [],
          summaryText: friendly,
          error: friendly,
          agyPath,
        };
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  };
}
