/**
 * 旧版 final-exam-hub SQLite 数据库只读迁移工具
 * - 只读打开 final-exam-hub/db/study_hub.db 与 seed_cs_extra.js（绝不修改旧项目任何文件）
 * - 一键导出：
 *   1) 4 个标准 .examhub 课程包（linalg / calc / chem / cs）
 *   2) 1 份个人进度备份包 my-progress.examhub-backup（含 182 条历史作答、收藏、AI 问答笔记、计划进度、单双周排班）
 *
 * 用法：
 *   node tools/migrate-legacy-db/export-packs.mjs [旧项目目录路径] [输出目录路径]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { strToU8, zipSync } from 'fflate';

const require = createRequire(import.meta.url);

const DEFAULT_LEGACY_DIR = path.resolve(
  process.cwd(),
  '..',
  'final-exam-hub',
);
const DEFAULT_OUT_DIR = path.resolve(
  process.cwd(),
  'tools',
  'migrate-legacy-db',
  'output',
);

const legacyDir = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_LEGACY_DIR;
const outDir = process.argv[3] ? path.resolve(process.argv[3]) : DEFAULT_OUT_DIR;
const dbPath = path.join(legacyDir, 'db', 'study_hub.db');

if (!fs.existsSync(dbPath)) {
  console.error(`❌ 未找到旧数据库文件：${dbPath}`);
  console.error('用法：node tools/migrate-legacy-db/export-packs.mjs <final-exam-hub目录> [输出目录]');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

// 学科识别别名（原硬编码在 server.js，现下放到各课程包 manifest.json）
const SUBJECT_ALIASES = {
  linalg: ['线代', '线性代数', '行列式', '矩阵', '向量', '特征值', '二次型', 'linalg', 'LA'],
  calc: ['高数', '高等数学', '微积分', '极限', '连续', '导数', '微分', '积分', '定积分', 'calc', 'CA'],
  chem: ['大化', '大学化学', '化学', '热力学', '平衡', '电化学', '沉淀', '配位', '杂化', 'chem', 'CH'],
  cs: ['大机基', '计算机', 'c语言', '数组', '指针', '循环', '结构体', '进制', 'cs', 'CS'],
};

const SUBJECT_REASON_PRESETS = {
  linalg: {
    careless: ['代数余子式正负号漏写', '矩阵乘法顺序写反', '初等行变换算错数字', '行列式数乘漏写 n 次方'],
    partial: ['特征向量忘记正交单位化', '含参线性方程组分类讨论漏情况', '施密特正交化步骤不熟'],
    wrong: ['矩阵秩与解空间维数关系混淆', '合同/相似/等价判定条件记混', '抽象矩阵证明无从下手'],
  },
  calc: {
    careless: ['不定积分漏写常数 C', '洛必达法则求导漏链式法则系数', '定积分换元忘换上下限'],
    partial: ['泰勒展开阶数不够', '分部积分凑微分顺序选错', '分段函数分界点左右极限漏算'],
    wrong: ['中值定理辅助函数构造无思路', '反常积分敛散性判别法记混', '微积分基本定理变限积分求导错误'],
  },
  chem: {
    careless: ['热力学单位 kJ 与 J 未统一', '标准平衡常数 K 漏次方', '电极反应电子数 n 配平出错'],
    partial: ['多重平衡公式联立卡壳', '能斯特方程浓度商 Q 写反', '缓冲溶液 pH 近似条件漏检验'],
    wrong: ['杂化轨道与分子空间构型记混', '吉布斯自由能与自发性判据混淆', '配合物晶体场分裂能概念盲区'],
  },
  cs: {
    careless: ['数组下标越界或漏算 \\0', '整数除法截断看漏', '前置++与后置++优先级看错'],
    partial: ['指针与二维数组解引用卡壳', '递归边界条件跟踪出错', 'switch 漏看 break 穿透'],
    wrong: ['补码表示范围与溢出规则不清', '总线/存储层次/BIOS 概念混淆', '链表指针修改顺序逻辑错误'],
  },
};

// 西交大一单双周排班档案（独立存进个人进度包，不污染通用软件本体）
const LEGACY_SCHEDULE_PROFILE = {
  name: '西交期末四科单双周排班（W11~W16）',
  start_week: 11,
  end_week: 16,
  current_week: 11,
  odd_days: [
    {
      day: '周一',
      course_summary: '4大节：大化 + 高数 + 下午钳工',
      free_window: '晚 19:00~22:00 空',
      total_minutes: 95,
      slots: [
        { course_id: 'calc', day_slot: 'D1', label: '高数 D1 (晚/趁热)' },
        { course_id: 'chem', day_slot: 'D1', label: '大化 D1 (晚/混合刷)' },
      ],
    },
    {
      day: '周二',
      course_summary: '5大节满课早8晚9（线代/羽毛球/晚课）',
      free_window: '仅晚 21:15 后（极轻保护日）',
      total_minutes: 40,
      slots: [{ course_id: 'cs', day_slot: 'D1', label: '大机基 D1 (先看讲义再刷)' }],
    },
    {
      day: '周三',
      course_summary: '仅上午2大节：大机基 + 高数',
      free_window: '下午 + 晚上全空 🌟',
      total_minutes: 140,
      slots: [
        { course_id: 'calc', day_slot: 'D2', label: '高数 D2 (下午)' },
        { course_id: 'linalg', day_slot: 'D1', label: '线代 D1 (下午)' },
        { course_id: 'cs', day_slot: 'D2', label: '大机基 D2 (晚/当天课)' },
      ],
    },
    {
      day: '周四',
      course_summary: '仅下午7-8大化实验 + 晚课',
      free_window: '上午 8:00~16:00 全空 🌟',
      total_minutes: 145,
      slots: [
        { course_id: 'calc', day_slot: 'D3', label: '高数 D3 (上午)' },
        { course_id: 'linalg', day_slot: 'D2', label: '线代 D2 (上午)' },
        { course_id: 'chem', day_slot: 'D2', label: '大化 D2 (实验前)' },
      ],
    },
    {
      day: '周五',
      course_summary: '全天 0 节课 🎉',
      free_window: '全天自由（上午收尾）',
      total_minutes: 105,
      slots: [
        { course_id: 'calc', day_slot: 'D4', label: '高数 D4 (上午)' },
        { course_id: 'linalg', day_slot: 'D3', label: '线代 D3 (上午)' },
      ],
    },
    {
      day: '周末单日',
      course_summary: '无课（任选周六或周日）',
      free_window: '分段集中查漏补缺',
      total_minutes: 210,
      slots: [
        { course_id: 'linalg', day_slot: 'WE', label: '线代 WE (错题清零+盲测)' },
        { course_id: 'calc', day_slot: 'WE', label: '高数 WE (错题清零+盲测)' },
        { course_id: 'chem', day_slot: 'WE', label: '大化 WE (错题清零+盲测)' },
        { course_id: 'cs', day_slot: 'WE', label: '大机基 WE (讲义+错题复盘)' },
      ],
    },
  ],
  even_days: [
    {
      day: '周一',
      course_summary: '4大节：大化 + 高数 + 下午钳工',
      free_window: '晚 19:00~22:00 空',
      total_minutes: 95,
      slots: [
        { course_id: 'calc', day_slot: 'D1', label: '高数 D1 (晚/趁热)' },
        { course_id: 'chem', day_slot: 'D1', label: '大化 D1 (晚/混合刷)' },
      ],
    },
    {
      day: '周二',
      course_summary: '5大节满课早8晚9（线代/羽毛球/晚课）',
      free_window: '仅晚 21:15 后（极轻保护日）',
      total_minutes: 40,
      slots: [{ course_id: 'cs', day_slot: 'D1', label: '大机基 D1 (先看讲义再刷)' }],
    },
    {
      day: '周三',
      course_summary: '仅上午2大节：大机基 + 高数',
      free_window: '下午 + 晚上全空 🌟',
      total_minutes: 145,
      slots: [
        { course_id: 'calc', day_slot: 'D2', label: '高数 D2 (下午)' },
        { course_id: 'linalg', day_slot: 'D1', label: '线代 D1 (下午)' },
        { course_id: 'chem', day_slot: 'D2', label: '大化 D2 (晚/提前分担)' },
      ],
    },
    {
      day: '周四',
      course_summary: '4大节早8晚9（英语/线代/大化实验/晚课）',
      free_window: '仅 10:10~12:00 空（午休前清完）',
      total_minutes: 105,
      slots: [
        { course_id: 'calc', day_slot: 'D3', label: '高数 D3 (10:10空档)' },
        { course_id: 'linalg', day_slot: 'D2', label: '线代 D2 (11:00空档)' },
      ],
    },
    {
      day: '周五',
      course_summary: '仅3-4节高数',
      free_window: '12:00 后下午+晚上全空 🌟',
      total_minutes: 140,
      slots: [
        { course_id: 'calc', day_slot: 'D4', label: '高数 D4 (下午/当天课)' },
        { course_id: 'linalg', day_slot: 'D3', label: '线代 D3 (下午)' },
        { course_id: 'cs', day_slot: 'D2', label: '大机基 D2 (下午收尾)' },
      ],
    },
    {
      day: '周末单日',
      course_summary: '无课（任选周六或周日）',
      free_window: '分段集中查漏补缺',
      total_minutes: 210,
      slots: [
        { course_id: 'linalg', day_slot: 'WE', label: '线代 WE (错题清零+盲测)' },
        { course_id: 'calc', day_slot: 'WE', label: '高数 WE (错题清零+盲测)' },
        { course_id: 'chem', day_slot: 'WE', label: '大化 WE (错题清零+盲测)' },
        { course_id: 'cs', day_slot: 'WE', label: '大机基 WE (讲义+错题复盘)' },
      ],
    },
  ],
  updated_at: new Date().toISOString(),
};

function normalizeTimestamp(raw) {
  if (!raw) return new Date().toISOString();
  const str = String(raw).trim();
  if (str.includes('T')) return str;
  return str.replace(' ', 'T');
}

function loadLegacyCsGuides() {
  const extraPath = path.join(legacyDir, 'db', 'seed_cs_extra.js');
  if (!fs.existsSync(extraPath)) return {};
  try {
    const mod = require(extraPath);
    return (mod && mod.csDailyGuides) || {};
  } catch (err) {
    console.warn('⚠️ 读取 seed_cs_extra.js 讲义失败，跳过：', err.message);
    return {};
  }
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const nowIso = new Date().toISOString();
const versionStamp = '2026.11.1';

try {
  const subjects = db.prepare('SELECT * FROM subjects').all();
  const csGuidesMap = loadLegacyCsGuides();
  const installedPackIds = [];

  console.log(`📂 读取旧库：${dbPath}`);
  console.log(`📦 输出目录：${outDir}\n`);

  // 1. 逐科导出标准 .examhub ZIP 课程包
  for (const sub of subjects) {
    const packId = `xjtu-${sub.id}`;
    installedPackIds.push(packId);

    const chapters = db
      .prepare('SELECT * FROM chapters WHERE subject_id = ? ORDER BY chapter_no ASC')
      .all(sub.id)
      .map((c) => ({
        chapter_no: Number(c.chapter_no),
        title: c.title,
        subtitle: c.subtitle || '',
        exam_weight: Number(c.exam_weight) || 3,
        planned_weeks: c.planned_weeks || '',
        key_points_summary: c.key_points_summary || '',
      }));

    const questions = db
      .prepare('SELECT * FROM questions WHERE subject_id = ? ORDER BY chapter_no ASC, id ASC')
      .all(sub.id)
      .map((q) => ({
        id: q.id,
        chapter_no: Number(q.chapter_no),
        knowledge_point: q.knowledge_point,
        q_type: q.q_type,
        source_year: q.source_year || '',
        source_detail: q.source_detail || '',
        exam_type: ['midterm', 'final', 'quiz', 'homework'].includes(q.exam_type)
          ? q.exam_type
          : 'final',
        frequency: Math.max(1, Math.min(5, Number(q.frequency) || 2)),
        similar_sources: q.similar_sources || '',
        difficulty: Math.max(1, Math.min(4, Number(q.difficulty) || 2)),
        estimated_minutes: Math.max(1, Number(q.estimated_minutes) || 5),
        stem: q.stem,
        options: q.options_json ? JSON.parse(q.options_json) : null,
        answer: q.answer || '',
        analysis: q.analysis || '',
        is_mock_reserved: Boolean(q.is_mock_reserved),
        tags: [],
      }));

    const knowledgeCards = db
      .prepare('SELECT * FROM knowledge_cards WHERE subject_id = ? ORDER BY chapter_no ASC, id ASC')
      .all(sub.id)
      .map((k) => ({
        id: k.id,
        chapter_no: Number(k.chapter_no),
        knowledge_point: k.knowledge_point,
        title: k.title,
        core_formulas: k.core_formulas || '',
        pitfalls: k.pitfalls || '',
        templates: k.templates || '',
      }));

    const rawPlans = db
      .prepare('SELECT * FROM study_plans WHERE subject_id = ? ORDER BY week_no ASC, id ASC')
      .all(sub.id);

    const plans = rawPlans.map((p) => {
      const pqRows = db
        .prepare('SELECT question_id, section_tag FROM plan_questions WHERE plan_id = ? ORDER BY sort_order ASC')
        .all(p.id);
      return {
        id: p.id,
        week_no: Number(p.week_no),
        day_slot: p.day_slot,
        day_label: p.day_label,
        title: p.title,
        plan_type: ['weekday_drill', 'weekend_review', 'mock_exam'].includes(p.plan_type)
          ? p.plan_type
          : 'weekday_drill',
        target_minutes: Math.max(5, Number(p.target_minutes) || 45),
        chapters_covered: p.chapters_covered || '',
        notes: p.notes || '',
        items: pqRows.map((it) => ({
          question_id: it.question_id,
          section_tag: ['main', 'mistake_redo', 'variant', 'blind_mix', 'mock'].includes(it.section_tag)
            ? it.section_tag
            : 'main',
        })),
      };
    });

    // 大机基先看再刷讲义转为标准 daily_guides.json
    const dailyGuides = [];
    if (sub.id === 'cs') {
      for (const [planId, g] of Object.entries(csGuidesMap)) {
        dailyGuides.push({
          plan_id: planId,
          title: g.title || '每日知识点精讲',
          read_minutes: Number(g.readMinutes || g.read_minutes) || 6,
          sections: Array.isArray(g.sections) ? g.sections : [],
          checklist: Array.isArray(g.checklist) ? g.checklist : [],
        });
      }
    }

    const manifest = {
      schema_version: '1.0',
      pack_id: packId,
      version: versionStamp,
      exported_at: nowIso,
      author: 'Migrated from final-exam-hub',
      license: 'Personal Study Only',
      description: `${sub.name}（从旧版 study_hub.db 无损迁移）`,
      course: {
        id: sub.id,
        code: '',
        name: sub.name,
        short_name: sub.short_name,
        color: sub.color || '#2563eb',
        default_mode: ['pdf_handwrite', 'online_quiz', 'hybrid'].includes(sub.default_mode)
          ? sub.default_mode
          : 'hybrid',
        weekly_days: Math.max(1, Math.min(7, Number(sub.weekly_days) || 3)),
        weekday_minutes: Math.max(5, Number(sub.weekday_minutes) || 45),
        weekend_minutes: Math.max(5, Number(sub.weekend_minutes) || 60),
        exam_window: sub.exam_window || '第17~18周',
        schedule_note: sub.schedule_note || '',
        aliases: SUBJECT_ALIASES[sub.id] || [sub.short_name, sub.name],
      },
      stats: {
        chapters: chapters.length,
        questions: questions.length,
        knowledge_cards: knowledgeCards.length,
        plans: plans.length,
        daily_guides: dailyGuides.length,
      },
    };

    const files = {
      'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
      'chapters.json': strToU8(JSON.stringify(chapters, null, 2)),
      'questions.json': strToU8(JSON.stringify(questions, null, 2)),
      'knowledge_cards.json': strToU8(JSON.stringify(knowledgeCards, null, 2)),
      'plans.json': strToU8(JSON.stringify(plans, null, 2)),
      'daily_guides.json': strToU8(JSON.stringify(dailyGuides, null, 2)),
    };

    if (SUBJECT_REASON_PRESETS[sub.id]) {
      files['reason_presets.json'] = strToU8(
        JSON.stringify(SUBJECT_REASON_PRESETS[sub.id], null, 2),
      );
    }

    const zipBytes = zipSync(files, { level: 6 });
    const outFile = path.join(outDir, `${packId}-v${versionStamp}.examhub`);
    fs.writeFileSync(outFile, zipBytes);

    console.log(
      `✅ 已导出课程包：${path.basename(outFile)}  (${questions.length} 题 / ${chapters.length} 章 / ${knowledgeCards.length} 卡片 / ${plans.length} 计划 / ${dailyGuides.length} 讲义, ${(zipBytes.length / 1024).toFixed(1)} KB)`,
    );
  }

  // 2. 导出个人进度备份包 .examhub-backup（使用确定性 ID 确保重复导入幂等去重）
  const qSubjectMap = new Map(
    db.prepare('SELECT id, subject_id FROM questions').all().map((r) => [r.id, r.subject_id]),
  );

  const attempts = db
    .prepare('SELECT * FROM attempts ORDER BY id ASC')
    .all()
    .map((a) => {
      const cid = qSubjectMap.get(a.question_id);
      if (!cid) return null;
      const ts = normalizeTimestamp(a.created_at);
      return {
        id: `legacy-att-${a.id}`,
        question_id: a.question_id,
        course_id: cid,
        plan_id: a.plan_id || null,
        attempt_date: a.attempt_date || ts.slice(0, 10),
        result: ['correct', 'partial', 'careless', 'wrong'].includes(a.result) ? a.result : 'wrong',
        score_ratio: typeof a.score_ratio === 'number' ? a.score_ratio : 1.0,
        error_tags: a.error_tags_json ? JSON.parse(a.error_tags_json) : [],
        feedback: a.feedback || '',
        user_answer_summary: a.user_answer_summary || '',
        pdf_ref: a.pdf_ref || '',
        created_at: ts,
        updated_at: ts,
      };
    })
    .filter(Boolean);

  const favorites = db
    .prepare('SELECT * FROM favorites')
    .all()
    .map((f) => {
      const cid = qSubjectMap.get(f.question_id);
      if (!cid) return null;
      const ts = normalizeTimestamp(f.created_at);
      return {
        question_id: f.question_id,
        course_id: cid,
        note: f.note || '',
        created_at: ts,
        updated_at: ts,
      };
    })
    .filter(Boolean);

  const qaNotes = db
    .prepare('SELECT * FROM qa_notes ORDER BY id ASC')
    .all()
    .map((n) => {
      const ts = normalizeTimestamp(n.created_at);
      return {
        id: `legacy-qa-${n.id}`,
        course_id: n.subject_id,
        question_id: n.question_id || null,
        selected_text: n.selected_text || '',
        user_question: n.user_question,
        ai_answer: n.ai_answer,
        model_used: n.model_used || '',
        created_at: ts,
        updated_at: ts,
      };
    });

  const customPapers = db
    .prepare('SELECT * FROM custom_papers ORDER BY created_at DESC')
    .all()
    .map((p) => {
      const ts = normalizeTimestamp(p.created_at);
      return {
        id: p.id,
        course_id: p.subject_id,
        title: p.title,
        question_ids: p.question_ids_json ? JSON.parse(p.question_ids_json) : [],
        meta: p.meta_json ? JSON.parse(p.meta_json) : {},
        created_at: ts,
        updated_at: ts,
      };
    });

  const planProgress = db
    .prepare("SELECT id, subject_id, status FROM study_plans WHERE status != 'todo'")
    .all()
    .map((p) => ({
      plan_id: p.id,
      course_id: p.subject_id,
      status: ['todo', 'submitted', 'graded'].includes(p.status) ? p.status : 'todo',
      updated_at: nowIso,
    }));

  const backupFiles = {
    'meta.json': strToU8(
      JSON.stringify(
        {
          schema_version: '1.0',
          device_id: 'legacy-study-hub',
          exported_at: nowIso,
          installed_pack_ids: installedPackIds,
        },
        null,
        2,
      ),
    ),
    'attempts.json': strToU8(JSON.stringify(attempts, null, 2)),
    'favorites.json': strToU8(JSON.stringify(favorites, null, 2)),
    'qa_notes.json': strToU8(JSON.stringify(qaNotes, null, 2)),
    'custom_papers.json': strToU8(JSON.stringify(customPapers, null, 2)),
    'plan_progress.json': strToU8(JSON.stringify(planProgress, null, 2)),
    'review_schedules.json': strToU8(JSON.stringify([], null, 2)),
    'schedule_profile.json': strToU8(JSON.stringify(LEGACY_SCHEDULE_PROFILE, null, 2)),
  };

  const backupZip = zipSync(backupFiles, { level: 6 });
  const backupOut = path.join(outDir, 'my-progress-from-legacy.examhub-backup');
  fs.writeFileSync(backupOut, backupZip);

  console.log(
    `\n🎉 已导出个人进度包：${path.basename(backupOut)}  (${attempts.length} 条作答 / ${favorites.length} 收藏 / ${qaNotes.length} AI笔记 / ${planProgress.length} 已完成计划 + 单双周排班, ${(backupZip.length / 1024).toFixed(1)} KB)`,
  );
  console.log('\n👉 下一步：在 xjtu-exam-studio「课程包 & 设置」页依次导入这 4 个 .examhub 文件和 1 个 .examhub-backup 文件即可无缝迁入！');
} finally {
  db.close();
}
