import { db, getSetting, logAutomation, parseSyllabusTopics } from './db.ts';
import { generateTestWithGemini, persistGeneratedTest } from './aiGenerator.ts';
import { EngineError, hasConfiguredEngineKey, isQuotaExceededError, sanitizeEngineError } from './aiClient.ts';
import { notifyTestLiveToClass, sendResultEmailToStudent } from './comms.ts';

let isTickRunning = false;
const scheduleConsecutiveFailures = new Map<number, number>();

export interface LeaderboardEntry {
  rank: number;
  studentId: number;
  studentName: string;
  school: string;
  photoData?: string;
  score: number;
  correctCount: number;
  wrongCount: number;
  accuracy: number;
  submittedAt: string;
}

export function recomputeRanksForTest(testId: number): number {
  const attempts = db
    .prepare(`
      SELECT id, score, correct_count, submitted_at
      FROM attempts
      WHERE test_id = ? AND status != 'in_progress'
      ORDER BY score DESC, correct_count DESC, submitted_at ASC
    `)
    .all(testId) as Array<{ id: number; score: number; correct_count: number; submitted_at: string }>;

  const updateRank = db.prepare('UPDATE attempts SET rank = ? WHERE id = ?');
  const tx = db.transaction(() => {
    attempts.forEach((a, idx) => {
      updateRank.run(idx + 1, a.id);
    });
  });
  tx();
  return attempts.length;
}

export function getTestLeaderboard(testId: number): LeaderboardEntry[] {
  recomputeRanksForTest(testId);
  const rows = db
    .prepare(`
      SELECT a.rank, a.student_id, s.name as student_name, s.school, s.photo_data,
             a.score, a.correct_count, a.wrong_count, a.accuracy, a.submitted_at
      FROM attempts a
      JOIN students s ON s.id = a.student_id
      WHERE a.test_id = ? AND a.status != 'in_progress'
      ORDER BY a.rank ASC, a.score DESC, a.submitted_at ASC
      LIMIT 100
    `)
    .all(testId) as Array<{
    rank: number;
    student_id: number;
    student_name: string;
    school: string;
    photo_data?: string;
    score: number;
    correct_count: number;
    wrong_count: number;
    accuracy: number;
    submitted_at: string;
  }>;

  return rows.map((r, idx) => ({
    rank: r.rank ?? idx + 1,
    studentId: r.student_id,
    studentName: r.student_name,
    school: r.school,
    photoData: r.photo_data || '',
    score: r.score,
    correctCount: r.correct_count,
    wrongCount: r.wrong_count,
    accuracy: r.accuracy,
    submittedAt: r.submitted_at,
  }));
}

export function gradeAttemptOnServer(
  attemptId: number,
  finalStatus: 'submitted' | 'auto_submitted_timeout' | 'auto_submitted_cheat'
): {
  attemptId: number;
  testId: number;
  score: number;
  maxScore: number;
  correctCount: number;
  wrongCount: number;
  unattemptedCount: number;
  accuracy: number;
  rank: number | null;
} {
  const attempt = db
    .prepare('SELECT * FROM attempts WHERE id = ?')
    .get(attemptId) as
    | {
        id: number;
        test_id: number;
        student_id: number;
        status: string;
        answers: string;
      }
    | undefined;

  if (!attempt) {
    throw new Error('Attempt not found');
  }

  const test = db
    .prepare('SELECT * FROM tests WHERE id = ?')
    .get(attempt.test_id) as {
    id: number;
    total_q: number;
    marks_per_q: number;
    neg_marks: number;
  };

  const questions = db
    .prepare('SELECT id, ans FROM questions WHERE test_id = ?')
    .all(attempt.test_id) as Array<{ id: number; ans: number }>;

  const answersMap = JSON.parse(attempt.answers || '{}') as Record<string, number>;
  let correctCount = 0;
  let wrongCount = 0;
  let unattemptedCount = 0;

  for (const q of questions) {
    const selected = answersMap[String(q.id)];
    if (selected === undefined || selected === null) {
      unattemptedCount += 1;
    } else if (Number(selected) === q.ans) {
      correctCount += 1;
    } else {
      wrongCount += 1;
    }
  }

  const score = Number((correctCount * test.marks_per_q - wrongCount * test.neg_marks).toFixed(2));
  const attemptedTotal = correctCount + wrongCount;
  const accuracy = attemptedTotal > 0 ? Number(((correctCount / attemptedTotal) * 100).toFixed(1)) : 0;
  const maxScore = Number((questions.length * test.marks_per_q).toFixed(2));
  const now = new Date().toISOString();

  if (attempt.status === 'in_progress') {
    db.prepare(`
      UPDATE attempts
      SET status = ?, submitted_at = ?, score = ?, correct_count = ?, wrong_count = ?, unattempted_count = ?, accuracy = ?
      WHERE id = ?
    `).run(finalStatus, now, score, correctCount, wrongCount, unattemptedCount, accuracy, attemptId);
  }

  recomputeRanksForTest(attempt.test_id);
  const updated = db.prepare('SELECT rank FROM attempts WHERE id = ?').get(attemptId) as { rank: number | null };

  return {
    attemptId,
    testId: attempt.test_id,
    score,
    maxScore,
    correctCount,
    wrongCount,
    unattemptedCount,
    accuracy,
    rank: updated?.rank ?? null,
  };
}

export async function dispatchPendingResultEmailsForTest(testId: number): Promise<number> {
  const test = db
    .prepare(`
      SELECT t.*, c.name as class_name
      FROM tests t
      JOIN classes c ON c.id = t.class_id
      WHERE t.id = ?
    `)
    .get(testId) as
    | {
        id: number;
        title: string;
        subject: string;
        covered_topics: string;
        next_topic_info: string;
        total_q: number;
        marks_per_q: number;
        class_name: string;
      }
    | undefined;

  if (!test) return 0;

  const totalParticipants = recomputeRanksForTest(testId);
  const pendingAttempts = db
    .prepare(`
      SELECT a.*, s.name as student_name, s.email as student_email
      FROM attempts a
      JOIN students s ON s.id = a.student_id
      WHERE a.test_id = ? AND a.status != 'in_progress' AND a.result_emailed_at IS NULL
    `)
    .all(testId) as Array<{
    id: number;
    student_id: number;
    student_name: string;
    student_email: string;
    score: number;
    correct_count: number;
    wrong_count: number;
    unattempted_count: number;
    accuracy: number;
    rank: number | null;
  }>;

  const maxScore = Number((test.total_q * test.marks_per_q).toFixed(2));
  let sentCount = 0;

  for (const a of pendingAttempts) {
    const ok = await sendResultEmailToStudent({
      studentId: a.student_id,
      studentName: a.student_name,
      email: a.student_email,
      className: test.class_name,
      testTitle: test.title,
      subject: test.subject,
      coveredTopics: test.covered_topics,
      nextTopicInfo: test.next_topic_info,
      score: a.score,
      maxScore,
      correctCount: a.correct_count,
      wrongCount: a.wrong_count,
      unattemptedCount: a.unattempted_count,
      accuracy: a.accuracy,
      rank: a.rank,
      totalParticipants,
    });

    if (ok) {
      db.prepare('UPDATE attempts SET result_emailed_at = ? WHERE id = ?').run(new Date().toISOString(), a.id);
      sentCount += 1;
    }
  }

  return sentCount;
}

function getZonedDateParts(utcMs: number, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const safeTz = timeZone || 'Asia/Kolkata';
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date(utcMs));
  } catch {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date(utcMs));
  }

  const pick = (t: string) => Number(parts.find((p) => p.type === t)?.value || '0');
  const h = pick('hour');
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: h === 24 ? 0 : h,
    minute: pick('minute'),
    second: pick('second'),
  };
}

function zonedWallClockToUtcMs(
  year: number,
  month: number,
  day: number,
  totalMinutesFromMidnight: number,
  timeZone: string
): number {
  const extraDays = Math.floor(totalMinutesFromMidnight / 1440);
  const minsInDay = totalMinutesFromMidnight % 1440;
  const hour = Math.floor(minsInDay / 60);
  const minute = minsInDay % 60;

  let guess = Date.UTC(year, month - 1, day + extraDays, hour, minute, 0);
  for (let i = 0; i < 2; i++) {
    const z = getZonedDateParts(guess, timeZone);
    const asUtc = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
    const targetAsUtc = Date.UTC(year, month - 1, day + extraDays, hour, minute, 0);
    guess += targetAsUtc - asUtc;
  }
  return guess;
}

export function parseDailySlotMinutes(
  startTimeHHMM: string,
  cutoffTimeHHMM: string,
  intervalMinsRaw: number
): { startMins: number; endLimitMins: number; intervalMins: number; slotMinutes: number[] } {
  const [sh, sm] = String(startTimeHHMM || '09:00').split(':').map(Number);
  const [eh, em] = String(cutoffTimeHHMM || '00:00').split(':').map(Number);
  const startMins = Math.max(0, Math.min(1439, (Number.isFinite(sh) ? sh : 9) * 60 + (Number.isFinite(sm) ? sm : 0)));
  const rawEnd = (Number.isFinite(eh) ? eh : 0) * 60 + (Number.isFinite(em) ? em : 0);

  // "00:00" (12:00 AM midnight) means pause AFTER 11:59 PM (no test at/after 12:00 AM midnight until next day's start_time)
  let endLimitMins: number;
  if (rawEnd === 0 || (cutoffTimeHHMM || '').trim() === '24:00') {
    endLimitMins = 1439;
  } else if (rawEnd <= startMins) {
    endLimitMins = rawEnd;
  } else {
    endLimitMins = rawEnd;
  }

  const intervalMins = Math.max(15, Math.min(1440, Math.round(Number(intervalMinsRaw) || 120)));
  const slotMinutes: number[] = [];

  if (endLimitMins >= startMins) {
    for (let m = startMins; m <= endLimitMins && slotMinutes.length < 96; m += intervalMins) {
      slotMinutes.push(m);
    }
  } else {
    // Handles rare custom case if someone sets e.g. 20:00 -> 02:00
    for (let m = startMins; m <= startMins + (1440 - startMins + endLimitMins) && slotMinutes.length < 96; m += intervalMins) {
      slotMinutes.push(m);
    }
  }

  if (slotMinutes.length === 0) {
    slotMinutes.push(startMins);
  }

  return { startMins, endLimitMins, intervalMins, slotMinutes };
}

export function normalizeCustomTimes(raw: unknown): string[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        list = [];
      }
    } else if (trimmed) {
      list = trimmed.split(',');
    }
  }

  const seen = new Set<number>();
  for (const item of list) {
    const m = String(item || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) continue;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
      continue;
    }
    seen.add(h * 60 + min);
  }

  return Array.from(seen)
    .sort((a, b) => a - b)
    .slice(0, 48)
    .map((totalMins) => {
      const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
      const mm = String(totalMins % 60).padStart(2, '0');
      return `${hh}:${mm}`;
    });
}

export function computeNextRunIso(
  startTimeHHMM: string,
  cutoffTimeHHMM: string,
  intervalMinsRaw: number,
  timeZone = 'Asia/Kolkata',
  minLeadSeconds = 60,
  customTimesInput?: unknown,
  repeatEveryDaysRaw = 1,
  options?: { afterGeneration?: boolean; anchorMs?: number }
): {
  nextRunAt: string;
  intervalMins: number;
  dailySlotsCount: number;
  repeatEveryDays: number;
} {
  const safeTz = timeZone || 'Asia/Kolkata';
  const customTimes = normalizeCustomTimes(customTimesInput);
  const repeatEveryDays = Math.max(1, Math.min(90, Math.round(Number(repeatEveryDaysRaw) || 1)));
  const afterGeneration = Boolean(options?.afterGeneration);

  let intervalMins = Math.max(15, Math.min(1440, Math.round(Number(intervalMinsRaw) || 120)));
  let slotMinutes: number[];

  if (customTimes.length > 0) {
    slotMinutes = customTimes.map((t) => {
      const [hh, mm] = t.split(':').map(Number);
      return hh * 60 + mm;
    });
  } else {
    const parsed = parseDailySlotMinutes(startTimeHHMM, cutoffTimeHHMM, intervalMinsRaw);
    intervalMins = parsed.intervalMins;
    slotMinutes = parsed.slotMinutes;
  }

  const nowMs = Date.now();
  const minTargetMs = nowMs + minLeadSeconds * 1000;
  const baseMs =
    options?.anchorMs && Number.isFinite(options.anchorMs) ? options.anchorMs : nowMs;
  const zBase = getZonedDateParts(baseMs, safeTz);

  // When creating/editing, start from today (0) or tomorrow (1) so the first test doesn't wait N extra days.
  // After a test actually runs (afterGeneration), allow remaining slots on the same active day (0),
  // then jump by +repeatEveryDays (e.g. +2 for alternate day / 1-day gap, +3 for 2-day gap).
  const candidateDayOffsets: number[] = afterGeneration ? [0] : [-1, 0, 1, 2];
  if (afterGeneration) {
    for (let mult = 1; mult <= 20; mult++) {
      candidateDayOffsets.push(mult * repeatEveryDays);
    }
  }

  for (const dayOffset of candidateDayOffsets) {
    for (const slotMin of slotMinutes) {
      const candidateMs = zonedWallClockToUtcMs(
        zBase.year,
        zBase.month,
        zBase.day + dayOffset,
        slotMin,
        safeTz
      );
      if (candidateMs >= minTargetMs) {
        return {
          nextRunAt: new Date(candidateMs).toISOString(),
          intervalMins,
          dailySlotsCount: slotMinutes.length,
          repeatEveryDays,
        };
      }
    }
  }

  return {
    nextRunAt: new Date(nowMs + repeatEveryDays * 24 * 60 * 60 * 1000).toISOString(),
    intervalMins,
    dailySlotsCount: slotMinutes.length,
    repeatEveryDays,
  };
}

function formatTopicSliceLabel(topics: string[], startIndex: number, allTopicsLength: number): string {
  if (topics.length === 0) return '';
  if (topics.length <= 3) {
    return topics
      .map((t, idx) => `${((startIndex + idx) % allTopicsLength) + 1}. ${t}`)
      .join(' | ');
  }
  const firstNum = (startIndex % allTopicsLength) + 1;
  const lastNum = ((startIndex + topics.length - 1) % allTopicsLength) + 1;
  return `${topics.length} Topics (#${firstNum} to #${lastNum}: ${topics[0]} ... ${topics[topics.length - 1]})`;
}

export async function executeScheduleNow(scheduleId: number, triggeredBy: 'scheduler' | 'manual'): Promise<{
  testId: number;
  title: string;
  questionCount: number;
  coveredTopics: string;
  nextTopicInfo: string;
  notifiedCount: number;
}> {
  const schedule = db
    .prepare(`
      SELECT sc.*, c.name as class_name
      FROM schedules sc
      JOIN classes c ON c.id = sc.class_id
      WHERE sc.id = ?
    `)
    .get(scheduleId) as
    | {
        id: number;
        title: string;
        class_id: number;
        class_name: string;
        board?: string;
        subject: string;
        syllabus: string;
        topics_json: string;
        topics_per_test: number;
        current_topic_index: number;
        pyq_reference: string;
        difficulty: string;
        question_count: number;
        marks_per_q: number;
        neg_marks: number;
        duration_mins: number;
        start_time: string;
        expire_time: string;
        frequency_per_day: number;
        interval_mins: number;
        custom_times_json?: string;
        repeat_every_days?: number;
        next_run_at?: string;
        timezone: string;
      }
    | undefined;

  if (!schedule) {
    throw new Error('Schedule not found');
  }

  let allTopics: string[] = [];
  try {
    allTopics = JSON.parse(schedule.topics_json || '[]') as string[];
  } catch {
    allTopics = [];
  }
  if (allTopics.length === 0) {
    allTopics = parseSyllabusTopics(schedule.syllabus);
    if (allTopics.length === 0) allTopics = [schedule.subject];
    db.prepare('UPDATE schedules SET topics_json = ? WHERE id = ?').run(JSON.stringify(allTopics), schedule.id);
  }

  const topicsPerTest = Math.max(1, Math.min(allTopics.length, schedule.topics_per_test || 1));
  const startIdx = schedule.current_topic_index % allTopics.length;

  const selectedTopics: string[] = [];
  for (let i = 0; i < topicsPerTest; i++) {
    selectedTopics.push(allTopics[(startIdx + i) % allTopics.length]);
  }

  const nextStartIdx = (startIdx + topicsPerTest) % allTopics.length;
  const nextTopics: string[] = [];
  for (let i = 0; i < topicsPerTest; i++) {
    nextTopics.push(allTopics[(nextStartIdx + i) % allTopics.length]);
  }

  const coveredTopicsLabel = formatTopicSliceLabel(selectedTopics, startIdx, allTopics.length);
  const nextTopicLabel = formatTopicSliceLabel(nextTopics, nextStartIdx, allTopics.length);

  const existingCount = db
    .prepare('SELECT COUNT(*) as cnt FROM tests WHERE schedule_id = ?')
    .get(schedule.id) as { cnt: number };
  const editionNumber = existingCount.cnt + 1;
  const testTitle = `${schedule.title} #${editionNumber}`;

  const generatedQuestions = await generateTestWithGemini({
    classId: schedule.class_id,
    className: schedule.class_name,
    board: schedule.board || '',
    subject: schedule.subject,
    title: testTitle,
    syllabus: schedule.syllabus,
    selectedTopics,
    pyqReference: schedule.pyq_reference,
    difficulty: schedule.difficulty,
    questionCount: schedule.question_count,
  });

  const prevScheduledMs = schedule.next_run_at ? Date.parse(schedule.next_run_at) : NaN;
  const nowMs = Date.now();
  const usePrevAsAnchor =
    triggeredBy === 'scheduler' &&
    Number.isFinite(prevScheduledMs) &&
    prevScheduledMs <= nowMs &&
    nowMs - prevScheduledMs <= 24 * 60 * 60 * 1000;

  const { nextRunAt } = computeNextRunIso(
    schedule.start_time,
    schedule.expire_time,
    schedule.interval_mins || 120,
    schedule.timezone || 'Asia/Kolkata',
    90,
    schedule.custom_times_json,
    schedule.repeat_every_days || 1,
    { afterGeneration: true, anchorMs: usePrevAsAnchor ? prevScheduledMs : nowMs }
  );

  const now = new Date();
  const startsAt = now.toISOString();

  const testId = persistGeneratedTest({
    scheduleId: schedule.id,
    classId: schedule.class_id,
    board: schedule.board || '',
    subject: schedule.subject,
    title: testTitle,
    difficulty: schedule.difficulty,
    coveredTopics: coveredTopicsLabel,
    nextTopicInfo: nextTopicLabel,
    marksPerQ: schedule.marks_per_q,
    negMarks: schedule.neg_marks,
    durationMins: schedule.duration_mins,
    startsAt,
    source: triggeredBy === 'scheduler' ? 'ai_scheduled' : 'ai_manual',
    questions: generatedQuestions,
  });

  db.prepare(`
    UPDATE schedules
    SET last_generated_at = ?, next_run_at = ?, current_topic_index = ?, last_error = ''
    WHERE id = ?
  `).run(now.toISOString(), nextRunAt, nextStartIdx, schedule.id);
  scheduleConsecutiveFailures.delete(schedule.id);

  const notifiedCount = await notifyTestLiveToClass({
    id: testId,
    classId: schedule.class_id,
    className: schedule.class_name,
    subject: schedule.subject,
    title: testTitle,
    difficulty: schedule.difficulty,
    coveredTopics: coveredTopicsLabel,
    nextTopicInfo: nextTopicLabel,
    totalQ: generatedQuestions.length,
    durationMins: schedule.duration_mins,
  });

  logAutomation(
    `Auto Schedule Executed (${triggeredBy})`,
    'success',
    `Generated "${testTitle}" (${generatedQuestions.length} MCQs, Topic: ${coveredTopicsLabel}) | Next: ${nextTopicLabel} | Notified ${notifiedCount} student(s).`,
    schedule.id,
    testId
  );

  return {
    testId,
    title: testTitle,
    questionCount: generatedQuestions.length,
    coveredTopics: coveredTopicsLabel,
    nextTopicInfo: nextTopicLabel,
    notifiedCount,
  };
}

export async function runSchedulerTick(): Promise<{
  activated: number;
  autoSubmitted: number;
  generated: number;
}> {
  if (isTickRunning) {
    return { activated: 0, autoSubmitted: 0, generated: 0 };
  }
  isTickRunning = true;

  let activated = 0;
  let autoSubmitted = 0;
  let generated = 0;

  try {
    const nowIso = new Date().toISOString();

    // 1. Activate scheduled tests whose start time has arrived
    const toActivate = db
      .prepare("SELECT id FROM tests WHERE status = 'scheduled' AND starts_at <= ?")
      .all(nowIso) as Array<{ id: number }>;
    for (const t of toActivate) {
      db.prepare("UPDATE tests SET status = 'live' WHERE id = ?").run(t.id);
      activated += 1;
    }

    // 2. Auto-submit individual in-progress attempts whose personal exam timer elapsed
    // (Note: Tests themselves NEVER expire automatically — Admin deletes them manually)
    const openAttempts = db
      .prepare(`
        SELECT a.id, a.test_id, a.started_at, t.duration_mins
        FROM attempts a
        JOIN tests t ON t.id = a.test_id
        WHERE a.status = 'in_progress'
      `)
      .all() as Array<{ id: number; test_id: number; started_at: string; duration_mins: number }>;

    const nowMs = Date.now();
    for (const a of openAttempts) {
      const personalDeadline = new Date(a.started_at).getTime() + a.duration_mins * 60 * 1000 + 15000;
      if (nowMs >= personalDeadline) {
        gradeAttemptOnServer(a.id, 'auto_submitted_timeout');
        await dispatchPendingResultEmailsForTest(a.test_id);
        autoSubmitted += 1;
      }
    }

    // 3. Execute due Automation Schedules (unless globally paused)
    const paused = getSetting('automation_paused', '0') === '1';
    if (!paused && hasConfiguredEngineKey()) {
      const dueSchedules = db
        .prepare('SELECT id, title FROM schedules WHERE is_active = 1 AND next_run_at <= ?')
        .all(nowIso) as Array<{ id: number; title: string }>;

      for (const sc of dueSchedules) {
        try {
          await executeScheduleNow(sc.id, 'scheduler');
          generated += 1;
        } catch (err) {
          const msg = sanitizeEngineError(err);
          const failures = (scheduleConsecutiveFailures.get(sc.id) ?? 0) + 1;
          scheduleConsecutiveFailures.set(sc.id, failures);
          const isQuota = isQuotaExceededError(err) || (err instanceof EngineError && err.isQuota);

          let retryAt: string;
          if (!isQuota && failures <= 1) {
            // Single fast retry after 2 minutes for transient blips
            retryAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();
          } else {
            // Stop creeping +2 min forever; advance cleanly onto next daily slot (or +60m if quota)
            const fullRow = db
              .prepare('SELECT start_time, expire_time, interval_mins, custom_times_json, repeat_every_days, timezone FROM schedules WHERE id = ?')
              .get(sc.id) as
              | {
                  start_time: string;
                  expire_time: string;
                  interval_mins: number;
                  custom_times_json?: string;
                  repeat_every_days?: number;
                  timezone?: string;
                }
              | undefined;
            if (fullRow && !isQuota) {
              retryAt = computeNextRunIso(
                fullRow.start_time,
                fullRow.expire_time,
                fullRow.interval_mins || 120,
                fullRow.timezone || 'Asia/Kolkata',
                90,
                fullRow.custom_times_json,
                fullRow.repeat_every_days || 1,
                { afterGeneration: true, anchorMs: Date.now() }
              ).nextRunAt;
            } else {
              retryAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
            }
          }

          db.prepare('UPDATE schedules SET last_error = ?, next_run_at = ? WHERE id = ?').run(msg, retryAt, sc.id);
          logAutomation('Auto Schedule Failed', 'error', `${sc.title}: ${msg}`, sc.id, null);
        }
      }
    }
  } finally {
    isTickRunning = false;
  }

  return { activated, autoSubmitted, generated };
}

export function startScheduler(): void {
  setTimeout(() => {
    void runSchedulerTick().catch((err) => {
      console.error('Initial scheduler tick error:', err);
    });
  }, 2000);

  setInterval(() => {
    void runSchedulerTick().catch((err) => {
      console.error('Scheduler tick error:', err);
    });
  }, 30000);
}
