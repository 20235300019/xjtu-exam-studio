import { db } from '../db';
import { createUuid, nowIso } from '../platform';
import { buildCardNoteId } from '@/core/knowledge-notes';
import {
  DEFAULT_KNOWLEDGE_NOTES_STORE,
  KnowledgeNotesStoreSchema,
  type KnowledgeNotesStore,
  type PersonalKnowledgeNote,
} from '@/types';

const KNOWLEDGE_NOTES_KEY = 'knowledge_notes_v2';

/** 读取个人知识点 Markdown 笔记存储（存在 db.kv_settings，不改 Dexie 表结构） */
export async function loadKnowledgeNotesStore(): Promise<KnowledgeNotesStore> {
  const entry = await db.kv_settings.get(KNOWLEDGE_NOTES_KEY);
  if (!entry || typeof entry.value !== 'object' || !entry.value) {
    return { ...DEFAULT_KNOWLEDGE_NOTES_STORE, notes: {} };
  }
  const parsed = KnowledgeNotesStoreSchema.safeParse(entry.value);
  if (!parsed.success) {
    return { ...DEFAULT_KNOWLEDGE_NOTES_STORE, notes: {} };
  }
  return parsed.data;
}

/** 持久化个人知识点 Markdown 笔记存储 */
export async function saveKnowledgeNotesStore(
  store: KnowledgeNotesStore,
): Promise<KnowledgeNotesStore> {
  const normalized: KnowledgeNotesStore = {
    notes: store.notes ?? {},
    updated_at: store.updated_at || nowIso(),
  };
  await db.kv_settings.put({
    key: KNOWLEDGE_NOTES_KEY,
    value: normalized,
    updated_at: nowIso(),
  });
  return normalized;
}

/** 读取指定课程的个人知识点笔记列表 */
export async function loadCoursePersonalKnowledgeNotes(
  courseId: string,
  options?: { includeDeleted?: boolean },
): Promise<PersonalKnowledgeNote[]> {
  if (!courseId) return [];
  const store = await loadKnowledgeNotesStore();
  const includeDeleted = Boolean(options?.includeDeleted);
  return Object.values(store.notes)
    .filter((n) => n.course_id === courseId && (includeDeleted || !n.deleted_at))
    .sort((a, b) => (b.updated_at || b.created_at).localeCompare(a.updated_at || a.created_at));
}

export interface UpsertPersonalKnowledgeNoteInput {
  id?: string;
  courseId: string;
  chapterNo: number;
  knowledgePoint?: string;
  cardId?: string | null;
  title: string;
  content: string;
  source?: 'manual' | 'ai_draft';
}

/** 新增或更新个人知识点 Markdown 笔记（自动维护时间戳与恢复软删除状态） */
export async function upsertPersonalKnowledgeNote(
  input: UpsertPersonalKnowledgeNoteInput,
): Promise<PersonalKnowledgeNote> {
  const store = await loadKnowledgeNotesStore();
  const ts = nowIso();
  const cardId = input.cardId ?? null;
  const noteId =
    input.id?.trim() ||
    (cardId ? buildCardNoteId(input.courseId, cardId) : `kpn-${createUuid()}`);

  const existing = store.notes[noteId];
  const nextNote: PersonalKnowledgeNote = {
    id: noteId,
    course_id: input.courseId,
    chapter_no: input.chapterNo,
    knowledge_point: (input.knowledgePoint ?? existing?.knowledge_point ?? '').trim(),
    card_id: cardId,
    title: input.title.trim() || existing?.title || '未命名知识点笔记',
    content: input.content,
    source: input.source ?? existing?.source ?? 'manual',
    created_at: existing?.created_at || ts,
    updated_at: ts,
    deleted_at: null,
  };

  await saveKnowledgeNotesStore({
    notes: {
      ...store.notes,
      [noteId]: nextNote,
    },
    updated_at: ts,
  });

  return nextNote;
}

/** 将外部 AI 生成的知识点草稿保存为个人笔记（支持覆盖、追加或新建） */
export async function saveAiDraftToPersonalNote(params: {
  courseId: string;
  chapterNo: number;
  knowledgePoint?: string;
  title: string;
  draftContent: string;
  mode: 'replace' | 'append' | 'new';
  targetNoteId?: string | null;
  cardId?: string | null;
}): Promise<PersonalKnowledgeNote> {
  const store = await loadKnowledgeNotesStore();
  const cleanedDraft = params.draftContent.trim();
  const targetId = params.mode === 'new' ? undefined : params.targetNoteId || undefined;
  const existing = targetId ? store.notes[targetId] : undefined;

  let finalContent = cleanedDraft;
  if (params.mode === 'append' && existing && !existing.deleted_at && existing.content.trim()) {
    finalContent = `${existing.content.trim()}\n\n---\n\n${cleanedDraft}`;
  }

  return upsertPersonalKnowledgeNote({
    id: targetId,
    courseId: params.courseId,
    chapterNo: params.chapterNo,
    knowledgePoint: params.knowledgePoint,
    cardId: params.mode === 'new' ? null : params.cardId ?? existing?.card_id ?? null,
    title: params.title,
    content: finalContent,
    source: 'ai_draft',
  });
}

/** 软删除个人知识点笔记（保留墓碑以支持跨端同步与一键恢复） */
export async function softDeletePersonalKnowledgeNote(noteId: string): Promise<void> {
  const store = await loadKnowledgeNotesStore();
  const existing = store.notes[noteId];
  if (!existing) return;
  const ts = nowIso();
  await saveKnowledgeNotesStore({
    notes: {
      ...store.notes,
      [noteId]: {
        ...existing,
        deleted_at: ts,
        updated_at: ts,
      },
    },
    updated_at: ts,
  });
}

/** 恢复已软删除的个人知识点笔记 */
export async function restorePersonalKnowledgeNote(noteId: string): Promise<void> {
  const store = await loadKnowledgeNotesStore();
  const existing = store.notes[noteId];
  if (!existing) return;
  const ts = nowIso();
  await saveKnowledgeNotesStore({
    notes: {
      ...store.notes,
      [noteId]: {
        ...existing,
        deleted_at: null,
        updated_at: ts,
      },
    },
    updated_at: ts,
  });
}
