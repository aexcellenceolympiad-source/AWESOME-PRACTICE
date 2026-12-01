import { db, getSetting, logAutomation } from './db.ts';

export interface PortalBackupSnapshot {
  version: number;
  exportedAt: string;
  admin_settings: Array<{ key: string; value: string }>;
  classes: Array<Record<string, unknown>>;
  students: Array<Record<string, unknown>>;
  schedules: Array<Record<string, unknown>>;
  tests: Array<Record<string, unknown>>;
  questions: Array<Record<string, unknown>>;
  attempts: Array<Record<string, unknown>>;
  bookmarks?: Array<Record<string, unknown>>;
  notifications: Array<Record<string, unknown>>;
  automation_logs: Array<Record<string, unknown>>;
}

let pendingSyncTimer: ReturnType<typeof setTimeout> | null = null;
let cloudSyncState: {
  lastSyncAt: string | null;
  lastError: string;
  lastRestoreAt: string | null;
} = {
  lastSyncAt: null,
  lastError: '',
  lastRestoreAt: null,
};

export function getCloudBackupStatus() {
  return { ...cloudSyncState };
}

function getAppsScriptBackupUrl(): string {
  return (getSetting('apps_script_webhook_url', '') || process.env.APPS_SCRIPT_WEBHOOK_URL || '').trim();
}

export function exportPortalSnapshot(): PortalBackupSnapshot {
  const admin_settings = db
    .prepare('SELECT key, value FROM admin_settings')
    .all() as Array<{ key: string; value: string }>;
  const classes = db.prepare('SELECT * FROM classes ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  const students = db.prepare('SELECT * FROM students ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  const schedules = db.prepare('SELECT * FROM schedules ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  const tests = db.prepare('SELECT * FROM tests ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  const questions = db.prepare('SELECT * FROM questions ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  const attempts = db.prepare('SELECT * FROM attempts ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  const bookmarks = db.prepare('SELECT * FROM bookmarks ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  const notifications = db
    .prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT 500')
    .all()
    .reverse() as Array<Record<string, unknown>>;
  const automation_logs = db
    .prepare('SELECT * FROM automation_logs ORDER BY id DESC LIMIT 300')
    .all()
    .reverse() as Array<Record<string, unknown>>;

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    admin_settings,
    classes,
    students,
    schedules,
    tests,
    questions,
    attempts,
    bookmarks,
    notifications,
    automation_logs,
  };
}

function upsertRowsByColumns(tableName: string, columns: string[], rows: Array<Record<string, unknown>>): void {
  if (!Array.isArray(rows) || rows.length === 0) return;
  const placeholders = columns.map(() => '?').join(', ');
  const stmt = db.prepare(`INSERT OR REPLACE INTO ${tableName} (${columns.join(', ')}) VALUES (${placeholders})`);
  for (const row of rows) {
    const values = columns.map((col) => {
      const val = row[col];
      return val === undefined ? null : val;
    });
    stmt.run(...values);
  }
}

export function restorePortalSnapshot(raw: unknown): {
  classes: number;
  students: number;
  schedules: number;
  tests: number;
  questions: number;
  attempts: number;
} {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid backup payload.');
  }
  const snap = raw as Partial<PortalBackupSnapshot>;
  if (!Array.isArray(snap.classes) || !Array.isArray(snap.tests) || !Array.isArray(snap.schedules)) {
    throw new Error('Backup JSON must include classes, schedules, and tests arrays.');
  }

  const currentPassHash = getSetting('admin_pass_hash', '');
  const currentAppsScriptEnv = (process.env.APPS_SCRIPT_WEBHOOK_URL || '').trim();

  db.pragma('foreign_keys = OFF');
  try {
    const tx = db.transaction(() => {
      db.exec(`
        DELETE FROM bookmarks;
        DELETE FROM attempts;
        DELETE FROM questions;
        DELETE FROM tests;
        DELETE FROM schedules;
        DELETE FROM students;
        DELETE FROM classes;
        DELETE FROM notifications;
        DELETE FROM automation_logs;
      `);

      upsertRowsByColumns(
        'classes',
        ['id', 'name', 'code', 'description', 'is_active', 'sort_order', 'created_at'],
        snap.classes || []
      );

      upsertRowsByColumns(
        'students',
        [
          'id',
          'name',
          'school',
          'class_id',
          'email',
          'whatsapp',
          'guardian_phone',
          'email_verified',
          'whatsapp_verified',
          'email_alerts',
          'google_uid',
          'active_session_id',
          'active_device_id',
          'photo_data',
          'created_at',
          'last_login_at',
        ],
        (snap.students || []).map((st) => ({
          photo_data: '',
          ...st,
        }))
      );

      upsertRowsByColumns(
        'schedules',
        [
          'id',
          'title',
          'class_id',
          'board',
          'subject',
          'syllabus',
          'topics_json',
          'topics_per_test',
          'current_topic_index',
          'pyq_reference',
          'difficulty',
          'question_count',
          'marks_per_q',
          'neg_marks',
          'duration_mins',
          'start_time',
          'expire_time',
          'frequency_per_day',
          'interval_mins',
          'custom_times_json',
          'repeat_every_days',
          'timezone',
          'is_active',
          'last_generated_at',
          'next_run_at',
          'last_error',
          'created_at',
        ],
        (snap.schedules || []).map((sc) => ({
          board: '',
          topics_json: '[]',
          topics_per_test: 1,
          current_topic_index: 0,
          pyq_reference: '',
          interval_mins: 120,
          custom_times_json: '[]',
          repeat_every_days: 1,
          timezone: 'Asia/Kolkata',
          is_active: 1,
          last_error: '',
          ...sc,
        }))
      );

      upsertRowsByColumns(
        'tests',
        [
          'id',
          'schedule_id',
          'class_id',
          'board',
          'subject',
          'title',
          'difficulty',
          'covered_topics',
          'next_topic_info',
          'never_expire',
          'total_q',
          'marks_per_q',
          'neg_marks',
          'duration_mins',
          'starts_at',
          'expires_at',
          'status',
          'review_published',
          'source',
          'created_at',
        ],
        (snap.tests || []).map((t) => ({
          board: '',
          covered_topics: '',
          next_topic_info: '',
          never_expire: 1,
          review_published: 1,
          ...t,
        }))
      );

      upsertRowsByColumns(
        'questions',
        [
          'id',
          'test_id',
          'q_order',
          'topic',
          'en',
          'hi',
          'options_en',
          'options_hi',
          'ans',
          'explanation_en',
          'explanation_hi',
          'concept_hash',
        ],
        snap.questions || []
      );

      upsertRowsByColumns(
        'attempts',
        [
          'id',
          'test_id',
          'student_id',
          'started_at',
          'submitted_at',
          'status',
          'question_order',
          'answers',
          'palette_meta',
          'ai_analysis_json',
          'warnings_count',
          'score',
          'correct_count',
          'wrong_count',
          'unattempted_count',
          'accuracy',
          'rank',
          'result_emailed_at',
        ],
        (snap.attempts || []).map((a) => ({
          answers: '{}',
          palette_meta: '{}',
          ai_analysis_json: '',
          warnings_count: 0,
          score: 0,
          correct_count: 0,
          wrong_count: 0,
          unattempted_count: 0,
          accuracy: 0,
          ...a,
        }))
      );

      upsertRowsByColumns(
        'bookmarks',
        ['id', 'student_id', 'question_id', 'test_id', 'note', 'created_at'],
        (snap.bookmarks || []).map((b) => ({
          note: '',
          ...b,
        }))
      );

      upsertRowsByColumns(
        'notifications',
        ['id', 'student_id', 'channel', 'recipient', 'event_type', 'subject', 'body', 'status', 'error_message', 'created_at'],
        (snap.notifications || []).map((n) => ({
          error_message: '',
          ...n,
        }))
      );

      upsertRowsByColumns(
        'automation_logs',
        ['id', 'schedule_id', 'test_id', 'event', 'status', 'details', 'created_at'],
        snap.automation_logs || []
      );

      if (Array.isArray(snap.admin_settings)) {
        const upsertSetting = db.prepare(
          'INSERT INTO admin_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
        );
        for (const row of snap.admin_settings) {
          if (!row?.key) continue;
          if (row.key === 'admin_pass_hash' && !String(row.value || '').trim() && currentPassHash) continue;
          upsertSetting.run(String(row.key), String(row.value ?? ''));
        }
      }

      if (currentPassHash && !getSetting('admin_pass_hash', '')) {
        db.prepare('INSERT OR REPLACE INTO admin_settings (key, value) VALUES (?, ?)').run('admin_pass_hash', currentPassHash);
      }
      if (currentAppsScriptEnv && !getSetting('apps_script_webhook_url', '')) {
        db.prepare('INSERT OR REPLACE INTO admin_settings (key, value) VALUES (?, ?)').run(
          'apps_script_webhook_url',
          currentAppsScriptEnv
        );
      }
    });

    tx();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  cloudSyncState.lastRestoreAt = new Date().toISOString();

  return {
    classes: snap.classes?.length ?? 0,
    students: snap.students?.length ?? 0,
    schedules: snap.schedules?.length ?? 0,
    tests: snap.tests?.length ?? 0,
    questions: snap.questions?.length ?? 0,
    attempts: snap.attempts?.length ?? 0,
  };
}

export async function syncBackupToAppsScript(reason = 'manual'): Promise<{ ok: boolean; error?: string }> {
  const url = getAppsScriptBackupUrl();
  if (!url) {
    return { ok: false, error: 'Google Apps Script URL is not configured.' };
  }

  try {
    const snapshot = exportPortalSnapshot();
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        type: 'backup_save',
        reason,
        snapshot,
      }),
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Apps Script HTTP ${res.status}`);
    }

    let parsed: { ok?: boolean; error?: string; unsupported?: boolean } | null = null;
    try {
      parsed = JSON.parse(text) as { ok?: boolean; error?: string; unsupported?: boolean };
    } catch {
      throw new Error('Apps Script did not return valid JSON. Redeploy latest Code.gs script.');
    }

    if (!parsed?.ok) {
      throw new Error(parsed?.error || 'Apps Script backup_save returned ok: false');
    }

    cloudSyncState.lastSyncAt = new Date().toISOString();
    cloudSyncState.lastError = '';
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Cloud backup sync failed.';
    cloudSyncState.lastError = msg;
    return { ok: false, error: msg };
  }
}

export async function restoreBackupFromAppsScript(): Promise<{
  ok: boolean;
  restored?: ReturnType<typeof restorePortalSnapshot>;
  exportedAt?: string;
  error?: string;
}> {
  const url = getAppsScriptBackupUrl();
  if (!url) {
    return { ok: false, error: 'Google Apps Script URL is not configured.' };
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ type: 'backup_load' }),
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Apps Script HTTP ${res.status}`);
    }

    const parsed = JSON.parse(text) as { ok?: boolean; snapshot?: PortalBackupSnapshot; error?: string };
    if (!parsed?.ok || !parsed.snapshot) {
      throw new Error(parsed?.error || 'No Drive backup snapshot found yet. Update Code.gs and click Sync Backup first.');
    }

    const restored = restorePortalSnapshot(parsed.snapshot);
    logAutomation(
      'Cloud Backup Restored',
      'success',
      `Restored ${restored.tests} test(s), ${restored.schedules} schedule(s), ${restored.students} student(s) from Google Drive.`
    );
    return { ok: true, restored, exportedAt: parsed.snapshot.exportedAt };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to restore from Google Drive.' };
  }
}

export function scheduleAutoCloudBackup(reason: string): void {
  if (!getAppsScriptBackupUrl()) return;
  if (pendingSyncTimer) {
    clearTimeout(pendingSyncTimer);
  }
  pendingSyncTimer = setTimeout(() => {
    pendingSyncTimer = null;
    void syncBackupToAppsScript(reason);
  }, 4000);
}

export async function tryAutoRestoreFromAppsScriptOnBoot(): Promise<void> {
  const url = getAppsScriptBackupUrl();
  if (!url) return;

  const customTests = (
    db.prepare("SELECT COUNT(*) as cnt FROM tests WHERE source != 'starter_seed'").get() as { cnt: number }
  ).cnt;
  const studentCount = (db.prepare('SELECT COUNT(*) as cnt FROM students').get() as { cnt: number }).cnt;
  const scheduleCount = (db.prepare('SELECT COUNT(*) as cnt FROM schedules').get() as { cnt: number }).cnt;

  // Only auto-restore on fresh starter DB (e.g. after ephemeral container restart)
  if (customTests > 0 || studentCount > 0 || scheduleCount > 1) {
    return;
  }

  const result = await restoreBackupFromAppsScript();
  if (result.ok && result.restored) {
    console.log(
      `[Backup] Auto-restored ${result.restored.tests} tests, ${result.restored.schedules} schedules, ${result.restored.students} students from Google Drive.`
    );
  }
}
