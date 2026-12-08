# XJTU Exam Studio

> **离线优先 · 课程包与软件分离 · 全平台刷题与错题复盘工作台**
>
> 专为高校期末复习与日常刷题打造：iPad 脱离电脑 0ms 断网秒开、桌面端 Tauri 轻量原生安装包、支持 GoodNotes 手写交卷 AI 逐题批改与坚果云多端无冲突云同步。

---

## 核心特性

- **空壳开源 · 选课中心一键装课**：软件本体不含任何学校真题版权内容，支持在 **「课程包 & 设置 → 选课中心」** 粘贴任意外部 `catalog.json` 地址，按学科分类批量勾选、SHA-256 校验并安装/升级 `.examhub` 课程包（增量升级**绝不破坏个人刷题记录与错题权重**）。
- **真正离线优先（iPad 0ms 秒开）**：基于 `Vite + React + TypeScript + Dexie (IndexedDB) + Workbox PWA`，路由级代码分包 + 长列表公式懒渲染，全量预缓存应用壳与本地 KaTeX 数学字体，iPad Safari 添加至主屏幕后**完全断网亦可秒开刷题**。
- **专注刷题与个性化体验（v2.1）**：
  - **全屏专注刷题模式**：一屏一题无干扰刷题，桌面端支持 `1~4` 打卡、`A~D` 选选项、`空格` 展开解析、`←/→` 切题，自动统计单题用时，并支持「粗心不弹错因框」；
  - **深色模式 & 课程主题色联动**：支持浅色 / 深色 / 跟随系统三档切换，界面强调色随当前课程动态联动；
  - **14 天热力图 & 考试倒计时**：首页实时展示近 14 天刷题热力图与期末倒计时，每次打卡自动写入本地静默快照防丢失；
  - **AI 举一反三变式 & 内置题库编辑器**：错题可一键生成同考点变式巩固，软件内直接修订题目笔误并导出新版 `.examhub`。
- **科学刷题闭环**：
  - **差异化错题权重**：`思路不会 (3.0，需连对 2 次彻底攻克)` > `卡顿半对 (1.8)` > `巩固中 (1.2)` > `计算粗心 (1.0)`；
  - **分类错因胶囊 & 《考前避坑清单》**：自动记忆你的高频自填错因并分类归档；
  - **轻量遗忘曲线排期**：按 `1 → 3 → 7 → 14 → 30` 天自动推送「今日到期复习」队列；
  - **同考点类似题二次检验**：看完解析当场抽同考点未做新题检验是否真懂；
  - **「先看再刷」前置讲义**：全课程包通用的刷前核心避坑精讲；
  - **自由组卷 + 模拟考场计时器**：多选章节/难度/题型/考频/收藏/未做均衡抽题 + 闭卷计时自动核对客观题；
  - **Apple Pencil 手写草稿板**：支持压感、防掌压误触（「仅笔模式」）与一键 **AI 诊断草稿**。
- **离线高清矢量 PDF 导出**：内置 A4 纯净手写留白卷（直通 GoodNotes）、含解析卷、离线单文件 HTML，以及错题本一键导出《考前复盘手册》。
- **双引擎 AI 助教 & 手写 PDF 批改**：支持 **Google Gemini 原生**（含 GoodNotes 手写答卷 PDF 逐题批改与草稿识图）及 **OpenAI 兼容接口**（DeepSeek / 通义千问等国内直连），并保留「一键复制带上下文提问」零配置兜底模式；API Key 仅存用户设备本地。
- **多端进度互通**：支持 **坚果云 WebDAV 一键双向合并同步** 与 `.examhub-backup` 文件手动导入/导出（UUID 主键无冲突合并）。
- **西交双学辅公开资料库直连**：集成「仲英学辅 (`zyxf.top`)」与「彭康学导团 (`v2.pkxdt.cn`)」双源检索、目录浏览与离线资料夹缓存。

---

## 三端使用方式

### 1. iPad / 手机端（推荐：0 元免电脑离线 PWA）

1. 将本仓库推送到 GitHub 后，在仓库 **Settings → Pages → Source** 选择 **GitHub Actions**，`.github/workflows/deploy-pages.yml` 会自动免费发布静态站点。
2. 用 iPad Safari 打开生成的 Pages 网址，点击右上角 **共享 → 添加到主屏幕**。
3. 从主屏幕打开后，在 **「课程包 & 设置」** 进入 **「选课中心」** 粘贴托管好的 `catalog.json` 索引地址一键批量选课安装，或直接导入本地 `.examhub` 课程包，即可彻底脱离电脑、断网 0ms 秒开刷题。

### 2. Windows / macOS 桌面端（Tauri v2，安装包仅 ~15 MB）

- **方式 A（推荐，免本机装 Rust 环境）**：在 GitHub 仓库打一个版本标签并推送（例如 `git tag v1.0.0 && git push origin v1.0.0`），`.github/workflows/release-desktop.yml` 会自动在云端编译 **Windows `.exe` 安装包** 与 **macOS `.dmg` 安装包** 并上传至 GitHub Releases。
- **方式 B（本机编译）**：安装 [Rust](https://rustup.rs/)（Windows 需 MSVC Build Tools）后执行：
  ```powershell
  npm install
  npm run tauri:build
  ```

### 3. Android 8.0+ / 鸿蒙（HarmonyOS 2/3/4）APK 客户端

- 支持在 GitHub Actions 页面点击 **`Run workflow`** 3 分钟云端打出签名可安装的 `.apk`（`arm64`），并在推送 `v*` 标签时自动挂载至 GitHub Releases；
- 内置远端 `version.json` 更新公告检测，支持弹出新版提醒并跳转下载覆盖升级；
- 详细操作与固定签名证书（`.jks`）配置教程见：[docs/ANDROID_APK_GUIDE.md](./docs/ANDROID_APK_GUIDE.md)。

### 4. 本地开发运行

```powershell
npm install
npm run dev       # 启动本地开发服务（默认 http://localhost:5173，支持局域网访问）
npm test          # 运行核心算法与课程包 Schema 单测
npm run build     # TypeScript 检查 + PWA 生产构建
```

---

## 课程包制作与扩展

- 课程包结构规范与 **「让 AI 一键把笔记转 `.examhub`」提示词模板**：见 [docs/PACK_AUTHORING_GUIDE.md](./docs/PACK_AUTHORING_GUIDE.md)。
- 0 元 Cloudflare Worker 跨域代理（解决纯浏览器访问双学辅资料库与坚果云 WebDAV 的 CORS 限制）：见 [proxy/cf-worker/README.md](./proxy/cf-worker/README.md)。
- 从旧版 `final-exam-hub` SQLite 数据库一键无损迁移：见 [tools/migrate-legacy-db/README.md](./tools/migrate-legacy-db/README.md)。

---

## 目录结构

```text
xjtu-exam-studio/
├── src/
│   ├── types/          # .examhub / .examhub-backup Zod 校验 Schema
│   ├── core/           # 纯函数领域引擎（错题权重/遗忘曲线/类似题/均衡组卷/KaTeX渲染）
│   ├── storage/        # Dexie IndexedDB 本地持久化与仓库层
│   ├── services/       # 课程包 I/O、个人备份合并、AI 双引擎、WebDAV 同步、双学辅、离线 PDF
│   ├── components/     # QuestionCard、Apple Pencil 草稿板、错因胶囊、类似题、AI 弹窗、手写批改
│   └── pages/          # 7 大核心功能页 + 课程包与设置中心
├── src-tauri/          # Tauri v2 跨平台桌面端外壳
├── proxy/cf-worker/    # 白名单 0 元 Cloudflare Worker CORS 代理
├── tools/              # 旧库迁移脚本与多尺寸图标生成器
└── .github/workflows/  # GitHub Pages 自动部署 + Windows/macOS 自动打包发布
```

## 开源协议

本项目软件本体采用 [MIT License](./LICENSE) 开源。请尊重课程与教材版权，勿将受版权保护的试卷或课程包提交至公开代码仓库。
