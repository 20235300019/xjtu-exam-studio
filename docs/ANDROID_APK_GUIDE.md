# Android 8.0+ / 鸿蒙（HarmonyOS 2/3/4）APK 云端构建与分发指南

本项目通过 **Tauri v2 Android** 与 GitHub Actions（[.github/workflows/release-android.yml](../.github/workflows/release-android.yml)）在云端自动完成 Rust 交叉编译、Android 工程生成、`zipalign` 字节对齐与 `apksigner` 签名，本机无需安装 Android Studio、JDK 或 NDK。

> 适用系统：**Android 8.0+（API 26+）** 及 **HarmonyOS 2 / 3 / 4 安卓兼容层**（64 位 `arm64-v8a` / `aarch64` 设备，覆盖主流小米、OPPO、vivo、华为等手机与平板）。  
> 如使用 **HarmonyOS NEXT（纯血鸿蒙 5+）** 或 **iOS / iPadOS**，建议直接使用浏览器访问 GitHub Pages 网址并「添加到主屏幕」以独立 PWA 形态运行。

---

## 一、3 分钟云端打出首个可安装 `.apk`（免配置签名 Secrets）

即使尚未配置正式签名证书，流水线也会自动使用临时自签名证书完成打包签名，方便立刻在真机上安装测试：

1. 打开 GitHub 仓库页面，进入顶部 **Actions** 标签页；
2. 在左侧工作流列表中选择 **`Release Android APK (Android 8.0+ & HarmonyOS 2/3/4)`**；
3. 点击右侧 **`Run workflow`** → 选择 **`main`** 分支 → 点击绿色的 **`Run workflow`**；
4. 等待约 **3~5 分钟**（首次构建需下载 NDK 与编译 Rust 依赖，后续有 `rust-cache` 会更快）构建完成；
5. 点进该次运行详情页，在底部的 **Artifacts** 区域下载 `xjtu-exam-studio-v<版本号>-android-arm64` 压缩包，解压即可得到可直接在手机安装的 `xjtu-exam-studio-v<版本号>-android-arm64.apk`。

> **提示**：未配置正式签名 Secrets 时，每次临时生成的证书指纹不同，后续安装新版本前需要先卸载旧版测试 APK；一旦面向同学长期分发，请按第二节配置固定 `.jks` 签名证书。

---

## 二、2 分钟配置固定 `.jks` 签名证书（支持无缝覆盖升级）

向全校同学长期分发时，配置固定签名证书后，用户日后收到新版更新弹窗下载安装新 `.apk` 即可**直接覆盖升级**，**100% 保留本地 IndexedDB 题库、刷题记录与错题笔记**。

### 1. 本机生成 `.jks` 签名证书（仅需做一次）

确保本机已安装 JDK（包含 `keytool`），在任意**非仓库目录**执行（切勿把 `.jks` 文件或密码提交进 Git 仓库）：

```bash
keytool -genkeypair -v \
  -keystore xjtu-exam-studio-release.jks \
  -alias xjtu-exam-studio \
  -keyalg RSA -keysize 2048 -validity 10000
```

按提示输入密钥库口令、密钥口令及身份信息即可。

### 2. 将 `.jks` 转为 Base64 字符串

- **Windows PowerShell**：
  ```powershell
  [Convert]::ToBase64String([IO.File]::ReadAllBytes("xjtu-exam-studio-release.jks")) | Set-Clipboard
  ```
- **macOS / Linux**：
  ```bash
  base64 -i xjtu-exam-studio-release.jks | tr -d '\n'
  ```

### 3. 在 GitHub 仓库填入 4 个 Secrets

打开 GitHub 仓库 **Settings → Secrets and variables → Actions → New repository secret**，依次添加：

| Secret 名称 | 说明 |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | 上一步转换得到的 `.jks` 文件完整 Base64 字符串 |
| `ANDROID_KEYSTORE_PASSWORD` | 生成证书时设置的密钥库口令（storepass） |
| `ANDROID_KEY_ALIAS` | 证书别名（例如 `xjtu-exam-studio`） |
| `ANDROID_KEY_PASSWORD` | 密钥口令（keypass，若与密钥库口令一致可直接填相同值） |

配置完成后，后续所有 `workflow_dispatch` 手动构建与 `v*` 标签自动发布都会自动使用这组固定证书签名。

---

## 三、打标签自动发布 Release 与远程更新提醒

1. 更新 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 与 `public/version.json` 中的版本号，并推送到 `main`（GitHub Pages 会自动刷新线上 `version.json`）；
2. 推送版本标签触发全端发布：
   ```bash
   git tag v2.1.2
   git push origin v2.1.2
   ```
3. 流水线会自动构建并签名 `xjtu-exam-studio-v2.1.2-android-arm64.apk`，连同桌面端安装包一并挂载到 GitHub Releases（草稿状态，确认无误后点击 **Publish release** 即可生效）；
4. 已安装的旧版 Android / 鸿蒙 APK（以及桌面客户端）在启动或点击「设置 → 关于与更新 → 立即检查更新」时，会自动向线上 GitHub Pages 拉取最新 `version.json`，弹出更新公告并引导跳转到 Releases 最新版本页下载安装。
