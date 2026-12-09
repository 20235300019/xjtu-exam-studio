import type { StudyPlanRecord } from '../types';

export interface PlanSelectionResolution {
  /** 是否需要调用 setSelectedPlanId 更新选中计划 */
  shouldUpdateSelection: boolean;
  /** 解析后的目标计划 ID（未就绪时保持原值） */
  nextSelectedPlanId: string | null;
  /** 解析后的目标周次（未就绪或无计划时为 null） */
  nextSelectedWeek: number | null;
}

/**
 * 解析每日练习页的计划选中状态与周次同步逻辑。
 * - 当课程数据尚未加载完成或归属 courseId 不匹配时（isReady=false），保持现有 selectedPlanId 不动。
 * - 当数据就绪且 selectedPlanId 命中当前课程计划时，锁定该计划并同步周次。
 * - 当数据就绪且 selectedPlanId 为空或不属当前课程时，回退到第一条计划。
 */
export function resolvePlanSelection(params: {
  isReady: boolean;
  plans: readonly StudyPlanRecord[];
  selectedPlanId: string | null;
}): PlanSelectionResolution {
  const { isReady, plans, selectedPlanId } = params;
  if (!isReady || plans.length === 0) {
    return {
      shouldUpdateSelection: false,
      nextSelectedPlanId: selectedPlanId,
      nextSelectedWeek: null,
    };
  }

  const found = selectedPlanId ? plans.find((p) => p.id === selectedPlanId) : undefined;
  if (found) {
    return {
      shouldUpdateSelection: false,
      nextSelectedPlanId: found.id,
      nextSelectedWeek: found.week_no,
    };
  }

  return {
    shouldUpdateSelection: true,
    nextSelectedPlanId: plans[0].id,
    nextSelectedWeek: plans[0].week_no,
  };
}
