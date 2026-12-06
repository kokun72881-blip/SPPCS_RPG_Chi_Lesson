# SPPCS_RPG_Chi_Lesson

小小導賞員：香港公園尋頁記

## 課堂雲端部署（重點）

1. 填妥 `index.html` 內 `FIREBASE_WEB_CONFIG`
2. Firebase Console 啟用 **Anonymous Authentication**
3. 部署規則：`firebase deploy --only database`（使用 `database.rules.json`）
4. 老師按「🎓 建立課堂 Session」→「📱 QR 課堂分組」
5. 學生掃碼開啟：`?session={課堂碼}&room=4001` … `4008`

詳見 [`docs/CLASSROOM_FIREBASE_STABILITY.md`](docs/CLASSROOM_FIREBASE_STABILITY.md)。

壓力測試腳本（需自備 Firebase API key，未自動宣稱通過）：

```bash
node scripts/classroom-load-test.mjs --apiKey=... --databaseURL=https://sppcs-cd51e-default-rtdb.firebaseio.com --projectId=sppcs-cd51e
```
