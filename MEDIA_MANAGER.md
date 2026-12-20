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
| `src/main/mediaLibrary.ts`（+test） | 資料庫：media／segments／tags／segment_tags 四張表，schema 版本記在 `PRAGMA user_version`。路徑存成相對於開啟目錄的路徑，並從舊的單一資料庫匯入（`importFromLibrary`） |
| `src/main/fingerprint.ts`（+test） | 快速指紋：`大小:CRC32(開頭、中間、結尾各 1MB)` |
| `src/common/simpleTags.ts`（+test） | 簡單標籤：片段 tags 裡 key 為 `#名稱`、value 為 `''` 的項目。.llc 格式不用改 |
| `src/renderer/src/mediaManager/MediaManager.tsx`（+css） | 媒體管理畫面：目錄樹、檔案清單、標籤搜尋、預覽、合併 |
| `src/renderer/src/mediaManager/librarySave.ts`（+test） | 什麼時候要把編輯器的片段寫進資料庫（純函式，有測試） |
| `src/renderer/src/mediaManager/mergeSegments.ts`（+test） | 合併片段時的 ffmpeg 參數、章節、格式相容檢查 |
| `src/renderer/src/components/SegmentTagsPanel.tsx` | 「待匯出的段落」右邊的標籤框 |
| `src/renderer/src/util/mediaLibrary.ts` | 讀取資料夾內容（一層） |

### 資料庫位置

- 位置是 `<開啟目錄>/.losslesscut/media-library.sqlite`，在 Windows 上會設成隱藏資料夾。每個開啟目錄各有一個資料庫。
- `src/main/index.ts` 的 `getMediaLibrary()` 會讀 config 的 `mediaManagerLastDir`。換目錄時，會關掉舊的資料庫，再開新的。
- 第一次在某個目錄建立資料庫時，會把舊版放在設定資料夾的 `media-library.sqlite`（`configStore.getConfigDir()`）中，屬於這個目錄的資料複製過來。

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
| `src/renderer/src/hooks/useSegments.tsx` | 標籤相關函式：`addSimpleTagsToSelectedSegments`、`toggleSimpleTagOnSegment`、`addSimpleTagsToSegment`、`addSimpleTagToSelectedSegments`、`removeSimpleTagFromAllSegments` | `safeSetCutSegments` |
| `src/renderer/src/SegmentList.tsx` | 簡單標籤顯示成青色 chip；右鍵選單「Add tags to selected segments」 | 片段 tags 的顯示方式 |
| `src/renderer/src/TopMenu.tsx` | 「媒體管理」按鈕（只在開啟檔案時顯示） | — |
| `src/renderer/src/dialogs/index.tsx` | `addSimpleTagsDialog` | swal |
| `src/renderer/src/components/KeyboardShortcuts.tsx` | 兩個鍵盤動作的說明 | — |
| `src/renderer/src/hooks/useKeyboard.ts` | `getKeyboardAction` 的型別可回傳 `undefined` | — |
| `src/renderer/src/util/scanUnsupported.ts` | 匯出 `isMediaFile` | — |
| `locales/en`、`locales/zh_Hant` | 新字串（`yarn scan-i18n` 產生英文，繁中手動補） | — |

### App.tsx 裡的媒體管理程式

在 App.tsx 裡搜尋 `mediaManager`、`mediaLibrary`、`MediaManager` 就能找到：

- `mediaManagerKeyboardActions`：媒體管理顯示時，只允許這些鍵盤動作（`getKeyboardActionForKeys` 會過濾）。
- state：`mediaManagerVisible`、`mediaLibraryMedia`（目前檔案在資料庫的 id）、`mediaLibraryVersion`（片段寫進資料庫後加 1，讓媒體管理重新讀取）。
- `loadMedia`：多了 `librarySegments` 參數，並回傳是否開檔成功（`true`／`false`）。
- `openFromMediaManager`：依序呼叫 `resolveMedia`、取得片段、`loadMedia`，再跳到指定片段（`pendingSegmentJumpRef`）。
- `closeFileWithConfirm`：回傳是否真的關閉了。從媒體管理開的檔案關閉後，會回到媒體管理。
- `toggleMediaManager`：有開啟檔案時，先關檔（含關閉確認），再顯示媒體管理。按鈕、選單、快捷鍵都走這個函式。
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
   - 把一支影片搬到子資料夾後，再進入那個資料夾，片段要還在（靠指紋認回）。
