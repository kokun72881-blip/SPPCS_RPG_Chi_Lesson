# 小小導賞員：課堂 Firebase 穩定性修復說明

## 1. 根本原因分析

| 根因 | 影響 |
|------|------|
| 全域路徑 `game_1/rooms` 無課堂隔離 | 不同班／節次互相覆蓋 4001–4008 |
| Firebase 逾時／寫入失敗即 `initLocalFallback()` | 40 部 iPad 分裂成雲端＋本機兩套真相 |
| 大廳監聽整棵 `rooms` 全文 | 任一組寫作即令全班重新下載 8 房文章 |
| `clientId` 來自 sessionStorage | 鎖屏／換分頁／清資料後身份漂移 |
| 角色認領用「先讀後寫」`update` | 雙人同按同一角色可同時成功 |
| 欄位字串直接覆寫 | 無 revision，易空白覆蓋／無聲最後寫入者勝出 |
| `activeRoomRef.off()` 無 callback | 可能拆掉其他必要 listener |
| `Date.now()` 作跨裝置時序 | iPad 時鐘偏差造成先後判斷錯誤 |
| `disabled` 按鈕靜默 | 學生不知缺字／缺感官原因 |

## 2. 新資料結構

```
sessions/{sessionId}/
  meta/{ createdAt, createdBy, teacherUid, status, title, updatedAt }
  roomSummaries/{roomId}/   # 大廳輕量：playerCount, started, phase, claimedCount, updatedAt
  rooms/{roomId}/
    meta/{ started, startedAt, phase, selectedStation, activeStep, completedStation, revision }
    players/{uid}/{ lastSeen, joinedAt }          # ServerValue.TIMESTAMP
    roles/{roleId}/{ ownerId, claimedAt }         # transaction 於 roles 父節點
    fields/{fieldId}/{ value, updatedAt, updatedBy, revision }
    updatedAt
```

QR：`?session={sessionId}&room={roomId}`（room 僅在同一 session 有效）

## 3. 狀態機設計

```
connecting → online
connecting → offline-readonly   (≈3.5s 仍未連上；持續重試，不轉 local 多人)
online → reconnecting           (.info/connected = false 或寫入失敗)
reconnecting → online
reconnecting → offline-readonly
offline-readonly → online|reconnecting
* → fatal-error                 (SDK／Auth／設定錯誤)
teacher solo → solo-local       (唯一允許本機房間)
```

多人房間在 `connecting|reconnecting|offline-readonly|fatal-error` 時：暫停認領／重置／出發／選景／跳步；文字草稿保留於記憶體 pending，恢復後依 revision 安全送出。

## 4. 修改的函式清單

- `initSyncEngine` / `setConnectionState` / `attachConnectedListener`
- `createTeacherSession` / `adoptSession` / `buildClassroomJoinUrl`
- `joinRoom` / `leaveRoomQuietly` / `remountActiveRoomListener` / `establishPresence`
- `attachSummaryListener` / `publishRoomSummary`
- `toggleClaimRole` → `claimRoleWithTransaction` / `releaseRoleWithTransaction`
- `updateRoomAtomic`（移除 local fallback）
- `handleLocalFieldInput` / `flushFieldSync` / `commitFieldWrite` / `flushPendingFieldWrites`
- `handleLaunchExpeditionClick` / `resetCurrentRoom`（教師專用）
- `advanceActiveStep` / `validateStepGate` / `explainNextStepBlockers` / `setNextButtonReady`
- `normalizeRoomData` / `serializeRoomForCloud` / `createDefaultRoomData`
- UI：建立 Session、重連橫幅、診斷面板、QR 含 session

## 5. unified diff

見 Git PR diff（`index.html`、`hkpark-cloud.js`、`database.rules.json`、`firebase.json`、`scripts/classroom-load-test.mjs`、本文件）。

## 6. Firebase Web App config 填寫位置

檔案：`index.html` 常數 `FIREBASE_WEB_CONFIG`

```js
const FIREBASE_WEB_CONFIG = {
  apiKey: 'YOUR_API_KEY',
  authDomain: 'sppcs-cd51e.firebaseapp.com',
  databaseURL: 'https://sppcs-cd51e-default-rtdb.firebaseio.com',
  projectId: 'sppcs-cd51e',
  storageBucket: 'sppcs-cd51e.appspot.com',
  messagingSenderId: 'YOUR_SENDER_ID',
  appId: 'YOUR_APP_ID'
};
```

步驟：
1. Firebase Console → Project settings → Your apps → Web app
2. 複製 apiKey / appId / messagingSenderId 等填入
3. Authentication → Sign-in method → 啟用 **Anonymous**
4. Realtime Database → Rules 部署本 repo 的 `database.rules.json`
5. （建議）Hosting：`firebase deploy --only hosting,database`

## 7. Realtime Database Rules

完整內容見 repo 根目錄 `database.rules.json`。

部署：

```bash
firebase deploy --only database
```

重點：
- 預設拒絕；僅 `sessions/{sessionId}` 對已登入者開放
- `roomId` 僅 `4001`–`4008`
- presence 僅能寫自己的 `players/{uid}`
- 重置／結束 session 依賴 `meta.teacherUid`
- 欄位字串長度上限 8000；revision 遞增

## 8. 測試腳本

```bash
npm i firebase
node scripts/classroom-load-test.mjs \
  --apiKey=YOUR_KEY \
  --databaseURL=https://sppcs-cd51e-default-rtdb.firebaseio.com \
  --projectId=sppcs-cd51e
```

腳本涵蓋：40 client、8 房、併發認領、3 分鐘欄位 transaction 寫入、重連樣本、角色一致性檢查。  
**本 Cursor 環境未執行真實 40 client 測試，不得宣稱壓力測試已通過。**

## 9. 手動 iPad 驗收清單

1. 老師填妥 Web config、啟用 Anonymous、部署 rules  
2. 老師按「建立課堂 Session」→ 取得課堂碼  
3. 開啟 QR 課堂分組 → 確認連結含 `session` 與 `room`  
4. 兩部 iPad 掃同一組 QR → 同房角色認領；同時按同一角色僅一方成功  
5. 關掉網絡 10 秒 → 顯示重新連接／離線唯讀；恢復後草稿可送出且不空白覆蓋  
6. 首次載入節流（慢網）>3.5 秒 → 不得進入本機多人房  
7. 鎖屏 60 秒回前景 → presence 重建、可繼續寫  
8. 非老師看不到／無法成功重置房間  
9. 下一步未達標時按鈕仍可點，並顯示欠字／欠感官原因  
10. 診斷面板顯示 connection、session、uid 末 6、pending writes

## 10. 尚未解決的風險

- Anonymous Auth 無法證明「真人是老師」；教師權限以建立 session 的 uid 為準（課堂碼外洩即有教師權）  
- 無 Cloud Functions 時，斷線後角色不會自動釋放（避免誤刪重認領）；依賴教師重置或自行取消  
- Rules 對 `roles` 父節點 transaction 無法完美表達三人兼任的全部語意，仍仰賴客戶端 transaction  
- 真實 40 機課室壓力需在填妥 config 後執行 `classroom-load-test.mjs` 才算驗證  
- `YOUR_API_KEY` 未填前多人模式會 `fatal-error`（預期行為）
