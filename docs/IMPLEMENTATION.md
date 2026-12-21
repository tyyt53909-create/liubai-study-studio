# v0.3 實作語義

工作位置：使用者既有本機 `to do studio`；GitHub為完成本機驗證後的同步目的地。原始v0.2文件中的遠端倉庫是來源基準，不建立第二套開發專案。

## v0.3 增量

- `003-daily-workflow.sql`：Task subject_id／estimated 可空，remaining 仍為數值，未估時以 estimated=null 區分；Topic 不能在無科目時存在。原資料原值不回填。
- Plan.remind_at_start 舊資料預設 false，Reminder.source 預設 manual。Plan 的 AFTER UPDATE trigger 在同一交易替換／撤銷 fixed 提醒，因此開始學習自動轉 DAY 的既有流程也不會留下連結提醒。手動提醒 API 解除到點連結，計劃保持原時間。
- 新選 FIXED 預設提醒 true；原 FIXED 省略選項時保留原選擇。相同安排保存不重建 Reminder、不重複 PLAN_CHANGED；僅切提醒開關不產生假改期事件。
- Quick Capture 仍用 POST /tasks，只需 title；PATCH 一次更新指定欄位，補科目與 Topic 不會因逐欄更新造成中間狀態外鍵錯誤。未分類已開始任務可補科目，已分類且有 Session 的歷史分類保護保持。
- 首次補估時會先保存 live interval，再以有效累積時間計算剩餘，避免重扣；原估時清空時 remaining 歸零但 UI 顯示未估時，實際時間不變。
- POST /tasks/:id/copy：僅已完成 Task 可建立 follow-up／again。交易只插入新 Task 和 UNSCHEDULED Plan，新事件只有自己的 CREATED；原 Task／Session／Event 完全不動。
- Archive search 用參數化的字面子字串比較，先在所有已結束 Task 中篩選，再 LIMIT/OFFSET；搜尋改變重設前端分頁，不把 %／_ 當 wildcard。
- Workflow.tsx 僅封裝共用改期／下一步操作，沿用既有前後端模組與框架；未導入 Migration framework、CI、Exam 或 AI。

## 專注、續讀備註與手動時段

- `007-focus-sessions.sql`：`sessions.note`（最長 200 字）與 `sessions.source`（`TIMER`｜`MANUAL`）。手動補錄直接寫入已結束 Session 與對應 Interval，因此實際分鐘、今日容量、考試已投入時間與上次學習一覽都沿用既有 Interval／Review 計算。刪除時段會一併移除 Interval 與該 Session 的 Review，並把未完成且已估時任務的剩餘估時加回；Task Event 保持不可變，已刪時段的舊 `session_id` 仍留在事件上。
- 暫停／停止／完成可附帶可選 `note`；進行中也可 `PATCH /api/sessions/:id` 只改備註。`POST /api/tasks/:id/sessions` 接受分鐘，或日期＋開始時間＋分鐘。已結束時段可改分鐘／備註或刪除；進行中時段不能改時長或刪除。只改分鐘時保留結束時間，把開始時間往前或往後移，避免剛補錄的時段一延長就被當成未來。手動補錄的停止事件時間取該時段結束時間。
- `/api/state` 以 `checkpoints` 帶出各任務最近一則非空續讀備註，不把歷史 Session 塞進週期快照。任務詳情按需讀取 `/api/tasks/:id/sessions`。

## 考試準備（Exam）

- `006-exams.sql`：`exams`（title、可空 exam_date／subject_id／note、status active｜archived、created_at／updated_at）與 `exam_tasks`（PK `(exam_id,task_id)`，兩邊 ON DELETE CASCADE）。全部 `IF NOT EXISTS`／`CREATE OR REPLACE`，與其他 migration 同一交易重複執行。任務資料不複製；同一任務可屬多個考試。
- `/api/state` 新增 `exams` 摘要（task_ids、未取消任務數、完成數、已結束區間的實際分鐘）；前端以快照中的 live interval 補上正在計時的部分，剩餘估時由快照中的未完成任務計算。
- `GET /api/exams/:id` 按需載入所有關聯任務（含已完成／已取消，快照不帶）、各任務實際分鐘及上次學習一覽。上次學習取 Review 時間與該科目／Topic 任務計時區間的最晚者，不推斷掌握度。
- `POST /api/exams/:id/tasks` 接受 `{task_id}` 連結既有任務（重複連結回 200、不重複），或接受 Quick Capture 欄位，在同一交易建立 UNSCHEDULED 任務並連結；`DELETE` 只移除關聯。

## 複習工作區（Review cycle）

- `008-review-cycle.sql`：為未完成複習任務與學習區間加上可重跑索引。不新增自動間隔、連續日數或掌握度欄位。
- `GET /api/reviews/workspace` 按需列出到期／今天、即將到來、未安排的複習任務，以及「耐未溫過嘅課題」。上次時間取 Review 與該科目／Topic 實際學習區間的最晚者，從未留下紀錄的課題排在最前。
- `POST /api/reviews/schedule` 由使用者選擇日期後建立 `is_review: true` 的後續任務，保留原科目與 Topic；時間桶依 `subjects.system_key` 判斷英文，不看顯示名稱。可選提醒，預設不提醒。

## 日程與時段

- `009-schedule-blocks.sql`：`schedule_blocks` 以香港日期與 `start_minute`／`end_minute` 記錄一天裡的時段；`schedule_templates` 保存每週重複作息。套用到一天或一週時以 `(template_id, on_date)` 保持 idempotent；改動或刪除單日實例不會改寫範本。任務或科目刪除時，時段上的外鍵改為空白。
- `/api/schedule/blocks` 與 `/api/schedule/templates` 提供建立、按日期範圍讀取、更新、快速移動與刪除；`POST /api/schedule/templates/apply` 套用有效範本。
- `/api/state` 帶出當日 `schedule_blocks` 與全部 `schedule_templates`，讓「今天」能顯示已排時段與今日時間表。

## 學習資料備份與每週回顧

- `GET /api/backup/export` 匯出有版本的學習快照：科目、課題、考試與關聯、任務、安排、子項、學習時段、計時區間、複習、提醒、任務事件、日程時段與固定作息，以及日常設定與介面語言。不包含密碼、登入 session、推送訂閱或提醒 claim token。舊備份若沒有日程欄位，還原時視為空白日程。
- `POST /api/backup/restore` 以 Zod 檢查版本與欄位，並限制備份大小。還原在同一交易內取代學習資料，保留目前登入與密碼；格式錯誤、不支援版本或寫入失敗時整筆回滾，原有資料保持不變。
- 日常設定可下載 `liubai-backup-YYYY-MM-DD.json`，選擇檔案後先看匯出時間與科目、考試、任務、時段、複習數量，再確認還原。
- `GET /api/history/weeks` 以香港時區、星期一至星期日彙總本週及之前三週的實際分鐘、完成任務數，以及各科目目前名稱的實際分鐘。
- `GET /api/history/export.csv` 匯出學習時段：日期、科目、課題、任務、實際分鐘、續讀備註。檔案為 UTF-8 BOM，並處理試算表公式字元。

## 架構與資料

維持React/Vite、Express、PostgreSQL模組化單體。前端按Today、Tasks、TaskDetail、Planning、Subjects、History/Reviews、Settings/Login拆分；共用API、時間、通知與UI context在 `src/lib`。後端按功能拆分路由及服務，bootstrap不再承擔全部功能。

`server/migrations/002-foundation.sql`以同一migration交易新增欄位、事件、認證表、提醒狀態及索引。舊資料不回填推測完成／取消時間；原欄位原值逐行驗證保留。

## 任務與時間

- 香港日期／星期一起算；五種Planning語義保持不變。
- updated_at只在有效變更更新，包含子項、安排、Session狀態；completed_at/cancelled_at在第一次真正終結轉移記錄。
- Task/Plan/Session trigger與原操作同一交易產生不可變事件；相同安排不產生事件，重複終結API直接保持既有狀態。
- CREATED、PLAN_CHANGED、SESSION_STARTED/PAUSED/RESUMED/STOPPED、COMPLETED、CANCELLED可供時間線查詢；Plan保留before/after，Session事件有session_id。
- Task.actual無來源欄位已移除。有效分鐘由已結束間隔SQL彙總＋目前live間隔計算，active session另帶已結束秒數。今日只用今日部分，不重扣跨日歷史。
- 保留單一active session、Pause不計時、Stop/Continue、子項完成門檻與可修訂剩餘估時。
- 局部Task PATCH會排除未提交欄位，避免Zod的建立預設值覆蓋既有Topic／英文桶／原始估時。

## 按需載入

`/api/state`提供科目、Topic、Routine、未完成任務、當週日安排、今日有活動任務，以及可選的當前Task Detail。不傳全部歷史Session/Interval/Review/Event；只帶active session/live interval與所需任務的數值彙總。

History tasks/reviews各自分頁，預設30、最高50。終結任務查詢也分頁；Subject最近10筆及每個Topic最近一次由伺服器查詢。Today不塞歷史統計。本月完成數只查completed_at。

Review仍是獨立學習活動紀錄，不取代Task Event，不推斷掌握度。

## 登入與部署

單一密碼的scrypt hash只在伺服器環境；隨機token以SHA256 hash持久化於auth_sessions。HttpOnly/SameSite=Strict，HTTPS另外使用Secure和__Host前綴；本機不同埠使用不同cookie名稱避免測試環境互相覆蓋登入。登出撤銷當前token；所有私人API在伺服器驗證，Origin/Fetch-Site僅為額外保護。

Linux使用獨立production Compose＋Caddy HTTPS；只有80/443對外，Web/Postgres沒有發布port。PRIVATE_DEPLOYMENT會拒絕HTTP、示例／短資料庫密碼或缺失登入設定。Linux網域未定，未實際部署。

## 提醒

pending → sending（recipient、claim_token、claimed_at）→ delivered；失敗為error。claim在DB交易內排他，保留recipient以便安全重試；30秒可重試同一claim。Push配置後負責新提醒，先前browser claim仍可由原browser完成，避免切換模式後卡住。

Push provider接受只寫accepted_at；Service Worker確認顯示後才寫delivered_at。失效404/410訂閱清理並释放接收端；提醒修改採新id，完成／取消使未送提醒失效，顯示前重新驗證。

Service Worker串行處理poll/Push，共用IndexedDB收據及notification tag；點擊導向 `/?task=<id>`，需要登入時保留目標。正常競爭／重試已有測試；任意OS崩潰跨顯示與收據存檔的極端exactly-once無法保證，見README。

## 驗收狀態

v0.3 本機工程與真人驗收分列於 ACCEPTANCE；v0.2 歷史結果保留在 ACCEPTANCE_V0.2。Linux HTTPS、實體手機背景通知及真人5秒／長期使用尚未驗收，不以本機視窗或自動化結果替代。
