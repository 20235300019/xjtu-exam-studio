import { create } from 'zustand';

const STORAGE_KEY = 'xjtu_exam_studio_basket_v1';

interface BasketStoreState {
  /** 按 courseId 分组保存已勾选进入试题篮的 question_id 列表 */
  byCourse: Record<string, string[]>;
  toggleQuestion: (courseId: string, questionId: string) => boolean;
  addQuestions: (courseId: string, questionIds: string[]) => void;
  clearCourse: (courseId: string) => void;
  getCourseIds: (courseId: string) => string[];
}

function loadInitial(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persist(byCourse: Record<string, string[]>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(byCourse));
  } catch {
    // 忽略隐私模式下 localStorage 限制
  }
}

export const useBasketStore = create<BasketStoreState>((set, get) => ({
  byCourse: loadInitial(),

  toggleQuestion: (courseId, questionId) => {
    const current = get().byCourse[courseId] ?? [];
    const exists = current.includes(questionId);
    const nextList = exists
      ? current.filter((id) => id !== questionId)
      : [...current, questionId];
    const nextMap = { ...get().byCourse, [courseId]: nextList };
    persist(nextMap);
    set({ byCourse: nextMap });
    return !exists;
  },

  addQuestions: (courseId, questionIds) => {
    const current = get().byCourse[courseId] ?? [];
    const merged = Array.from(new Set([...current, ...questionIds.filter(Boolean)]));
    const nextMap = { ...get().byCourse, [courseId]: merged };
    persist(nextMap);
    set({ byCourse: nextMap });
  },

  clearCourse: (courseId) => {
    const nextMap = { ...get().byCourse, [courseId]: [] };
    persist(nextMap);
    set({ byCourse: nextMap });
  },

  getCourseIds: (courseId) => get().byCourse[courseId] ?? [],
}));
