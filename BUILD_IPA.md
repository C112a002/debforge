# DebForge 打包 IPA 說明

專案：Expo / React Native（`DebForge`，Bundle ID `space.manus.debforge.t050305779157341`，版本 1.0.0）
已驗證：`pnpm check` 通過、`pnpm test` 29 passed、`expo prebuild --platform ios` 成功、iOS JS bundle（Hermes）匯出成功。

IPA 的原生編譯必須在 macOS + Xcode 上進行，Linux 環境無法直接產出。以下兩條路線擇一：

## 路線 A：未簽名 IPA（適合越獄 / TrollStore / 自簽）

已附上 GitHub Actions workflow：`.github/workflows/build-ipa.yml`

1. 把本專案推到 GitHub repo（`ios/` 已被 .gitignore 排除，workflow 會自動 prebuild）。
2. 到 repo 的 **Actions** 分頁，選 **Build unsigned IPA** → **Run workflow**。
3. 完成後在該次 run 的 **Artifacts** 下載 `DebForge-unsigned-ipa`，裡面就是 `DebForge-unsigned.ipa`。

未簽名 IPA 不能直接裝到一般 iPhone，需要 TrollStore、越獄環境（AppSync Unified / Filza），或用 AltStore / SideStore / Sideloadly 以自己的 Apple ID 自簽後安裝。

## 路線 B：簽名 IPA（EAS Build，可正常安裝 / TestFlight）

已附上 `eas.json`（preview / production 兩個 profile）。

```sh
npm install -g eas-cli
eas login            # Expo 帳號
eas build --platform ios --profile preview
```

過程中 EAS 會要求登入 Apple Developer 帳號並自動建立憑證與 provisioning profile；完成後提供下載連結（.ipa）。上架 / TestFlight 用 `--profile production`，再 `eas submit --platform ios`。

注意：preview（internal distribution）需要把裝置 UDID 註冊到 Apple Developer 帳號；免費 Apple ID 只能用路線 A 自簽，或在 Mac 上用 Xcode 直接裝到自己的裝置。
