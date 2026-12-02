import { ThinkingLevel, Type } from '@google/genai';
import { generateContentWithFallback } from './aiClient.ts';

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

const FAST_MENTOR_MODELS = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen', 'gemini-2.5-flash-lite', 'gemini-2.5-flash'] as const;

function buildDeterministicAnalysis(params: {
  studentName: string;
  subject: string;
  score: number;
  maxScore: number;
  correctCount: number;
  wrongCount: number;
  unattemptedCount: number;
  accuracy: number;
  negMarksPerQ: number;
  nextTopicInfo: string;
  topicStats: TopicStat[];
  lang: 'en' | 'hi';
}): AiAnalysisReport {
  const sortedByAcc = [...params.topicStats].sort((a, b) => b.accuracy - a.accuracy);
  const strongTopics = sortedByAcc
    .filter((t) => t.accuracy >= 60 && t.correct > 0)
    .slice(0, 3)
    .map((t) => t.topic);
  const weakTopics = [...sortedByAcc]
    .reverse()
    .filter((t) => t.wrong > 0 || t.accuracy < 50)
    .slice(0, 3)
    .map((t) => t.topic);

  const marksLost = Number((params.wrongCount * params.negMarksPerQ).toFixed(2));
  const totalQ = params.correctCount + params.wrongCount + params.unattemptedCount;
  const pct = params.maxScore > 0 ? Math.round((params.score / params.maxScore) * 100) : 0;

  if (params.lang === 'hi') {
    return {
      verdict: `${params.studentName}, आपने ${params.subject} टेस्ट में ${params.score}/${params.maxScore} (${pct}%) अंक और ${params.accuracy}% सटीकता हासिल की है। ${
        params.accuracy >= 75
          ? 'आपकी सटीकता बहुत मजबूत है—अब हल करने की गति और अटेम्प्ट रेशियो बढ़ाने पर ध्यान दें।'
          : 'मुख्य अवधारणाओं और निगेटिव मार्किंग पर नियंत्रण रखकर आप अगले टेस्ट में स्कोर तेजी से बढ़ा सकते हैं।'
      }`,
      strategyInsight: `कुल ${totalQ} प्रश्नों में से ${params.correctCount} सही, ${params.wrongCount} गलत और ${params.unattemptedCount} छोड़े गए। गलत उत्तरों के कारण ${marksLost} अंक निगेटिव मार्किंग में कटे—केवल उन्हीं प्रश्नों को हल करें जिनमें कम से कम 2 विकल्प पक्के तौर पर हट सकें।`,
      strongTopics: strongTopics.length > 0 ? strongTopics : [params.topicStats[0]?.topic || params.subject],
      weakTopics: weakTopics.length > 0 ? weakTopics : [params.topicStats[params.topicStats.length - 1]?.topic || params.subject],
      actionPlan: [
        `नीचे दिए गए गलत और छोड़े गए प्रश्नों को Mistake Book में सेव करके दोबारा हल करें।`,
        weakTopics[0]
          ? `कमजोर टॉपिक "${weakTopics[0]}" के बेसिक फॉर्मूले और कम से कम 15 PYQ प्रश्नों का अभ्यास करें।`
          : `${params.subject} के प्रमुख सूत्रों और यूनिट्स का 20 मिनट रिवीजन करें।`,
        params.nextTopicInfo
          ? `अगले टेस्ट के टॉपिक (${params.nextTopicInfo}) की तैयारी अभी से शुरू कर दें।`
          : 'अगले मॉक टेस्ट में निगेटिव मार्किंग से बचने के लिए 80%+ सटीकता का लक्ष्य रखें।',
      ],
      lang: 'hi',
      generatedAt: new Date().toISOString(),
    };
  }

  return {
    verdict: `${params.studentName}, you scored ${params.score}/${params.maxScore} (${pct}%) in ${params.subject} with ${params.accuracy}% accuracy. ${
      params.accuracy >= 75
        ? 'Your accuracy foundation is solid—focus next on attempt volume and pacing across unattempted questions.'
        : 'Tightening concept recall and curbing risky guesses can lift your score substantially in the very next paper.'
    }`,
    strategyInsight: `Out of ${totalQ} questions, you got ${params.correctCount} right, ${params.wrongCount} wrong, and skipped ${params.unattemptedCount}. Negative marking cost you ${marksLost} mark(s)—use strict 2-option elimination before locking uncertain answers.`,
    strongTopics: strongTopics.length > 0 ? strongTopics : [params.topicStats[0]?.topic || params.subject],
    weakTopics: weakTopics.length > 0 ? weakTopics : [params.topicStats[params.topicStats.length - 1]?.topic || params.subject],
    actionPlan: [
      `Bookmark your wrong and skipped questions into your Mistake Book and re-solve them without peeking at solutions.`,
      weakTopics[0]
        ? `Revise core formulas and practice 15 targeted MCQs specifically from "${weakTopics[0]}".`
        : `Do a focused 20-minute formula and concept drill for ${params.subject}.`,
      params.nextTopicInfo
        ? `Preview the upcoming scheduled topic (${params.nextTopicInfo}) ahead of the next live paper.`
        : 'Aim for 80%+ accuracy on your attempted questions in the next CBT session.',
    ],
    lang: 'en',
    generatedAt: new Date().toISOString(),
  };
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
  const marksLostToNegative = Number((params.wrongCount * params.negMarksPerQ).toFixed(2));
  const langInstruction =
    params.lang === 'hi'
      ? 'Write ALL output fields in natural, clear Devanagari Hindi (with standard English technical/math terms where helpful).'
      : 'Write ALL output fields in clear, concise academic English.';

  const prompt = `Analyze this student's competitive exam attempt like an experienced academic mentor.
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

  try {
    const response = await generateContentWithFallback(
      (model) => ({
        contents: prompt,
        config: {
          systemInstruction:
            'You are a precision Competitive Exam Coach. Give specific, data-backed coaching based strictly on the provided topic metrics and mistake patterns. Avoid generic fluff.',
          ...(model.startsWith('gemini-4') ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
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
      }),
      {
        modelChain: FAST_MENTOR_MODELS,
        perAttemptTimeoutMs: 9000,
        maxTotalMs: 20000,
      }
    );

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
  } catch (err) {
    console.warn('[ExamCoach] Fast fallback activated:', err instanceof Error ? err.message : err);
    return buildDeterministicAnalysis(params);
  }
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
2. Clean step-by-step derivation/logic using textbook LaTeX ($...$ inline, $$...$$ block equations, $\\ce{...}$ for chemical formulas/reactions, and [chem:SMILES] if illustrating an organic ring like [chem:c1ccccc1] for Benzene).
3. A quick exam shortcut or key formula/trap to remember.`;

  try {
    const response = await generateContentWithFallback(
      (model) => ({
        contents: prompt,
        config: {
          systemInstruction:
            'You are Ravish Sir, a top Competitive Exam subject mentor. Explain concepts clearly and accurately using textbook LaTeX ($...$, $$...$$), $\\ce{...}$ chemical formulas, and [chem:SMILES] for 2D molecular rings when needed, without markdown code fences.',
          ...(model.startsWith('gemini-4') ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        },
      }),
      {
        modelChain: FAST_MENTOR_MODELS,
        perAttemptTimeoutMs: 10000,
        maxTotalMs: 22000,
      }
    );

    const reply = (response.text ?? '').trim();
    if (reply) return reply;
  } catch (err) {
    console.warn('[RavishSir] Fast fallback activated:', err instanceof Error ? err.message : err);
  }

  // Deterministic step-by-step fallback so students always get immediate help
  if (params.lang === 'hi') {
    return [
      `1. सही उत्तर: ${correctLabel} (${params.selectedIndex !== null ? `आपने चुना: ${chosenLabel}` : 'आपने यह प्रश्न नहीं चुना था'})।`,
      `2. मुख्य व्याख्या (${params.topic}): ${params.baseExplanation}`,
      `3. परीक्षा टिप: इस टॉपिक (${params.topic}) के मुख्य सूत्र और इकाइयों (Units/Sign) को ध्यान में रखकर विकल्पों को एलिमिनेट करें।`,
    ].join('\n\n');
  }

  return [
    `1. Verified Answer: ${correctLabel} (${params.selectedIndex !== null ? `Your choice: ${chosenLabel}` : 'Unattempted'}).`,
    `2. Step-by-Step Concept (${params.topic}): ${params.baseExplanation}`,
    `3. Exam Strategy: Double-check units, signs, and boundary conditions in "${params.topic}" before locking an option.`,
  ].join('\n\n');
}
