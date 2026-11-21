import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { db, getSetting, initDatabase, logAutomation, parseSyllabusTopics, setSetting } from './server/db.ts';
import {
  claimFirstAdminPassword,
  getAdminAuthStatus,
  hashOtp,
  requireAdmin,
  requireStudent,
  signToken,
  verifyAdminPassword,
  verifyOtpHash,
  type AuthedRequest,
} from './server/security.ts';
import {
  dispatchEmail,
  dispatchWhatsAppOtp,
  getGatewayStatus,
  notifyTestLiveToClass,
} from './server/comms.ts';
import { generateTestWithGemini, persistGeneratedTest, type GeneratedQuestion } from './server/aiGenerator.ts';
import { generateAttemptAiAnalysis, solveQuestionDoubt, type AiAnalysisReport, type TopicStat } from './server/aiMentor.ts';
import {
  computeNextRunIso,
  dispatchPendingResultEmailsForTest,
  executeScheduleNow,
  getTestLeaderboard,
  gradeAttemptOnServer,
  runSchedulerTick,
  startScheduler,
} from './server/scheduler.ts';

initDatabase();

const app = express();
app.use(express.json({ limit: '2mb' }));

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizePhone(phone: string): string {
  return phone.replace(/[^\d+]/g, '').trim();
}

function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function computeTopicStatsForQuestions(
  questions: Array<{ id: number; topic: string; ans: number }>,
  answersMap: Record<string, number>,
  marksPerQ: number,
  negMarks: number
): TopicStat[] {
  const byTopic = new Map<string, { total: number; correct: number; wrong: number; skipped: number }>();
  for (const q of questions) {
    const key = (q.topic || 'General').trim() || 'General';
    const entry = byTopic.get(key) || { total: 0, correct: 0, wrong: 0, skipped: 0 };
    entry.total += 1;
    const sel = answersMap[String(q.id)];
    if (sel === undefined || sel === null) {
      entry.skipped += 1;
    } else if (Number(sel) === q.ans) {
      entry.correct += 1;
    } else {
      entry.wrong += 1;
    }
    byTopic.set(key, entry);
  }
  return Array.from(byTopic.entries()).map(([topic, s]) => {
    const attempted = s.correct + s.wrong;
    return {
      topic,
      total: s.total,
      correct: s.correct,
      wrong: s.wrong,
      skipped: s.skipped,
      accuracy: attempted > 0 ? Number(((s.correct / attempted) * 100).toFixed(1)) : 0,
      netMarks: Number((s.correct * marksPerQ - s.wrong * negMarks).toFixed(2)),
    };
  });
}

function resolveOrCreateClass(classIdInput: unknown, classNameInput: unknown): { id: number; name: string } | null {
  const customName = String(classNameInput || '').trim();
  if (customName) {
    const existing = db
      .prepare('SELECT id, name FROM classes WHERE LOWER(name) = LOWER(?)')
      .get(customName) as { id: number; name: string } | undefined;
    if (existing) {
      db.prepare('UPDATE classes SET is_active = 1 WHERE id = ?').run(existing.id);
      return existing;
    }
    const maxSort = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM classes').get() as { m: number }).m;
    const code = customName
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 16) || `CLS-${Date.now().toString().slice(-4)}`;
    const info = db
      .prepare('INSERT INTO classes (name, code, description, is_active, sort_order, created_at) VALUES (?, ?, ?, 1, ?, ?)')
      .run(customName, code, `Custom exam track: ${customName}`, maxSort + 1, new Date().toISOString());
    return { id: Number(info.lastInsertRowid), name: customName };
  }

  const classId = Number(classIdInput);
  if (Number.isInteger(classId) && classId > 0) {
    const row = db.prepare('SELECT id, name FROM classes WHERE id = ?').get(classId) as
      | { id: number; name: string }
      | undefined;
    return row ?? null;
  }

  return null;
}

// ---------- PUBLIC ENDPOINTS ----------

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.get('/api/public/config', (_req, res) => {
  const classes = db
    .prepare('SELECT id, name, code, description FROM classes WHERE is_active = 1 ORDER BY sort_order ASC, id ASC')
    .all();
  res.json({
    branding: getSetting('branding', 'ACADEMIC EXCELLENCE OLYMPIAD'),
    classes,
    gateway: getGatewayStatus(),
  });
});

// ---------- STUDENT DUAL-VERIFICATION AUTH (EMAIL + WHATSAPP) ----------

app.post('/api/auth/send-otp', async (req, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const mode = body.mode === 'login' ? 'login' : 'signup';
    const email = String(body.email || '').trim().toLowerCase();
    const whatsapp = normalizePhone(String(body.whatsapp || ''));

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (whatsapp.replace(/\D/g, '').length < 10) {
      res.status(400).json({ error: 'Please enter a valid 10+ digit WhatsApp number.' });
      return;
    }

    let studentName = 'Student';
    let payload: Record<string, unknown> = {};

    if (mode === 'signup') {
      const name = String(body.name || '').trim();
      const school = String(body.school || '').trim();
      const classId = Number(body.classId);
      const guardianPhone = normalizePhone(String(body.guardianPhone || ''));

      if (!name || !school || !Number.isInteger(classId) || guardianPhone.replace(/\D/g, '').length < 10) {
        res.status(400).json({ error: 'All student details (Name, School, Class, Email, WhatsApp, Guardian Phone) are required.' });
        return;
      }

      const cls = db.prepare('SELECT id FROM classes WHERE id = ? AND is_active = 1').get(classId);
      if (!cls) {
        res.status(400).json({ error: 'Selected class/course is not available.' });
        return;
      }

      const existingByEmail = db.prepare('SELECT id, whatsapp FROM students WHERE email = ?').get(email) as
        | { id: number; whatsapp: string }
        | undefined;
      const existingByPhone = db.prepare('SELECT id, email FROM students WHERE whatsapp = ?').get(whatsapp) as
        | { id: number; email: string }
        | undefined;

      if (existingByEmail && existingByEmail.whatsapp !== whatsapp) {
        res.status(409).json({ error: 'This email is already registered with a different WhatsApp number. Please use Student Login.' });
        return;
      }
      if (existingByPhone && existingByPhone.email !== email) {
        res.status(409).json({ error: 'This WhatsApp number is already registered with a different email. Please use Student Login.' });
        return;
      }

      studentName = name;
      payload = { name, school, classId, guardianPhone };
    } else {
      const existing = db
        .prepare('SELECT id, name, email, whatsapp FROM students WHERE email = ? AND whatsapp = ?')
        .get(email, whatsapp) as { id: number; name: string; email: string; whatsapp: string } | undefined;

      if (!existing) {
        res.status(404).json({
          error: 'No student account found matching BOTH this Email and WhatsApp number. Please check or sign up first.',
        });
        return;
      }
      studentName = existing.name;
    }

    const challengeId = crypto.randomUUID();
    const emailOtp = generateSixDigitOtp();
    const whatsappOtp = generateSixDigitOtp();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

    db.prepare(`
      INSERT INTO otp_challenges (id, email, whatsapp, email_otp_hash, whatsapp_otp_hash, mode, payload_json, attempts, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      challengeId,
      email,
      whatsapp,
      hashOtp(emailOtp, challengeId),
      hashOtp(whatsappOtp, challengeId),
      mode,
      JSON.stringify(payload),
      expiresAt,
      now.toISOString()
    );

    const [emailRes, waRes] = await Promise.all([
      dispatchEmail({
        to: email,
        subject: `[AEO] Email Verification OTP: ${emailOtp}`,
        text: `Hello ${studentName},\n\nYour AEO Email Verification OTP is: ${emailOtp}\nValid for 10 minutes.\n\nNote: Both Email OTP and WhatsApp OTP are required to access the AEO Portal.`,
        eventType: 'otp_verification',
      }),
      dispatchWhatsAppOtp({
        phone: whatsapp,
        otp: whatsappOtp,
        studentName,
      }),
    ]);

    if (!emailRes.ok) {
      db.prepare('DELETE FROM otp_challenges WHERE id = ?').run(challengeId);
      const errDetail = emailRes.errorMessage || emailRes.mode;
      const isSmtpBlocked =
        emailRes.mode === 'smtp' &&
        /timeout|etimedout|econnrefused|enotfound|socket|connection/i.test(errDetail);
      res.status(502).json({
        error: isSmtpBlocked
          ? `Email OTP failed (${errDetail}). Note: Render Free tier blocks outbound SMTP ports (465/587). Fix: remove SMTP_* env vars from Render and configure Google Apps Script Webhook URL (HTTPS), or leave both empty for Sandbox mode.`
          : `Email OTP failed (${errDetail}). Please check your email gateway settings or Gmail App Password.`,
      });
      return;
    }

    if (!waRes.ok) {
      db.prepare('DELETE FROM otp_challenges WHERE id = ?').run(challengeId);
      res.status(502).json({
        error: `WhatsApp OTP failed (${waRes.errorMessage || waRes.mode}). Please check your WhatsApp or Apps Script settings.`,
      });
      return;
    }

    const gateway = getGatewayStatus();
    const responsePayload: Record<string, unknown> = {
      challengeId,
      emailMode: emailRes.mode,
      whatsappMode: waRes.mode,
      expiresAt,
    };

    if (gateway.sandboxActive) {
      responsePayload.sandboxOtpPreview = {
        emailOtp: emailRes.mode === 'sandbox' ? emailOtp : undefined,
        whatsappOtp: waRes.mode === 'sandbox' ? whatsappOtp : undefined,
      };
    }

    res.json(responsePayload);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to dispatch verification OTPs.' });
  }
});

app.post('/api/auth/verify-otp', (req, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const challengeId = String(body.challengeId || '').trim();
    const emailOtp = String(body.emailOtp || '').trim();
    const whatsappOtp = String(body.whatsappOtp || '').trim();

    if (!challengeId || !emailOtp || !whatsappOtp) {
      res.status(400).json({ error: 'Both Email OTP and WhatsApp OTP are required.' });
      return;
    }

    const challenge = db.prepare('SELECT * FROM otp_challenges WHERE id = ?').get(challengeId) as
      | {
          id: string;
          email: string;
          whatsapp: string;
          email_otp_hash: string;
          whatsapp_otp_hash: string;
          mode: string;
          payload_json: string;
          attempts: number;
          expires_at: string;
        }
      | undefined;

    if (!challenge) {
      res.status(404).json({ error: 'OTP session not found or already used. Please request new codes.' });
      return;
    }

    if (new Date(challenge.expires_at).getTime() < Date.now()) {
      db.prepare('DELETE FROM otp_challenges WHERE id = ?').run(challengeId);
      res.status(400).json({ error: 'OTP codes expired. Please request fresh OTPs.' });
      return;
    }

    if (challenge.attempts >= 5) {
      db.prepare('DELETE FROM otp_challenges WHERE id = ?').run(challengeId);
      res.status(429).json({ error: 'Too many failed OTP attempts. Please request new codes.' });
      return;
    }

    const emailOk = verifyOtpHash(emailOtp, challengeId, challenge.email_otp_hash);
    const waOk = verifyOtpHash(whatsappOtp, challengeId, challenge.whatsapp_otp_hash);

    if (!emailOk || !waOk) {
      db.prepare('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = ?').run(challengeId);
      const which = !emailOk && !waOk ? 'Email OTP and WhatsApp OTP' : !emailOk ? 'Email OTP' : 'WhatsApp OTP';
      res.status(400).json({ error: `Invalid ${which}. Both must match.` });
      return;
    }

    const now = new Date().toISOString();
    let studentId: number;

    const existing = db
      .prepare('SELECT id FROM students WHERE email = ? AND whatsapp = ?')
      .get(challenge.email, challenge.whatsapp) as { id: number } | undefined;

    if (existing) {
      studentId = existing.id;
      if (challenge.mode === 'signup') {
        const p = JSON.parse(challenge.payload_json || '{}') as {
          name?: string;
          school?: string;
          classId?: number;
          guardianPhone?: string;
        };
        db.prepare(`
          UPDATE students
          SET name = COALESCE(?, name), school = COALESCE(?, school), class_id = COALESCE(?, class_id),
              guardian_phone = COALESCE(?, guardian_phone), last_login_at = ?
          WHERE id = ?
        `).run(p.name, p.school, p.classId, p.guardianPhone, now, studentId);
      } else {
        db.prepare('UPDATE students SET last_login_at = ? WHERE id = ?').run(now, studentId);
      }
    } else {
      const p = JSON.parse(challenge.payload_json || '{}') as {
        name: string;
        school: string;
        classId: number;
        guardianPhone: string;
      };
      const insertRes = db
        .prepare(`
          INSERT INTO students (name, school, class_id, email, whatsapp, guardian_phone, email_verified, whatsapp_verified, email_alerts, created_at, last_login_at)
          VALUES (?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?)
        `)
        .run(p.name, p.school, p.classId, challenge.email, challenge.whatsapp, p.guardianPhone, now, now);
      studentId = Number(insertRes.lastInsertRowid);
    }

    db.prepare('DELETE FROM otp_challenges WHERE id = ?').run(challengeId);

    const student = db
      .prepare(`
        SELECT s.*, c.name as class_name, c.code as class_code
        FROM students s
        JOIN classes c ON c.id = s.class_id
        WHERE s.id = ?
      `)
      .get(studentId);

    const token = signToken({ role: 'student', sub: challenge.email, studentId });
    res.json({ token, student });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'OTP verification failed.' });
  }
});

app.get('/api/auth/me', requireStudent, (req: AuthedRequest, res) => {
  const student = db
    .prepare(`
      SELECT s.*, c.name as class_name, c.code as class_code
      FROM students s
      JOIN classes c ON c.id = s.class_id
      WHERE s.id = ?
    `)
    .get(req.auth?.studentId);
  if (!student) {
    res.status(404).json({ error: 'Student account not found.' });
    return;
  }
  res.json({ student });
});

app.patch('/api/auth/preferences', requireStudent, (req: AuthedRequest, res) => {
  const emailAlerts = req.body?.emailAlerts ? 1 : 0;
  db.prepare('UPDATE students SET email_alerts = ? WHERE id = ?').run(emailAlerts, req.auth?.studentId);
  res.json({ ok: true, emailAlerts: emailAlerts === 1 });
});

// ---------- STUDENT DASHBOARD, EXAM, LEADERBOARD & REVIEW ----------

app.get('/api/student/dashboard', requireStudent, (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId!;
  const student = db
    .prepare(`
      SELECT s.*, c.name as class_name
      FROM students s
      JOIN classes c ON c.id = s.class_id
      WHERE s.id = ?
    `)
    .get(studentId) as { id: number; class_id: number; class_name: string } | undefined;

  if (!student) {
    res.status(404).json({ error: 'Student not found' });
    return;
  }

  const tests = db
    .prepare(`
      SELECT t.id, t.class_id, t.subject, t.title, t.difficulty, t.covered_topics, t.next_topic_info, t.never_expire,
             t.total_q, t.marks_per_q, t.neg_marks, t.duration_mins, t.starts_at, t.expires_at, t.status,
             t.review_published, t.source, t.created_at,
             a.id as attempt_id, a.status as attempt_status, a.score as attempt_score,
             a.correct_count, a.wrong_count, a.unattempted_count, a.accuracy, a.rank, a.submitted_at, a.warnings_count,
             (SELECT COUNT(*) FROM attempts ax WHERE ax.test_id = t.id AND ax.status != 'in_progress') as total_participants
      FROM tests t
      LEFT JOIN attempts a ON a.test_id = t.id AND a.student_id = ?
      WHERE t.class_id = ? AND t.status = 'live'
      ORDER BY t.created_at DESC
    `)
    .all(studentId, student.class_id);

  const notifications = db
    .prepare(`
      SELECT id, channel, event_type, subject, body, status, created_at
      FROM notifications
      WHERE student_id = ? AND channel IN ('in_app', 'email')
      ORDER BY id DESC
      LIMIT 25
    `)
    .all(studentId);

  const upcomingSchedules = db
    .prepare(`
      SELECT id, title, subject, difficulty, question_count, duration_mins, frequency_per_day,
             interval_mins, start_time, expire_time, timezone,
             topics_per_test, current_topic_index, topics_json, next_run_at, is_active
      FROM schedules
      WHERE class_id = ? AND is_active = 1
      ORDER BY next_run_at ASC
    `)
    .all(student.class_id);

  res.json({
    tests,
    notifications,
    upcomingSchedules,
  });
});

app.post('/api/student/tests/:testId/start', requireStudent, (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId!;
  const testId = Number(req.params.testId);

  const student = db.prepare('SELECT id, class_id FROM students WHERE id = ?').get(studentId) as
    | { id: number; class_id: number }
    | undefined;
  if (!student) {
    res.status(404).json({ error: 'Student not found' });
    return;
  }

  const test = db.prepare('SELECT * FROM tests WHERE id = ?').get(testId) as
    | {
        id: number;
        class_id: number;
        subject: string;
        title: string;
        difficulty: string;
        covered_topics: string;
        next_topic_info: string;
        total_q: number;
        marks_per_q: number;
        neg_marks: number;
        duration_mins: number;
        status: string;
      }
    | undefined;

  if (!test || test.class_id !== student.class_id) {
    res.status(404).json({ error: 'Test not found for your enrolled class.' });
    return;
  }

  if (test.status !== 'live') {
    res.status(400).json({ error: 'This test is not active right now.' });
    return;
  }

  let attempt = db
    .prepare('SELECT * FROM attempts WHERE test_id = ? AND student_id = ?')
    .get(testId, studentId) as
    | {
        id: number;
        started_at: string;
        status: string;
        question_order: string;
        answers: string;
        palette_meta?: string;
        warnings_count: number;
      }
    | undefined;

  if (attempt && attempt.status !== 'in_progress') {
    res.status(409).json({ error: 'You have already completed this test.' });
    return;
  }

  const rawQuestions = db
    .prepare('SELECT id, topic, en, hi, options_en, options_hi FROM questions WHERE test_id = ? ORDER BY q_order ASC')
    .all(testId) as Array<{
    id: number;
    topic: string;
    en: string;
    hi: string;
    options_en: string;
    options_hi: string;
  }>;

  if (!attempt) {
    const shuffledIds = rawQuestions.map((q) => q.id);
    for (let i = shuffledIds.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [shuffledIds[i], shuffledIds[j]] = [shuffledIds[j], shuffledIds[i]];
    }
    const nowIso = new Date().toISOString();
    const initialMeta = JSON.stringify({
      markedIds: [],
      visitedIds: shuffledIds.length > 0 ? [shuffledIds[0]] : [],
    });
    const insertRes = db
      .prepare(`
        INSERT INTO attempts (test_id, student_id, started_at, status, question_order, answers, palette_meta, warnings_count)
        VALUES (?, ?, ?, 'in_progress', ?, '{}', ?, 0)
      `)
      .run(testId, studentId, nowIso, JSON.stringify(shuffledIds), initialMeta);

    attempt = {
      id: Number(insertRes.lastInsertRowid),
      started_at: nowIso,
      status: 'in_progress',
      question_order: JSON.stringify(shuffledIds),
      answers: '{}',
      palette_meta: initialMeta,
      warnings_count: 0,
    };
  }

  const orderIds = JSON.parse(attempt.question_order) as number[];
  const qMap = new Map(rawQuestions.map((q) => [q.id, q]));

  // Strictly strip answers & explanations while test is active
  const sanitizedQuestions = orderIds
    .map((qid) => qMap.get(qid))
    .filter((q): q is NonNullable<typeof q> => Boolean(q))
    .map((q, idx) => ({
      id: q.id,
      number: idx + 1,
      topic: q.topic,
      en: q.en,
      hi: q.hi,
      options_en: JSON.parse(q.options_en) as string[],
      options_hi: JSON.parse(q.options_hi) as string[],
    }));

  const personalEndMs = new Date(attempt.started_at).getTime() + test.duration_mins * 60 * 1000;
  const remainingSeconds = Math.max(0, Math.floor((personalEndMs - Date.now()) / 1000));

  if (remainingSeconds <= 0) {
    const result = gradeAttemptOnServer(attempt.id, 'auto_submitted_timeout');
    void dispatchPendingResultEmailsForTest(test.id);
    res.status(409).json({
      error: 'Time expired for this attempt.',
      autoSubmitted: true,
      result,
      leaderboard: getTestLeaderboard(test.id),
      testInfo: {
        title: test.title,
        subject: test.subject,
        coveredTopics: test.covered_topics,
        nextTopicInfo: test.next_topic_info,
      },
    });
    return;
  }

  let parsedPaletteMeta: { markedIds: number[]; visitedIds: number[] } = { markedIds: [], visitedIds: [] };
  try {
    const rawMeta = JSON.parse(attempt.palette_meta || '{}') as { markedIds?: unknown; visitedIds?: unknown };
    parsedPaletteMeta = {
      markedIds: Array.isArray(rawMeta.markedIds) ? rawMeta.markedIds.map(Number).filter(Number.isFinite) : [],
      visitedIds: Array.isArray(rawMeta.visitedIds) ? rawMeta.visitedIds.map(Number).filter(Number.isFinite) : [],
    };
  } catch {
    parsedPaletteMeta = { markedIds: [], visitedIds: [] };
  }

  res.json({
    attempt: {
      id: attempt.id,
      started_at: attempt.started_at,
      warnings_count: attempt.warnings_count,
      answers: JSON.parse(attempt.answers || '{}') as Record<string, number>,
      paletteMeta: parsedPaletteMeta,
      remainingSeconds,
    },
    test: {
      id: test.id,
      title: test.title,
      subject: test.subject,
      difficulty: test.difficulty,
      covered_topics: test.covered_topics,
      next_topic_info: test.next_topic_info,
      total_q: test.total_q,
      marks_per_q: test.marks_per_q,
      neg_marks: test.neg_marks,
      duration_mins: test.duration_mins,
    },
    questions: sanitizedQuestions,
  });
});

app.post('/api/student/attempts/:attemptId/save-answer', requireStudent, (req: AuthedRequest, res) => {
  const attemptId = Number(req.params.attemptId);
  const studentId = req.auth!.studentId!;
  const body = req.body as Record<string, unknown>;
  const hasOptionUpdate = Object.prototype.hasOwnProperty.call(body || {}, 'optionIndex');
  const questionId = Number(body?.questionId);
  const optionIndex = body?.optionIndex === null ? null : Number(body?.optionIndex);

  const attempt = db
    .prepare('SELECT id, student_id, test_id, status, answers, palette_meta FROM attempts WHERE id = ?')
    .get(attemptId) as
    | { id: number; student_id: number; test_id: number; status: string; answers: string; palette_meta?: string }
    | undefined;

  if (!attempt || attempt.student_id !== studentId) {
    res.status(404).json({ error: 'Attempt not found' });
    return;
  }
  if (attempt.status !== 'in_progress') {
    res.status(409).json({ error: 'Attempt already submitted.' });
    return;
  }

  const answers = JSON.parse(attempt.answers || '{}') as Record<string, number>;
  if (hasOptionUpdate) {
    if (optionIndex === null) {
      delete answers[String(questionId)];
    } else if (Number.isInteger(optionIndex) && optionIndex >= 0 && optionIndex <= 3) {
      answers[String(questionId)] = optionIndex;
    } else {
      res.status(400).json({ error: 'Invalid option index.' });
      return;
    }
  }

  let nextMetaStr = attempt.palette_meta || '{}';
  if (Array.isArray(body?.markedIds) || Array.isArray(body?.visitedIds)) {
    let curMeta: { markedIds: number[]; visitedIds: number[] } = { markedIds: [], visitedIds: [] };
    try {
      const p = JSON.parse(nextMetaStr) as { markedIds?: number[]; visitedIds?: number[] };
      curMeta = {
        markedIds: Array.isArray(p.markedIds) ? p.markedIds : [],
        visitedIds: Array.isArray(p.visitedIds) ? p.visitedIds : [],
      };
    } catch {
      curMeta = { markedIds: [], visitedIds: [] };
    }
    if (Array.isArray(body.markedIds)) {
      curMeta.markedIds = body.markedIds.map(Number).filter(Number.isFinite);
    }
    if (Array.isArray(body.visitedIds)) {
      curMeta.visitedIds = body.visitedIds.map(Number).filter(Number.isFinite);
    }
    nextMetaStr = JSON.stringify(curMeta);
  }

  db.prepare('UPDATE attempts SET answers = ?, palette_meta = ? WHERE id = ?').run(
    JSON.stringify(answers),
    nextMetaStr,
    attemptId
  );
  res.json({ ok: true });
});

app.post('/api/student/attempts/:attemptId/warning', requireStudent, async (req: AuthedRequest, res) => {
  const attemptId = Number(req.params.attemptId);
  const studentId = req.auth!.studentId!;

  const attempt = db
    .prepare('SELECT id, student_id, test_id, status, warnings_count FROM attempts WHERE id = ?')
    .get(attemptId) as { id: number; student_id: number; test_id: number; status: string; warnings_count: number } | undefined;

  if (!attempt || attempt.student_id !== studentId) {
    res.status(404).json({ error: 'Attempt not found' });
    return;
  }
  if (attempt.status !== 'in_progress') {
    res.json({ warningsCount: attempt.warnings_count, autoSubmitted: true });
    return;
  }

  const newWarnings = attempt.warnings_count + 1;
  db.prepare('UPDATE attempts SET warnings_count = ? WHERE id = ?').run(newWarnings, attemptId);

  if (newWarnings >= 2) {
    const result = gradeAttemptOnServer(attemptId, 'auto_submitted_cheat');
    await dispatchPendingResultEmailsForTest(attempt.test_id);
    const testRow = db
      .prepare('SELECT title, subject, covered_topics, next_topic_info FROM tests WHERE id = ?')
      .get(attempt.test_id) as { title: string; subject: string; covered_topics: string; next_topic_info: string };
    res.json({
      warningsCount: newWarnings,
      autoSubmitted: true,
      result,
      leaderboard: getTestLeaderboard(attempt.test_id),
      testInfo: {
        title: testRow.title,
        subject: testRow.subject,
        coveredTopics: testRow.covered_topics,
        nextTopicInfo: testRow.next_topic_info,
      },
    });
    return;
  }

  res.json({ warningsCount: newWarnings, autoSubmitted: false });
});

app.post('/api/student/attempts/:attemptId/submit', requireStudent, async (req: AuthedRequest, res) => {
  try {
    const attemptId = Number(req.params.attemptId);
    const studentId = req.auth!.studentId!;
    const reason = req.body?.reason === 'timeout' ? 'auto_submitted_timeout' : 'submitted';

    const attempt = db
      .prepare('SELECT id, student_id, test_id, status, answers FROM attempts WHERE id = ?')
      .get(attemptId) as
      | { id: number; student_id: number; test_id: number; status: string; answers: string }
      | undefined;

    if (!attempt || attempt.student_id !== studentId) {
      res.status(404).json({ error: 'Attempt not found.' });
      return;
    }

    if (req.body?.answers && typeof req.body.answers === 'object' && attempt.status === 'in_progress') {
      const sanitized: Record<string, number> = {};
      for (const [k, v] of Object.entries(req.body.answers as Record<string, unknown>)) {
        const num = Number(v);
        if (Number.isInteger(num) && num >= 0 && num <= 3) {
          sanitized[String(Number(k))] = num;
        }
      }
      db.prepare('UPDATE attempts SET answers = ? WHERE id = ?').run(JSON.stringify(sanitized), attemptId);
    }

    const result = gradeAttemptOnServer(attemptId, reason);
    await dispatchPendingResultEmailsForTest(attempt.test_id);
    const testRow = db
      .prepare('SELECT title, subject, covered_topics, next_topic_info FROM tests WHERE id = ?')
      .get(attempt.test_id) as { title: string; subject: string; covered_topics: string; next_topic_info: string };

    res.json({
      ok: true,
      result,
      leaderboard: getTestLeaderboard(attempt.test_id),
      testInfo: {
        title: testRow.title,
        subject: testRow.subject,
        coveredTopics: testRow.covered_topics,
        nextTopicInfo: testRow.next_topic_info,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to submit attempt.' });
  }
});

app.get('/api/student/tests/:testId/leaderboard', requireStudent, (req: AuthedRequest, res) => {
  const studentId = req.auth!.studentId!;
  const testId = Number(req.params.testId);

  const attempt = db
    .prepare("SELECT id FROM attempts WHERE test_id = ? AND student_id = ? AND status != 'in_progress'")
    .get(testId, studentId);
  if (!attempt) {
    res.status(403).json({ error: 'Submit this test first to view the leaderboard.' });
    return;
  }

  const test = db
    .prepare('SELECT id, title, subject, covered_topics, next_topic_info, total_q, marks_per_q FROM tests WHERE id = ?')
    .get(testId) as {
    id: number;
    title: string;
    subject: string;
    covered_topics: string;
    next_topic_info: string;
    total_q: number;
    marks_per_q: number;
  };

  res.json({
    test: {
      ...test,
      maxScore: Number((test.total_q * test.marks_per_q).toFixed(2)),
    },
    leaderboard: getTestLeaderboard(testId),
  });
});

app.get('/api/student/attempts/:attemptId/review', requireStudent, (req: AuthedRequest, res) => {
  const attemptId = Number(req.params.attemptId);
  const studentId = req.auth!.studentId!;

  const attempt = db
    .prepare('SELECT * FROM attempts WHERE id = ? AND student_id = ?')
    .get(attemptId, studentId) as
    | {
        id: number;
        test_id: number;
        status: string;
        question_order: string;
        answers: string;
        ai_analysis_json?: string;
        score: number;
        correct_count: number;
        wrong_count: number;
        unattempted_count: number;
        accuracy: number;
        rank: number | null;
        submitted_at: string;
      }
    | undefined;

  if (!attempt || attempt.status === 'in_progress') {
    res.status(404).json({ error: 'Submit your test first to view detailed solutions.' });
    return;
  }

  const test = db.prepare('SELECT * FROM tests WHERE id = ?').get(attempt.test_id) as {
    id: number;
    title: string;
    subject: string;
    difficulty: string;
    covered_topics: string;
    next_topic_info: string;
    total_q: number;
    marks_per_q: number;
    neg_marks: number;
  };

  const questions = db
    .prepare('SELECT * FROM questions WHERE test_id = ? ORDER BY q_order ASC')
    .all(attempt.test_id) as Array<{
    id: number;
    topic: string;
    en: string;
    hi: string;
    options_en: string;
    options_hi: string;
    ans: number;
    explanation_en: string;
    explanation_hi: string;
  }>;

  const orderIds = JSON.parse(attempt.question_order) as number[];
  const answersMap = JSON.parse(attempt.answers || '{}') as Record<string, number>;
  const qMap = new Map(questions.map((q) => [q.id, q]));

  const detailedQuestions = orderIds
    .map((qid) => qMap.get(qid))
    .filter((q): q is NonNullable<typeof q> => Boolean(q))
    .map((q, idx) => ({
      id: q.id,
      number: idx + 1,
      topic: q.topic,
      en: q.en,
      hi: q.hi,
      options_en: JSON.parse(q.options_en) as string[],
      options_hi: JSON.parse(q.options_hi) as string[],
      ans: q.ans,
      selected: answersMap[String(q.id)] ?? null,
      explanation_en: q.explanation_en,
      explanation_hi: q.explanation_hi,
    }));

  const totalParticipants = (
    db.prepare("SELECT COUNT(*) as cnt FROM attempts WHERE test_id = ? AND status != 'in_progress'").get(test.id) as {
      cnt: number;
    }
  ).cnt;

  const topicStats = computeTopicStatsForQuestions(questions, answersMap, test.marks_per_q, test.neg_marks);
  const maxScore = Number((test.total_q * test.marks_per_q).toFixed(2));
  const cohortPercentile =
    totalParticipants > 1 && attempt.rank
      ? Number((((totalParticipants - attempt.rank + 1) / totalParticipants) * 100).toFixed(2))
      : maxScore > 0
      ? Number(Math.max(0, Math.min(100, (attempt.score / maxScore) * 100)).toFixed(2))
      : 0;

  let cachedAnalysis: AiAnalysisReport | null = null;
  if (attempt.ai_analysis_json) {
    try {
      cachedAnalysis = JSON.parse(attempt.ai_analysis_json) as AiAnalysisReport;
    } catch {
      cachedAnalysis = null;
    }
  }

  res.json({
    attempt: {
      id: attempt.id,
      attemptId: attempt.id,
      score: attempt.score,
      maxScore,
      correctCount: attempt.correct_count,
      wrongCount: attempt.wrong_count,
      unattemptedCount: attempt.unattempted_count,
      accuracy: attempt.accuracy,
      rank: attempt.rank,
      totalParticipants,
      cohortPercentile,
      submittedAt: attempt.submitted_at,
    },
    test,
    topicStats,
    aiAnalysis: cachedAnalysis,
    questions: detailedQuestions,
  });
});

app.post('/api/student/attempts/:attemptId/ai-analysis', requireStudent, async (req: AuthedRequest, res) => {
  try {
    const attemptId = Number(req.params.attemptId);
    const studentId = req.auth!.studentId!;
    const lang: 'en' | 'hi' = req.body?.lang === 'hi' ? 'hi' : 'en';
    const force = req.body?.force === true;

    const attempt = db
      .prepare('SELECT * FROM attempts WHERE id = ? AND student_id = ?')
      .get(attemptId, studentId) as
      | {
          id: number;
          test_id: number;
          status: string;
          answers: string;
          ai_analysis_json?: string;
          score: number;
          correct_count: number;
          wrong_count: number;
          unattempted_count: number;
          accuracy: number;
        }
      | undefined;

    if (!attempt || attempt.status === 'in_progress') {
      res.status(404).json({ error: 'Submit your test first to generate AI Performance Coaching.' });
      return;
    }

    if (!force && attempt.ai_analysis_json) {
      try {
        const cached = JSON.parse(attempt.ai_analysis_json) as AiAnalysisReport;
        if (cached && cached.lang === lang && cached.verdict) {
          res.json({ analysis: cached });
          return;
        }
      } catch {
        // Re-generate
      }
    }

    const student = db
      .prepare(`
        SELECT s.name, c.name as class_name
        FROM students s
        JOIN classes c ON c.id = s.class_id
        WHERE s.id = ?
      `)
      .get(studentId) as { name: string; class_name: string };

    const test = db.prepare('SELECT * FROM tests WHERE id = ?').get(attempt.test_id) as {
      id: number;
      title: string;
      subject: string;
      difficulty: string;
      next_topic_info: string;
      total_q: number;
      marks_per_q: number;
      neg_marks: number;
    };

    const questions = db
      .prepare('SELECT id, topic, en, options_en, ans FROM questions WHERE test_id = ? ORDER BY q_order ASC')
      .all(attempt.test_id) as Array<{ id: number; topic: string; en: string; options_en: string; ans: number }>;

    const answersMap = JSON.parse(attempt.answers || '{}') as Record<string, number>;
    const topicStats = computeTopicStatsForQuestions(questions, answersMap, test.marks_per_q, test.neg_marks);

    const wrongSamples = questions
      .filter((q) => answersMap[String(q.id)] !== undefined && Number(answersMap[String(q.id)]) !== q.ans)
      .slice(0, 5)
      .map((q) => {
        const opts = JSON.parse(q.options_en) as string[];
        const selIdx = Number(answersMap[String(q.id)]);
        return {
          topic: q.topic,
          question: q.en,
          chosen: opts[selIdx] || `Option ${selIdx + 1}`,
          correct: opts[q.ans] || `Option ${q.ans + 1}`,
        };
      });

    const analysis = await generateAttemptAiAnalysis({
      studentName: student?.name || 'Student',
      className: student?.class_name || 'Candidate',
      testTitle: test.title,
      subject: test.subject,
      difficulty: test.difficulty,
      score: attempt.score,
      maxScore: Number((test.total_q * test.marks_per_q).toFixed(2)),
      correctCount: attempt.correct_count,
      wrongCount: attempt.wrong_count,
      unattemptedCount: attempt.unattempted_count,
      accuracy: attempt.accuracy,
      negMarksPerQ: test.neg_marks,
      nextTopicInfo: test.next_topic_info,
      topicStats,
      wrongSamples,
      lang,
    });

    db.prepare('UPDATE attempts SET ai_analysis_json = ? WHERE id = ?').run(JSON.stringify(analysis), attemptId);
    res.json({ analysis });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI analysis failed.' });
  }
});

app.post('/api/student/attempts/:attemptId/ai-doubt', requireStudent, async (req: AuthedRequest, res) => {
  try {
    const attemptId = Number(req.params.attemptId);
    const studentId = req.auth!.studentId!;
    const questionId = Number(req.body?.questionId);
    const lang: 'en' | 'hi' = req.body?.lang === 'hi' ? 'hi' : 'en';
    const doubtPrompt = String(req.body?.doubtPrompt || '').trim();

    if (!questionId || !doubtPrompt) {
      res.status(400).json({ error: 'Question ID and doubt prompt are required.' });
      return;
    }

    const attempt = db
      .prepare('SELECT id, test_id, status, answers FROM attempts WHERE id = ? AND student_id = ?')
      .get(attemptId, studentId) as
      | { id: number; test_id: number; status: string; answers: string }
      | undefined;

    if (!attempt || attempt.status === 'in_progress') {
      res.status(403).json({ error: 'AI Tutor is unlocked only after test submission.' });
      return;
    }

    const test = db.prepare('SELECT subject FROM tests WHERE id = ?').get(attempt.test_id) as { subject: string };
    const question = db
      .prepare('SELECT * FROM questions WHERE id = ? AND test_id = ?')
      .get(questionId, attempt.test_id) as
      | {
          id: number;
          topic: string;
          en: string;
          hi: string;
          options_en: string;
          options_hi: string;
          ans: number;
          explanation_en: string;
          explanation_hi: string;
        }
      | undefined;

    if (!question) {
      res.status(404).json({ error: 'Question not found in this attempt.' });
      return;
    }

    const answersMap = JSON.parse(attempt.answers || '{}') as Record<string, number>;
    const selectedRaw = answersMap[String(question.id)];
    const selectedIndex = selectedRaw === undefined ? null : Number(selectedRaw);

    const answer = await solveQuestionDoubt({
      subject: test?.subject || 'Science',
      topic: question.topic,
      questionText: lang === 'hi' ? question.hi : question.en,
      options: JSON.parse(lang === 'hi' ? question.options_hi : question.options_en) as string[],
      correctIndex: question.ans,
      selectedIndex,
      baseExplanation: lang === 'hi' ? question.explanation_hi : question.explanation_en,
      doubtPrompt: doubtPrompt.slice(0, 600),
      lang,
    });

    res.json({ answer });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI Tutor failed to respond.' });
  }
});

// ---------- ADMIN AUTH & MISSION CONTROL ----------

app.get('/api/admin/auth-status', (_req, res) => {
  res.json(getAdminAuthStatus());
});

app.post('/api/admin/setup', (req, res) => {
  const password = String(req.body?.password || '');
  if (password.length < 6) {
    res.status(400).json({ error: 'Choose an admin password with at least 6 characters.' });
    return;
  }
  const claimed = claimFirstAdminPassword(password);
  if (!claimed) {
    res.status(409).json({ error: 'Admin password is already configured.' });
    return;
  }
  const token = signToken({ role: 'admin', sub: 'admin' });
  res.json({ token });
});

app.post('/api/admin/login', (req, res) => {
  const password = String(req.body?.password || '');
  if (!verifyAdminPassword(password)) {
    res.status(401).json({ error: 'Invalid admin password.' });
    return;
  }
  const token = signToken({ role: 'admin', sub: 'admin' });
  res.json({ token });
});

app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const totalStudents = (db.prepare('SELECT COUNT(*) as cnt FROM students').get() as { cnt: number }).cnt;
  const liveTests = (db.prepare("SELECT COUNT(*) as cnt FROM tests WHERE status = 'live'").get() as { cnt: number }).cnt;
  const totalTests = (db.prepare('SELECT COUNT(*) as cnt FROM tests').get() as { cnt: number }).cnt;
  const activeSchedules = (db.prepare('SELECT COUNT(*) as cnt FROM schedules WHERE is_active = 1').get() as { cnt: number }).cnt;
  const totalAttempts = (db.prepare("SELECT COUNT(*) as cnt FROM attempts WHERE status != 'in_progress'").get() as { cnt: number }).cnt;

  const logs = db.prepare('SELECT * FROM automation_logs ORDER BY id DESC LIMIT 40').all();
  const notifications = db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT 40').all();

  res.json({
    metrics: { totalStudents, liveTests, totalTests, activeSchedules, totalAttempts },
    settings: {
      branding: getSetting('branding', 'ACADEMIC EXCELLENCE OLYMPIAD'),
      automationPaused: getSetting('automation_paused', '0') === '1',
      appsScriptWebhookUrl: getSetting('apps_script_webhook_url', ''),
    },
    gateway: getGatewayStatus(),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    logs,
    notifications,
  });
});

app.post('/api/admin/settings', requireAdmin, (req, res) => {
  const body = req.body as Record<string, unknown>;
  if (typeof body.branding === 'string' && body.branding.trim()) {
    setSetting('branding', body.branding.trim());
  }
  if (typeof body.automationPaused === 'boolean') {
    setSetting('automation_paused', body.automationPaused ? '1' : '0');
    logAutomation('Automation Switch', 'info', `Automation ${body.automationPaused ? 'PAUSED' : 'RESUMED'} by Admin`);
  }
  if (typeof body.appsScriptWebhookUrl === 'string') {
    const url = body.appsScriptWebhookUrl.trim();
    if (url && !/^https:\/\/script\.google\.com\//i.test(url)) {
      res.status(400).json({ error: 'Apps Script webhook URL must start with https://script.google.com/' });
      return;
    }
    setSetting('apps_script_webhook_url', url);
  }
  res.json({ ok: true });
});

// Admin Classes CRUD
app.get('/api/admin/classes', requireAdmin, (_req, res) => {
  const rows = db
    .prepare(`
      SELECT c.*,
             (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id) as student_count,
             (SELECT COUNT(*) FROM tests t WHERE t.class_id = c.id) as test_count
      FROM classes c
      ORDER BY c.sort_order ASC, c.id ASC
    `)
    .all();
  res.json({ classes: rows });
});

app.post('/api/admin/classes', requireAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim();
  const code = String(req.body?.code || '').trim().toUpperCase();
  const description = String(req.body?.description || '').trim();
  if (!name || !code) {
    res.status(400).json({ error: 'Class Name and Code are required.' });
    return;
  }
  try {
    const maxSort = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM classes').get() as { m: number }).m;
    const info = db
      .prepare('INSERT INTO classes (name, code, description, is_active, sort_order, created_at) VALUES (?, ?, ?, 1, ?, ?)')
      .run(name, code, description, maxSort + 1, new Date().toISOString());
    res.json({ id: Number(info.lastInsertRowid) });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Class already exists.' });
  }
});

app.patch('/api/admin/classes/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const isActive = req.body?.is_active ? 1 : 0;
  db.prepare('UPDATE classes SET is_active = ? WHERE id = ?').run(isActive, id);
  res.json({ ok: true });
});

app.delete('/api/admin/classes/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const hasStudents = (db.prepare('SELECT COUNT(*) as cnt FROM students WHERE class_id = ?').get(id) as { cnt: number }).cnt;
  if (hasStudents > 0) {
    res.status(409).json({ error: 'Cannot delete a class that has enrolled students. Disable it instead.' });
    return;
  }
  db.prepare('DELETE FROM classes WHERE id = ?').run(id);
  res.json({ ok: true });
});

// Admin Schedules CRUD + Topic Progression Controls + Immediate Trigger
app.get('/api/admin/schedules', requireAdmin, (_req, res) => {
  const schedules = db
    .prepare(`
      SELECT sc.*, c.name as class_name
      FROM schedules sc
      JOIN classes c ON c.id = sc.class_id
      ORDER BY sc.id DESC
    `)
    .all();
  res.json({ schedules });
});

app.post('/api/admin/schedules', requireAdmin, (req, res) => {
  const b = req.body as Record<string, unknown>;
  const title = String(b.title || '').trim();
  const resolvedClass = resolveOrCreateClass(b.classId, b.customClassName);
  const subject = String(b.subject || '').trim();
  const syllabus = String(b.syllabus || '').trim();
  const pyqReference = String(b.pyqReference || '').trim();
  const difficulty = String(b.difficulty || 'PYQ').trim().toUpperCase();
  const questionCount = Math.max(1, Math.min(100, Number(b.questionCount || 50)));
  const topicsPerTest = Math.max(1, Math.min(100, Number(b.topicsPerTest || 1)));
  const marksPerQ = Number(b.marksPerQ ?? 4);
  const negMarks = Number(b.negMarks ?? 1);
  const durationMins = Math.max(5, Number(b.durationMins || 45));
  const startTime = String(b.startTime || '09:00').trim() || '09:00';
  const expireTime = String(b.expireTime || '00:00').trim() || '00:00';
  const intervalMins = Math.max(15, Math.min(1440, Math.round(Number(b.intervalMins || 120))));
  const timezone = String(b.timezone || 'Asia/Kolkata').trim() || 'Asia/Kolkata';

  if (!title || !resolvedClass || !subject || !syllabus) {
    res.status(400).json({ error: 'Test/Schedule Name, Class/Exam Name, Subject, and Syllabus are required.' });
    return;
  }

  const parsedTopics = parseSyllabusTopics(syllabus);
  const topicsList = parsedTopics.length > 0 ? parsedTopics : [subject];
  const { nextRunAt, dailySlotsCount } = computeNextRunIso(
    startTime,
    expireTime,
    intervalMins,
    timezone,
    10
  );

  const info = db
    .prepare(`
      INSERT INTO schedules (
        title, class_id, subject, syllabus, topics_json, topics_per_test, current_topic_index,
        pyq_reference, difficulty, question_count, marks_per_q, neg_marks, duration_mins,
        start_time, expire_time, frequency_per_day, interval_mins, timezone, is_active, next_run_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `)
    .run(
      title,
      resolvedClass.id,
      subject,
      syllabus,
      JSON.stringify(topicsList),
      topicsPerTest,
      pyqReference,
      difficulty,
      questionCount,
      marksPerQ,
      negMarks,
      durationMins,
      startTime,
      expireTime,
      dailySlotsCount,
      intervalMins,
      timezone,
      nextRunAt,
      new Date().toISOString()
    );

  const intervalLabel =
    intervalMins >= 60 && intervalMins % 60 === 0
      ? `Every ${intervalMins / 60} hr(s)`
      : `Every ${intervalMins} min(s)`;

  logAutomation(
    'Automation Schedule Created',
    'info',
    `"${title}" (${resolvedClass.name} · ${subject}) armed: ${topicsList.length} topics, ${topicsPerTest} topic(s)/test, ${questionCount} MCQs, ${difficulty}, ${intervalLabel} (${startTime}–${expireTime}, ${dailySlotsCount} slots/day)`,
    Number(info.lastInsertRowid)
  );
  res.json({
    id: Number(info.lastInsertRowid),
    topicCount: topicsList.length,
    classId: resolvedClass.id,
    nextRunAt,
    dailySlotsCount,
  });
});

app.patch('/api/admin/schedules/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const b = req.body as Record<string, unknown>;
  let timingChanged = false;

  if (typeof b.is_active === 'boolean') {
    db.prepare('UPDATE schedules SET is_active = ? WHERE id = ?').run(b.is_active ? 1 : 0, id);
  }
  if (b.topics_per_test !== undefined) {
    const tpt = Math.max(1, Math.min(100, Number(b.topics_per_test)));
    db.prepare('UPDATE schedules SET topics_per_test = ? WHERE id = ?').run(tpt, id);
  }
  if (typeof b.difficulty === 'string' && b.difficulty.trim()) {
    db.prepare('UPDATE schedules SET difficulty = ? WHERE id = ?').run(b.difficulty.trim().toUpperCase(), id);
  }
  if (b.question_count !== undefined) {
    const qc = Math.max(1, Math.min(100, Number(b.question_count)));
    db.prepare('UPDATE schedules SET question_count = ? WHERE id = ?').run(qc, id);
  }
  if (b.interval_mins !== undefined) {
    const im = Math.max(15, Math.min(1440, Math.round(Number(b.interval_mins))));
    db.prepare('UPDATE schedules SET interval_mins = ? WHERE id = ?').run(im, id);
    timingChanged = true;
  }
  if (typeof b.start_time === 'string' && b.start_time.trim()) {
    db.prepare('UPDATE schedules SET start_time = ? WHERE id = ?').run(b.start_time.trim(), id);
    timingChanged = true;
  }
  if (typeof b.expire_time === 'string' && b.expire_time.trim()) {
    db.prepare('UPDATE schedules SET expire_time = ? WHERE id = ?').run(b.expire_time.trim(), id);
    timingChanged = true;
  }
  if (typeof b.timezone === 'string' && b.timezone.trim()) {
    db.prepare('UPDATE schedules SET timezone = ? WHERE id = ?').run(b.timezone.trim(), id);
    timingChanged = true;
  }
  if (b.reset_topic_index === true) {
    db.prepare('UPDATE schedules SET current_topic_index = 0 WHERE id = ?').run(id);
  }

  if (timingChanged) {
    const row = db
      .prepare('SELECT start_time, expire_time, interval_mins, timezone FROM schedules WHERE id = ?')
      .get(id) as
      | { start_time: string; expire_time: string; interval_mins: number; timezone: string }
      | undefined;
    if (row) {
      const { nextRunAt, dailySlotsCount } = computeNextRunIso(
        row.start_time,
        row.expire_time,
        row.interval_mins,
        row.timezone || 'Asia/Kolkata',
        10
      );
      db.prepare('UPDATE schedules SET next_run_at = ?, frequency_per_day = ? WHERE id = ?').run(
        nextRunAt,
        dailySlotsCount,
        id
      );
    }
  }

  res.json({ ok: true });
});

app.delete('/api/admin/schedules/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM schedules WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.post('/api/admin/schedules/:id/run-now', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const out = await executeScheduleNow(id, 'manual');
    res.json({ ok: true, ...out });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI generation failed.';
    logAutomation('Manual AI Run Failed', 'error', msg, Number(req.params.id), null);
    res.status(500).json({ error: msg });
  }
});

// Admin Tests, One-Off AI Generator, JSON Import & Results
app.get('/api/admin/tests', requireAdmin, (_req, res) => {
  const tests = db
    .prepare(`
      SELECT t.*, c.name as class_name,
             (SELECT COUNT(*) FROM attempts a WHERE a.test_id = t.id AND a.status != 'in_progress') as attempts_count
      FROM tests t
      JOIN classes c ON c.id = t.class_id
      ORDER BY t.id DESC
    `)
    .all();
  res.json({ tests });
});

app.post('/api/admin/tests/generate-ai', requireAdmin, async (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const resolvedClass = resolveOrCreateClass(b.classId, b.customClassName);
    const subject = String(b.subject || '').trim();
    const title = String(b.title || '').trim();
    const syllabus = String(b.syllabus || '').trim();
    const pyqReference = String(b.pyqReference || '').trim();
    const difficulty = String(b.difficulty || 'PYQ').trim().toUpperCase();
    const questionCount = Math.max(1, Math.min(100, Number(b.questionCount || 20)));
    const topicsPerTest = Math.max(1, Math.min(100, Number(b.topicsPerTest || 1)));
    const marksPerQ = Number(b.marksPerQ ?? 4);
    const negMarks = Number(b.negMarks ?? 1);
    const durationMins = Math.max(5, Number(b.durationMins || 30));
    const startsAt = b.startsAt ? new Date(String(b.startsAt)).toISOString() : new Date().toISOString();

    if (!resolvedClass || !subject || !title || !syllabus) {
      res.status(400).json({ error: 'Test Name, Class/Exam Name, Subject, and Syllabus are required.' });
      return;
    }

    const parsedTopics = parseSyllabusTopics(syllabus);
    const allTopics = parsedTopics.length > 0 ? parsedTopics : [subject];
    const selectedTopics = allTopics.slice(0, Math.min(allTopics.length, topicsPerTest));
    const remainingTopics = allTopics.slice(selectedTopics.length, selectedTopics.length + topicsPerTest);
    const coveredTopicsLabel =
      selectedTopics.length <= 3
        ? selectedTopics.join(' | ')
        : `${selectedTopics.length} Topics (${selectedTopics[0]} ... ${selectedTopics[selectedTopics.length - 1]})`;
    const nextTopicLabel =
      remainingTopics.length > 0
        ? remainingTopics.length <= 3
          ? remainingTopics.join(' | ')
          : `${remainingTopics.length} Topics (${remainingTopics[0]} ... ${remainingTopics[remainingTopics.length - 1]})`
        : '';

    const questions = await generateTestWithGemini({
      classId: resolvedClass.id,
      className: resolvedClass.name,
      subject,
      title,
      syllabus,
      selectedTopics,
      pyqReference,
      difficulty,
      questionCount,
    });

    const testId = persistGeneratedTest({
      scheduleId: null,
      classId: resolvedClass.id,
      subject,
      title,
      difficulty,
      coveredTopics: coveredTopicsLabel,
      nextTopicInfo: nextTopicLabel,
      marksPerQ,
      negMarks,
      durationMins,
      startsAt,
      source: 'ai_manual',
      questions,
    });

    const notifiedCount = await notifyTestLiveToClass({
      id: testId,
      classId: resolvedClass.id,
      className: resolvedClass.name,
      subject,
      title,
      difficulty,
      coveredTopics: coveredTopicsLabel,
      nextTopicInfo: nextTopicLabel,
      totalQ: questions.length,
      durationMins,
    });

    res.json({ ok: true, testId, questionCount: questions.length, notifiedCount, coveredTopics: coveredTopicsLabel });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI generation failed.' });
  }
});

app.post('/api/admin/tests/import-json', requireAdmin, async (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const resolvedClass = resolveOrCreateClass(b.classId, b.customClassName);
    const subject = String(b.subject || '').trim();
    const title = String(b.title || '').trim();
    const marksPerQ = Number(b.marksPerQ ?? 4);
    const negMarks = Number(b.negMarks ?? 1);
    const durationMins = Math.max(5, Number(b.durationMins || 30));
    const startsAt = b.startsAt ? new Date(String(b.startsAt)).toISOString() : new Date().toISOString();

    const rawQuestions = Array.isArray(b.questions) ? b.questions : [];
    if (!resolvedClass || !subject || !title || rawQuestions.length === 0) {
      res.status(400).json({ error: 'Test Name, Class/Exam Name, Subject, and valid JSON questions are required.' });
      return;
    }

    const formatted: GeneratedQuestion[] = rawQuestions.map((item: unknown) => {
      const q = item as Record<string, unknown>;
      const en = String(q.en || '').trim();
      const hi = String(q.hi || en).trim();
      const optsEn = Array.isArray(q.options_en) ? q.options_en.map(String) : [];
      const optsHi = Array.isArray(q.options_hi) ? q.options_hi.map(String) : optsEn;
      const ans = Number(q.ans ?? 0);
      if (!en || optsEn.length !== 4 || optsHi.length !== 4 || ans < 0 || ans > 3) {
        throw new Error('Each JSON question must include en, options_en (4), and ans (0-3).');
      }
      return {
        topic: String(q.topic || subject),
        en,
        hi,
        options_en: [optsEn[0], optsEn[1], optsEn[2], optsEn[3]],
        options_hi: [optsHi[0], optsHi[1], optsHi[2], optsHi[3]],
        ans,
        explanation_en: String(q.explanation || q.explanation_en || `Correct option: ${optsEn[ans]}`),
        explanation_hi: String(q.explanation_hi || q.explanation || `सही उत्तर: ${optsHi[ans]}`),
        concept_hash: crypto.createHash('sha256').update(en.toLowerCase()).digest('hex').slice(0, 16),
      };
    });

    const testId = persistGeneratedTest({
      scheduleId: null,
      classId: resolvedClass.id,
      subject,
      title,
      difficulty: 'CUSTOM',
      coveredTopics: subject,
      nextTopicInfo: '',
      marksPerQ,
      negMarks,
      durationMins,
      startsAt,
      source: 'json_import',
      questions: formatted,
    });

    const notifiedCount = await notifyTestLiveToClass({
      id: testId,
      classId: resolvedClass.id,
      className: resolvedClass.name,
      subject,
      title,
      difficulty: 'CUSTOM',
      coveredTopics: subject,
      nextTopicInfo: '',
      totalQ: formatted.length,
      durationMins,
    });

    res.json({ ok: true, testId, questionCount: formatted.length, notifiedCount });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid JSON format.' });
  }
});

app.post('/api/admin/tests/:id/publish-review', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  db.prepare('UPDATE tests SET review_published = 1 WHERE id = ?').run(id);
  const emailed = await dispatchPendingResultEmailsForTest(id);
  res.json({ ok: true, emailed });
});

app.delete('/api/admin/tests/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM tests WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/admin/students', requireAdmin, (_req, res) => {
  const students = db
    .prepare(`
      SELECT s.*, c.name as class_name,
             (SELECT COUNT(*) FROM attempts a WHERE a.student_id = s.id AND a.status != 'in_progress') as tests_taken,
             (SELECT ROUND(AVG(a.accuracy), 1) FROM attempts a WHERE a.student_id = s.id AND a.status != 'in_progress') as avg_accuracy
      FROM students s
      JOIN classes c ON c.id = s.class_id
      ORDER BY s.id DESC
    `)
    .all();
  res.json({ students });
});

app.get('/api/admin/tests/:id/results', requireAdmin, (req, res) => {
  const testId = Number(req.params.id);
  const test = db
    .prepare(`
      SELECT t.*, c.name as class_name
      FROM tests t
      JOIN classes c ON c.id = t.class_id
      WHERE t.id = ?
    `)
    .get(testId);

  if (!test) {
    res.status(404).json({ error: 'Test not found' });
    return;
  }

  const results = db
    .prepare(`
      SELECT a.*, s.name as student_name, s.school, s.email, s.whatsapp, s.guardian_phone
      FROM attempts a
      JOIN students s ON s.id = a.student_id
      WHERE a.test_id = ? AND a.status != 'in_progress'
      ORDER BY a.rank ASC, a.score DESC
    `)
    .all(testId);

  res.json({ test, results });
});

// External Google Apps Script Cron Trigger Endpoint
app.post('/api/cron/tick', async (req, res) => {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const headerSecret = String(req.headers['x-cron-secret'] || '').trim();
  const authHeader = String(req.headers.authorization || '');

  let authorized = false;
  if (cronSecret && headerSecret && cronSecret === headerSecret) {
    authorized = true;
  } else if (authHeader.startsWith('Bearer ')) {
    const { verifyToken } = await import('./server/security.ts');
    const payload = verifyToken(authHeader.slice(7).trim());
    if (payload?.role === 'admin') authorized = true;
  }

  if (!authorized) {
    res.status(401).json({ error: 'Unauthorized cron trigger.' });
    return;
  }

  const summary = await runSchedulerTick();
  res.json({ ok: true, summary });
});

// ---------- VITE / STATIC MOUNT ----------

async function startServer() {
  const port = Number(process.env.PORT || 3000);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  startScheduler();

  app.listen(port, '0.0.0.0', () => {
    console.log(`AEO Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
