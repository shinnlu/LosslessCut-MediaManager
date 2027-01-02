<div align="center">
  <br>
  <p><img src="src/renderer/src/icon.svg" width="120" alt="LosslessCut-MediaManager" /></p>
  <h1>LosslessCut-MediaManager</h1>
  <p><b>從滿滿的影片裡找出任何一個瞬間，再把最精彩的片段剪成精華。</b></p>
  <p>本專案衍生自 <a href="https://github.com/mifi">Mikael Finstad (mifi)</a> 的 <a href="https://github.com/mifi/lossless-cut">LosslessCut</a></p>
  <p><a href="README.md">English</a> | 繁體中文</p>
  <br>
  <img src="readme-images/media-manager.png" width="900" alt="媒體管理畫面：資料夾、檔案、標籤和預覽" />
</div>

你記得明明有拍到：那一記進球、那一陣大笑、那個完美的鏡頭。但它只有短短幾秒，藏在幾百支影片的某一支裡，光看檔名根本找不到。

LosslessCut-MediaManager 會替你記住。把在意的瞬間標成片段，加上 `#進球` 這樣的標籤，以後不管它在哪支影片裡，點一下就能找到。這些功能都內建在 LosslessCut 裡，找到片段後可以直接剪輯，不必重新編碼。

## 媒體管理

### 所有影片，一個視窗看完

選一個資料夾，就能瀏覽裡面的所有影片，包含子資料夾。每支影片有幾個片段、用了哪些標籤，一眼就看得到，標籤最多的影片還會排在最前面。點一下預覽，上方的標籤列會亮起這支影片的標籤；點兩下開始剪輯。預覽按下暫停後，接下來點的影片也不會自動播放，直到你再按播放。

### 搜尋的是瞬間，不是檔案

點一個標籤，資料夾裡所有影片中符合的片段就會全部列出來。你可以組合多個標籤來縮小或放大範圍，也可以用名稱搜尋。找到後直接在旁邊預覽，或打開影片，立刻跳到那個瞬間。

<img src="readme-images/tag-search.png" width="900" alt="用標籤找出多支影片中的片段" />

### 把散落的片段，變成一支精華影片

勾選喜歡的片段，不限來自幾支影片，一次合併成一個檔案。每個片段都會自動成為一個章節，想看哪段就跳到哪段。合併同樣不會重新編碼，影片格式相同時效果最好；如果格式不同，程式會先提醒你。

<img src="readme-images/merge-highlights.png" width="900" alt="勾選不同影片的片段，準備合併" />

### 放心整理檔案，標籤不會不見

影片換到別的子資料夾，或改了檔名？沒關係，程式認的是影片內容，片段和標籤都還在。

在檔案清單直接幫影片改名，旁邊的圖片和專案檔也會一起改。圖片是靠檔名開頭的編號找的（例如 `ALD-123 出遊影片.mp4` 的 `ALD-123`），就算後面的名稱不一樣也找得到。第一張會成為封面（`-cover`），其他依序編成 `-1`、`-2`。改名前會先列出所有變更，確認後才動手。

搬移也一樣：剪下影片，貼到另一個資料夾，它的圖片和專案檔也會跟著搬過去。

### 每個資料夾，都有自己的資料庫

資料庫就放在你選擇的資料夾裡，也只管理這個資料夾和它的子資料夾。家庭影片和工作素材可以各自獨立，標籤和搜尋結果不會混在一起。想切換時，選另一個資料夾就好。

因為資料庫跟著資料夾走，把整個資料夾搬到另一顆硬碟或另一台電腦，打開就能接著用。

> [!TIP]
> 想一次搜尋所有影片，請選擇包含它們的最上層資料夾。

## 邊看邊貼標籤

標籤框就在片段清單旁邊，最常用的標籤排在最上面。點一下加上標籤，再點一下就取消。

<img src="readme-images/tags-panel.png" width="900" alt="片段清單旁的標籤框，標籤已依分類排列" />

有些標籤適合整部影片，例如 `#日本` 或 `#2026`。在檔案清單或剪輯時，都能直接把標籤加在影片上，不必先建立片段。之後同時搜尋 `#日本` 和 `#進球`，就能找出日本影片裡的所有進球。

標籤變多了，可以分門別類。想換個名稱，可以只改一支影片，也可以把資料夾裡的所有影片一次改好。

## 其他新增功能

### 整理整個資料夾的影片

掃描資料夾，找出無法直接播放的影片，並全部加入批次檔列表，準備轉檔。損壞的檔案會另外列出，你也可以勾選檔案，一次移到別的資料夾。掃描到一半停下來，下次可以接著掃。

<img src="readme-images/folder-scan.png" width="900" alt="掃描資料夾後的批次檔列表和問題檔案" />

### 更快看完所有片段

連續播放選取的片段，用上一格／下一格的按鍵在片段之間跳轉。隨時可以暫停，再播放時會從停下的地方繼續。忘了設定結尾的片段，也能一次清除。

## 開始使用

1. [下載最新的 Windows 版（x64）](https://github.com/shinnlu/LosslessCut-MediaManager/releases/latest/download/LosslessCut-MediaManager-win-x64.zip)，或查看[所有版本](https://github.com/shinnlu/LosslessCut-MediaManager/releases)。
2. 解壓縮後執行 `LosslessCut-MediaManager.exe`。程式沒有數位簽章，Windows 可能會顯示 SmartScreen 警告，請按**其他資訊**，再按**仍要執行**。
3. 從選單列打開**媒體管理**，再選擇一個資料夾，就可以開始了。

macOS 和 Linux 目前還沒有現成的下載檔，請參考 [CONTRIBUTING.md](CONTRIBUTING.md)（英文）自行建置。

其他功能都和原版 LosslessCut 相同，請參考[原版說明文件](https://losslesscut.app/docs)（英文）。

## 致謝與授權

- [LosslessCut](https://github.com/mifi/lossless-cut) 由 [Mikael Finstad](https://mifi.no/) 開發。如果覺得好用，歡迎[支持原作者](https://mifi.no/thanks/)。
- 程式圖示由 [www.flaticon.com](http://www.flaticon.com) 的 [Dimi Kazak](http://www.flaticon.com/authors/dimi-kazak) 製作，採用 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) 授權。
- 截圖中的影片是 [Big Buck Bunny](https://peach.blender.org/)、[Caminandes: Gran Dillama](http://www.caminandes.com/) 和 [Tears of Steel](https://mango.blender.org/)，(CC) Blender Foundation，採用 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) 授權。
- 本專案與原版相同，採用 [GPL-2.0-only](LICENSE) 授權。
