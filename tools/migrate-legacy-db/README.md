# 旧版 `final-exam-hub` 一键迁移工具

本脚本以**只读模式**打开 `final-exam-hub/db/study_hub.db` 与 `db/seed_cs_extra.js`，绝不修改旧项目任何文件。

## 使用方式

在 `xjtu-exam-studio` 根目录执行：

```powershell
npm run migrate:legacy
```

也可显式指定旧项目路径与输出目录：

```powershell
node tools/migrate-legacy-db/export-packs.mjs "C:\path\to\final-exam-hub" "./tools/migrate-legacy-db/output"
```

## 输出内容（自动忽略，不会提交到 Git）

1. `xjtu-linalg-v2026.11.1.examhub`（线性代数与解析几何）
2. `xjtu-calc-v2026.11.1.examhub`（高等数学 III 上）
3. `xjtu-chem-v2026.11.1.examhub`（大学化学）
4. `xjtu-cs-v2026.11.1.examhub`（大学计算机基础，自动打包全部 18 份「先看再刷」讲义）
5. `my-progress-from-legacy.examhub-backup`（历史作答记录、收藏、AI 问答笔记、已打卡计划状态 + 单双周课表排班）

在软件的 **「课程包 & 设置」** 页面支持一次多选导入全部 4 个 `.examhub` 课程包，再导入 `.examhub-backup` 即可无损恢复全部刷题进度。
