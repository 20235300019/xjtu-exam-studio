import { create } from 'zustand';
import type { PrintablePaperOptions } from '@/services/pdf-exporter';
import type { QuestionRecord } from '@/types';

export type NavView =
  | 'overview'
  | 'daily'
  | 'bank'
  | 'builder'
  | 'mistakes'
  | 'knowledge'
  | 'materials'
  | 'library';

interface ToastState {
  message: string;
  tone: 'info' | 'success' | 'error';
}

export interface AiAskRequest {
  question?: QuestionRecord | null;
  selectedText?: string;
  initialPrompt?: string;
  autoOpenPaste?: boolean;
}

interface AppStoreState {
  activeView: NavView;
  activeCourseId: string;
  selectedPlanId: string;
  toast: ToastState | null;
  isOnline: boolean;
  aiAskRequest: AiAskRequest | null;
  printPaperOptions: PrintablePaperOptions | null;
  printBlockedHint: boolean;
  setActiveView: (view: NavView) => void;
  setActiveCourseId: (courseId: string) => void;
  setSelectedPlanId: (planId: string) => void;
  jumpToPlan: (courseId: string, planId: string) => void;
  openAskAi: (req: AiAskRequest) => void;
  closeAskAi: () => void;
  setPrintPaperOptions: (opts: PrintablePaperOptions | null) => void;
  setPrintBlockedHint: (blocked: boolean) => void;
  showToast: (message: string, tone?: ToastState['tone']) => void;
  clearToast: () => void;
  setOnline: (online: boolean) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useAppStore = create<AppStoreState>((set) => ({
  activeView: 'overview',
  activeCourseId: '',
  selectedPlanId: '',
  toast: null,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  aiAskRequest: null,
  printPaperOptions: null,
  printBlockedHint: false,

  setActiveView: (activeView) => set({ activeView }),
  setActiveCourseId: (activeCourseId) => set({ activeCourseId }),
  setSelectedPlanId: (selectedPlanId) => set({ selectedPlanId }),
  jumpToPlan: (courseId, planId) =>
    set({ activeCourseId: courseId, selectedPlanId: planId, activeView: 'daily' }),
  openAskAi: (aiAskRequest) => set({ aiAskRequest }),
  closeAskAi: () => set({ aiAskRequest: null }),
  setPrintPaperOptions: (printPaperOptions) =>
    set((state) => ({
      printPaperOptions,
      printBlockedHint: printPaperOptions ? state.printBlockedHint : false,
    })),
  setPrintBlockedHint: (printBlockedHint) => set({ printBlockedHint }),
  showToast: (message, tone = 'info') => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: { message, tone } });
    toastTimer = setTimeout(() => {
      set({ toast: null });
      toastTimer = null;
    }, 3200);
  },
  clearToast: () => set({ toast: null }),
  setOnline: (isOnline) => set({ isOnline }),
}));
