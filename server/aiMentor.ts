import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Performance analytics engine is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface TopicStat {
  topic: string;
  total: number;
  correct: number;
  wrong: number;
  skipped: number;
  accuracy: number;
  netMarks: number;
}

export interface AiAnalysisReport {
  verdict: string;
  strategyInsight: string;
  strongTopics: string[];
  weakTopics: string[];
  actionPlan: string[];
  lang: 'en' | 'hi';
  generatedAt: string;
}

export async function generateAttemptAiAnalysis(params: {
  studentName: string;
  className: string;
  testTitle: string;
  subject: string;
  difficulty: string;
  score: number;
  maxScore: number;
  correctCount: number;
  wrongCount: number;
  unattemptedCount: number;
  accuracy: number;
  negMarksPerQ: number;
  nextTopicInfo: string;
  topicStats: TopicStat[];
  wrongSamples: Array<{ topic: string; question: string; chosen: string; correct: string }>;
  lang: 'en' | 'hi';
}): Promise<AiAnalysisReport> {
  const ai = getAiClient();
  const marksLostToNegative = Number((params.wrongCount * params.negMarksPerQ).toFixed(2));
  const langInstruction =
    params.lang === 'hi'
      ? 'Write ALL output fields in natural, clear Devanagari Hindi (with standard English technical/math terms where helpful).'
      : 'Write ALL output fields in clear, concise academic English.';

  const prompt = `Analyze this student's competitive exam attempt like an experienced JEE Main / Olympiad academic mentor.
${langInstruction}

STUDENT: ${params.studentName} (${params.className})
EXAM: ${params.testTitle} | Subject: ${params.subject} | Tier: ${params.difficulty}
SCORE: ${params.score} / ${params.maxScore} | Accuracy: ${params.accuracy}%
BREAKDOWN: Correct=${params.correctCount}, Wrong=${params.wrongCount}, Unattempted=${params.unattemptedCount}, Marks Lost to Negative Marking=${marksLostToNegative}
NEXT SCHEDULED TOPIC: ${params.nextTopicInfo || 'Upcoming syllabus topic'}

TOPIC-WISE STATS:
${params.topicStats
  .map(
    (t) =>
      `- ${t.topic}: ${t.correct}/${t.total} correct, ${t.wrong} wrong, ${t.skipped} skipped, Accuracy ${t.accuracy}%, Net ${t.netMarks}`
  )
  .join('\n')}

SAMPLE MISTAKES (if any):
${
  params.wrongSamples.length > 0
    ? params.wrongSamples
        .slice(0, 5)
        .map((w, i) => `${i + 1}. [${w.topic}] ${w.question.slice(0, 140)} | Student chose: ${w.chosen} | Correct: ${w.correct}`)
        .join('\n')
    : 'No wrong answers recorded.'
}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are a precision JEE Main / Competitive Exam AI Coach. Give specific, data-backed coaching based strictly on the provided topic metrics and mistake patterns. Avoid generic fluff.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          verdict: {
            type: Type.STRING,
            description: '2 concise sentences summarizing exam performance and readiness.',
          },
          strategyInsight: {
            type: Type.STRING,
            description: 'Specific insight on attempt rate, accuracy, and negative marking control.',
          },
          strongTopics: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '1 to 3 strongest topics from the stats.',
          },
          weakTopics: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '1 to 3 weakest or error-prone topics needing revision.',
          },
          actionPlan: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Exactly 3 concrete study/practice steps before the next test.',
          },
        },
        required: ['verdict', 'strategyInsight', 'strongTopics', 'weakTopics', 'actionPlan'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    verdict?: string;
    strategyInsight?: string;
    strongTopics?: string[];
    weakTopics?: string[];
    actionPlan?: string[];
  };

  return {
    verdict: parsed.verdict || 'Performance summary generated.',
    strategyInsight: parsed.strategyInsight || 'Review skipped and incorrect questions carefully.',
    strongTopics: Array.isArray(parsed.strongTopics) ? parsed.strongTopics.slice(0, 4) : [],
    weakTopics: Array.isArray(parsed.weakTopics) ? parsed.weakTopics.slice(0, 4) : [],
    actionPlan: Array.isArray(parsed.actionPlan) ? parsed.actionPlan.slice(0, 4) : [],
    lang: params.lang,
    generatedAt: new Date().toISOString(),
  };
}

export async function solveQuestionDoubt(params: {
  subject: string;
  topic: string;
  questionText: string;
  options: string[];
  correctIndex: number;
  selectedIndex: number | null;
  baseExplanation: string;
  doubtPrompt: string;
  lang: 'en' | 'hi';
}): Promise<string> {
  const ai = getAiClient();
  const langRule =
    params.lang === 'hi'
      ? 'Respond in clear Devanagari Hindi (you may keep standard math/physics symbols in English). Keep formatting clean with short numbered steps.'
      : 'Respond in clear, structured English with short numbered steps.';

  const chosenLabel =
    params.selectedIndex !== null && params.options[params.selectedIndex]
      ? `Option ${params.selectedIndex + 1}: ${params.options[params.selectedIndex]}`
      : 'Unattempted';
  const correctLabel = `Option ${params.correctIndex + 1}: ${params.options[params.correctIndex] || ''}`;

  const prompt = `A student has finished their competitive exam and is reviewing this question.
${langRule}

SUBJECT: ${params.subject} | TOPIC: ${params.topic}
QUESTION: ${params.questionText}
OPTIONS:
${params.options.map((o, idx) => `(${idx + 1}) ${o}`).join('\n')}

OFFICIAL CORRECT ANSWER: ${correctLabel}
STUDENT SELECTED: ${chosenLabel}
OFFICIAL BRIEF SOLUTION: ${params.baseExplanation}

STUDENT DOUBT: "${params.doubtPrompt}"

Provide:
1. Direct answer to the student's doubt (including why their selected option is wrong if they got it wrong).
2. Clean step-by-step JEE-level derivation/logic.
3. A quick exam shortcut or key formula/trap to remember.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are a top JEE Main / Olympiad subject tutor. Explain concepts clearly, concisely, and accurately without using markdown code blocks or clutter.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const reply = (response.text ?? '').trim();
  if (!reply) {
    throw new Error('Doubt Solver could not generate an explanation.');
  }
  return reply;
}
