# 小小導賞員：課堂 Firebase 穩定性與教師控制流程

## 1. 現有問題摘要（第二階段針對）

| 問題 | 處理 |
|------|------|
| 學生加入後立即認領角色 | 改為等候室 → 老師開放認領 → 全班開始 |
| `active` / `ended` 狀態過粗 | 七態狀態機 + transaction + Rules |
| 學生端 `publishRoomSummary` 互蓋 | 停用；教師改聽 players/roles/meta 輕量節點 |
| 父層過寬 `.read` / `.write` | 重寫 rules，權限下放到葉節點 + membership |
| URL `room` 當授權 | membership.roomId 才是授權依據 |
| Anonymous 教師 UID | 保留原型，控制台顯示清除資料風險警告 |

## 2. 保留的現有功能

- `sessions/{sessionId}/rooms/{roomId}` 隔離
- Anonymous Auth、`.info/connected`、connecting/online/reconnecting/offline-readonly/fatal-error/solo-local
- 多人禁止 localStorage fallback；3.5 秒只改提示
- Presence + onDisconnect + server timestamp
- 角色 transaction、欄位 revision、pending / in-flight write
- Apple Pencil / Composition / 本地書寫鎖、語音 append
- Step gate、三人兼任、QR 4001–4008、solo-local、診斷面板

## 3. 新課堂流程

1. 老師建立 Session → `waiting_for_connections`
2. 學生掃 `?mode=student&session=&room=` → Auth → membership → presence → 等候室
3. 老師「開放角色認領」→ `role_selection`
4. 各房認領 → 老師「標記準備開始」→ `ready_to_start`（不自動開始）
5. 老師「全班開始活動」→ `in_progress`（可強制開始，未滿角色房停留提示頁）
6. `paused` ↔ `in_progress`；`completed` → `closed`

## 4. Session 狀態機

合法前進：

- waiting_for_connections → role_selection
- role_selection → ready_to_start
- ready_to_start → in_progress
- in_progress → paused | completed
- paused → in_progress
- completed → closed

允許返回：

- role_selection → waiting_for_connections
- ready_to_start → role_selection

其餘拒絕。僅教師、transaction、Rules 雙重驗證。

## 5. 新 Firebase 資料結構

```
sessions/{sessionId}/
  meta/{ createdAt, createdBy, teacherUid, status, title, updatedAt, statusUpdatedAt, excludedRooms }
  members/{uid}/{ roomId, role:"student", joinedAt, deviceSessionId }
  rooms/{roomId}/          # .read: teacher | member of this room；無父層 .write
    meta/...
    players/{uid}/{ lastSeen, joinedAt, connectionState, ready }
    roles/{roleId}/{ ownerId, claimedAt }
    fields/{fieldId}/{ value, updatedAt, updatedBy, revision }
    updatedAt
```

`roomSummaries`：**不再由學生寫入**；未使用 Cloud Functions 時教師直接聽輕量節點計算。

## 6. Membership

- 學生僅可建立自己的 `members/{auth.uid}`，roomId ∈ 4001–4008，role=`student`
- 建立後不可自行改 roomId
- Rules 以 membership.roomId 決定可讀寫房間
- URL room 只作加入請求

## 7. 教師控制台

- 僅 `isTeacher()`（meta.teacherUid === auth.uid）顯示與執行
- 監聽每房 players / roles / meta（不下載文章全文）
- 按鈕均走 `teacherTransitionTo` transaction
- 警告：請勿清除本機網站資料，否則可能失去本課堂管理權
- **非正式生產級教師登入**；建議日後 Email/Password、Google、Microsoft 或 custom claims

## 8. 責任邊界

- `hkpark-cloud.js`：常數、SESSION_STATES、轉換表、驗證 helpers、deviceSessionId（無秘密）
- `index.html`：DOM、listener、transaction、教師／等候室 UI
- 腳本順序：firebase-app → auth → database → hkpark-cloud.js → 主程式

## 9. 測試

### Emulator Rules

```bash
npm install
npm run test:rules
```

### 40 連線壓力測試（1 老師 + 39 學生 = 40）

```bash
node scripts/classroom-load-test.mjs \
  --apiKey=... \
  --databaseURL=https://sppcs-cd51e-default-rtdb.asia-southeast1.firebasedatabase.app \
  --projectId=sppcs-cd51e
```

Cursor 環境若無有效 Firebase 憑證：**標示未執行**，不得宣稱通過。

## 10. 實機 iPad 驗收清單

1. 老師建立新 session  
2. 8 個 QR 含正確 session 及 room（`mode=student`）  
3. 兩部 iPad 掃同一組 QR  
4. 顯示相同課室及房間  
5. 學生先停留等候室  
6. 未開放不能認領  
7. 老師看到兩部在線  
8. 老師開放角色認領  
9. 學生無需重新整理即見角色  
10. 同時按同一角色僅一方成功  
11. 老師開始活動  
12. 同房同步進入遊戲  
13. 不同房間不互相跳頁  
14. Apple Pencil 輸入不消失  
15. 遠端更新不覆蓋正在寫的字  
16. 語音加到文末  
17. 未滿 20 字顯示欠字  
18. 未選 2 感官顯示原因  
19. Step pills 不能繞過驗證  
20. 關 Wi‑Fi 10 秒顯示重連  
21. 斷線不建本機多人房  
22. 恢復後同一 session／room  
23. 鎖屏 60 秒回前景 presence 恢復  
24. 暫停後不能寫  
25. 恢復後可寫  
26. 關閉後不能寫  
27. 清除瀏覽器資料風險提示正確顯示  

## 11. 部署步驟

1. 填妥 `FIREBASE_WEB_CONFIG`（`apiKey` / `appId` / `messagingSenderId` 不可為 `YOUR_*`）
2. `databaseURL` 使用：`https://sppcs-cd51e-default-rtdb.asia-southeast1.firebasedatabase.app`
3. 啟用 Anonymous Authentication  
4. `firebase deploy --only database`  
5. 部署 Hosting / GitHub Pages  
6. 老師建立 Session → QR → 依狀態機操作  

## 12. 回滾

1. `git revert` 本分支合併提交，或 checkout 上一版 `database.rules.json` + `index.html` + `hkpark-cloud.js`  
2. 重新 `firebase deploy --only database`  
3. 通知老師建立新 Session（舊 membership／狀態機資料可能不相容）  

## 13. 尚未解決的風險

- Anonymous UID 教師身分非正式生產安全  
- Assist 代填仍偏客戶端旗標；Rules 僅允許角色 owner／教師寫欄位  
- 無 Cloud Functions 時無伺服器端 summary 聚合  
- 教師清除網站資料即失去管理權  
