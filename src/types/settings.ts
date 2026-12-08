export type AiLaunchMode = 'web' | 'ios_shortcut' | 'native_scheme';
export type ThemeMode = 'light' | 'dark' | 'system';
export type UpdateChannel = 'auto' | 'ghproxy' | 'github';

export const DEFAULT_CATALOG_URL =
  (import.meta.env.VITE_DEFAULT_CATALOG_URL as string | undefined)?.trim() ||
  'https://20235300019.github.io/xjtu-exam-packs-site/catalog.json';

export interface AppSettings {
  theme_mode: ThemeMode;
  gemini_app_url: string;
  ai_launch_mode: AiLaunchMode;
  ai_target_label: string;
  ai_shortcut_name: string;
  ai_native_uri: string;
  materials_proxy_url: string;
  catalog_url: string;
  webdav_url: string;
  webdav_username: string;
  webdav_password: string;
  webdav_path: string;
  blind_hide_meta_default: boolean;
  skip_careless_reason_modal: boolean;
  active_course_id: string;
  last_sync_at: string;
  auto_daily_webdav_sync: boolean;
  update_channel: UpdateChannel;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme_mode: 'system',
  gemini_app_url: 'https://gemini.google.com/app',
  ai_launch_mode: 'web',
  ai_target_label: 'Gemini',
  ai_shortcut_name: '',
  ai_native_uri: '',
  materials_proxy_url: '',
  catalog_url: DEFAULT_CATALOG_URL,
  webdav_url: 'https://dav.jianguoyun.com/dav/',
  webdav_username: '',
  webdav_password: '',
  webdav_path: '/xjtu-exam-studio/sync-backup.examhub-backup',
  blind_hide_meta_default: true,
  skip_careless_reason_modal: false,
  active_course_id: '',
  last_sync_at: '',
  auto_daily_webdav_sync: false,
  update_channel: 'auto',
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
