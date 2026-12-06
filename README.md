# SPPCS_RPG_Chi_Lesson

小小導賞員：香港公園尋頁記

## 課堂雲端部署（重點）

1. `index.html` 已填入專案 `sppcs-e099d` 的 Web config
2. Firebase Console（`sppcs-e099d`）啟用 **Anonymous Authentication**
3. 部署規則到此專案：`firebase use sppcs-e099d && firebase deploy --only database`
4. 老師按「🎓 建立課堂 Session」→ 學生掃 QR 進**連線等候室** →「開放角色認領」→「全班開始活動」
5. 學生連結格式：`?mode=student&session={課堂碼}&room=4001` … `4008`
6. 教師模式可加：`?mode=teacher&session={課堂碼}`（權限仍以 `meta.teacherUid` 為準，非只靠 URL）
7. 若 console 提示 Database 區域不符，請把 `databaseURL` 改成 Console 顯示的實際網址

詳見 [`docs/CLASSROOM_FIREBASE_STABILITY.md`](docs/CLASSROOM_FIREBASE_STABILITY.md)。

### 教師身分提醒

目前以建立 Session 的 **Anonymous UID** 識別老師，屬原型測試級別，**非正式生產安全**。請勿清除本機網站資料。正式環境請改用 Email/Password、Google／Microsoft 登入或 custom claims。

## 測試

### Firebase Emulator Rules（32 項）

```bash
npm install
npm run test:rules
```

### 40 連線壓力測試

模型：**1 名老師 + 39 名學生 = 40 個併發連線**

```bash
npm install
node scripts/classroom-load-test.mjs \
  --apiKey=YOUR_KEY \
  --databaseURL=https://sppcs-e099d-default-rtdb.firebaseio.com \
  --projectId=sppcs-e099d
```

未提供有效 Firebase 憑證時腳本會退出並標示**未執行**，不會假裝通過。
