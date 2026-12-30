# herdr-config

我的 [Herdr](https://github.com/herdrdev/herdr-app) 桌面版設定，在 Windows、Herdr 0.1.21 上測試過。

## 功能

- **並排看不同機器的 agent**：右邊多一塊區域，可以開關、換 agent、往右或往下分割、放大、關閉。最右緣的小按鈕負責開關。
- **agent 完成或需要回覆時，herdr 視窗跳到最上層**：縮到最小也會展開。鍵盤留在原本的程式，不會把正在打的字送進 agent。
- **agent 需要回覆時，左邊自動切到它**：
  - 已經看得到的 agent（左邊，或右邊的分割）不切。
  - 正在用 herdr 的話，等鍵盤和滑鼠停 2 秒才切。切過去後先按 Enter 或點一下畫面，才會開始輸入。
  - 左邊的 agent 或正在輸入的 agent 自己也在等回覆時，先不切，等它處理完。
  - 每次停下來只切一次，切走之後不會再被拉回去。
- **Files 面板直接預覽圖片、PDF、Office 檔案和 Markdown**：遠端機器上的檔案也可以。點圖片或「放大」會開大視窗，Markdown 可以切回原始碼。
  - **Ctrl＋滾輪**放大縮小，圖片和 PDF 會以游標的位置為中心；按標題列的百分比回到原本大小。
  - PDF 用「‹ ›」翻頁，可以切換符合寬度或整頁；在大視窗裡也能用左右鍵或 Page Up／Page Down。
- **Files 面板可以直接操作檔案**：
  - 拖到終端機，會貼上它的路徑。
  - 對檔案、資料夾或空白處按右鍵：複製路徑、新增檔案或資料夾、貼上在檔案總管複製的檔案、刪除。標題列的「＋」也能開同一個選單。
  - 從檔案總管把檔案或資料夾拖進來，會放到指到的資料夾；遠端機器也可以。同名時改成 `名稱 (1)`，不覆蓋。

這些功能只在 `pair` 版面（設定裡叫「並排兩個 agent」）生效。

## 安裝

先裝好 Herdr 並開啟一次，然後：

```powershell
git clone https://github.com/bheadwei/herdr-config.git
```

```powershell
powershell -ExecutionPolicy Bypass -File herdr-config\install.ps1
```

```powershell
herdr-app do layout.switch --name pair
```

右邊一開始是空的，從清單選要顯示的 agent。已經有 `pair` 版面的話，安裝時會先備份。只想更新功能、不動版面，加上 `-KeepLayout`。

想關掉提示音：herdr 的 Settings → Alerts → Play sounds。

## 改了設定之後存回來

需要 Node.js：

```powershell
node export.mjs
```

右邊正在顯示哪個 agent 不會存進來，因為那會帶出機器名稱。

## 內容

| 路徑 | 用途 |
|---|---|
| `layouts/pair.json` | 版面 |
| `mods/side-view/` | 右邊區域的按鈕、清單、分割，以及自動切到要回覆的 agent（`attention.js`） |
| `mods/desktop-toast/` | 視窗內提示，以及把視窗叫到最上層（`raise.ps1`） |
| `mods/files-preview/` | 有預覽和檔案操作的 Files 面板 |

## 預覽的限制

- 圖片支援 png、jpg、gif、webp、bmp、svg，上限 6 MB。
- Word、Excel、PowerPoint 要先在這台電腦安裝 [LibreOffice](https://www.libreoffice.org/)，用它轉成 PDF 再顯示，排版可能和 Microsoft Office 有點不同。Excel 每頁放得下所有欄位，每張工作表只顯示前 1000 列，隱藏的工作表不顯示。有密碼的打不開。
- PDF 用 Windows 內建的功能顯示，上限 60 MB。只能看，不能選字或搜尋；有密碼的打不開。
- HTML，以及 Markdown 裡嵌的圖片不會顯示。
- 看過的檔案會暫存在本機的 herdr 資料夾：圖片最近 10 張在 `data/files-preview/`，PDF 和 Office 檔案最近 3 份在 `data/files-preview-pdf/`。LibreOffice 轉檔用的設定在 `data/files-preview-office/`。

## 檔案操作的限制

- 刪除前會先確認。這台 Windows 上的檔案會移到資源回收筒；**遠端機器是直接刪除，不能復原**。
- 傳到遠端用的是 `scp` 和 Herdr 裡那台機器的 SSH 位址，要能不輸入密碼就登入。遠端要是 Linux 或 macOS。
- 一次最多傳 10 分鐘。
- 檔案只能拖到同一台機器的終端機。

## 授權

Apache-2.0。部分檔案改自 Herdr，見 `NOTICE`。
