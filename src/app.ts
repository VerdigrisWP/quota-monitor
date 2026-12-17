import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps';

type QuotaLevel = 'green' | 'yellow' | 'red';

interface QuotaBucket {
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

interface QuotaGroup {
  id: string;
  name: string;
  displayName: string;
  shortName: string;
  models: string[];
  description?: string;
  buckets: QuotaBucket[];
}

interface QuotaSnapshot {
  ok: boolean;
  fetchedAt: string;
  groups: QuotaGroup[];
  summaryText: string;
  error?: string;
}

interface UiPreferences {
  compact: boolean;
  autoRefreshSec: number;
}

interface ToolPayload {
  snapshot?: QuotaSnapshot;
  preferences?: UiPreferences;
}

const app = new App({ name: 'Quota Monitor', version: '1.0.0' }, {});

let snapshot: QuotaSnapshot | null = null;
let preferences: UiPreferences = { compact: false, autoRefreshSec: 60 };
let isLoading = true;
let canCallServerTools = false;
let autoRefreshTimer: number | null = null;
let countdownTimer: number | null = null;

function formatResetCountdown(resetTime: string | null, remainingPercent: number): string {
  if (!resetTime) {
    return remainingPercent >= 100 ? '滿額' : '—';
  }
  const targetMs = Date.parse(resetTime);
  if (Number.isNaN(targetMs)) return '—';
  const diffMs = targetMs - Date.now();
  if (diffMs <= 0) return '即將重置';
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) return '不到 1 分鐘後重置';
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days} 天 ${hours} 小時後重置` : `${days} 天後重置`;
  if (hours > 0) return minutes > 0 ? `${hours} 小時 ${minutes} 分後重置` : `${hours} 小時後重置`;
  return `${minutes} 分鐘後重置`;
}

function formatClock(isoString?: string): string {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('zh-TW', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function worstLevel(snap: QuotaSnapshot | null): QuotaLevel | 'muted' {
  if (!snap || !snap.ok || snap.groups.length === 0) return 'muted';
  let rank = 0; // 0 green, 1 yellow, 2 red
  for (const g of snap.groups) {
    for (const b of g.buckets) {
      if (b.level === 'red') rank = Math.max(rank, 2);
      else if (b.level === 'yellow') rank = Math.max(rank, 1);
    }
  }
  if (rank === 2) return 'red';
  if (rank === 1) return 'yellow';
  return 'green';
}

function shortWindowLabel(win: string): string {
  if (win === '5h') return '5h';
  if (win === 'weekly') return '週';
  return win;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function scheduleAutoRefresh(): void {
  if (autoRefreshTimer !== null) {
    window.clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
  }
  if (!canCallServerTools || preferences.autoRefreshSec <= 0) {
    return;
  }
  autoRefreshTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible' && !isLoading) {
      void triggerRefresh();
    }
  }, preferences.autoRefreshSec * 1000);
}

async function triggerRefresh(): Promise<void> {
  if (!canCallServerTools || isLoading) return;
  isLoading = true;
  render();
  try {
    const result = await app.callServerTool({
      name: 'refresh_quota',
      arguments: {},
    });
    applyPayload(result.structuredContent as ToolPayload | undefined);
  } catch (err) {
    snapshot = {
      ok: false,
      fetchedAt: new Date().toISOString(),
      groups: snapshot?.groups ?? [],
      summaryText: '刷新額度失敗',
      error: err instanceof Error ? err.message : '刷新額度失敗',
    };
  } finally {
    isLoading = false;
    render();
  }
}

async function updatePreferences(patch: Partial<UiPreferences>): Promise<void> {
  preferences = { ...preferences, ...patch };
  scheduleAutoRefresh();
  render();
  if (!canCallServerTools) return;
  try {
    const result = await app.callServerTool({
      name: 'set_ui_preferences',
      arguments: patch,
    });
    const payload = result.structuredContent as ToolPayload | undefined;
    if (payload?.preferences) {
      preferences = payload.preferences;
      scheduleAutoRefresh();
      render();
    }
  } catch {
    // Keep optimistic local preference if persistence fails temporarily.
  }
}

function applyPayload(payload: ToolPayload | undefined): void {
  if (!payload) return;
  if (payload.preferences) {
    preferences = payload.preferences;
    scheduleAutoRefresh();
  }
  if (payload.snapshot) {
    snapshot = payload.snapshot;
  }
}

function applyHostContext(ctx: McpUiHostContext | undefined): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function createRefreshButton(): HTMLButtonElement {
  const btn = el('button', 'btn-icon');
  btn.type = 'button';
  btn.title = '立即重新整理額度';
  btn.disabled = isLoading || !canCallServerTools;
  const icon = el('span', isLoading ? 'spin' : '', '↻');
  btn.appendChild(icon);
  btn.addEventListener('click', () => {
    void triggerRefresh();
  });
  return btn;
}

function renderCompactView(root: HTMLElement): void {
  const bar = el('div', 'compact-bar');
  const groupsWrap = el('div', 'compact-groups');

  if (!snapshot && isLoading) {
    groupsWrap.appendChild(el('span', 'compact-group-name', '載入額度中…'));
  } else if (snapshot && !snapshot.ok && snapshot.groups.length === 0) {
    const errLabel = el('span', 'compact-group-name', `額度讀取異常：${snapshot.error ?? '請重試'}`);
    groupsWrap.appendChild(errLabel);
  } else if (snapshot) {
    for (const group of snapshot.groups) {
      const chip = el('div', 'compact-group');
      chip.appendChild(el('span', 'compact-group-name', group.shortName));

      for (const bucket of group.buckets) {
        const pill = el('div', `mini-pill ${bucket.level}`);
        const resetText = formatResetCountdown(bucket.resetTime, bucket.remainingPercent);
        pill.title = `${group.displayName} · ${bucket.label}：${bucket.remainingPercent}%（${resetText}）`;
        pill.addEventListener('click', () => {
          void updatePreferences({ compact: false });
        });

        const top = el('div', 'mini-pill-top');
        top.appendChild(el('span', 'mini-pill-win', shortWindowLabel(bucket.window)));
        top.appendChild(el('span', '', `${bucket.remainingPercent}%`));

        const track = el('div', 'mini-track');
        const fill = el('div', `mini-fill ${bucket.level}`);
        fill.style.width = `${bucket.remainingPercent}%`;
        track.appendChild(fill);

        pill.append(top, track);
        chip.appendChild(pill);
      }

      groupsWrap.appendChild(chip);
    }
  }

  const controls = el('div', 'compact-controls');
  controls.appendChild(createRefreshButton());

  const expandBtn = el('button', '', '展開');
  expandBtn.type = 'button';
  expandBtn.title = '切換為完整額度卡片';
  expandBtn.addEventListener('click', () => {
    void updatePreferences({ compact: false });
  });
  controls.appendChild(expandBtn);

  bar.append(groupsWrap, controls);
  root.appendChild(bar);
}

function renderExpandedView(root: HTMLElement): void {
  const topbar = el('div', 'topbar');

  const titleWrap = el('div', 'title-wrap');
  titleWrap.appendChild(el('span', `status-dot ${worstLevel(snapshot)}`));
  titleWrap.appendChild(el('h1', 'title', '模型額度監控'));

  const controls = el('div', 'controls');

  const intervalSelect = el('select');
  intervalSelect.title = '自動更新頻率';
  intervalSelect.disabled = !canCallServerTools;
  const intervals: Array<[number, string]> = [
    [30, '每 30 秒'],
    [60, '每 60 秒'],
    [300, '每 5 分鐘'],
    [0, '手動更新'],
  ];
  for (const [sec, label] of intervals) {
    const opt = el('option', '', label);
    opt.value = String(sec);
    if (preferences.autoRefreshSec === sec) opt.selected = true;
    intervalSelect.appendChild(opt);
  }
  intervalSelect.addEventListener('change', () => {
    const sec = Number(intervalSelect.value);
    void updatePreferences({ autoRefreshSec: sec });
  });

  const compactBtn = el('button', '', '縮小');
  compactBtn.type = 'button';
  compactBtn.title = '切換為精簡縮小模式';
  compactBtn.addEventListener('click', () => {
    void updatePreferences({ compact: true });
  });

  controls.append(intervalSelect, createRefreshButton(), compactBtn);
  topbar.append(titleWrap, controls);
  root.appendChild(topbar);

  if (snapshot && !snapshot.ok && snapshot.error) {
    const errBanner = el('div', 'banner-error');
    errBanner.appendChild(el('span', '', snapshot.error));
    if (canCallServerTools) {
      const retryBtn = el('button', '', '重試');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', () => {
        void triggerRefresh();
      });
      errBanner.appendChild(retryBtn);
    }
    root.appendChild(errBanner);
  }

  const cards = el('div', 'cards');

  if (!snapshot && isLoading) {
    cards.append(el('div', 'skeleton-card'), el('div', 'skeleton-card'));
  } else if (snapshot && snapshot.groups.length > 0) {
    for (const group of snapshot.groups) {
      const card = el('section', 'card');

      const header = el('div', 'card-header');
      const titleRow = el('div', 'card-title-row');
      titleRow.appendChild(el('h2', 'card-title', group.displayName));
      header.appendChild(titleRow);

      if (group.models.length > 0) {
        const modelsLine = el('div', 'card-models', group.models.join(' · '));
        modelsLine.title = group.models.join(', ');
        header.appendChild(modelsLine);
      }

      const bucketList = el('div', 'bucket-list');
      for (const bucket of group.buckets) {
        const row = el('div', 'bucket');

        const head = el('div', 'bucket-head');
        head.appendChild(el('span', 'bucket-label', bucket.label));
        head.appendChild(el('span', `bucket-value ${bucket.level}`, `${bucket.remainingPercent}%`));

        const track = el('div', 'track');
        const fill = el('div', `fill ${bucket.level}`);
        fill.style.width = `${bucket.remainingPercent}%`;
        track.appendChild(fill);

        const foot = el('div', 'bucket-foot');
        foot.appendChild(
          el('span', '', formatResetCountdown(bucket.resetTime, bucket.remainingPercent)),
        );
        foot.appendChild(el('span', '', bucket.window === '5h' ? '5 小時滑動窗' : '7 天週期'));

        row.append(head, track, foot);
        bucketList.appendChild(row);
      }

      card.append(header, bucketList);
      cards.appendChild(card);
    }
  }

  root.appendChild(cards);

  const footer = el('div', 'footer');
  const legend = el('div', 'legend');
  const legendItems: Array<[QuotaLevel, string]> = [
    ['green', '50–100%'],
    ['yellow', '20–49%'],
    ['red', '<20%'],
  ];
  for (const [lvl, label] of legendItems) {
    const item = el('span', 'legend-item');
    item.append(el('span', `legend-dot ${lvl}`), document.createTextNode(label));
    legend.appendChild(item);
  }

  const updatedText = isLoading
    ? '更新中…'
    : `更新於 ${formatClock(snapshot?.fetchedAt)}`;
  footer.append(legend, el('span', '', updatedText));
  root.appendChild(footer);
}

function render(): void {
  const root = document.getElementById('root');
  if (!root) return;
  root.className = preferences.compact ? 'root compact' : 'root';
  root.replaceChildren();

  if (preferences.compact) {
    renderCompactView(root);
  } else {
    renderExpandedView(root);
  }
}

function renderFatalError(message: string): void {
  const root = document.getElementById('root');
  if (!root) return;
  root.className = 'root';
  root.replaceChildren();
  const banner = el('div', 'banner-error');
  banner.appendChild(el('span', '', `面板執行異常：${message}`));
  root.appendChild(banner);
}

window.addEventListener('error', (event) => {
  const msg = event?.error instanceof Error ? event.error.message : event?.message || '未知錯誤';
  renderFatalError(msg);
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event?.reason;
  const msg = reason instanceof Error ? reason.message : String(reason ?? '未知非同步錯誤');
  renderFatalError(msg);
});

// Register handlers BEFORE connect() so no initial notification is missed.
app.ontoolinput = () => {
  isLoading = true;
  render();
};

app.ontoolresult = (result) => {
  isLoading = false;
  applyPayload(result.structuredContent as ToolPayload | undefined);
  render();
};

app.ontoolcancelled = () => {
  isLoading = false;
  render();
};

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx);
};

async function init(): Promise<void> {
  render();
  try {
    await app.connect();
    applyHostContext(app.getHostContext());
    const caps = app.getHostCapabilities();
    canCallServerTools = Boolean(caps?.serverTools);
    scheduleAutoRefresh();

    // Update countdown strings every 30s without unnecessary backend fetches.
    countdownTimer = window.setInterval(() => {
      if (snapshot && document.visibilityState === 'visible') {
        render();
      }
    }, 30_000);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && snapshot) {
        render();
      }
    });

    // If opened directly without initial toolresult arriving promptly, fetch once.
    window.setTimeout(() => {
      if (!snapshot && canCallServerTools) {
        isLoading = false;
        void triggerRefresh();
      }
    }, 800);
  } catch (err) {
    isLoading = false;
    snapshot = {
      ok: false,
      fetchedAt: new Date().toISOString(),
      groups: [],
      summaryText: '無法連線至 MCP 主機',
      error: err instanceof Error ? err.message : '無法連線至 MCP 主機',
    };
  }
  render();
}

void init();
