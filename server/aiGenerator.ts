import { Type, ThinkingLevel } from '@google/genai';
import crypto from 'node:crypto';
import { db, logAutomation } from './db.ts';
import { EngineError, generateContentWithFallback, hasConfiguredEngineKey, sanitizeEngineError } from './aiClient.ts';
import { scheduleAutoCloudBackup } from './backup.ts';

export interface GeneratedQuestion {
  topic: string;
  en: string;
  hi: string;
  options_en: [string, string, string, string];
  options_hi: [string, string, string, string];
  ans: number;
  explanation_en: string;
  explanation_hi: string;
  concept_hash: string;
}

export interface GeneratePaperInput {
  classId: number;
  className: string;
  board?: string;
  subject: string;
  title: string;
  syllabus: string;
  selectedTopics: string[];
  pyqReference: string;
  difficulty: string;
  questionCount: number;
}

function normalizeQuestionText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').replace(/[^a-z0-9\s]/g, '').trim();
}

function hashConcept(text: string): string {
  return crypto.createHash('sha256').update(normalizeQuestionText(text)).digest('hex').slice(0, 16);
}

function getHistoricalQuestionContext(classId: number, subject: string): { hashes: Set<string>; recentStems: string[] } {
  const rows = db
    .prepare(`
      SELECT q.en, q.topic, q.concept_hash
      FROM questions q
      JOIN tests t ON t.id = q.test_id
      WHERE t.class_id = ? AND LOWER(t.subject) = LOWER(?)
      ORDER BY q.id DESC
      LIMIT 150
    `)
    .all(classId, subject) as Array<{ en: string; topic: string; concept_hash: string }>;

  const hashes = new Set<string>();
  const recentStems: string[] = [];
  for (const r of rows) {
    hashes.add(r.concept_hash);
    if (recentStems.length < 40) {
      recentStems.push(`[${r.topic}] ${r.en.slice(0, 100)}`);
    }
  }
  return { hashes, recentStems };
}

function getDifficultyInstruction(difficulty: string): string {
  const upper = difficulty.trim().toUpperCase();
  switch (upper) {
    case 'LOW':
      return 'DIFFICULTY = LOW: Focus on foundational definitions, direct single-step formulas, standard SI units, and clear conceptual recall.';
    case 'MEDIUM':
      return 'DIFFICULTY = MEDIUM: Focus on 2-step conceptual application, standard numerical problem-solving, and board/competitive level reasoning.';
    case 'HIGH':
      return 'DIFFICULTY = HIGH: Focus on deep analytical multi-concept numericals, tricky edge cases, assertion-reason logic, and advanced competitive rigor.';
    case 'PYQ':
      return 'DIFFICULTY = PYQ: Strictly match official Previous Year Question (PYQ) patterns, phrasing, numerical precision, and examiner traps for this exact target exam.';
    default:
      return `DIFFICULTY = ${difficulty}: Maintain strict exam standard and conceptual rigor.`;
  }
}

function parseJsonArrayResilient(rawText: string): unknown[] {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) return [];

  try {
    const direct = JSON.parse(cleaned) as unknown;
    if (Array.isArray(direct)) return direct;
    if (direct && typeof direct === 'object') return [direct];
  } catch {
    // Attempt salvage of any complete top-level JSON objects inside a truncated array
  }

  const objects: unknown[] = [];
  let inString = false;
  let escapeNext = false;
  let depth = 0;
  let objStart = -1;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escapeNext = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && objStart !== -1) {
        const candidate = cleaned.slice(objStart, i + 1);
        objStart = -1;
        try {
          const parsedObj = JSON.parse(candidate) as unknown;
          if (parsedObj && typeof parsedObj === 'object') {
            objects.push(parsedObj);
          }
        } catch {
          // Skip malformed individual object
        }
      }
    }
  }

  if (objects.length > 0) {
    return objects;
  }

  throw new Error('Question generator returned an invalid JSON payload.');
}

async function generateBatch(
  input: GeneratePaperInput,
  batchSize: number,
  batchIndex: number,
  totalBatches: number,
  batchTopics: string[],
  avoidStems: string[]
): Promise<GeneratedQuestion[]> {
  const avoidBlock =
    avoidStems.length > 0
      ? `\nDO NOT REPEAT OR PARAPHRASE ANY OF THESE PREVIOUSLY ASKED QUESTIONS:\n${avoidStems
          .slice(0, 25)
          .map((s, idx) => `${idx + 1}. ${s}`)
          .join('\n')}`
      : '';

  const pyqBlock = input.pyqReference.trim()
    ? `\nPYQ REFERENCE & EXAM STANDARD NOTES:\n${input.pyqReference.trim()}`
    : '';

  const topicFocusBlock =
    batchTopics.length > 0
      ? `ASSIGNED TOPIC(S) FOR THIS TEST (STRICTLY RESTRICT ALL QUESTIONS TO THESE TOPIC(S) ONLY):\n${batchTopics
          .map((t, i) => `${i + 1}. ${t}`)
          .join('\n')}`
      : `SYLLABUS:\n${input.syllabus}`;

  const boardBlock = input.board?.trim()
    ? `\nEDUCATION BOARD: ${input.board.trim()} Board (strictly align questions, textbook terminology, numerical standards, and style with the ${input.board.trim()} syllabus & exam pattern)`
    : '';

  const prompt = `Generate exactly ${batchSize} unique, high-precision bilingual (English + pure Devanagari Hindi) multiple-choice questions.

EXAM / CLASS TARGET: ${input.className}${boardBlock}
SUBJECT: ${input.subject}
TEST TITLE: ${input.title}
${getDifficultyInstruction(input.difficulty)}
BATCH: ${batchIndex + 1} of ${totalBatches}

${topicFocusBlock}
${pyqBlock}
${avoidBlock}

CRITICAL QUALITY RULES:
1. STRICT TOPIC ADHERENCE: Every question MUST belong directly to the assigned topic(s) listed above. Distribute questions evenly across all assigned topics if multiple topics are assigned.
2. STRICT DIFFICULTY ADHERENCE: Strictly follow the specified ${input.difficulty.toUpperCase()} difficulty standard.
3. BILINGUAL PRECISION: Provide clean English ("en") and natural, grammatically accurate Hindi in Devanagari script ("hi")—never Hinglish.
4. OPTIONS: Both "options_en" and "options_hi" MUST each contain exactly 4 distinct options.
5. VERIFIED ANSWER KEY: "ans" MUST be the exact 0-based integer index (0, 1, 2, or 3) of the single unambiguously correct option, verified mathematically/conceptually before outputting.
6. EXPLANATIONS: Provide clear, concise step-by-step solutions in both English ("explanation_en") and Hindi ("explanation_hi").
7. BOOK-QUALITY MATHEMATICS & CHEMISTRY FORMATTING (MANDATORY):
   - Use KaTeX LaTeX notation for ALL mathematical formulas, equations, fractions, roots, integrals, summations, vectors, matrices, powers, and Greek symbols: wrap inline math in $...$ (e.g., $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$, $\\int_0^\\pi \\sin x\\,dx = 2$, $\\vec{F} = q(\\vec{v} \\times \\vec{B})$) and multi-line/important derivations in $$...$$.
   - For chemical equations, stoichiometry, ions, and reaction arrows, ALWAYS use \\ce{...} inside $...$ (e.g., $\\ce{C6H6 + HNO3 ->[H2SO4] C6H5NO2 + H2O}$, $\\ce{SO4^{2-}}$, $\\ce{N2 + 3H2 <=> 2NH3}$).
   - For Organic Chemistry / molecular structure questions or options (e.g., Benzene, Phenol, Aniline, Toluene, Nitrobenzene, Naphthalene, Cyclohexane, haloarenes, esters, functional isomers, IUPAC structure identification, or reaction products), include a clean SMILES diagram tag [chem:SMILES] or [chem:SMILES|Optional Label] (for example: [chem:c1ccccc1] for Benzene, [chem:Oc1ccccc1] for Phenol, [chem:Nc1ccccc1] for Aniline, [chem:Cc1ccccc1] for Toluene, [chem:[O-][N+](=O)c1ccccc1] for Nitrobenzene, [chem:C1CCCCC1] for Cyclohexane). NEVER draw ASCII-art rings or dashes!`;

  const buildSchemaConfig = (model: string, useSchema: boolean) => ({
    contents: useSchema
      ? prompt
      : `${prompt}\n\nReturn ONLY a raw JSON array of ${batchSize} objects matching keys: topic, en, hi, options_en (4 strings), options_hi (4 strings), ans (integer 0-3), explanation_en, explanation_hi.`,
    config: {
      systemInstruction:
        'You are an official Competitive Exam paper setter. Strictly obey the assigned topic list, difficulty tier (LOW, MEDIUM, HIGH, or PYQ), verify every calculation and answer key index before returning JSON, and format all Mathematics with LaTeX ($...$, $$...$$), Chemistry equations with $\\ce{...}$, and 2D organic structures with [chem:SMILES] tags.',
      ...(model.startsWith('gemini-4') ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
      responseMimeType: 'application/json',
      ...(useSchema
        ? {
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  topic: { type: Type.STRING, description: 'Exact assigned topic covered by this question.' },
                  en: { type: Type.STRING, description: 'Question text in English.' },
                  hi: { type: Type.STRING, description: 'Question text in Hindi (Devanagari).' },
                  options_en: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Exactly 4 answer options in English.',
                  },
                  options_hi: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Exactly 4 answer options in Hindi.',
                  },
                  ans: { type: Type.INTEGER, description: '0-based index (0, 1, 2, or 3) of the correct option.' },
                  explanation_en: { type: Type.STRING, description: 'Concise verified solution in English.' },
                  explanation_hi: { type: Type.STRING, description: 'Concise verified solution in Hindi.' },
                },
                required: ['topic', 'en', 'hi', 'options_en', 'options_hi', 'ans', 'explanation_en', 'explanation_hi'],
              },
            },
          }
        : {}),
    },
  });

  let response;
  try {
    response = await generateContentWithFallback((model) => buildSchemaConfig(model, true), {
      perAttemptTimeoutMs: 28000,
      maxTotalMs: 55000,
    });
  } catch (err) {
    if (err instanceof EngineError && err.isQuota) throw err;
    // Retry once without strict responseSchema in case an upstream model rejects schema typing
    response = await generateContentWithFallback((model) => buildSchemaConfig(model, false), {
      perAttemptTimeoutMs: 25000,
      maxTotalMs: 45000,
    });
  }

  const rawText = (response.text ?? '[]').trim();
  const parsed = parseJsonArrayResilient(rawText);

  const valid: GeneratedQuestion[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const topic = String(obj.topic || batchTopics[0] || input.subject).trim();
    const en = String(obj.en || '').trim();
    const hi = String(obj.hi || '').trim();
    const optsEn = Array.isArray(obj.options_en) ? obj.options_en.map((x) => String(x).trim()) : [];
    const optsHi = Array.isArray(obj.options_hi) ? obj.options_hi.map((x) => String(x).trim()) : [];
    const ans = Number(obj.ans);
    const expEn = String(obj.explanation_en || '').trim();
    const expHi = String(obj.explanation_hi || '').trim();

    if (
      !en ||
      !hi ||
      optsEn.length !== 4 ||
      optsHi.length !== 4 ||
      optsEn.some((o) => !o) ||
      optsHi.some((o) => !o) ||
      !Number.isInteger(ans) ||
      ans < 0 ||
      ans > 3
    ) {
      continue;
    }

    valid.push({
      topic,
      en,
      hi,
      options_en: [optsEn[0], optsEn[1], optsEn[2], optsEn[3]],
      options_hi: [optsHi[0], optsHi[1], optsHi[2], optsHi[3]],
      ans,
      explanation_en: expEn || `Correct option is ${optsEn[ans]}.`,
      explanation_hi: expHi || `सही उत्तर ${optsHi[ans]} है।`,
      concept_hash: hashConcept(en),
    });
  }

  return valid;
}

export async function generateTestWithGemini(input: GeneratePaperInput): Promise<GeneratedQuestion[]> {
  if (!hasConfiguredEngineKey()) {
    throw new EngineError('Question engine is not configured on the server.', 503, false);
  }

  const targetCount = Math.max(1, Math.min(100, Math.round(input.questionCount)));
  const { hashes: historicalHashes, recentStems } = getHistoricalQuestionContext(input.classId, input.subject);

  const collected: GeneratedQuestion[] = [];
  const seenHashes = new Set<string>(historicalHashes);
  const avoidStems = [...recentStems];

  // Compact batches of 10 prevent bilingual JSON output truncation and reverse-proxy timeouts
  const batchSizeLimit = 10;
  const totalBatches = Math.ceil(targetCount / batchSizeLimit);
  let attempts = 0;
  const maxAttempts = totalBatches + 2;

  const assignedTopics = input.selectedTopics.length > 0 ? input.selectedTopics : [input.subject];

  while (collected.length < targetCount && attempts < maxAttempts) {
    const remaining = targetCount - collected.length;
    const baseBatchSize = Math.min(batchSizeLimit, remaining);
    const batchIdx = Math.min(attempts, totalBatches - 1);

    let batchTopics = assignedTopics;
    if (assignedTopics.length > baseBatchSize) {
      const sliceSize = Math.max(1, Math.ceil(assignedTopics.length / totalBatches));
      const start = (attempts * sliceSize) % assignedTopics.length;
      batchTopics = [];
      for (let k = 0; k < sliceSize; k++) {
        batchTopics.push(assignedTopics[(start + k) % assignedTopics.length]);
      }
    }

    let batchQuestions: GeneratedQuestion[] = [];
    let lastErr: unknown = null;

    for (let retry = 0; retry < 2; retry++) {
      // On retry after a transient failure, drop batch size to 5 for near-instant completion
      const requestSize = retry === 0 ? baseBatchSize : Math.min(5, baseBatchSize);
      try {
        batchQuestions = await generateBatch(input, requestSize, batchIdx, totalBatches, batchTopics, avoidStems);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        // Never waste retries on quota exhaustion (model/key fallback already ran inside generateContentWithFallback)
        if (err instanceof EngineError && err.isQuota) {
          break;
        }
        await new Promise((r) => setTimeout(r, 600));
      }
    }

    if (lastErr) {
      if (collected.length === 0) {
        if (lastErr instanceof EngineError) throw lastErr;
        throw new EngineError(sanitizeEngineError(lastErr), 502, false);
      }
      // If we already gathered valid questions in earlier batches, stop cleanly and publish them
      break;
    }

    for (const q of batchQuestions) {
      if (collected.length >= targetCount) break;
      if (seenHashes.has(q.concept_hash)) continue;
      seenHashes.add(q.concept_hash);
      avoidStems.unshift(`[${q.topic}] ${q.en.slice(0, 100)}`);
      collected.push(q);
    }

    attempts += 1;
  }

  if (collected.length === 0) {
    throw new EngineError('Question engine could not produce valid unique questions matching the schema.', 502, false);
  }

  return collected;
}

export function persistGeneratedTest(params: {
  scheduleId: number | null;
  classId: number;
  board?: string;
  subject: string;
  title: string;
  difficulty: string;
  coveredTopics: string;
  nextTopicInfo: string;
  marksPerQ: number;
  negMarks: number;
  durationMins: number;
  startsAt: string;
  source: 'ai_scheduled' | 'ai_manual' | 'json_import';
  questions: GeneratedQuestion[];
}): number {
  const now = new Date().toISOString();
  const status = new Date(params.startsAt).getTime() <= Date.now() ? 'live' : 'scheduled';
  // Tests never expire automatically — Admin deletes them manually
  const neverExpireAt = '2099-12-31T23:59:59.000Z';
  const boardVal = String(params.board || '').trim().toUpperCase();

  const insertTestTx = db.transaction(() => {
    const res = db
      .prepare(`
        INSERT INTO tests (
          schedule_id, class_id, board, subject, title, difficulty, covered_topics, next_topic_info, never_expire,
          total_q, marks_per_q, neg_marks, duration_mins, starts_at, expires_at,
          status, review_published, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `)
      .run(
        params.scheduleId,
        params.classId,
        boardVal,
        params.subject,
        params.title,
        params.difficulty,
        params.coveredTopics,
        params.nextTopicInfo,
        params.questions.length,
        params.marksPerQ,
        params.negMarks,
        params.durationMins,
        params.startsAt,
        neverExpireAt,
        status,
        params.source,
        now
      );

    const testId = Number(res.lastInsertRowid);
    const insertQ = db.prepare(`
      INSERT INTO questions (test_id, q_order, topic, en, hi, options_en, options_hi, ans, explanation_en, explanation_hi, concept_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    params.questions.forEach((q, idx) => {
      insertQ.run(
        testId,
        idx + 1,
        q.topic,
        q.en,
        q.hi,
        JSON.stringify(q.options_en),
        JSON.stringify(q.options_hi),
        q.ans,
        q.explanation_en,
        q.explanation_hi,
        q.concept_hash
      );
    });

    return testId;
  });

  const testId = insertTestTx();
  logAutomation(
    `Test Created (${params.source})`,
    'success',
    `${params.title}: ${params.questions.length} bilingual MCQs [${params.difficulty}] | Topics: ${params.coveredTopics}`,
    params.scheduleId,
    testId
  );
  scheduleAutoCloudBackup(`test_created_${testId}`);
  return testId;
}
