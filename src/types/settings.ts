export type AiProvider = 'gemini' | 'openai_compat';

export interface AppSettings {
  ai_provider: AiProvider;
  gemini_api_key: string;
  gemini_model: string;
  openai_base_url: string;
  openai_api_key: string;
  openai_model: string;
  materials_proxy_url: string;
  webdav_url: string;
  webdav_username: string;
  webdav_password: string;
  webdav_path: string;
  blind_hide_meta_default: boolean;
  active_course_id: string;
  last_sync_at: string;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  ai_provider: 'gemini',
  gemini_api_key: '',
  gemini_model: 'gemini-2.5-flash',
  openai_base_url: 'https://api.deepseek.com/v1',
  openai_api_key: '',
  openai_model: 'deepseek-chat',
  materials_proxy_url: '',
  webdav_url: 'https://dav.jianguoyun.com/dav/',
  webdav_username: '',
  webdav_password: '',
  webdav_path: '/xjtu-exam-studio/sync-backup.examhub-backup',
  blind_hide_meta_default: true,
  active_course_id: '',
  last_sync_at: '',
};

/** 全局通用错因胶囊预设（课程包可通过 reason_presets.json 追加或覆盖） */
export const DEFAULT_REASON_PRESETS = {
  careless: [
    '正负号漏写/看反',
    '算术或展开计算失误',
    '抄错题干数字/条件',
    '公式系数/下标记错',
    '漏写定义域/单位/常数C',
    '选择题看错选项',
  ],
  partial: [
    '第一步切入点卡壳',
    '公式记得不够熟',
    '变形/换元技巧不熟练',
    '分类讨论漏情况',
    '做到一半思路中断',
    '答案对了但过程不确定',
  ],
  wrong: [
    '核心概念/定义盲区',
    '定理/公式完全忘了',
    '没见过这类母题',
    '综合大题不会拆解',
    '证明思路完全没有',
    '代码/语法逻辑没看懂',
  ],
} as const;
