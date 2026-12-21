# GOODLAB 維護交接指南

適用於接手此儲存庫的 AI 與維護者。最後核對程式日期為 2026-12-14。請從專案根目錄閱讀，無須取得前任管理員的聊天紀錄、私人清單或個人帳號。

> **接手第一件事**　確認這次要查什麼、改什麼、是否要發布。先讀工作區指示、這份文件和相關程式。文件記載歷史決策，操作範圍以本次委託為準。只要求分析或預覽時，使用本機假資料，保留正式站原狀。

## 1. 先辨認目前版本

- [原始碼](https://github.com/ntu-goodlab/goodlab-system) · [正式站](https://ntu-goodlab.github.io/goodlab-system/) · [部署紀錄](https://github.com/ntu-goodlab/goodlab-system/actions)
- PR #14（efeefed）已包含歷屆名冊與論文合列。本版加入手動畢業、論文補登、篩選、排序與配套規則。接手時請分開確認下列三個系統的實際版本。
- **暫緩**　不導入 clasp，不建立 Codex 查論文排程，也不要把查論文加入寄信觸發器。只有管理員提出查找要求時才查。既有 GAS 寄信照常保留。

在有 `package.json` 的目錄執行下列唯讀檢查，先辨識未提交工作與目前分支。遠端追蹤分支可能過期，有網路時另查 GitHub 最新 main、Actions 與 Pages 實際部署的 SHA。

```sh
git status --short --branch
git log -1 --oneline
git diff --stat
git diff --cached --stat
git ls-remote origin refs/heads/main
```

保留他人未提交的變更。不要把整個目錄一次加入提交。未追蹤的新文件與測試要逐一確認。若只有舊版文件說某功能已上線，分別檢查以下三處，無法取得的證據標為「未核對」。

| 系統 | 儲存庫裡的來源 | 線上核對位置 |
|---|---|---|
| 網站 | [deploy.yml](.github/workflows/deploy.yml)、Vite 的 dist | Pages 部署 SHA、正式站實際載入的 JS/CSS 與功能 |
| Firestore | [核准制規則](rules/member-approved.firestore.rules)、[正式設定](firebase.production.json) | Firebase 專案 ID、資料庫、目前生效的規則版本和原文 |
| 寄信 | [Code.gs](gas/Code.gs)、[manifest](gas/appsscript.json) | Apps Script 專案編輯器、觸發器、指令碼屬性、執行紀錄 |

**三者獨立更新。** 合併 main 會啟動網站部署。GitHub Actions 沒有同步 Firestore 規則、資料或 Apps Script。網站 Admin、GitHub 維護者、Firebase IAM 與 GAS 執行帳號也是四種獨立權限。

## 2. 在本機重現問題

與 [CI](.github/workflows/validate.yml) 對齊，使用 Node.js 22、npm、Java 21。新 checkout 先跑 `npm ci`。既有工作區先確認依賴狀態，這個指令會重建 node_modules。Windows 若 PowerShell 限制 npm.ps1，可使用 npm.cmd。

```sh
npm run preview:approved
```

預設開啟 [管理員](http://127.0.0.1:8092/?role=admin#/members)、[一般成員](http://127.0.0.1:8092/?role=user#/overview)、[未開通](http://127.0.0.1:8092/?role=guest#/overview)。舊綁定情境用 [恢復測試](http://127.0.0.1:8092/?role=admin&recovery=1#/members)。連接埠被占用時可附加 `-- --port 8095` 並改網址。確認頁首顯示「僅操作本機假資料」再操作。

- [預覽設定](scripts/preview-approved.config.mjs) 沿用 [Firebase 替身](scripts/preview.config.mjs)，資料見 [preview-firebase.js](scripts/preview-firebase.js)。角色參數只供假資料使用。這裡可測畫面和互動，無法證明正式授權正確。
- `npm run dev` 和 `npm run preview` 可能連到真實 Firebase。localhost 只代表網頁位置。不要拿正式成員或帳務做寫入測試。
- [access-mode.js](src/access-mode.js) 在建置時決定模式，缺少設定會採 legacy。正式建置明確指定 approved。勿用 legacy 解決登入問題。
- [firebase.js](src/firebase.js) 讀取 VITE_FIREBASE_*。比對專案 ID 時只看需要的欄位。瀏覽器程式、VITE_*、public/、dist 與 source map 都可能公開。不得放入名冊匯出、私人清單、服務帳戶金鑰或登入憑證。

## 3. 找到正確的修改位置

入口為 [index.html](index.html) 載入 [src/app.js](src/app.js)。先追路由、角色允許頁、即時訂閱、render 與儲存事件。根目錄另有舊 JS，修改前確認有被入口引用。全站樣式在 [style.css](style.css)，手機導覽在 [mobile-navigation.js](src/mobile-navigation.js)。

| 工作 | 主要程式（相對於 src/） | 必須一起檢查 |
|---|---|---|
| 登入、申請、角色 | approved-auth.js、approved-session.js、approval-state.js、approved-member-access.js | Rules、登出後清除訂閱、降權後舊畫面和寄信名單 |
| 成員、畢業、論文 | members.js、member-directory.js、thesis-directory.js、theses.json | 名冊同步、同名、學位、一般成員可見欄位 |
| 總覽、公告、行事 | dashboard.js、overview-board.js、board-ui.js、week-summary.js、week-detail.js、routine.js、routine-schedule.js | GAS 週報、跨週日期、公告與行事的可見條件 |
| 值日、代做 | approved-duty.js、approved-duty-access.js、duty-rotation*.js、duty-schedule.js、duty-assistance*.js、duty-history.js、duty-supplies.js | 週次、原輪值者、實際執行者、交接事件、寄信 |
| 儀器、產編、盤點 | instruments.js、asset-search.js、inventory.js、inventory-import*.js | 日常名稱與登記名稱、關聯、舊資料和封存 |
| 維修 | logs.js、week-summary.js | 結案狀態、處理內容、日期、總覽和週報 |
| 公積金 | accounting.js、accounting-calculations.js | 支出正負號、歸還日、未還總額、Admin 限制 |
| 聘僱與匯出 | employment*.js、spreadsheets.js | projects、employments、跨月草稿、個資與匯出範圍 |

延續現有繁中用語與版面。手機常用入口為總覽、值日生、報帳、Log 回報、其他，按角色調整。維持桌機和手機操作順序，重要提交動作靠近需核對的欄位。避免無用途的口號、裝飾表格與投影模式。較長的彈窗要檢查捲動、底部按鈕、鍵盤焦點及小螢幕換行。

## 4. 身分與資料邊界

**登入 Google 只證明帳號身分。** 查權限時一起閱讀 [正式規則來源](rules/member-approved.firestore.rules)、[工作階段](src/approved-session.js) 與 [成員交易](src/approved-member-access.js)。隱藏選單、前端角色、自填學號與歷史論文均不授予資料權限。

1. 新帳號先送出本人申請 `access_requests/{uid}`。管理員向本人核對學號與 Google 帳號，在成員頁核准為 User。需要管理權限時另行調整。
2. 規則要求已驗證 Google 登入、`member_access/{uid}` 對應的 student_id、email、role，與 `members/{studentId}` 的 Student_ID、Google_UID、Google_Email、Role、Active 狀態一致。Admin 也要先符合成員條件。舊 admins 集合不作為升權入口。
3. 核准、轉移、停用與改角色走原有交易。依操作同步成員、授權與精簡名錄，避免只改一份文件。核對有另一個可用的管理帳號再交接原管理權。避免更改自己的授權導致失去管理入口。
4. 已綁定卻沒有授權時，先看本人申請與舊 UID、信箱是否一致。相符才走[舊綁定恢復](docs/APPROVED_BINDING_RECOVERY.md)。已離校者恢復須明確確認。資料衝突先查證，勿刪綁定重試或任意補造 UID。

| 資料 | 核准制的存取重點 |
|---|---|
| members、member_directory | 完整名冊只有 Admin 可列舉。一般成員可讀自己的完整資料與精簡名錄。新增欄位要同時檢查名錄白名單與敏感性。 |
| logs、instruments | 核准成員可讀，只有 Admin 可新增、修改、刪除。匿名和已登入 Guest 均不可讀。 |
| inventory、inventory_archive | 核准成員可看產編，普通成員只可做規則允許的盤點更新。封存限 Admin。 |
| bulletins、routines | User 查詢須限制 published 或 visible_to_users 為 true。不要先取全部再由前端過濾。 |
| accounting、projects、employments | 讀寫均限 Admin。避免透過總覽、匯出與報錯訊息外洩。 |
| duty_rotation、duty_assignments、duty_records | 核准成員可讀。寫入須依週次、身分與狀態轉換逐項驗證。 |
| duty_requests、duty_events | 代做請求限當事人或 Admin 讀取，交接事件只有 Admin 可讀。 |

遇到 `Missing or insufficient permissions` 時先辨識失敗的操作、路徑、查詢條件、模式與生效規則版本。檢查是否有交易中另一筆寫入被拒、舊分頁仍訂閱或使用者狀態已改。在模擬器重現合法成功與非法拒絕兩條路徑。不要用「任意已登入使用者」繞過問題。若懷疑權限過寬，保留規則版本、時間與可用稽核紀錄，分開描述可能暴露和已確認存取。

## 5. 業務邏輯與回歸情境

- **值日**　台北時間週一為週次起點。getDutyRoster 只納入 Active、Master 且非 Admin 的成員，依名冊排序。一般週次自動延續，無須每週管理員批准。檢查 scheduled_to（原排班）和 assigned_to（實際負責）。原輪值者請人代做，被指定者接受後才交接，保留進度，只涵蓋當週。未完成且原輪值者仍在名單時依 nextDutyAssignment 順延原輪值者。測試拒絕、取消、重複接受、跨週、已提交和同時修改。核對歷史與通知對象。
- **公告與行事**　首頁兩種視角使用同一份版面。台北今天至第 30 天含首尾，固定 Meeting 與無日期公告按公開和下架設定。行事採 next_due，內容寫在 description。一次性行事只填預定日期，完成時才記錄 last_done。公告採 event_on，不提供新增與行事的關聯。舊 routine_id 保留跟隨日期，首頁僅留行事的編輯筆，需要修改舊公告可到「公告」分頁，也可手動改為獨立公告。舊公告未設 event_on 時辨識標題開頭的年月日。新表單可清空日期改為一般公告。日期只決定首頁呈現，成員讀取權仍依 published 和 visible_to_users 管理。未公開或遠期公告到「公告與行事」的「公告」頁籤編輯。週報行事保留七日提醒與逾期清單。
- **週報**　總覽本週從週一至今天，上週為完整週一至週日。維修區分新回報、舊案更新與目前未結案。帳務區分期間新增、期間還款與目前待還。比較週報時固定同一台北時間，檢查寄出後變動、舊日期格式、列表上限與資料可見性。改耗材時同步比對 duty-supplies.js 與 GAS 的 DUTY_SUPPLY_NAMES。
- **儀器與產編**　用 Linked_Property_IDs 對應 Property_ID。報帳要能從常用名找到登記名稱、產編。盤點時維護位置與備註。測試一機多產編、未連結及重複關聯，不用模糊名稱直接覆蓋關聯。
- **畢業與論文**　畢業由管理員手動決定。檢查離校後授權、輪值與通訊名單。公開論文只提供書目，不建立帳號。管理員要求補登時才依 [AI 論文查找說明](docs/AI_THESIS_HANDOFF.md) 操作，並查閱 [來源紀錄](THESIS-SOURCES.md)。認定同人需核對學位與身分。同名、延後公開原因未明或缺永久連結時先保留待查。補登版以 Alumni 對應學位缺書目動態篩選，毋須把待查人名寫入程式。手動帶入書目後仍須核對和儲存。

## 6. GAS 寄信交接

在正確的 Apps Script 專案比對線上程式與 gas/ 兩個檔案。核對 Asia/Taipei、指令碼屬性 FIREBASE_PROJECT_ID、GOODLAB_SITE_URL、執行帳號對 Firestore 的 IAM 與寄信權限。程式透過執行帳號的 OAuth 存取 Firestore，需另查權限。approvedRecipients_ 核對 Active 成員和 member_access。週報、週四提醒和行事提醒寄到 Google_Email。僅值日完成通知由 dutyCompletionEmails_ 優先使用名冊 Email 中與本人學號相符的台大信箱，否則回到核准的 Google_Email。每人選一個地址，去重後用密件副本寄送。

| 處理函式 | 預期頻率（台北） | 核對重點 |
|---|---|---|
| checkRoutineReminders | 每小時，08 時起檢查 | 當天與 7 天後的未完成行事。公開寄給核准的 Active User 和 Admin，未公開僅 Admin。公告與固定 Meeting 不寄。 |
| checkWeeklyAdminReport | 週一 08 時段 | 已核准 Admin、上週資料、目前未結項目 |
| checkDutyReminder | 週四 22 時段 | 未完成、代做或順延時的實際負責人 |
| checkDutyCompletionNotification | 每 15 分鐘 | 已核准在學學生名單、提交狀態、週次及防重寄標記 |

1. 每 15 分鐘只查上週與本週未標記的 duty_records 文件。已送出或 pending 的週次不重查。確認已提交才讀完整成員、授權清單及下一週排班。HTTP 429 要核對 Firestore 配額，不能當成未提交、清空防重寄標記或反覆重跑。verifyLaunchReadiness() 可核對預計寄送人數和台大地址數，不能證明收件成功。
2. 先看執行紀錄，再用 showAutomationStatus() 檢查觸發器、配額與最近成功／錯誤。verifyLaunchReadiness() 會讀資料核對設定，不寄信。不要把含識別資料的執行紀錄貼進公開 issue。
3. **test…ToMe 函式可能真的寄信給前任。** 先檢查 TEST_RECIPIENT_EMAIL、實際 To/Cc/Bcc 及信中資料。取得寄信授權後才測試。check… 函式也可能正式寄出。
4. 修改前保留線上版本與觸發器清單。獲准後用 Apps Script 編輯器同步必要變更，保持儲存庫副本一致。原三種觸發器仍有效時，新增行事提醒只需在授權後執行 installRoutineReminderTrigger()，再核對四種函式各有一筆。installTriggers() 會先刪除再重建目前帳號可見的四種受管觸發器，removeManagedTriggers() 會移除它們。
5. 換帳號時由新舊管理者分別核對各自建立的觸發器、授權、交接時間與寄信紀錄。先確認新帳號可接手，安排切換並避免兩邊重複執行。核對下一次排程結果後才結束交接。
6. 若 DUTY_COMPLETION_SENT_ 的週次或 ROUTINE_REMINDER_ 的收件人停在 pending，先核對寄件備份與執行紀錄，無法確定是否寄出時不要清除標記或重送。詳見 [GAS 設定](docs/GAS_SETUP_GUIDE.md)。

## 7. 驗證、發布與復原

在專案根目錄依序執行。兩套規則測試共用本機 8085，請勿平行跑。模擬器只用 demo-goodlab-security，準備失敗時查 [本機驗證](docs/LOCAL_VALIDATION.md)，不要改接正式資料庫。

```sh
npm test
node scripts/prepare-rules-emulator.mjs
npm run test:rules
npm run test:rules:approved
git diff --check
```

正式模式建置選用符合目前 shell 的指令。

```powershell
# Windows，在新的 PowerShell 工作階段執行
$env:VITE_ACCESS_MODEL = 'approved'
npm.cmd run build
```

```sh
# macOS / Linux
VITE_ACCESS_MODEL=approved npm run build
```

確認 dist 路徑以 /goodlab-system/ 為基底，沒有私人檔案。桌機與手機分別驗證 Guest、User、Admin 的可見內容、儲存、取消、空資料及重整。權限變更另跑升降權、解除綁定、登出後切換帳號與資料清除。測試結果按實際執行回報，保留未測範圍。

### 經授權發布

1. 記錄變更範圍、目前 Pages SHA、規則版本與原文、需更動的 GAS 版本。資料遷移另備份受影響文件、列出筆數及回復方案，備份放在受限位置。先確認必要的服務權限與目標專案。
2. 核對新舊前端與新舊規則的相容性。例如新增名錄書目欄位，先測舊前端能否在新規則下繼續操作，再上相容規則、後上新版網站。若任一順序會造成資料外洩或覆寫，先拆成相容版本與後續收斂步驟。
3. 只在確定要發布規則時執行下列範本。替換專案 ID，核對 firebase.production.json 指向 rules/member-approved.firestore.rules。根目錄 firestore.rules 是另一套測試來源。發布後比對生效原文與版本。

```sh
npx firebase deploy --only firestore:rules --config firebase.production.json --project "REPLACE_WITH_VERIFIED_PROJECT_ID"
```

4. 網站用小範圍分支與 PR，比對 diff、等待驗證。合併 main 後再等 Deploy Vite App to GitHub Pages 完成。核對部署 SHA、正式網址、載入資源、角色與本次修正。若 GAS 也有變更，另依第 6 節執行與驗證。
5. 發布後分別記錄網站、規則、資料、GAS 哪些已改、哪些維持原狀。只改文件時通常只需檢查連結、指令與差異，不必操作正式服務。

### 出問題時

| 症狀 | 優先處理 |
|---|---|
| 本機正常、正式站仍是舊畫面 | 對照 main、部署 SHA、資源檔名、快取與 approved 建置。必要時用 revert PR 回到已驗證的相容版本，避免覆蓋其他人的提交。 |
| 發布後使用者被拒或權限異常 | 先停止受影響的變更，核對規則與資料狀態。經授權恢復已驗證安全且相容的規則。避免回到允許 Guest 讀取的舊版。 |
| 批次資料寫錯 | 停止後續寫入，比對受影響 ID、備份與期間新增資料。先列出修復差異再回填，避免覆蓋他人後續修改。回退網站不會還原資料。 |
| 郵件重複或未收到 | 查執行帳號、重複觸發器、錯誤、配額、核准名單與週次標記。必要時經授權暫停受影響觸發器、恢復程式並再次核對。 |

## 8. 每次交接留下什麼

在此文件更新長期架構、權限、排程或發布方式。個別待辦、真實名冊及私有部署識別資訊留在管理員可控的位置。需要把工作交給下一位 AI 時，用下列格式留下能獨立核對的摘要。

```text
日期與時區、需求與未授權範圍
分支、提交、尚未提交的檔案
已完成的行為變更與保留的業務決策
實際執行過的測試、結果、尚未驗證的部分
Pages / Firestore 規則 / 資料 / GAS 各自的發布狀態與證據
已知風險、可用的復原版本、下一步與需要誰決定的事項
```

## 管理員使用說明 → 學生示範

- 先執行 npm run build，再執行 npm run preview:approved，以 ?role=admin 開啟本機預覽。正式站使用已核准的 Active Admin 身分，沒有網址切換身分的功能。
- 每次 build 都由 scripts/student-demo.mjs 以同一份頁面與程式建置 dist/student-demo.json。這是公開靜態資源，僅入口限管理員，禁止放入正式帳戶或非公開資料。src/demo-entry.js 使用獨立 sandbox，禁止開放 allow-same-origin。示範使用 preview-firebase 假資料和公開論文，退出即清除，不會登入 Google、寄信或寫入正式資料。
- 改動登入、值日或導覽時，確認建置保護檢查通過，並實測新生 r15999001 申請與核准、論文搜尋、林同學邀請陳同學而後切換回覆、進度保留與執行紀錄、退出回到原帳號。另確認 User 和 Guest 無入口。示範情境與測試資料仍須配合新流程維護。

- 正式 Firestore 另有獨立維護的規則。發布前先比對線上版本，保留主線未包含的區段，通過合併後的模擬測試再發布。勿直接覆蓋整份規則。
