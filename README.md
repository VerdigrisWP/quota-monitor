# 額度監控 (`quota-monitor`) — Antigravity Plugin

一個原生的 **Antigravity MCP App Plugin**，即時顯示 **Gemini Models** 與 **Claude & GPT Models** 的 **5 小時額度** 與 **每週額度** 剩餘比例及重置倒數。

## 功能特色

- **即時額度監控**：透過官方 Antigravity CLI（`agy usage --json`）查詢即時帳號額度，共用 Antigravity App 的登入工作階段。
- **三色警戒色階**：
  - 🟢 **綠色**：`50% – 100%`
  - 🟡 **黃色**：`20% – 49%`（低於 50%）
  - 🔴 **紅色**：`< 20%`
- **雙入口支援**：
  - **右側輔助面板 (`Aux Pane`)**：可透過對話 `/quota-monitor` 或側邊面板 `+` 選單開啟並常駐監看。
  - **左側邊欄 (`Left Sidebar`)**：提供全頁 `global` 入口，隨時切換檢視。
- **精簡縮小模式與偏好持久化**：
  - 內建「縮小／展開」切換，縮小模式採對齊 3 欄排版搭配獨立控制列。
  - 支援自動更新頻率設定（每 30 秒 / 60 秒 / 5 分鐘 / 手動），設定透過 `${PLUGIN_DATA}/ui-state.json` 跨重載保存。
- **開箱即用**：儲存庫已包含預編譯好的 `dist/app.html` 與 `dist/server.mjs`，下載後無須執行 `npm install` 即可直接載入。

## 前置需求

- **Node.js 20+**
- **Antigravity CLI (`agy`)**：需支援 `agy usage --json`（v1.5.22 以上），並已完成登入。
  - 預設會自動搜尋 `AGY_BIN` 環境變數、`~/.local/bin/agy`、`/opt/homebrew/bin/agy`、`/usr/local/bin/agy` 及 `PATH`。

## 快速安裝

將本儲存庫 clone 至 Antigravity 全域外掛目錄即可自動偵測載入：

```bash
git clone https://github.com/VerdigrisWP/quota-monitor.git ~/.gemini/config/plugins/quota-monitor
```

安裝完成後，在 Antigravity 中：
- 於對話框輸入 `/quota-monitor` 或詢問目前模型額度；
- 或於右側輔助面板 (`Aux Pane`) 的 `+` 選單開啟 **額度監控**；
- 或直接點擊左側邊欄 (`Left Sidebar`) 的 **額度監控**。

> 若剛安裝完未立即顯示，可在 **MCP Servers** 設定中重新整理，或執行 **Reload Window**（`Cmd + R` / `Ctrl + R`）。

## 開發與測試

若需修改原始碼並重新打包：

```bash
npm install
npm run build
npm test
```

### 專案結構

```text
quota-monitor/
├── plugin.json                # Antigravity plugin 設定檔
├── mcp_config.json            # MCP server 啟動設定
├── assets/logo.svg            # 外掛圖示
├── skills/quota-monitor/
│   └── SKILL.md               # /quota-monitor 觸發技能
├── src/
│   ├── server.ts              # MCP server（tools + ui:// resource）
│   ├── quota.ts               # agy usage --json 呼叫與解析
│   ├── state.ts               # UI 偏好原子化持久化
│   ├── app.html               # 單檔前端模板與主題樣式
│   └── app.ts                 # MCP App 前端互動邏輯
├── scripts/build.mjs          # esbuild 前端單檔與後端 ESM 打包腳本
├── dist/                      # 預編譯輸出（app.html、server.mjs）
└── tests/                     # 單元測試與 MCP stdio 端對端測試
```
