/**
 * 多选题答案提取与精确比对工具：
 * 支持 BCE、B、C、E、B, C, E、B C E 等常见格式，忽略顺序与大小写，
 * 精确区分 全对（exact）/ 漏选（partial）/ 错选（wrong）。
 */

export type MultiChoiceJudgeStatus = 'exact' | 'partial' | 'wrong';

export interface MultiChoiceEvaluation {
  status: MultiChoiceJudgeStatus;
  pickedLetters: string[];
  expectedLetters: string[];
  pickedText: string;
  expectedText: string;
  missedLetters: string[];
  wrongLetters: string[];
}

/** 从答案文本或选项数组中提取去重并按字母升序排列的选项字母（如 A-Z） */
export function extractChoiceLetters(raw: string): string[] {
  if (!raw) return [];
  const matches = raw.toUpperCase().match(/[A-Z]/g);
  if (!matches) return [];
  return Array.from(new Set(matches)).sort();
}

/** 比对用户多选与标准答案，返回精确判定结果 */
export function evaluateMultiChoiceAnswer(
  picked: string[],
  expectedAnswer: string,
): MultiChoiceEvaluation {
  const pickedLetters = Array.from(
    new Set(
      picked
        .map((item) => item.trim().charAt(0).toUpperCase())
        .filter((ch) => /^[A-Z]$/.test(ch)),
    ),
  ).sort();
  const expectedLetters = extractChoiceLetters(expectedAnswer);

  const missedLetters = expectedLetters.filter((ch) => !pickedLetters.includes(ch));
  const wrongLetters = pickedLetters.filter((ch) => !expectedLetters.includes(ch));

  let status: MultiChoiceJudgeStatus = 'wrong';
  if (
    pickedLetters.length > 0 &&
    expectedLetters.length > 0 &&
    wrongLetters.length === 0 &&
    missedLetters.length === 0
  ) {
    status = 'exact';
  } else if (
    pickedLetters.length > 0 &&
    expectedLetters.length > 0 &&
    wrongLetters.length === 0 &&
    missedLetters.length > 0
  ) {
    status = 'partial';
  }

  return {
    status,
    pickedLetters,
    expectedLetters,
    pickedText: pickedLetters.join(''),
    expectedText: expectedLetters.join(''),
    missedLetters,
    wrongLetters,
  };
}
