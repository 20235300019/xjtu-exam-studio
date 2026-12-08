import type { InstalledCourseRecord } from '@/types';

export type MascotCharacterId = 'yuu' | 'touko';
export type MascotPose = 'peek' | 'cheer' | 'puzzle' | 'tired';

export interface MascotProfile {
  id: MascotCharacterId;
  name: string;
  src: Record<MascotPose, string>;
  lines: {
    overviewHover: string;
    dailyPeekHover: string;
    dailyMinimumTitle: string;
    dailyMinimumHint: string;
    dailyDeferredTitle: (count: number) => string;
    dailyDeferredBody: string;
    dailyEmptyReview: string;
    dailyCheerTitle: (count: number) => string;
    dailyCheerBody: string;
    graderAllCorrectTitle: string;
    graderAllCorrectBody: string;
  };
}

const MASCOT_PROFILES: Record<MascotCharacterId, MascotProfile> = {
  yuu: {
    id: 'yuu',
    name: '小侑',
    src: {
      peek: `${import.meta.env.BASE_URL}mascot/peek.png`,
      cheer: `${import.meta.env.BASE_URL}mascot/cheer.png`,
      puzzle: `${import.meta.env.BASE_URL}mascot/puzzle.png`,
      tired: `${import.meta.env.BASE_URL}mascot/tired.png`,
    },
    lines: {
      overviewHover: '小侑提醒：今天也一起把题一步步吃透吧～',
      dailyPeekHover: '小侑陪你盯题中！先理清思路再落笔 ✨',
      dailyMinimumTitle: '已切换至保底档，只保留核心高频拿分题',
      dailyMinimumHint: '精力恢复后随时可切回标准档',
      dailyDeferredTitle: (count) => `今日已结单，剩余 ${count} 题已温和顺延`,
      dailyDeferredBody:
        '没关系，未做题目已自动流转到本周「周末查漏补缺」缓冲池，先好好休息一下吧。',
      dailyEmptyReview: '当前没有错题或卡顿题，继续保持！',
      dailyCheerTitle: (count) => `太棒了！今日 ${count} 道题已全部攻克清零 🎉`,
      dailyCheerBody:
        '知识点掌握情况已自动同步至本地学习档案，去休息一下或继续下一天的节奏吧！',
      graderAllCorrectTitle: '太棒了！AI 批改全部正确 🎉',
      graderAllCorrectBody: '这份手写答卷已逐题核验并完成批改，所有掌握状态与记录均已就绪！',
    },
  },
  touko: {
    id: 'touko',
    name: '七海灯子',
    src: {
      peek: `${import.meta.env.BASE_URL}mascot/touko-peek.png`,
      cheer: `${import.meta.env.BASE_URL}mascot/touko-cheer.png`,
      puzzle: `${import.meta.env.BASE_URL}mascot/touko-puzzle.png`,
      tired: `${import.meta.env.BASE_URL}mascot/touko-tired.png`,
    },
    lines: {
      overviewHover: '灯子：稳住节奏，把每个定理和步骤都推演到位。',
      dailyPeekHover: '灯子学姐监督中！看清条件再动笔哦 ✨',
      dailyMinimumTitle: '已切换至保底档，优先拿下核心必考题',
      dailyMinimumHint: '状态回升后再切回标准档补齐其余题目',
      dailyDeferredTitle: (count) => `今日已收工，余下 ${count} 题已排入周末缓冲`,
      dailyDeferredBody:
        '不必勉强自己，未完成部分已记入本周「周末查漏补缺」缓冲池，先休息调整状态吧。',
      dailyEmptyReview: '这一栏目前干干净净，没有遗留错题或卡顿题，做得很稳！',
      dailyCheerTitle: (count) => `真厉害，今日 ${count} 道题已经全部稳稳拿下 🎉`,
      dailyCheerBody:
        '练习进度已收入本地学习档案，保持这份专注与从容，接下来也请继续加油。',
      graderAllCorrectTitle: '全部正确！这份答卷完成得很漂亮 🎉',
      graderAllCorrectBody: '逐题核验均已通过并入库归档，今天的练习交出了一份满分答卷。',
    },
  },
};

/**
 * 按当前学科解析对应桌宠配置：
 * - 高数 III / 大机基：小侑
 * - 大化 / 线代：七海灯子
 */
export function getCourseMascot(
  course: Pick<InstalledCourseRecord, 'id' | 'short_name' | 'name'> | null | undefined,
): MascotProfile {
  const key = `${course?.id ?? ''} ${course?.short_name ?? ''} ${course?.name ?? ''}`.toLowerCase();
  if (
    key.includes('chem') ||
    key.includes('大化') ||
    key.includes('化学') ||
    key.includes('linalg') ||
    key.includes('线代')
  ) {
    return MASCOT_PROFILES.touko;
  }
  return MASCOT_PROFILES.yuu;
}
