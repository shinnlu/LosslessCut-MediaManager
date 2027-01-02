# 媒體管理（Media manager）開發說明

「媒體管理」是這個 fork 自己加的功能，上游（mifi/lossless-cut）沒有。這份文件說明它的架構，以及它動到了哪些上游檔案，給以後合併上游（`git merge origin/master`）或修改相關程式時參考。

使用者看得到的功能說明在 [docs/features.md](docs/features.md) 的 Workflow 段落。

## 架構

```
Renderer                                         Main process
──────────────────────────────────────           ─────────────────────────────────────
mediaManager/MediaManager.tsx  (畫面)   ─┐
components/SegmentTagsPanel.tsx (標籤框) ├─ mainApi.mediaLibrary*() ──►  index.ts: getMediaLibrary()
hooks/useSegmentsAutoSave.ts  (存檔)    ─┘      (remoteApi IPC)           └► mediaLibrary.ts (node:sqlite)
App.tsx  (開檔、關檔、合併、切換畫面)                                          └► fingerprint.ts (zlib.crc32)
```

### 新增的檔案（上游沒有，合併時不會衝突）

| 檔案 | 用途 |
|---|---|
| `src/main/mediaLibrary.ts`（+test） | 資料庫：media／segments／tags／segment_tags／media_tags／tag_categories／settings 七張表，schema 版本記在 `PRAGMA user_version`。路徑存成相對於開啟目錄的路徑，並從舊的單一資料庫匯入（`importFromLibrary`） |
| `src/main/fingerprint.ts`（+test） | 快速指紋：`大小:CRC32(開頭、中間、結尾各 1MB)` |
| `src/common/simpleTags.ts`（+test） | 簡單標籤：片段 tags 裡 key 為 `#名稱`、value 為 `''` 的項目。.llc 格式不用改 |
| `src/renderer/src/mediaManager/MediaManager.tsx`（+css） | 媒體管理畫面：目錄樹、檔案清單、標籤搜尋、預覽、合併 |
| `src/renderer/src/mediaManager/librarySave.ts`（+test） | 什麼時候要把編輯器的片段寫進資料庫（純函式，有測試） |
| `src/renderer/src/mediaManager/mergeSegments.ts`（+test） | 合併片段時的 ffmpeg 參數、章節、格式相容檢查 |
| `src/renderer/src/mediaManager/renameMedia.ts`（+test） | 影片改名時，哪些圖片和附屬檔要一起改、改成什麼（純函式）。實際改名在 `util/moveFiles.ts` 的 `renameFiles` |
| `src/renderer/src/mediaManager/renameTag.ts`（+test） | 改 .llc 內容裡的標籤名稱（純函式）。實際讀寫在 `edlStore.ts` 的 `renameTagInLlcProject` |
| `src/renderer/src/components/SegmentTagsPanel.tsx` | 「待匯出的段落」右邊的標籤框，依分類分組 |
| `src/renderer/src/components/TagCategoriesDialog.tsx` | 「標籤分類」對話框：新增、改名、刪除、排序 |
| `src/renderer/src/hooks/useTagCategories.ts` | 讀取標籤和分類，以及右鍵選單的「分類」子選單。標籤框、媒體管理、分類對話框共用 |
| `src/renderer/src/hooks/useMediaTags.ts` | 讀取一支影片的影片標籤。標籤框和媒體管理的預覽共用 |
| `src/renderer/src/util/mediaLibrary.ts` | 讀取資料夾內容（一層） |

### 資料庫位置

- 位置是 `<開啟目錄>/.losslesscut/media-library.sqlite`，在 Windows 上會設成隱藏資料夾。每個開啟目錄各有一個資料庫。
- `src/main/index.ts` 的 `getMediaLibrary()` 會讀 config 的 `mediaManagerLastDir`。換目錄時，會關掉舊的資料庫，再開新的。
- 第一次在某個目錄建立資料庫時，會把舊版放在設定資料夾的 `media-library.sqlite`（`configStore.getConfigDir()`）中，屬於這個目錄的資料複製過來。

### 預覽的播放狀態

- 使用者在預覽按下播放或暫停後，狀態會存在資料庫的 `settings` 表（`previewAutoPlay`），之後點選的影片照這個狀態決定要不要自動播放。每個開啟目錄各自記錄。
- 片段播到結尾、影片播完、切換影片和關閉程式時，瀏覽器也會觸發 `pause` 事件，`Preview` 必須略過這些情況，不能記成使用者暫停。

### 標籤分類與改名

- 一個標籤最多屬於一個分類（`tags.category_id`）。沒有片段使用的標籤會自動刪除，但有分類的會保留。
- 標籤名稱存在兩個地方：資料庫和影片旁的 `-proj.llc`。改名時兩邊都要改，不然從別的方式開檔時，.llc 的舊名稱會存回資料庫。
- 「在此影片改名」（標籤框）先改編輯器裡的片段，由自動儲存寫入，再改資料庫（影片標籤只在那裡）。其他改名走 App.tsx 的 `renameTag`：**先改編輯器裡的片段**，再改資料庫，最後改 .llc。順序反過來的話，延遲中的自動儲存會把舊名稱寫回去。

### 影片標籤

- 標籤也可以屬於整部影片（`media_tags`），和片段標籤共用 `tags` 表，所以分類和改名都通用。
- 影片標籤**只存在資料庫**，不寫進 `-proj.llc`，因此只有資料庫裡的影片能加，也不經過 `useSegmentsAutoSave`。增減走 App.tsx 的 `addMediaTags`、`removeMediaTag`，會立刻寫入。
- 搜尋時，片段視為也有影片的標籤，但自己至少要符合一個。影片自己的標籤符合時，另外列一筆「整部影片」（`SearchResult.segmentIndex` 為 `undefined`）。
- 檔案還沒加進資料庫時，不能在媒體管理加標籤。不要改成在那時呼叫 `resolveMedia`：索引只會替自己新增的檔案匯入 .llc。

### 舊版的 CSV 專案檔

- 很舊的版本把片段存成 `<影片>-llc-edl.csv`，上游已經不再讀取。這個 fork 在開檔時（App.tsx 的 `tryFindAndLoadProjectFile`）和媒體管理索引時（`importProject`）會自動找，並轉成 `-proj.llc`。邏輯在 `hooks/useOldCsvProjects.ts`、`util/oldCsvProject.ts`（+test）和 `edlStore.ts` 的 `convertOldCsvProject`。
- 資料庫裡已經有片段，或已經有 .llc 時不轉換，舊資料才不會蓋掉新的。關閉自動儲存專案檔時，只載入、不轉換。
- 轉換後 CSV 不會自動刪除。下方的 `ConvertedCsvProjects` 會一直顯示（清單存在 localStorage），直到使用者按下刪除或保留。

### 影片改名與搬移

- 在檔案清單右鍵影片「改名」。影片檔名的格式是「編號 + 空白 + 名字」，編號是開頭的「英文-數字」（各 3–4 碼，例如 `ALD-123`）。
- 圖片靠編號找（名字可以和影片不同）；影片沒有編號時，改用完整檔名找。第一張（無後綴 → `-cover` → `-1`、`-2`…）改成 `<新名>-cover`，其他依序 `-1`、`-2`。其他同名檔（`-proj.llc`、字幕）保留後綴；輸出資料夾裡的 `-proj.llc` 也會改。其他影片不會動。
- 改名前一定先顯示預覽（`confirmMediaRenameDialog`）。新檔名被其他檔案佔用時，整批不改。`renameFiles` 先全部改成暫名再改成新名，失敗時改回原名。
- 改名前要先關掉預覽：Windows 上播放中的檔案不能改名。改名後用 `setMediaPath` 更新資料庫的路徑，再重新列出資料夾。
- 搬移：右鍵影片「剪下」，再到資料夾樹、資料夾列或檔案清單空白處右鍵「貼上」。找檔規則和改名相同（`getMediaMovePlan`），檔名不變。貼上時會重新讀取來源和目的資料夾；目的資料夾有同名檔案（或資料夾）就整批不搬。搬移也走 `renameFiles`，跨磁碟時改用複製後刪除。輸出資料夾裡的 `-proj.llc` 不用動。

## 動到的上游檔案（合併時可能衝突）

下表依衝突風險由高到低排列。合併後請逐一確認「依賴的行為」還成立。

| 檔案 | 改了什麼 | 依賴的上游行為 |
|---|---|---|
| `src/renderer/src/hooks/useSegmentsAutoSave.ts` | `save()` 同時存 .llc（`saveProjectFile`）和寫資料庫（`saveToLibrary`）；新增參數 `mediaLibraryMedia`、`onLibrarySaved` | 上游在關檔或換檔時，會立刻對前一個檔案呼叫 `save(previous)`。**寫資料庫必須走同一個 `save()`**，不然關檔前最後的修改會遺失（2026-12 合併時遇過） |
| `src/renderer/src/App.tsx` | 見下方清單 | `loadMedia`、`closeFileWithConfirm`、`resetState`、`mainActions`、`getKeyboardActionForKeys` 的結構 |
| `src/main/configStore.ts` | `getConfigDir()`（從 `getConfigPath()` 推算），以及預設值 `mediaManagerLastDir` | `getConfigPath()` 回傳設定檔的實際路徑（上游現在是 `store.path`） |
| `src/main/index.ts` | `getMediaLibrary()`、`closeMediaLibrary()`、remoteApi 的 `mediaLibrary*` 函式；`will-quit` 時關閉資料庫 | remoteApi 物件、`app.on('will-quit')` |
| `src/main/menu.ts` | 選單第一層的「媒體管理」（在「工具」和「說明」之間；macOS 多一層子選單） | 選單陣列的順序 |
| `src/common/types.ts` | config 的 `mediaManagerLastDir`；鍵盤動作 `toggleMediaManager`、`addSimpleTagToSelectedSegments` | config 的 zod schema、`keyboardActions` 陣列 |
| `src/renderer/src/hooks/useSegments.tsx` | 標籤相關函式：`addSimpleTagsToSelectedSegments`、`toggleSimpleTagOnSegment`、`addSimpleTagsToSegment`、`addSimpleTagToSelectedSegments`、`removeSimpleTagFromAllSegments`、`renameSimpleTagInAllSegments` | `safeSetCutSegments` |
| `src/renderer/src/SegmentList.tsx` | 簡單標籤顯示成青色 chip；右鍵選單「Add tags to selected segments」 | 片段 tags 的顯示方式 |
| `src/renderer/src/TopMenu.tsx` | 「媒體管理」按鈕（只在開啟檔案時顯示） | — |
| `src/renderer/src/dialogs/index.tsx` | `addSimpleTagsDialog`、`renameTagDialog`、`newTagCategoryDialog` | swal |
| `src/renderer/src/edlStore.ts` | `renameTagInLlcProject` | .llc 是 JSON5，標籤在 `cutSegments[].tags` |
| `src/renderer/src/hooks/useNativeMenu.ts` | `popupNativeMenu`（開啟時才建立選單） | — |
| `src/renderer/src/components/KeyboardShortcuts.tsx` | 兩個鍵盤動作的說明 | — |
| `src/renderer/src/hooks/useKeyboard.ts` | `getKeyboardAction` 的型別可回傳 `undefined` | — |
| `src/renderer/src/util/scanUnsupported.ts` | 匯出 `isMediaFile` | — |
| `locales/en`、`locales/zh_Hant` | 新字串（`yarn scan-i18n` 產生英文，繁中手動補） | — |

### 程式名稱

這個 fork 的名稱是 LosslessCut-MediaManager，以下檔案因此和上游不同，合併時要保留 fork 的名稱：

| 檔案 | 改了什麼 |
|---|---|
| `package.json`、`yarn.lock` | `name`（`losslesscut-mediamanager`）、`productName` |
| `src/main/common.ts`、`src/renderer/index.html` | `appName`、視窗標題 |
| `script/checkLicenses.ts` | GPL 例外清單中的套件名稱 |
| `.github/workflows/build.yml` | 打包後的檔名（由 `productName` 決定） |
| `src/main/userDataPath.ts`（新增） | 設定資料夾固定用原本的 `LosslessCut`，改名前的設定才不會消失。`src/main/index.ts` 必須在 `logger.js` **之前** import 它，因為 `logger.ts` 載入時就會讀這個路徑 |
| `README.md`、`README-zh.md`（新增）、`readme-images/`（新增） | 只介紹 fork 的功能。上游的 README 修改不用合併 |

`appId`、Linux 執行檔名、`.losslesscut` 資料夾和介面文字中的「LosslessCut」刻意不改。

### App.tsx 裡的媒體管理程式

在 App.tsx 裡搜尋 `mediaManager`、`mediaLibrary`、`MediaManager` 就能找到：

- `mediaManagerKeyboardActions`：媒體管理顯示時，只允許這些鍵盤動作（`getKeyboardActionForKeys` 會過濾）。
- state：`mediaManagerVisible`、`mediaLibraryMedia`（目前檔案在資料庫的 id）、`mediaLibraryVersion`（片段寫進資料庫後加 1，讓媒體管理重新讀取）。
- `loadMedia`：多了 `librarySegments` 參數，並回傳是否開檔成功（`true`／`false`）。
- `openFromMediaManager`：依序呼叫 `resolveMedia`、取得片段、`loadMedia`，再跳到指定片段（`pendingSegmentJumpRef`）。
- `closeFileWithConfirm`：回傳是否真的關閉了。從媒體管理開的檔案關閉後，會回到媒體管理。
- `toggleMediaManager`：有開啟檔案時，先關檔（含關閉確認），再顯示媒體管理。按鈕、選單、快捷鍵都走這個函式。
- `renameTag`：標籤改名（見上方「標籤分類與改名」）。`tagCategoriesVersion` 在分類變更後加 1。
- `mergeLibrarySegments`：先切出各片段，再用 `concatFiles` 接起來並加上章節。
- 畫面：`<MediaManager>`（蓋在最上層），以及 SegmentList 後面的 `<SegmentTagsPanel>`。

## 合併上游後的檢查清單

1. `yarn tsc`、`yarn lint`、`yarn test run`。
   - `yarn lint` 的 website 部分需要先在 `website/` 裝好套件。
   - 在 Windows 上，`yarn test run` 要用 PowerShell 從 `C:\laragon\www\LosslessCut`（大寫 C）執行，用小寫 `c:` 路徑執行會全部失敗。跑完後執行 `git checkout -- src/renderer/src/__snapshots__/`，把被改掉換行字元的 snapshot 還原。
2. 看上游有沒有改上表「依賴的上游行為」。特別注意 `useSegmentsAutoSave` 的存檔流程，以及 `configStore` 的設定路徑。
3. 實際操作一次：
   - 從選單列的「媒體管理」進入，打開上次的目錄，標籤列有內容。
   - 雙擊影片進入編輯畫面，點標籤框加一個標籤後，**馬上**按上方「媒體管理」按鈕。回到清單時，該檔案和標籤列的數字都要更新。
   - 用標籤搜尋，再雙擊結果，要能開檔並跳到該片段。
   - 勾選兩個片段合併，輸出檔要能播放，而且有章節。
   - 右鍵沒有片段的影片加上標籤，清單和標籤列要更新，而且不會產生 .llc。用這個標籤搜尋，要列出「整部影片」。
   - 右鍵標籤設定分類，標籤框和媒體管理的標籤列都要分組。
   - 右鍵標籤「在所有影片改名」，再用拖曳開啟另一支有該標籤的影片，不能出現舊名稱。
   - 把一支影片搬到子資料夾後，再進入那個資料夾，片段要還在（靠指紋認回）。
   - 右鍵有片段和多張圖片的影片「改名」，預覽要列出影片、圖片（第一張是封面）和 `-proj.llc`。確認後，片段和標籤都還在。
   - 剪下同一支影片，在子資料夾上右鍵貼上，預覽要列出同一組檔案。確認後進入子資料夾，片段和標籤都還在。
