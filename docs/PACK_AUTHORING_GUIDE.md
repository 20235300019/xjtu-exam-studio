# `.examhub` 课程包制作指南（社区通用规范 v1.0）

`XJTU Exam Studio` 采用**软件与课程包完全分离**的设计。任何学科（线性代数、高等数学、大学物理、概率论、考研政治/408 等）都可以通过制作一个 `.examhub` 文件导入软件。

---

## 一、支持两种打包格式

1. **标准 `.examhub`（ZIP 压缩包，推荐）**：适合含多张插图、上百道题的完整课程包。
2. **轻量单文件 `.examhub.json`**：把所有字段写进一个 JSON 文件，直接导入即可，非常适合让 AI 帮你从课堂笔记/错题照片快速生成小课包！

### ZIP 包内部目录结构

```text
my-course.examhub (标准 ZIP)
├── manifest.json             # [必需] 课程元信息、版本、学科配色与识别别名
├── chapters.json             # [必需] 章节目录数组
├── questions.json            # [必需] 题目数组
├── knowledge_cards.json      # [可选] 知识点速查卡片
├── plans.json                # [可选] 分周每日/周末复习计划模板
├── daily_guides.json         # [可选] 「先看再刷」刷前知识点讲义
├── reason_presets.json       # [可选] 学科专属错因胶囊预设
└── assets/                   # [可选] 题目离线配图（题干中通过 ![](assets/fig1.png) 引用）
```

---

## 二、最小可导入 `.examhub.json` 模板

直接保存为 `physics-demo.examhub.json`，在软件 **「课程包 & 设置 → 导入 .examhub」** 即可导入：

```json
{
  "manifest": {
    "schema_version": "1.0",
    "pack_id": "xjtu-physics-1",
    "version": "1.0.0",
    "author": "你的昵称",
    "course": {
      "id": "physics1",
      "name": "大学物理（上）",
      "short_name": "大物上",
      "color": "#7c3aed",
      "default_mode": "hybrid",
      "exam_window": "第17周",
      "aliases": ["大物", "大学物理", "力学", "电磁学"]
    }
  },
  "chapters": [
    { "chapter_no": 1, "title": "质点运动学", "exam_weight": 4 }
  ],
  "questions": [
    {
      "id": "PHY-C1-01",
      "chapter_no": 1,
      "knowledge_point": "切向加速度与法向加速度",
      "q_type": "choice",
      "source_detail": "2024 期末单选第1题",
      "exam_type": "final",
      "frequency": 5,
      "difficulty": 2,
      "estimated_minutes": 3,
      "stem": "质点沿半径为 $R$ 的圆周运动，速率 $v = kt$，则 $t$ 时刻总加速度大小为（　）。",
      "options": [
        "A. $k$",
        "B. $\\frac{k^2t^2}{R}$",
        "C. $\\sqrt{k^2 + \\frac{k^4t^4}{R^2}}$",
        "D. $k + \\frac{k^2t^2}{R}$"
      ],
      "answer": "C",
      "analysis": "切向加速度 $a_t = \\frac{\\mathrm{d}v}{\\mathrm{d}t} = k$，法向加速度 $a_n = \\frac{v^2}{R} = \\frac{k^2t^2}{R}$，合成得 $a = \\sqrt{a_t^2 + a_n^2}$。故选 C。"
    }
  ],
  "knowledge_cards": [],
  "plans": [],
  "daily_guides": []
}
```

---

## 三、让 AI 一键帮你把笔记/真题转成 `.examhub.json`（复制即用）

把下面这段提示词连同你的课程讲义或题目文本发给 Gemini / DeepSeek / ChatGPT，即可直接产出可导入的 `.examhub.json`：

```text
请把下面这些复习题整理为 XJTU Exam Studio 支持的 `.examhub.json` 标准格式（严格合法 JSON，不要附带多余说明）：
1. 顶层包含 manifest、chapters、questions、knowledge_cards 四个字段；
2. 每道题必须有唯一 id、chapter_no(整数)、knowledge_point、q_type(tf/choice/fill/calc/proof)、difficulty(1基础/2中等/3提高/4压轴)、frequency(1~5)、stem、options(选择/判断题为字符串数组，其余为null)、answer、analysis；
3. 数学与化学公式使用标准 KaTeX LaTeX（行内 $...$，独立 $$...$$，不要用 \ce{}），JSON 字符串内的反斜杠务必双写（例如 \\frac、\\sin）。
```
