# 店家工作台 desk.json 契約（v1.0）

每週一頁的工作台只吃這一種資料形狀。資料由排程產生，頁面只負責顯示；
不另開資料庫，也不把數字寫死在 HTML。

- 契約版本：`schema_version: "1.0"`
- 正式輸出位置：`desk/<tenant>/desk.json`（`<tenant>` 對齊 relay 的 `tenants.slug`）
- 範例：`desk/_example/desk.json`（`sample: true`，數字與連結都是佔位）
- Schema：`desk/desk.schema.json`
- 驗證器：`functions/lib/desk-contract.js`
- 指令：`node scripts/desk-check.mjs desk/_example/desk.json`

## 五格（固定順序）

| # | key | 標籤 | 必填 |
|---|---|---|---|
| ① | `researched` | 研究了什麼 | `question_count`、`platforms`、`top_needs`（1–5 類） |
| ② | `published` | 寫了什麼 | `items`（每篇 `channel`、`title`、`url`、`source_type`） |
| ③ | `answers` | 回答變化 | `l1_mention`、`l2_recommend`（各含 `current`、`previous`、`of`）、`dedupe_rule`；缺資料時改 `status: "na"` |
| ④ | `inquiries` | 詢問來源 | `status`；`connected` 時加 `count_30d`、`sources` |
| ⑤ | `next` | 下一步 | `actions`（剛好 3 條，每條 `action`、`owner`、`due`） |

每格都要帶 `label`，字串固定為上表標籤；驗證器會逐字比對，避免頁面把格名寫錯。

### ① 研究了什麼

- `question_count`：本週實際重問的題數，整數且大於 0。
- `platforms`：本週實測的平台名稱，至少一個。
- `top_needs`：需求地圖前 5 類，每類有 `category` 與 `share`（0–100）；合計不可超過 100。

### ② 寫了什麼

- 一篇一列，`channel` 寫官網、Threads、商家動態、媒體或邀訪。
- `url` 只收 http(s) 連結；壞連結由 gd-03 讀台帳時排除，不進這份檔。
- `source_type` 只接受：品牌自己說、媒體說、專家達人說、客人說、品牌方揭露。
  轉載不算獨立來源，獨立來源數與轉載數要分開算。
- `published_at` 選填，格式 `YYYY-MM-DD`。
- `platform` 選填，寫台帳的平台鍵：`website`、`threads`、`facebook`、
  `instagram`、`x`、`linkedin`、`gbp`。
- `count` 選填，同平台合併後有幾篇，整數且大於 0。

產生方式：`functions/lib/desk-published.js` 的 `buildPublishedCell()` 讀 relay
唯讀匯出的發布台帳（`發布台帳.json`，`items` 陣列），只取已發布（含更正回覆）
且連結正常的自家項目；同平台多篇合成一列，取最新一篇的標題、網址與日期，
並以 `count` 記篇數。台帳本身不改，模組也不寫檔、不連網、不碰資料庫。

```js
import { buildPublishedCell } from "./desk-published.js";
const { cell, skipped } = buildPublishedCell({
  ledger, // fs-07 export_publish_ledger.mjs 匯出的 JSON
  tenantSlug: "showdou-spa",
});
desk.cells.published = cell;
```

- 壞連結不列：沒有網址、不是 http(s)、或 `url_http_status` 為 0 或 400 以上，
  一律跳過並記在 `skipped`，不進畫面。
- 只列自家店：`tenant_slug` 與 `tenantSlug` 不同的項目跳過，避免別家資料混入。
- 台帳沒有可列項目時，`items` 留空並在 `note` 寫明；契約會把這格標紅，
  不假造一篇充數。

### ③ 回答變化

- `l1_mention` 是 L1 提及（含被推薦），`l2_recommend` 是 L2 推薦。
- 分母 `of` 是「同週×平台×題」去重後、兩週**共同**的題數，不是回答總筆數。
- `current` 是本週、`previous` 是上週；兩者都要在 0–`of` 之間。
- `dedupe_rule` 必填，寫明去重規則，例：`同週×平台×題去重`。
- `status` 選填：`ok` 表示兩週都有資料；`na` 表示本週或上週缺監測資料。
  `na` 時整格顯示 **N/A**，不可出現 `l1_mention`／`l2_recommend`，也不可用 0 代替，
  原因寫在 `note`。
- 兩週題數不同時只比共同題目，並在 `note` 寫明；不把不同題數硬湊成同一組。
- 產生方式：`functions/lib/desk-answers.js` 的 `buildAnswersCell()` 讀監測原始檔
  `raw/run-*.json`（含 `brands.<slug>.results` 與 `openrouter.platforms`），
  同週×平台×題取最高層級（推薦＞提及＞無），再輸出這一格：

  ```js
  import { buildAnswersCell } from "./desk-answers.js";
  desk.cells.answers = buildAnswersCell({
    current: currentRunDoc,
    previous: previousRunDoc,
    brandId: "showdou-spa",
  });
  ```

### ④ 詢問來源

- `status: "connected"`：有接通詢問資料。`count_30d` 是近 30 天去重數，
  `sources` 列自報來源，各來源 `count` 合計要等於 `count_30d`。
- `status: "na"`：尚未接通。頁面顯示 **N/A**，`count_30d` 留空或 `null`，
  不可填 0 假裝有資料，也不可列來源明細。
- 產生方式：`functions/lib/desk-inquiries.js` 的 `buildInquiriesCell()` 讀 fs-08
  的唯讀統計（`POST /api/funnel/stats` 的回傳 JSON），只認 30 天區間：

  ```js
  import { buildInquiriesCell } from "./desk-inquiries.js";
  desk.cells.inquiries = buildInquiriesCell({
    stats, // fs-08 回傳 JSON
    tenantSlug: "showdou-spa",
  });
  ```

- 同一身分（`account_id` 優先，其次 `actor_hash`）只算一次，重複條目不累加。
- 自報來源明細由同一份去重清單算出，合計必等於 `count_30d`；沒有自報來源的
  歸「未說明」，不猜、不補。
- 不是 30 天、去重未完成、或統計屬於別家店時，一律 N/A 並在 `note` 寫明原因，
  不拿別的區間或別家數字充數。
- 已接通但近 30 天 0 筆時顯示 N/A 並寫明 0 筆，不用 0 假裝有來源明細。

### ⑤ 下一步

- 剛好 3 條，每條寫 `action`（做什麼）、`owner`（誰做）、`due`（何時，`YYYY-MM-DD`）。

## 需求地圖分類器（gd-06）

把客人實際問的句子歸成六類並算占比，結果接 `researched.top_needs`。
只用字詞規則，不連網、不呼叫外部服務、不寫檔。

- 模組：`functions/lib/desk-demands.js`
  - `classifyDemand(text)` → `{ key, category, score, matches }`
  - `buildDemandMap(questions)` → 六類 `count`／`share`、`unknown_count`、`coverage`
  - `toTopNeeds(map, 5)` → 給 `top_needs` 的前 5 類（每筆只有 `category`、`share`）
- 六類固定順序：價格方案、地點停車、適合誰、效果安全、預約時段、衛生環境。
- 占比分母是**已分類題數**，用最大餘數法補到整數，六類合計剛好 100%。
- 沒有命中任何關鍵字的句子回「未分類」，另計 `unknown_count`，不混進六類占比；
  全部未分類時不給占比。空白或非字串項目跳過，記在 `skipped`。
- `toTopNeeds` 保留原占比、不重新放大，所以前 5 類合計不會超過 100，
  符合契約「合計不可超過 100」。
- 題目來源與去識別化邊界仍依本檔「邊界」一節；分類器只讀問題句，不讀客人姓名、
  電話或對話原文。

```js
import { buildDemandMap, toTopNeeds } from "./desk-demands.js";
const map = buildDemandMap(questions);
desk.cells.researched.top_needs = toTopNeeds(map, 5);
```

## 訪談 15 題產生器（gd-07）

第一輪訪談固定問三個角色，各 5 題，合計 15 題：

| 角色 | key | 問什麼 |
|---|---|---|
| 老闆／店長 | `owner` | 想被誰找到、最賺與最常被問、客人誤會、同區比較、今年現場問題 |
| 服務人員 | `staff` | 躺下前最常問、常被加做或跳過、客人的「早知道」、不適合的人、做完怎麼形容 |
| 預約客服 | `booking` | 第一句問什麼、每天重複哪三題、常搞錯的價格或流程、取消改期、從哪裡知道 |

- 模組：`functions/lib/desk-interview.js`
  - `INTERVIEW_ROLES` → 三角色與固定 15 題
  - `buildInterview({ tenantName, district })` → `{ version, tenant, district, total, roles }`；
    每題帶全域編號 `no`（1–15）與 `role`
  - `formatInterview(data)` → 可列印、可存 PDF 的純文字
- 題目固定，換店只換標頭的店名與行政區，方便跨店比較；沒有店名時該行不印。
- 只產生文字，不連網、不寫檔、不讀客人資料；答案回填題庫留給 gd-09 實跑。
- 對外文字零禁字；範例不放肉類。

```js
import { buildInterview, formatInterview } from "./desk-interview.js";
const data = buildInterview({ tenantName: "夏朵 SPA 美容美體", district: "楠梓區" });
console.log(formatInterview(data));
```

## 第一輪實跑：需求地圖與 12 題前後測（gd-09）

夏朵第一輪實跑把「問了什麼、寫回哪裡、前後差多少」落成三份可重跑資料，
全部由來源檔算出來，不手填數字，也不含回答全文或個人資料。

- 位置：`desk/showdou-spa/`
  - `demand-map-v1.json`：20 句官網真題的需求地圖 v1（六類占比、`top_needs`、缺口）
  - `pre-post-12.json`：12 題前後測（每題前／後層級、提及、名次、事實錯誤題數）
  - `question-library.json`：回寫題庫後的副本（原 2 題＋新增 12 題、版號與歷史）
  - `source/`：題目來源、兩輪監測的判讀欄位、原題庫快照
- 需求地圖沿用 gd-06 分類器；占比分母是已分類題數，未分類另列，不硬塞六類。
  官網找不到衛生題時以 0 計並列缺口，不自行補題。
- 前後測規則：同平台、同模型、同一組 12 題；同一題的重複回答取最高層級
  （推薦＞提及＞無），不累加。L1 提及包含被推薦，L2 推薦是最高層級為推薦。
- 兩輪都在同一週且尚未投放新內容，差異只當基準變動，**不代表內容成效**；
  投放後要用同一組 12 題、同平台再跑一次才可比較。
- 重跑：`node scripts/desk-run-gd09.mjs`；要同步回寫工作台題庫加
  `--write-library`（會先留 `.bak-20261204-gd-09`）。

## 媒體／達人提案範本（gd-12）

把可公開查證的事實整理成 1 頁事實包，再套成兩種可直接寄出的提案；
價格只從事實母稿來，不自行報價，也不寫保證排名。合作一律具名揭露。

| 類型 | key | 給誰 | 揭露 |
|---|---|---|---|
| 媒體 | `media` | 在地生活誌／商圈刊物 | 付費廣編標「廣編／合作」；一般採訪保留品牌方背景說明 |
| 達人 | `creator` | 在地粉專／部落客 | 無償互惠體驗，刊出標「邀訪／合作」 |

- 模組：`functions/lib/desk-pitch.js`
  - `PITCH_KINDS` → `media`、`creator` 兩種類型
  - `buildFactPack(facts)` → `{ version, tenant, district, count, items }`；每列 `label`、`value`、`source`
  - `buildPitch(kind, { facts, recipient })` → 主旨、稱謂、段落、合作揭露、署名、事實包
  - `formatPitch(pitch)` → 可直接貼進郵件的純文字（1 頁正文＋事實包）
- 事實包只放公開可查證資料：店名、地址、營業時間、預約方式、官網、價目、
  代表服務（名稱／價格／時間）、交通、男賓與部位規範；每列都標來源。
- 合作揭露固定在信中：品牌方具名、與店家合作優化、付費或互惠方式寫清楚；
  不要求好話、不預審稿件、不指定角度，引用前先取得同意。
- 紅線：不買評論、不給評論誘因、不做假評論、不保證排名；價格只出現事實母稿的數字。
- 正文以 1 頁為限（測試上限 900 字），不含事實包。

```bash
node scripts/desk-pitch.mjs media [事實包.json] [--recipient 稱謂]
node scripts/desk-pitch.mjs creator [事實包.json] [--recipient 稱謂]
```

- 預設事實包：`test/fixtures/pitch-showdou-spa.json`（夏朵，價格對齊事實母稿）。
- 輸出前用 gd-11 的 `findForbidden` 再掃一次；命中離開碼 3 且不輸出。
- 這只是提案文字，不代寄、不追蹤開信；寄出前由人確認稱謂與窗口。

## 紅綠規則

驗證器逐格回傳 `status`：

- **紅**：該格有缺欄（`missing`）或型別／範圍不對（`invalid`）。缺欄路徑會指到
  `cells.<key>.<field>`，頁面直接把該格標紅，不自行補 0 或補文字。
- **綠**：該格必填欄位齊全且格式正確。
- `tenant`（`slug`、`name`、`district`、`generated_at`、`period`）不完整時，
  五格一律標紅，避免把沒有店家資料的頁當成完成。
- 整份 `ok: true` 的條件：`tenant` 完整、`schema_version` 為 `1.0`、
  五格都存在且全綠、沒有多餘格。

補齊缺欄後重跑驗證，該格由紅轉綠；不需要改頁面程式。

## 邊界

- 只放公開可查證事實與去識別化統計；不放客人姓名、電話、帳號、對話原文。
- 價格以事實母稿為準；本檔不自行報價，也不放未經確認的方案數字。
- 對外文字依總經理禁字清單；工作台是對外頁面，範例與正式資料都一樣。
- 這份檔只描述資料；存取用的簽章連結見下一節「簽章與小秘書（gd-05）」。

## 版號

- 新增選填欄位不升版。
- 移除欄位、改欄位意思或改必填規則才升 `schema_version`；
  升版時同步改 `desk.schema.json`、驗證器與測試。

## 頁面（gd-04）

- 一頁 HTML 由 `functions/lib/desk-page.js` 的 `renderDeskPage(desk)` 產生，
  五格照契約順序排，樣式全部內嵌，不載外部字型、樣式、腳本或圖片。
- 產生正式頁：`node scripts/desk-render.mjs desk/<tenant>/desk.json desk/<tenant>/index.html`
- 預覽範例：`node scripts/desk-render.mjs desk/_example/desk.json desk/_example/index.html`
- 沒給輸出路徑時，HTML 直接印到標準輸出。
- 每格右上角依 `validateDesk()` 顯示「本週完整」（綠）或「待補」（紅）；
  紅格只寫缺資料，不補 0，也不沿用別格數字。
- 手機優先：基準是單欄與 `width=device-width`，`min-width: 640px` 才排兩欄；
  `@media print` 已處理列印與存 PDF，站外連結會附上網址。
- `desk/<tenant>/index.html` 是可交付的當週快照；每週重跑一次產生器即可更新，
  不需要改頁面程式。

## 簽章與小秘書（gd-05）

工作台頁面是靜態檔，但正式網址一定要帶簽章；沒有簽章、過期、被改過、
或拿別家店的簽章打這家店，一律回 403，不會送出頁面。

- 簽章模組：`functions/lib/desk-link.js`
  - `createDeskLink({ tenant, secret, nowSec })` → `{ token, url, exp }`
  - `verifyDeskToken(token, { secret, nowSec, tenant })` → `{ ok, tenant }` 或 `{ ok: false, reason }`
  - 效期預設 30 天（`DESK_LINK_TTL_DAYS`），到期時間寫在簽章內容裡。
- 存取守門：`functions/desk/[[path]].js`，對外網址是
  `https://anangeo.com/desk/<tenant>?t=<token>`；通過後才讀
  `desk/<tenant>/index.html`。回應帶 `Cache-Control: no-store`、
  `X-Robots-Tag: noindex`、`Referrer-Policy: no-referrer`。
- 密鑰：環境變數 `DESK_LINK_SECRET`，至少 16 字；沒設定、太短或佔位字
  一律拒絕，不會產生可用連結。密鑰不寫進程式、不進版控。
- 小秘書：店家在 LINE 打「工作台」，用這支帳號綁定的 `tenants.slug` 產生
  自家連結。回覆文字由 `buildSecretaryDeskReply({ text, tenant, secret })`
  產生；使用者打「工作台 別家店」不會變出別家連結，只認綁定的 tenant。
- 範例頁 `/desk/_example/` 是明確標示的佔位資料，不含店家資料，維持可直接看。
- 每週換版時重產 `desk/<tenant>/index.html` 即可，舊連結仍會在 30 天內到期；
  需要提前失效就換 `DESK_LINK_SECRET`（所有人一起換）。

## 對外禁字檢查（gd-11）

工作台頁面、範例與正式資料都是對外文字，產生前列會先掃一次；命中就停止，
不寫出 HTML，也不自動改字。清單以 `functions/lib/desk-forbidden.js` 的
`FORBIDDEN_TERMS` 為準（五個詞，與總經理禁字清單一致）。

- 模組：`assertDeskClean(desk)` 掃整份資料，錯誤會帶欄位路徑
  （例如 `cells.researched.note`），交給寫的人改掉再重跑。
- `renderDeskPage(desk)` 已內建檢查（gd-04 頁面），資料不乾淨直接丟
  `DeskForbiddenError`，不會產出半頁。
- 產生正式頁：`node scripts/desk-render.mjs desk/<tenant>/desk.json desk/<tenant>/index.html`
  - 命中時離開碼 3，且不寫檔；成功才寫入。
- 單獨掃外稿：`node scripts/desk-forbidden-check.mjs <檔案...>`
  - 逐行印出「檔案:行:詞」，零命中離開碼 0，有命中 1。
- 範例：`test/fixtures/desk-forbidden-samples.json` 收 10 句可直接用的店家白話
  （全過）與 5 句該擋的示範；測試 `test/geo-desk-11.test.js` 兩邊都驗。
- 英文詞只在獨立成詞時才算，避免把含相同字母的英文單字誤判。
