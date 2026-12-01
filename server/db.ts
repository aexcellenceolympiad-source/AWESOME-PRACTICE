import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function resolveDatabaseLocation(): { dbPath: string; isPersistentDisk: boolean; source: 'env' | 'mounted_disk' | 'ephemeral' } {
  const envPath = process.env.DB_PATH?.trim();
  if (envPath) {
    const resolved = path.resolve(envPath);
    try {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      return { dbPath: resolved, isPersistentDisk: true, source: 'env' };
    } catch {
      // Fall through if custom path cannot be created
    }
  }

  for (const mountDir of ['/var/data', '/data']) {
    try {
      if (fs.existsSync(mountDir) && fs.statSync(mountDir).isDirectory()) {
        fs.accessSync(mountDir, fs.constants.W_OK);
        return {
          dbPath: path.join(mountDir, 'aeo_data.db'),
          isPersistentDisk: true,
          source: 'mounted_disk',
        };
      }
    } catch {
      // Not mounted or not writable
    }
  }

  return {
    dbPath: path.resolve(process.cwd(), 'aeo_data.db'),
    isPersistentDisk: false,
    source: 'ephemeral',
  };
}

export const dbStorageInfo = resolveDatabaseLocation();
export const db = new Database(dbStorageInfo.dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function parseSyllabusTopics(rawSyllabus: string): string[] {
  const lines = rawSyllabus
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const cleaned: string[] = [];
  for (const line of lines) {
    // Strip leading numbering like "1.", "1)", "01 -", "Topic 1:", "(1)"
    const stripped = line
      .replace(/^(?:topic\s*)?\(?\d+\)?[\.\)\:\-\s]+/i, '')
      .trim();
    if (stripped.length > 0) {
      cleaned.push(stripped);
    }
  }

  // Fallback: if admin pasted comma-separated topics on a single line
  if (cleaned.length <= 1 && rawSyllabus.includes(',')) {
    const commaTopics = rawSyllabus
      .split(',')
      .map((t) => t.replace(/^(?:topic\s*)?\(?\d+\)?[\.\)\:\-\s]+/i, '').trim())
      .filter((t) => t.length > 0);
    if (commaTopics.length > 1) return commaTopics;
  }

  return cleaned;
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      code TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      school TEXT NOT NULL,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      email TEXT UNIQUE NOT NULL,
      whatsapp TEXT UNIQUE NOT NULL,
      guardian_phone TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 1,
      whatsapp_verified INTEGER NOT NULL DEFAULT 1,
      email_alerts INTEGER NOT NULL DEFAULT 1,
      google_uid TEXT NOT NULL DEFAULT '',
      active_session_id TEXT NOT NULL DEFAULT '',
      active_device_id TEXT NOT NULL DEFAULT '',
      photo_data TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_login_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_challenges (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      whatsapp TEXT NOT NULL,
      email_otp_hash TEXT NOT NULL,
      whatsapp_otp_hash TEXT NOT NULL,
      mode TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      board TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL,
      syllabus TEXT NOT NULL,
      topics_json TEXT NOT NULL DEFAULT '[]',
      topics_per_test INTEGER NOT NULL DEFAULT 1,
      current_topic_index INTEGER NOT NULL DEFAULT 0,
      pyq_reference TEXT NOT NULL DEFAULT '',
      difficulty TEXT NOT NULL,
      question_count INTEGER NOT NULL,
      marks_per_q REAL NOT NULL,
      neg_marks REAL NOT NULL,
      duration_mins INTEGER NOT NULL,
      start_time TEXT NOT NULL,
      expire_time TEXT NOT NULL,
      frequency_per_day INTEGER NOT NULL,
      interval_mins INTEGER NOT NULL DEFAULT 120,
      custom_times_json TEXT NOT NULL DEFAULT '[]',
      repeat_every_days INTEGER NOT NULL DEFAULT 1,
      timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      is_active INTEGER NOT NULL DEFAULT 1,
      last_generated_at TEXT,
      next_run_at TEXT NOT NULL,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id INTEGER REFERENCES schedules(id) ON DELETE SET NULL,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      board TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL,
      title TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      covered_topics TEXT NOT NULL DEFAULT '',
      next_topic_info TEXT NOT NULL DEFAULT '',
      never_expire INTEGER NOT NULL DEFAULT 1,
      total_q INTEGER NOT NULL,
      marks_per_q REAL NOT NULL,
      neg_marks REAL NOT NULL,
      duration_mins INTEGER NOT NULL,
      starts_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      status TEXT NOT NULL,
      review_published INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
      q_order INTEGER NOT NULL,
      topic TEXT NOT NULL,
      en TEXT NOT NULL,
      hi TEXT NOT NULL,
      options_en TEXT NOT NULL,
      options_hi TEXT NOT NULL,
      ans INTEGER NOT NULL,
      explanation_en TEXT NOT NULL,
      explanation_hi TEXT NOT NULL,
      concept_hash TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL,
      submitted_at TEXT,
      status TEXT NOT NULL,
      question_order TEXT NOT NULL,
      answers TEXT NOT NULL DEFAULT '{}',
      palette_meta TEXT NOT NULL DEFAULT '{}',
      ai_analysis_json TEXT NOT NULL DEFAULT '',
      warnings_count INTEGER NOT NULL DEFAULT 0,
      score REAL NOT NULL DEFAULT 0,
      correct_count INTEGER NOT NULL DEFAULT 0,
      wrong_count INTEGER NOT NULL DEFAULT 0,
      unattempted_count INTEGER NOT NULL DEFAULT 0,
      accuracy REAL NOT NULL DEFAULT 0,
      rank INTEGER,
      result_emailed_at TEXT,
      UNIQUE(test_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER,
      channel TEXT NOT NULL,
      recipient TEXT NOT NULL,
      event_type TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL,
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id INTEGER,
      test_id INTEGER,
      event TEXT NOT NULL,
      status TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(student_id, question_id)
    );

    CREATE INDEX IF NOT EXISTS idx_tests_class_status ON tests(class_id, status);
    CREATE INDEX IF NOT EXISTS idx_questions_test ON questions(test_id);
    CREATE INDEX IF NOT EXISTS idx_attempts_student ON attempts(student_id);
    CREATE INDEX IF NOT EXISTS idx_attempts_test ON attempts(test_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_student ON notifications(student_id);
    CREATE INDEX IF NOT EXISTS idx_bookmarks_student ON bookmarks(student_id);
  `);

  // Safe migrations for existing databases
  ensureColumn('schedules', 'topics_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('schedules', 'topics_per_test', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('schedules', 'current_topic_index', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('schedules', 'interval_mins', 'INTEGER NOT NULL DEFAULT 120');
  ensureColumn('schedules', 'custom_times_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('schedules', 'repeat_every_days', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('schedules', 'board', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('schedules', 'timezone', "TEXT NOT NULL DEFAULT 'Asia/Kolkata'");
  ensureColumn('tests', 'board', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('tests', 'covered_topics', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('tests', 'next_topic_info', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('tests', 'never_expire', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('attempts', 'palette_meta', "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn('attempts', 'ai_analysis_json', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('students', 'google_uid', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('students', 'active_session_id', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('students', 'active_device_id', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('students', 'photo_data', "TEXT NOT NULL DEFAULT ''");

  // Ensure existing tests remain open (never expire automatically)
  db.exec("UPDATE tests SET status = 'live', never_expire = 1, review_published = 1 WHERE status = 'expired'");

  // Backfill topics_json for any existing schedules that only had raw syllabus
  const unparsedSchedules = db.prepare("SELECT id, syllabus, topics_json FROM schedules").all() as Array<{
    id: number;
    syllabus: string;
    topics_json: string;
  }>;
  for (const sc of unparsedSchedules) {
    let parsed: string[] = [];
    try {
      parsed = JSON.parse(sc.topics_json || '[]') as string[];
    } catch {
      parsed = [];
    }
    if (parsed.length === 0 && sc.syllabus) {
      const topics = parseSyllabusTopics(sc.syllabus);
      db.prepare('UPDATE schedules SET topics_json = ? WHERE id = ?').run(JSON.stringify(topics), sc.id);
    }
  }

  const now = new Date().toISOString();
  const insertSetting = db.prepare('INSERT OR IGNORE INTO admin_settings (key, value) VALUES (?, ?)');
  insertSetting.run('branding', 'AWESOME PRACTICE');
  insertSetting.run('automation_paused', '0');
  insertSetting.run('apps_script_webhook_url', (process.env.APPS_SCRIPT_WEBHOOK_URL || '').trim());
  if (process.env.APPS_SCRIPT_WEBHOOK_URL?.trim()) {
    db.prepare("UPDATE admin_settings SET value = ? WHERE key = 'apps_script_webhook_url' AND TRIM(value) = ''").run(
      process.env.APPS_SCRIPT_WEBHOOK_URL.trim()
    );
  }
  db.prepare("UPDATE admin_settings SET value = 'AWESOME PRACTICE' WHERE key = 'branding' AND value = 'ACADEMIC EXCELLENCE OLYMPIAD'").run();

  const defaultClasses = [
    { name: 'Class 7', code: 'CLS-7', description: 'Foundation Olympiad Track for Class 7', sort_order: 1 },
    { name: 'Class 8', code: 'CLS-8', description: 'Foundation Olympiad Track for Class 8', sort_order: 2 },
    { name: 'Class 9', code: 'CLS-9', description: 'Secondary Olympiad Track for Class 9', sort_order: 3 },
    { name: 'Class 10', code: 'CLS-10', description: 'Board & NTSE Olympiad Track for Class 10', sort_order: 4 },
    { name: 'Class 11', code: 'CLS-11', description: 'Senior Secondary Science & Math Track', sort_order: 5 },
    { name: 'Class 12', code: 'CLS-12', description: 'Senior Secondary Board & Olympiad Track', sort_order: 6 },
    { name: 'Graduate', code: 'GRAD', description: 'Undergraduate & Graduate Level Competitive Track', sort_order: 7 },
    { name: 'Post Graduate', code: 'PG', description: 'Post Graduate & Masters Level Exam Track', sort_order: 8 },
    { name: 'IIT-JEE', code: 'JEE', description: 'Engineering Entrance Mains & Advanced Practice', sort_order: 9 },
    { name: 'NEET', code: 'NEET', description: 'Medical Entrance NCERT & PYQ Practice', sort_order: 10 },
    { name: 'TGT', code: 'TGT', description: 'Trained Graduate Teacher Competitive Exam Track', sort_order: 11 },
    { name: 'UPSC', code: 'UPSC', description: 'UPSC Civil Services & IAS Prelims/GS Track', sort_order: 12 },
    { name: 'JPSC', code: 'JPSC', description: 'Jharkhand Public Service Commission Exam Track', sort_order: 13 },
    { name: 'State PSC', code: 'STATE-PSC', description: 'State Public Service Commission Exam Track', sort_order: 14 },
    { name: 'SSC', code: 'SSC', description: 'SSC CGL, CHSL, MTS & CPO Exam Track', sort_order: 15 },
    { name: 'JSSC', code: 'JSSC', description: 'Jharkhand Staff Selection Commission Exam Track', sort_order: 16 },
    { name: 'Bank', code: 'BANK', description: 'IBPS PO, Clerk, SBI & RBI Banking Exam Track', sort_order: 17 },
    { name: 'Railway', code: 'RAILWAY', description: 'RRB NTPC, Group D, ALP & Technical Exam Track', sort_order: 18 },
  ];

  // Rename or merge legacy 'TGT Jharkhand Physics' into 'TGT' cleanly
  const existingTgt = db.prepare("SELECT id FROM classes WHERE LOWER(name) = 'tgt'").get() as { id: number } | undefined;
  const legacyTgt = db
    .prepare("SELECT id FROM classes WHERE code = 'TGT-JH-PHY' OR LOWER(name) = 'tgt jharkhand physics'")
    .get() as { id: number } | undefined;
  if (legacyTgt) {
    if (!existingTgt) {
      db.prepare(
        "UPDATE classes SET name = 'TGT', code = 'TGT', description = 'Trained Graduate Teacher Competitive Exam Track' WHERE id = ?"
      ).run(legacyTgt.id);
    } else if (legacyTgt.id !== existingTgt.id) {
      db.prepare('UPDATE students SET class_id = ? WHERE class_id = ?').run(existingTgt.id, legacyTgt.id);
      db.prepare('UPDATE schedules SET class_id = ? WHERE class_id = ?').run(existingTgt.id, legacyTgt.id);
      db.prepare('UPDATE tests SET class_id = ? WHERE class_id = ?').run(existingTgt.id, legacyTgt.id);
      db.prepare('DELETE FROM classes WHERE id = ?').run(legacyTgt.id);
    }
  }
  const hasGraduate = db.prepare("SELECT id FROM classes WHERE LOWER(name) = 'graduate'").get();
  if (!hasGraduate) {
    db.prepare(
      "UPDATE classes SET name = 'Graduate', description = 'Undergraduate & Graduate Level Competitive Track' WHERE code = 'GRAD' AND LOWER(name) = 'graduation'"
    ).run();
  }

  const insertMissingClass = db.prepare(
    'INSERT INTO classes (name, code, description, is_active, sort_order, created_at) VALUES (?, ?, ?, 1, ?, ?)'
  );
  const findExistingClass = db.prepare('SELECT id FROM classes WHERE LOWER(name) = LOWER(?) OR UPPER(code) = UPPER(?)');
  for (const c of defaultClasses) {
    const exists = findExistingClass.get(c.name, c.code);
    if (!exists) {
      insertMissingClass.run(c.name, c.code, c.description, c.sort_order, now);
    }
  }

  const testCount = db.prepare('SELECT COUNT(*) as cnt FROM tests').get() as { cnt: number };
  if (testCount.cnt === 0) {
    const tgtClass = db.prepare("SELECT id FROM classes WHERE code = 'TGT' OR LOWER(name) = 'tgt'").get() as { id: number } | undefined;
    const cls10 = db.prepare("SELECT id FROM classes WHERE code = 'CLS-10'").get() as { id: number } | undefined;

    if (tgtClass) {
      const starterTopics = [
        'Dimensional Analysis & Units',
        'Kinematics & Laws of Motion',
        'Work, Energy & Rotational Dynamics',
        'Gravitation & Orbital Mechanics',
        'Electrostatics & Gauss Law',
        'Current Electricity & Kirchhoff Circuits',
        'Magnetic Effects & Electromagnetic Induction',
        'Ray & Wave Optics',
        'Modern Physics & Photoelectric Effect',
        'Semiconductors & Digital Electronics',
      ];
      const nextRun = new Date(Date.now() + 3600 * 1000).toISOString();
      db.prepare(`
        INSERT INTO schedules (
          title, class_id, subject, syllabus, topics_json, topics_per_test, current_topic_index,
          pyq_reference, difficulty, question_count, marks_per_q, neg_marks, duration_mins,
          start_time, expire_time, frequency_per_day, interval_mins, timezone, is_active, next_run_at, created_at
        ) VALUES (?, ?, ?, ?, ?, 1, 1, ?, 'PYQ', 10, 4, 1, 20, '09:00', '00:00', 8, 120, 'Asia/Kolkata', 1, ?, ?)
      `).run(
        'TGT Daily Practice Series',
        tgtClass.id,
        'Physics',
        starterTopics.map((t, i) => `${i + 1}. ${t}`).join('\n'),
        JSON.stringify(starterTopics),
        'Match TGT Physics PYQ rigor: conceptual clarity, dimensional analysis, numerical problem solving, and NCERT/Grad-level assertions.',
        nextRun,
        now
      );

      const neverExpireDate = '2099-12-31T23:59:59.000Z';
      const testRes = db.prepare(`
        INSERT INTO tests (
          schedule_id, class_id, subject, title, difficulty, covered_topics, next_topic_info, never_expire,
          total_q, marks_per_q, neg_marks, duration_mins, starts_at, expires_at,
          status, review_published, source, created_at
        ) VALUES (1, ?, 'Physics', 'TGT Physics Orientation Mock #1', 'PYQ', ?, ?, 1, 3, 4, 1, 15, ?, ?, 'live', 1, 'starter_seed', ?)
      `).run(
        tgtClass.id,
        '1. Dimensional Analysis & Units',
        '2. Kinematics & Laws of Motion',
        now,
        neverExpireDate,
        now
      );

      const sampleQs = [
        {
          topic: 'Dimensional Analysis & Units',
          en: 'Which physical quantity has the dimensional formula $[\\mathrm{M}\\,\\mathrm{L}^2\\,\\mathrm{T}^{-3}\\,\\mathrm{A}^{-1}]$?',
          hi: 'किस भौतिक राशि का विमीय सूत्र $[\\mathrm{M}\\,\\mathrm{L}^2\\,\\mathrm{T}^{-3}\\,\\mathrm{A}^{-1}]$ है?',
          options_en: ['Electric Potential', 'Electric Resistance', 'Magnetic Flux', 'Capacitance'],
          options_hi: ['विद्युत विभव', 'विद्युत प्रतिरोध', 'चुंबकीय फ्लक्स', 'धारिता'],
          ans: 0,
          explanation_en: 'Electric potential $V = \\frac{W}{q} = \\frac{[\\mathrm{M}\\,\\mathrm{L}^2\\,\\mathrm{T}^{-2}]}{[\\mathrm{A}\\,\\mathrm{T}]} = [\\mathrm{M}\\,\\mathrm{L}^2\\,\\mathrm{T}^{-3}\\,\\mathrm{A}^{-1}]$.',
          explanation_hi: 'विद्युत विभव $V = \\frac{W}{q} = \\frac{[\\mathrm{M}\\,\\mathrm{L}^2\\,\\mathrm{T}^{-2}]}{[\\mathrm{A}\\,\\mathrm{T}]} = [\\mathrm{M}\\,\\mathrm{L}^2\\,\\mathrm{T}^{-3}\\,\\mathrm{A}^{-1}]$ होता है।',
        },
        {
          topic: 'Ray & Wave Optics',
          en: 'A convex lens of focal length $20\\text{ cm}$ is placed in contact with a concave lens of focal length $40\\text{ cm}$. What is the net power of the combination?',
          hi: '$20\\text{ cm}$ फोकस दूरी के एक उत्तल लेंस को $40\\text{ cm}$ फोकस दूरी के एक अवतल लेंस के संपर्क में रखा गया है। इस संयोजन की कुल क्षमता क्या होगी?',
          options_en: ['$+2.5\\text{ D}$', '$-2.5\\text{ D}$', '$+5.0\\text{ D}$', '$+1.5\\text{ D}$'],
          options_hi: ['$+2.5\\text{ D}$', '$-2.5\\text{ D}$', '$+5.0\\text{ D}$', '$+1.5\\text{ D}$'],
          ans: 0,
          explanation_en: '$P_1 = \\frac{100}{20} = +5\\text{ D}$ and $P_2 = -\\frac{100}{40} = -2.5\\text{ D}$. Net Power $P = P_1 + P_2 = +2.5\\text{ D}$.',
          explanation_hi: '$P_1 = \\frac{100}{20} = +5\\text{ D}$ तथा $P_2 = -\\frac{100}{40} = -2.5\\text{ D}$। अतः कुल क्षमता $P = P_1 + P_2 = +2.5\\text{ D}$ होगी।',
        },
        {
          topic: 'Modern Physics & Photoelectric Effect',
          en: 'According to Einstein’s photoelectric equation, the maximum kinetic energy $K_{\\max}$ of emitted photoelectrons depends linearly on:',
          hi: 'आइंस्टीन के प्रकाश-विद्युत समीकरण के अनुसार, उत्सर्जित प्रकाश-इलेक्ट्रॉनों की अधिकतम गतिज ऊर्जा $K_{\\max}$ रैखिक रूप से निर्भर करती है:',
          options_en: ['Intensity of incident light', 'Frequency $\\nu$ of incident light', 'Square of wavelength ($\\lambda^2$)', 'Area of emitter plate'],
          options_hi: ['आपतित प्रकाश की तीव्रता पर', 'आपतित प्रकाश की आवृत्ति $\\nu$ पर', 'तरंगदैर्घ्य के वर्ग ($\\lambda^2$) पर', 'उत्सर्जक प्लेट के क्षेत्रफल पर'],
          ans: 1,
          explanation_en: '$K_{\\max} = h\\nu - \\phi_0$, so maximum kinetic energy increases linearly with frequency $\\nu$ above threshold frequency $\\nu_0$.',
          explanation_hi: '$K_{\\max} = h\\nu - \\phi_0$ के अनुसार अधिकतम गतिज ऊर्जा देहली आवृत्ति $\\nu_0$ से ऊपर आपतित प्रकाश की आवृत्ति $\\nu$ पर रैखिक रूप से निर्भर करती है।',
        },
      ];

      const insertQ = db.prepare(`
        INSERT INTO questions (test_id, q_order, topic, en, hi, options_en, options_hi, ans, explanation_en, explanation_hi, concept_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      sampleQs.forEach((q, idx) => {
        const hash = crypto.createHash('sha256').update(q.en.toLowerCase()).digest('hex').slice(0, 16);
        insertQ.run(
          testRes.lastInsertRowid,
          idx + 1,
          q.topic,
          q.en,
          q.hi,
          JSON.stringify(q.options_en),
          JSON.stringify(q.options_hi),
          q.ans,
          q.explanation_en,
          q.explanation_hi,
          hash
        );
      });
    }

    if (cls10) {
      const neverExpireDate = '2099-12-31T23:59:59.000Z';
      const testRes = db.prepare(`
        INSERT INTO tests (
          schedule_id, class_id, subject, title, difficulty, covered_topics, next_topic_info, never_expire,
          total_q, marks_per_q, neg_marks, duration_mins, starts_at, expires_at,
          status, review_published, source, created_at
        ) VALUES (NULL, ?, 'Mathematics', 'Class 10 Olympiad Readiness #1', 'MEDIUM', 'Quadratic Equations & Trigonometry', 'Coordinate Geometry', 1, 2, 4, 1, 15, ?, ?, 'live', 1, 'starter_seed', ?)
      `).run(cls10.id, now, neverExpireDate, now);

      const sample10 = [
        {
          topic: 'Quadratic Equations',
          en: 'If the roots of $ax^2 + bx + c = 0$ ($a \\neq 0$) are equal in magnitude and opposite in sign, then:',
          hi: 'यदि समीकरण $ax^2 + bx + c = 0$ ($a \\neq 0$) के मूल परिमाण में बराबर और चिह्न में विपरीत हों, तो:',
          options_en: ['$a = 0$', '$b = 0$', '$c = 0$', '$b^2 = 4ac$'],
          options_hi: ['$a = 0$', '$b = 0$', '$c = 0$', '$b^2 = 4ac$'],
          ans: 1,
          explanation_en: 'Sum of roots $= -\\frac{b}{a} = 0$, which implies $b = 0$ (since $a \\neq 0$).',
          explanation_hi: 'मूलों का योग $= -\\frac{b}{a} = 0$, जिससे $b = 0$ प्राप्त होता है (क्योंकि $a \\neq 0$)।',
        },
        {
          topic: 'Trigonometry',
          en: 'What is the value of $(\\sin^2 30^\\circ + \\cos^2 30^\\circ) \\times \\tan 45^\\circ$?',
          hi: '$(\\sin^2 30^\\circ + \\cos^2 30^\\circ) \\times \\tan 45^\\circ$ का मान क्या है?',
          options_en: ['$0$', '$\\frac{1}{2}$', '$1$', '$2$'],
          options_hi: ['$0$', '$\\frac{1}{2}$', '$1$', '$2$'],
          ans: 2,
          explanation_en: 'Using $\\sin^2\\theta + \\cos^2\\theta = 1$ and $\\tan 45^\\circ = 1$, the value is $1 \\times 1 = 1$.',
          explanation_hi: '$\\sin^2\\theta + \\cos^2\\theta = 1$ तथा $\\tan 45^\\circ = 1$ से, मान $1 \\times 1 = 1$ होगा।',
        },
      ];

      const insertQ = db.prepare(`
        INSERT INTO questions (test_id, q_order, topic, en, hi, options_en, options_hi, ans, explanation_en, explanation_hi, concept_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      sample10.forEach((q, idx) => {
        const hash = crypto.createHash('sha256').update(q.en.toLowerCase()).digest('hex').slice(0, 16);
        insertQ.run(
          testRes.lastInsertRowid,
          idx + 1,
          q.topic,
          q.en,
          q.hi,
          JSON.stringify(q.options_en),
          JSON.stringify(q.options_hi),
          q.ans,
          q.explanation_en,
          q.explanation_hi,
          hash
        );
      });
    }
  }
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM admin_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

export function logAutomation(
  event: string,
  status: 'info' | 'success' | 'error',
  details: string,
  scheduleId: number | null = null,
  testId: number | null = null
): void {
  db.prepare(`
    INSERT INTO automation_logs (schedule_id, test_id, event, status, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(scheduleId, testId, event, status, details, new Date().toISOString());
}
