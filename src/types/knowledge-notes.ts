import { z } from 'zod';

/** 个人知识点 Markdown + LaTeX 笔记条目（存在 db.kv_settings 并随 .examhub-backup 同步） */
export const PersonalKnowledgeNoteSchema = z.object({
  id: z.string().min(1),
  course_id: z.string().min(1),
  chapter_no: z.number().int().min(0),
  /** 小节或知识点名称（空字符串代表整章综合笔记） */
  knowledge_point: z.string().default(''),
  /** 若重构自课程包内置速查卡，记录对应的 card.id；自定义/小节笔记为 null */
  card_id: z.string().nullable().default(null),
  title: z.string().min(1),
  content: z.string().default(''),
  source: z.enum(['manual', 'ai_draft']).default('manual'),
  created_at: z.string().default(''),
  updated_at: z.string().default(''),
  deleted_at: z.string().nullable().optional().default(null),
});
export type PersonalKnowledgeNote = z.infer<typeof PersonalKnowledgeNoteSchema>;

/** 个人知识点笔记存储集合（按笔记 ID 索引，支持多端按 updated_at 无冲突合并） */
export const KnowledgeNotesStoreSchema = z.object({
  notes: z.record(PersonalKnowledgeNoteSchema).default({}),
  updated_at: z.string().default(''),
});
export type KnowledgeNotesStore = z.infer<typeof KnowledgeNotesStoreSchema>;

export const DEFAULT_KNOWLEDGE_NOTES_STORE: KnowledgeNotesStore = {
  notes: {},
  updated_at: '',
};
