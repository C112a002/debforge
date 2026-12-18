# 產品需求

## 產品目標

DebForge 是面向 iOS 越獄套件製作者的本機封裝工具。使用者能從裝置選取檔案，建立 Dopamine/rootless 取向的 Debian `.deb`，或匯入既有 `.deb` 後修改套件圖標與基本中繼資料，再匯出套件。

## 必要功能

- 提供「新建套件」與「編輯既有 `.deb`」兩個流程。
- 新建流程可選多個檔案、設定安裝目錄、套件 ID、顯示名稱、版本、維護者、描述與依賴，並匯出 `.deb`。
- 新建的 payload 以 `/var/jb` 為 rootless 安裝前綴，控制檔標記 `Architecture: iphoneos-arm64` 與 `Rootless: yes`；不自動插入 maintainer scripts。
- 編輯流程可讀取 Debian `ar` 容器、`control` 欄位與 payload，提供修改套件 ID、顯示名稱、版本、圖標欄位/檔案，並重新封裝匯出。
- 匯入時若套件 payload 尚未使用 `var/jb/` 前綴，轉成 rootless 結構；既有 maintainer scripts、二進位內容不自動改寫，須在介面提醒使用者自行檢查。
- 選取、解析、打包與匯出都在裝置/瀏覽器本機完成；不將使用者檔案上傳至伺服器或雲端。
- 支援常見 gzip 或未壓縮的 tar 控制/資料成員。遇到 xz、zstd、其他不支援格式、損壞封存或超出限制時，顯示可理解錯誤，不覆寫原檔。

## 使用限制與安全邊界

- 本工具只封裝使用者提供的檔案，不編譯 iOS 二進位、不注入程式碼、不產生安裝腳本，也不聲稱檢查 payload 的安全性。
- rootless 前綴及 `iphoneos-arm64` 是套件結構標記，不保證內容本身能在所有 iOS/Dopamine 版本執行。
- 未簽名 IPA 不是可由一般 iPhone 直接安裝的成品；iOS 安裝通常仍須有效簽章/個人化及相應分發方式。此環境可交付可編輯的 Expo 原始專案，不能在 Linux Sandbox 直接簽署或產出 IPA。
- 初版不含套件儲存庫發布、簽章、裝置越獄偵測、安裝/移除功能、網路上傳或對二進位的轉換。
