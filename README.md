# DebForge

DebForge 是一個 Expo / React Native 行動工具，用來建立 Dopamine/rootless 取向的 Debian `.deb`，或匯入既有套件後修改名稱、套件 ID、版本與圖標，再重新封裝。檔案只在目前裝置/瀏覽器處理，不會上傳到 DebForge 伺服器。

## 使用方式

### 新建 `.deb`

切換至「新建套件」，填寫顯示名稱、套件 ID、版本與其他 control 欄位，指定 `/var/jb` 下的安裝目錄，再選取一個或多個檔案。若要把圖標放入 payload，可選擇 PNG、JPG 或 WebP，並指定套件內路徑。按「建立 .deb」後，iOS 透過分享面板匯出；Web 預覽會下載檔案。

輸出的 ar 成員順序是 `debian-binary`、`control.tar.gz`、`data.tar.gz`。控制資訊設為 `Architecture: iphoneos-arm64`、`Rootless: yes`，新建 payload 會在 `var/jb/` 下。封裝器不會編譯、簽署或安裝 payload，也不會自動加入 maintainer scripts。

### 修改既有 `.deb`

切換至「編輯 .deb」並選取套件。解析後可修改套件顯示名稱、Package ID、Version、Section、Depends、Maintainer、Description 與 Icon 欄位；選取新圖標時，圖檔也會加入 payload。重新封裝會讓 payload 路徑採用 rootless `/var/jb` 前綴，並保留原有 control 成員及其他 payload 檔案。

套件管理器的來源列表圖標可能由 repository 的 Packages 索引或遠端 URL 提供；把圖標放在 `.deb` payload 內並不保證所有 Sileo/Zebra 版本都會把它當成列表圖標顯示。

## 相容性與注意事項

目前可讀取 gzip、lzma、zstd 或未壓縮 tar 的 `.deb`（含舊 Cydia 時代常見的 `data.tar.lzma`）。使用 xz、bzip2 等其他壓縮方式的套件會被拒絕，不會嘗試重寫。建置上限為單一檔案及輸入總量各 96 MB。

匯入套件時 DebForge 會把 payload 路徑轉到 `var/jb/` 前綴，但不會轉換 Mach-O 二進位、函式庫相依、install name、絕對路徑或 maintainer scripts。因此，修改 Architecture 或路徑不等於把 rootful tweak 自動移植成可運作的 rootless 套件；請在 Dopamine 裝置上自行檢查及測試。

此專案交付的是 Expo 原始專案與預覽，不是 IPA。iOS 一般安裝需要適當簽章/個人化；本 Linux Sandbox 不會產出或簽署 IPA，也不能宣稱未簽名 IPA 可直接安裝。需要原生 iOS 發行檔時，請在相容的原生建置流程中設定 Apple 憑證並建立簽署版本。

## 開發檢查

```sh
pnpm check
pnpm test
```
