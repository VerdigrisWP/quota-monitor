---
name: quota-monitor
description: 查詢並開啟 Antigravity 的 Gemini 與 Claude / GPT 模型 5 小時及每週剩餘額度監控面板。當使用者詢問目前額度、剩餘用量、重置時間或要求開啟額度監控儀表板時觸發。
---

# 模型額度監控（Quota Monitor）

當使用者詢問 Antigravity 的 Gemini、Claude 或 GPT 剩餘額度（5 小時額度或每週額度），或要求打開額度監控面板時：

1. 直接呼叫 `open_quota_monitor` 工具（不需傳入任何參數 `{}`）。
2. 工具會即時透過本機 `agy usage --json` 取得最新額度並在側邊面板 (`Aux Pane`) 渲染互動式儀表板（支援完整卡片與縮小精簡模式，並依剩餘比例標示 100%–50% 綠色、低於 50% 黃色、低於 20% 紅色）。
3. 依據工具回傳結果，用簡潔繁體中文向使用者回報兩組模型池的 5 小時與每週剩餘百分比與重置倒數。
