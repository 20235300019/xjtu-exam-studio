import type { AppSettings, QuestionRecord, StudyPlanRecord } from '@/types';

export interface AiAskParams {
  settings: AppSettings;
  courseName: string;
  question?: QuestionRecord | null;
  selectedText?: string;
  userPrompt: string;
  /** 可选：来自 Apple Pencil 草稿板的 PNG dataURL（仅 Gemini 多模态支持） */
  scratchpadImageBase64?: string;
}

export interface AiAskResponse {
  answer: string;
  model: string;
}

export interface PdfGradingRecord {
  question_id: string;
  result: 'correct' | 'careless' | 'partial' | 'wrong' | 'unanswered';
  score_ratio: number;
  error_tags: string[];
  user_answer_summary: string;
  feedback: string;
}

export interface PdfGradingResponse {
  summary: string;
  records: PdfGradingRecord[];
  model: string;
}

/** 构造可供「📋 复制上下文提问」兜底模式使用的完整提示词 */
export function buildCopyableContextPrompt(params: {
  courseName: string;
  question?: QuestionRecord | null;
  selectedText?: string;
  userPrompt?: string;
}): string {
  const parts: string[] = [`我正在复习西交《${params.courseName || '期末课程'}》，请帮我详细解答：`];
  const q = params.question;
  if (q) {
    parts.push(
      `【题目】(${q.id} · 第${q.chapter_no}章 · ${q.knowledge_point}${q.source_detail ? ` · ${q.source_detail}` : ''})\n${q.stem}`,
    );
    if (Array.isArray(q.options) && q.options.length > 0) {
      parts.push(`【选项】\n${q.options.join('\n')}`);
    }
    if (q.answer) parts.push(`【参考答案】${q.answer}`);
    if (q.analysis) parts.push(`【原解析】\n${q.analysis}`);
  }
  if (params.selectedText?.trim()) {
    parts.push(`【我划选卡住的片段】\n「${params.selectedText.trim()}」`);
  }
  parts.push(
    `【我的追问】\n${(params.userPrompt || '请详细讲透我划选的这一步为什么成立，以及考场上怎么想到这一步。').trim()}`,
  );
  return parts.join('\n\n');
}

function buildTutorSystemPrompt(courseName: string): string {
  return [
    `你是一位耐心的西安交通大学（XJTU）本科《${courseName || '期末复习'}》课程助教。`,
    '学生正在刷期末真题，并对题目、解析或自己的演算草稿提问。',
    '回答要求：',
    '1. 使用简体中文，直击卡点，先给一句直观结论，再分步骤讲透推导细节；',
    '2. 数学与化学公式一律使用标准 KaTeX 兼容 LaTeX：行内公式用 $...$，独立公式用 $$...$$；禁止使用 \\ce{} 宏（化学式请用 $\\mathrm{H_2O}$、$\\mathrm{Fe^{3+}}$ 等写法）；',
    '3. 如果学生怀疑原解析有误或发来手写草稿，请独立演算核验，直接指出对错与卡壳点；',
    '4. 结尾用 1~2 句话提炼「考场避坑 / 速记口诀」，便于归档进个人疑难笔记。',
  ].join('\n');
}

async function callGeminiWithFallback(params: {
  apiKey: string;
  primaryModel: string;
  body: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<{ json: Record<string, unknown>; model: string }> {
  const cleanKey = params.apiKey.trim();
  const isAqKey = cleanKey.startsWith('AQ.');
  const candidates = [
    ...new Set([
      (params.primaryModel || 'gemini-3.5-flash').trim(),
      'gemini-3.5-flash',
      'gemini-flash-latest',
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
    ]),
  ];

  // Google 新版 AQ. 授权密钥必须通过 x-goog-api-key 请求头传递（同时兼容旧版 AIza Key）
  // 若是 AQ. 密钥，依次尝试 Gemini Developer API 与 Vertex AI Express 端点
  const buildEndpoints = (model: string): string[] => {
    const encoded = encodeURIComponent(model);
    const list = [
      `https://generativelanguage.googleapis.com/v1beta/models/${encoded}:generateContent`,
    ];
    if (isAqKey) {
      list.push(
        `https://aiplatform.googleapis.com/v1/publishers/google/models/${encoded}:generateContent?key=${encodeURIComponent(cleanKey)}`,
      );
    }
    return list;
  };

  let lastError = 'Gemini 请求失败';
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const endpoints = buildEndpoints(model);

    for (const endpoint of endpoints) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 90000);

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cleanKey,
          },
          body: JSON.stringify(params.body),
          signal: controller.signal,
        });
        const text = await res.text();
        let json: Record<string, unknown> = {};
        try {
          json = JSON.parse(text);
        } catch {
          // 忽略非 JSON
        }

        if (res.ok) {
          return { json, model };
        }

        const errMsg =
          ((json.error as Record<string, unknown> | undefined)?.message as string) ||
          text.slice(0, 180) ||
          `HTTP ${res.status}`;

        if (res.status === 400 || res.status === 401 || res.status === 403) {
          lastError = `Gemini API 鉴权或参数错误 (${res.status})：${errMsg}`;
          // 若当前还有下一个端点（例如 AQ. 密钥切换 Vertex AI 端点），继续尝试
          continue;
        }
        if (res.status === 429) {
          lastError = 'Gemini 免费层触发瞬时限流 (429)，请稍候十几秒重试，或先用「复制上下文提问」兜底';
        } else {
          lastError = `Gemini 请求失败 (HTTP ${res.status})：${errMsg}`;
        }

        if (![404, 429, 500, 503].includes(res.status)) {
          throw new Error(lastError);
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          lastError = '请求 Gemini API 超时，请检查网络或代理状态';
        } else {
          lastError = err instanceof Error ? err.message : String(err);
        }
      } finally {
        clearTimeout(timer);
      }
    }

    if (i < candidates.length - 1) {
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  throw new Error(lastError);
}

/** 划词追问 / 单题草稿诊断（同时支持 Gemini 原生与 OpenAI/DeepSeek 兼容接口） */
export async function askAiQuestion(params: AiAskParams): Promise<AiAskResponse> {
  const { settings, courseName, question, selectedText, userPrompt, scratchpadImageBase64 } = params;
  const systemText = buildTutorSystemPrompt(courseName);
  const userText = buildCopyableContextPrompt({
    courseName,
    question,
    selectedText,
    userPrompt,
  });

  if (settings.ai_provider === 'openai_compat') {
    const apiKey = settings.openai_api_key.trim();
    if (!apiKey) {
      throw new Error('尚未配置 OpenAI 兼容 API Key。请前往「课程包 & 设置」填写，或使用「复制上下文提问」。');
    }
    const baseUrl = (settings.openai_base_url || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
    const model = (settings.openai_model || 'deepseek-chat').trim();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.35,
          messages: [
            { role: 'system', content: systemText },
            { role: 'user', content: userText },
          ],
        }),
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const msg =
          ((json.error as Record<string, unknown> | undefined)?.message as string) ||
          `HTTP ${res.status}`;
        throw new Error(`OpenAI 兼容接口报错：${msg}`);
      }
      const choices = json.choices as Array<{ message?: { content?: string } }> | undefined;
      const answer = choices?.[0]?.message?.content?.trim() || '';
      if (!answer) throw new Error('模型未返回有效文本内容');
      return { answer, model };
    } finally {
      clearTimeout(timer);
    }
  }

  // 默认：Gemini 原生直连（支持多模态草稿图诊断）
  const apiKey = settings.gemini_api_key.trim();
  if (!apiKey) {
    throw new Error('尚未配置 Gemini API Key。请前往「课程包 & 设置」填入免费 Key，或点「复制上下文提问」。');
  }

  const parts: Array<Record<string, unknown>> = [];
  if (scratchpadImageBase64) {
    const cleanBase64 = scratchpadImageBase64.replace(/^data:image\/\w+;base64,/, '');
    parts.push({
      inlineData: {
        mimeType: 'image/png',
        data: cleanBase64,
      },
    });
  }
  parts.push({ text: userText });

  const { json, model } = await callGeminiWithFallback({
    apiKey,
    primaryModel: settings.gemini_model,
    body: {
      systemInstruction: { parts: [{ text: systemText }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.35,
        maxOutputTokens: 2048,
      },
    },
  });

  const candidates = json.candidates as
    | Array<{ content?: { parts?: Array<{ text?: string }> } }>
    | undefined;
  const answer =
    candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('\n')
      .trim() || '';

  if (!answer) throw new Error('Gemini 未返回有效文本内容，请重试');
  return { answer, model };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** 使用 Gemini 多模态直传批改 GoodNotes 手写答卷 PDF */
export async function gradeHandwrittenPdfWithGemini(params: {
  settings: AppSettings;
  courseName: string;
  plan: StudyPlanRecord;
  questions: QuestionRecord[];
  pdfBlob: Blob;
}): Promise<PdfGradingResponse> {
  const apiKey = params.settings.gemini_api_key.trim();
  if (!apiKey) {
    throw new Error('手写 PDF 逐题批改需使用 Gemini 原生多模态能力，请先在「课程包 & 设置」填入 Gemini API Key。');
  }
  if (params.pdfBlob.size > 18 * 1024 * 1024) {
    throw new Error('PDF 超过 18MB 上限，建议在 GoodNotes 导出时选择「标准/压缩画质」再上传。');
  }

  const qListText = params.questions
    .map((q, idx) =>
      [
        `【第 ${idx + 1} 题 | ID: ${q.id} | 题型: ${q.q_type} | 考点: ${q.knowledge_point}】`,
        `题干：${q.stem}`,
        Array.isArray(q.options) && q.options.length ? `选项：${q.options.join(' / ')}` : '',
        `标准答案：${q.answer}`,
        `参考解析：${q.analysis}`,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n---\n\n');

  const systemText = [
    `你是一位严谨细致的西安交通大学《${params.courseName}》阅卷老师。`,
    '请仔细阅读学生上传的手写答卷 PDF（含手写步骤、涂改、最终结论），对照题目列表与标准答案逐题批改。',
    '批改判定标准（result 字段只能取以下 5 个值之一）：',
    '- "correct": 最终答案正确且主要推导步骤无实质性错误；',
    '- "careless": 思路和方法正确，但正负号漏写、算术失误、抄错数字等粗心扣分；',
    '- "partial": 方向对但中间卡壳、漏分类讨论或只写了一半；',
    '- "wrong": 概念/方法完全错误或根本不会做；',
    '- "unanswered": 卷面上该题完全空白没写。',
    '严格返回合法 JSON 对象：',
    '{ "summary": "整卷总体评价与提分建议(1~2句)", "records": [ { "question_id": "题目ID", "result": "correct|careless|partial|wrong|unanswered", "score_ratio": 0.0到1.0, "error_tags": ["简短错因标签"], "user_answer_summary": "概括学生写了什么", "feedback": "具体中文批改建议(公式用$...$)" } ] }',
  ].join('\n');

  const pdfBase64 = arrayBufferToBase64(await params.pdfBlob.arrayBuffer());

  const { json, model } = await callGeminiWithFallback({
    apiKey,
    primaryModel: params.settings.gemini_model,
    timeoutMs: 240000,
    body: {
      systemInstruction: { parts: [{ text: systemText }] },
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'application/pdf', data: pdfBase64 } },
            {
              text: `任务编号：${params.plan.id}（${params.plan.title}），共 ${params.questions.length} 道题。\n请逐题批改并返回 JSON：\n\n${qListText}`,
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 8192,
        responseMimeType: 'application/json',
      },
    },
  });

  const candidates = json.candidates as
    | Array<{ content?: { parts?: Array<{ text?: string }> } }>
    | undefined;
  const rawText =
    candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('\n')
      .trim() || '';

  if (!rawText) throw new Error('Gemini 未返回有效批改 JSON');
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned) as { summary?: string; records?: PdfGradingRecord[] };

  return {
    summary: parsed.summary || '',
    records: Array.isArray(parsed.records) ? parsed.records : [],
    model,
  };
}
