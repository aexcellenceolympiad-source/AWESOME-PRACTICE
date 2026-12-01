import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Cloud,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  HardDrive,
  Layers,
  PauseCircle,
  Pencil,
  Play,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import {
  exportStudentsToExcel,
  exportTestResultsToExcel,
  exportTestResultsToPdf,
} from '../utils/exports';
import type {
  AdminStudentRecord,
  AdminTestRecord,
  AutomationLog,
  ExamClass,
  GatewayStatus,
  NotificationItem,
  ScheduleRecord,
} from '../types';

interface AdminMissionControlProps {
  token: string;
  onRefreshPublicConfig: () => void;
}

type AdminTab = 'overview' | 'schedules' | 'tests' | 'classes' | 'students' | 'integrations';

const TOPIC_COUNT_OPTIONS = [1, 2, 3, 5, 10, 25, 50, 100];
const DIFFICULTY_OPTIONS = ['LOW', 'MEDIUM', 'HIGH', 'PYQ'] as const;
const BOARD_OPTIONS = ['CBSE', 'ICSE', 'JAC'] as const;
const INTERVAL_PRESETS = [15, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720];
const DEFAULT_TIME_SUGGESTIONS = ['17:00', '10:00', '20:00', '08:00', '13:00', '15:00', '19:00', '21:00', '07:00', '22:00'];

function isSchoolClass7To12Selected(classes: ExamClass[], classId: string, customClassName: string): boolean {
  const custom = customClassName.trim();
  const matched = custom ? null : classes.find((c) => String(c.id) === String(classId));
  const targetName = custom || matched?.name || '';
  const targetCode = matched?.code || '';
  return (
    /^CLS-(7|8|9|10|11|12)$/i.test(targetCode) ||
    /\bclass\s*(?:7|8|9|10|11|12)\b/i.test(targetName) ||
    /\b(?:7th|8th|9th|10th|11th|12th)\b/i.test(targetName)
  );
}

function formatHHMM12(hhmm: string): string {
  const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return hhmm;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min)) return hhmm;
  return formatClock12(h * 60 + min);
}

function parseCustomTimesJson(raw?: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((t) => String(t).trim()).filter((t) => /^\d{1,2}:\d{2}$/.test(t));
  } catch {
    return [];
  }
}

function adjustTimeSlotsCount(currentTimes: string[], targetCountRaw: number): string[] {
  const targetCount = Math.max(1, Math.min(48, Math.round(targetCountRaw || 1)));
  const next = currentTimes.length > 0 ? [...currentTimes] : ['17:00'];
  if (next.length > targetCount) {
    return next.slice(0, targetCount);
  }
  while (next.length < targetCount) {
    const unusedPreset = DEFAULT_TIME_SUGGESTIONS.find((t) => !next.includes(t));
    if (unusedPreset) {
      next.push(unusedPreset);
    } else {
      const last = next[next.length - 1] || '09:00';
      const [lh, lm] = last.split(':').map(Number);
      const mins = ((Number.isFinite(lh) ? lh : 9) * 60 + (Number.isFinite(lm) ? lm : 0) + 60) % 1440;
      next.push(`${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`);
    }
  }
  return next;
}

const REPEAT_DAY_PRESETS = [1, 2, 3, 4, 5, 7, 14];

function formatRepeatDaysLabel(daysRaw?: number): string {
  const days = Math.max(1, Math.round(Number(daysRaw) || 1));
  if (days === 1) return 'Every Day (Daily · 0 Gap)';
  if (days === 2) return '1-1 Din Chhod Ke (Every 2 Days)';
  if (days === 3) return '2-2 Din Chhod Ke (Every 3 Days)';
  if (days === 7) return 'Weekly (6 Din Chhod Ke / Every 7 Days)';
  if (days === 14) return 'Every 2 Weeks (13 Din Chhod Ke)';
  return `${days - 1} Din Chhod Ke (Every ${days} Days)`;
}

function formatRepeatDaysShort(daysRaw?: number): string {
  const days = Math.max(1, Math.round(Number(daysRaw) || 1));
  if (days === 1) return 'Daily';
  if (days === 2) return 'Alternate Day (Every 2 Days)';
  if (days === 7) return 'Weekly (Every 7 Days)';
  return `${days - 1} Day Gap (Every ${days} Days)`;
}

function formatIntervalLabel(mins: number): string {
  const safe = Math.max(15, Math.round(Number(mins) || 120));
  if (safe % 60 === 0) {
    const hrs = safe / 60;
    return `Every ${hrs} hr${hrs > 1 ? 's' : ''}`;
  }
  if (safe === 90) return 'Every 1.5 hrs';
  return `Every ${safe} mins`;
}

function formatClock12(totalMins: number): string {
  const minsInDay = ((totalMins % 1440) + 1440) % 1440;
  const h24 = Math.floor(minsInDay / 60);
  const m = minsInDay % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
}

function computePreviewSlots(startTime: string, cutoffTime: string, intervalMinsRaw: number): string[] {
  const [sh, sm] = String(startTime || '09:00').split(':').map(Number);
  const [eh, em] = String(cutoffTime || '00:00').split(':').map(Number);
  const startMins = Math.max(0, Math.min(1439, (Number.isFinite(sh) ? sh : 9) * 60 + (Number.isFinite(sm) ? sm : 0)));
  const rawEnd = (Number.isFinite(eh) ? eh : 0) * 60 + (Number.isFinite(em) ? em : 0);
  const endLimitMins = rawEnd === 0 || (cutoffTime || '').trim() === '24:00' ? 1439 : rawEnd;
  const step = Math.max(15, Math.min(1440, Math.round(Number(intervalMinsRaw) || 120)));
  const slots: string[] = [];

  if (endLimitMins >= startMins) {
    for (let m = startMins; m <= endLimitMins && slots.length < 48; m += step) {
      slots.push(formatClock12(m));
    }
  } else {
    for (let m = startMins; m <= startMins + (1440 - startMins + endLimitMins) && slots.length < 48; m += step) {
      slots.push(formatClock12(m));
    }
  }
  return slots.length > 0 ? slots : [formatClock12(startMins)];
}

function countParsedTopics(raw: string): number {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/^(?:topic\s*)?\(?\d+\)?[\.\)\:\-\s]+/i, '').trim())
    .filter(Boolean);
  if (lines.length <= 1 && raw.includes(',')) {
    return raw.split(',').map((s) => s.trim()).filter(Boolean).length;
  }
  return lines.length;
}

const SUBJECT_PRESETS = [
  'Physics',
  'Chemistry',
  'Mathematics',
  'Biology',
  'General Studies (GS)',
  'History',
  'Geography',
  'Indian Polity & Constitution',
  'Economics',
  'General Science',
  'Reasoning & Mental Ability',
  'Quantitative Aptitude',
  'English Language',
  'Hindi Language',
  'Computer Knowledge',
  'Current Affairs',
  'Jharkhand GK',
  'State GK',
  'Teaching Aptitude & Pedagogy',
  'Commerce & Accountancy',
];

function SubjectSelector({
  value,
  onChange,
  className = '',
}: {
  value: string;
  onChange: (val: string) => void;
  className?: string;
}) {
  const [customMode, setCustomMode] = useState(false);
  const isPreset = SUBJECT_PRESETS.includes(value);
  const showCustomInput = customMode || (value.trim() !== '' && !isPreset);
  const selectVal = showCustomInput ? '__custom__' : value;

  return (
    <div className="space-y-1.5">
      <select
        required={!showCustomInput}
        value={selectVal}
        onChange={(e) => {
          const picked = e.target.value;
          if (picked === '__custom__') {
            setCustomMode(true);
            if (isPreset) onChange('');
          } else {
            setCustomMode(false);
            onChange(picked);
          }
        }}
        className={`w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950 ${className}`}
      >
        <option value="">Select Subject Name</option>
        {SUBJECT_PRESETS.map((sub) => (
          <option key={sub} value={sub}>
            {sub}
          </option>
        ))}
        <option value="__custom__">+ Type Custom Subject Name</option>
      </select>
      {showCustomInput && (
        <input
          type="text"
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Type custom Subject Name (e.g. Sanskrit, Statistics)"
          className="w-full rounded-lg border border-blue-400 bg-white px-3 py-2 text-base sm:text-sm dark:border-blue-700 dark:bg-slate-950"
        />
      )}
    </div>
  );
}

export default function AdminMissionControl({
  token,
  onRefreshPublicConfig,
}: AdminMissionControlProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Overview state
  const [metrics, setMetrics] = useState({
    totalStudents: 0,
    liveTests: 0,
    totalTests: 0,
    activeSchedules: 0,
    totalAttempts: 0,
  });
  const [settings, setSettings] = useState({
    branding: 'AWESOME PRACTICE',
    automationPaused: false,
    appsScriptWebhookUrl: '',
  });
  const [gateway, setGateway] = useState<GatewayStatus>({
    emailMode: 'sandbox',
    whatsappMode: 'contact_only',
    sandboxActive: true,
  });
  const [storageInfo, setStorageInfo] = useState<{
    dbPath: string;
    isPersistentDisk: boolean;
    source: string;
    appsScriptEnvConfigured: boolean;
  }>({
    dbPath: '',
    isPersistentDisk: false,
    source: 'ephemeral',
    appsScriptEnvConfigured: false,
  });
  const [cloudBackupStatus, setCloudBackupStatus] = useState<{
    lastSyncAt: string | null;
    lastError: string;
    lastRestoreAt: string | null;
  }>({
    lastSyncAt: null,
    lastError: '',
    lastRestoreAt: null,
  });
  const [backupBusy, setBackupBusy] = useState<'export' | 'restore' | 'cloud_sync' | 'cloud_restore' | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [testEmailTo, setTestEmailTo] = useState('');
  const [testingEmail, setTestingEmail] = useState(false);
  const [logs, setLogs] = useState<AutomationLog[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  // Domain datasets
  const [classes, setClasses] = useState<ExamClass[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [tests, setTests] = useState<AdminTestRecord[]>([]);
  const [students, setStudents] = useState<AdminStudentRecord[]>([]);

  // Schedule creation & editing state
  const [runningScheduleId, setRunningScheduleId] = useState<number | null>(null);
  const [editingScheduleId, setEditingScheduleId] = useState<number | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editForm, setEditForm] = useState({
    title: '',
    classId: '',
    customClassName: '',
    board: '',
    subject: '',
    syllabus: '',
    pyqReference: '',
    difficulty: 'PYQ',
    topicsPerTest: '1',
    questionCount: '25',
    marksPerQ: '4',
    negMarks: '1',
    durationMins: '45',
    scheduleMode: 'custom_times' as 'custom_times' | 'interval',
    customTimes: ['17:00'],
    startTime: '09:00',
    expireTime: '00:00',
    intervalMins: '120',
    repeatEveryDays: '1',
    customRepeatDaysMode: false,
    timezone: 'Asia/Kolkata',
  });
  const [schedForm, setSchedForm] = useState({
    title: '',
    classId: '',
    customClassName: '',
    board: '',
    subject: '',
    syllabus: '',
    pyqReference: '',
    difficulty: 'PYQ',
    topicsPerTest: '1',
    questionCount: '25',
    marksPerQ: '4',
    negMarks: '1',
    durationMins: '45',
    scheduleMode: 'custom_times' as 'custom_times' | 'interval',
    customTimes: ['17:00'],
    startTime: '09:00',
    expireTime: '00:00',
    intervalMins: '120',
    customIntervalMode: false,
    repeatEveryDays: '1',
    customRepeatDaysMode: false,
    timezone:
      typeof Intl !== 'undefined'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'
        : 'Asia/Kolkata',
  });

  // Tests sub-tabs & modals
  const [testSubTab, setTestSubTab] = useState<'list' | 'ai_once' | 'json'>('list');
  const [aiRunning, setAiRunning] = useState(false);
  const [oneOffForm, setOneOffForm] = useState({
    title: '',
    classId: '',
    customClassName: '',
    board: '',
    subject: '',
    syllabus: '',
    pyqReference: '',
    difficulty: 'PYQ',
    topicsPerTest: '1',
    questionCount: '25',
    marksPerQ: '4',
    negMarks: '1',
    durationMins: '45',
  });
  const [jsonForm, setJsonForm] = useState({
    title: '',
    classId: '',
    customClassName: '',
    board: '',
    subject: '',
    marksPerQ: '4',
    negMarks: '1',
    durationMins: '30',
    jsonText: '',
  });

  // Results modal
  const [resultsModal, setResultsModal] = useState<{
    test: AdminTestRecord;
    results: Array<{
      id: number;
      rank: number | null;
      student_name: string;
      school: string;
      email: string;
      whatsapp: string;
      score: number;
      correct_count: number;
      wrong_count: number;
      unattempted_count: number;
      accuracy: number;
      status: string;
      submitted_at: string;
    }>;
  } | null>(null);

  // Classes creation
  const [newClass, setNewClass] = useState({ name: '', code: '', description: '' });

  // Students filters
  const [studentQuery, setStudentQuery] = useState('');
  const [studentClassFilter, setStudentClassFilter] = useState('all');

  const showNotice = (type: 'success' | 'error', text: string) => {
    setBanner({ type, text });
  };

  const loadAll = async () => {
    try {
      const [ov, clsRes, scRes, tRes, stRes] = await Promise.all([
        apiRequest<{
          metrics: typeof metrics;
          settings: typeof settings;
          gateway: GatewayStatus;
          storageInfo?: typeof storageInfo;
          cloudBackupStatus?: typeof cloudBackupStatus;
          geminiConfigured: boolean;
          logs: AutomationLog[];
          notifications: NotificationItem[];
        }>('/api/admin/overview', { token }),
        apiRequest<{ classes: ExamClass[] }>('/api/admin/classes', { token }),
        apiRequest<{ schedules: ScheduleRecord[] }>('/api/admin/schedules', { token }),
        apiRequest<{ tests: AdminTestRecord[] }>('/api/admin/tests', { token }),
        apiRequest<{ students: AdminStudentRecord[] }>('/api/admin/students', { token }),
      ]);

      setMetrics(ov.metrics);
      setSettings(ov.settings);
      setGateway(ov.gateway);
      if (ov.storageInfo) setStorageInfo(ov.storageInfo);
      if (ov.cloudBackupStatus) setCloudBackupStatus(ov.cloudBackupStatus);
      setGeminiConfigured(ov.geminiConfigured);
      setLogs(ov.logs);
      setNotifications(ov.notifications);
      setClasses(clsRes.classes);
      setSchedules(scRes.schedules);
      setTests(tRes.tests);
      setStudents(stRes.students);

      if (clsRes.classes.length > 0) {
        setSchedForm((f) => (f.classId ? f : { ...f, classId: String(clsRes.classes[0].id) }));
        setOneOffForm((f) => (f.classId ? f : { ...f, classId: String(clsRes.classes[0].id) }));
        setJsonForm((f) => (f.classId ? f : { ...f, classId: String(clsRes.classes[0].id) }));
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to load admin console.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [token]);

  const handleToggleAutomationPause = async () => {
    const nextPaused = !settings.automationPaused;
    try {
      await apiRequest('/api/admin/settings', {
        method: 'POST',
        token,
        body: { automationPaused: nextPaused },
      });
      setSettings((s) => ({ ...s, automationPaused: nextPaused }));
      showNotice('success', `Autonomous scheduler ${nextPaused ? 'paused' : 'resumed'}.`);
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to update automation switch.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/settings', {
        method: 'POST',
        token,
        body: {
          branding: settings.branding,
          appsScriptWebhookUrl: settings.appsScriptWebhookUrl,
        },
      });
      onRefreshPublicConfig();
      showNotice('success', 'Platform settings saved.');
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to save settings.');
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestingEmail(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; mode: string }>('/api/admin/test-email', {
        method: 'POST',
        token,
        body: { to: testEmailTo },
      });
      showNotice(
        'success',
        `Test email dispatched via ${res.mode.toUpperCase()}! Check inbox of ${testEmailTo}.`
      );
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Test email failed.');
    } finally {
      setTestingEmail(false);
    }
  };

  const handleDownloadBackup = async () => {
    setBackupBusy('export');
    try {
      const res = await apiRequest<{ ok: boolean; snapshot: unknown }>('/api/admin/backup/export', { token });
      const blob = new Blob([JSON.stringify(res.snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `awesome-practice-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showNotice('success', 'Full portal backup (.json) downloaded with all tests, schedules, and student records.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Backup download failed.');
    } finally {
      setBackupBusy(null);
    }
  };

  const handleRestoreJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupBusy('restore');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const res = await apiRequest<{
        ok: boolean;
        restored: { tests: number; schedules: number; students: number; attempts: number };
      }>('/api/admin/backup/restore', {
        method: 'POST',
        token,
        body: { snapshot: parsed },
      });
      onRefreshPublicConfig();
      showNotice(
        'success',
        `Restored ${res.restored.tests} test(s), ${res.restored.schedules} schedule(s), ${res.restored.students} student(s), and ${res.restored.attempts} attempt(s)!`
      );
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not restore backup JSON.');
    } finally {
      setBackupBusy(null);
    }
  };

  const handleCloudSyncNow = async () => {
    setBackupBusy('cloud_sync');
    try {
      const res = await apiRequest<{ ok: boolean; cloudBackupStatus: typeof cloudBackupStatus }>(
        '/api/admin/backup/cloud-sync',
        { method: 'POST', token, timeoutMs: 25000 }
      );
      if (res.cloudBackupStatus) setCloudBackupStatus(res.cloudBackupStatus);
      showNotice('success', 'Full portal backup synced to Google Drive via Apps Script!');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Google Drive backup sync failed.');
    } finally {
      setBackupBusy(null);
    }
  };

  const handleCloudRestoreNow = async () => {
    setBackupBusy('cloud_restore');
    try {
      const res = await apiRequest<{
        ok: boolean;
        restored: { tests: number; schedules: number; students: number; attempts: number };
      }>('/api/admin/backup/cloud-restore', { method: 'POST', token, timeoutMs: 25000 });
      onRefreshPublicConfig();
      showNotice(
        'success',
        `Restored ${res.restored.tests} test(s), ${res.restored.schedules} schedule(s), ${res.restored.students} student(s) from Google Drive!`
      );
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Google Drive restore failed.');
    } finally {
      setBackupBusy(null);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const intervalNum = Math.max(15, Math.min(1440, Math.round(Number(schedForm.intervalMins) || 120)));
      const useCustom = schedForm.scheduleMode === 'custom_times';
      const cleanedTimes = Array.from(new Set(schedForm.customTimes.map((t) => t.trim()).filter(Boolean))).sort();
      if (useCustom && cleanedTimes.length === 0) {
        showNotice('error', 'Please add at least 1 test live time.');
        return;
      }

      const repeatEveryDaysNum = Math.max(1, Math.min(90, Math.round(Number(schedForm.repeatEveryDays) || 1)));

      const showBoard = isSchoolClass7To12Selected(classes, schedForm.classId, schedForm.customClassName);
      const res = await apiRequest<{ id: number; topicCount: number; dailySlotsCount?: number }>(
        '/api/admin/schedules',
        {
          method: 'POST',
          token,
          body: {
            title: schedForm.title,
            classId: Number(schedForm.classId),
            customClassName: schedForm.customClassName,
            board: showBoard ? schedForm.board : '',
            subject: schedForm.subject,
            syllabus: schedForm.syllabus,
            pyqReference: schedForm.pyqReference,
            difficulty: schedForm.difficulty,
            topicsPerTest: Number(schedForm.topicsPerTest),
            questionCount: Number(schedForm.questionCount),
            marksPerQ: Number(schedForm.marksPerQ),
            negMarks: Number(schedForm.negMarks),
            durationMins: Number(schedForm.durationMins),
            scheduleMode: schedForm.scheduleMode,
            customTimes: useCustom ? cleanedTimes : [],
            startTime: schedForm.startTime,
            expireTime: schedForm.expireTime,
            intervalMins: intervalNum,
            repeatEveryDays: repeatEveryDaysNum,
            timezone: schedForm.timezone,
          },
        }
      );
      setSchedForm((f) => ({
        ...f,
        title: '',
        customClassName: '',
        board: '',
        subject: '',
        syllabus: '',
        pyqReference: '',
      }));
      onRefreshPublicConfig();
      const cadencePrefix = formatRepeatDaysShort(repeatEveryDaysNum);
      const timingSummary = useCustom
        ? `${cadencePrefix} at ${cleanedTimes.map(formatHHMM12).join(', ')} (${cleanedTimes.length} test/day)`
        : `${cadencePrefix} · ${formatIntervalLabel(intervalNum)}, ${res.dailySlotsCount ?? 1} slot(s)/day`;
      showNotice(
        'success',
        `Auto Schedule armed with ${res.topicCount} topic(s) · ${timingSummary}. Next test auto-generates on schedule or via "Generate Now".`
      );
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not create schedule.');
    }
  };

  const handleOpenEditSchedule = (sc: ScheduleRecord) => {
    if (editingScheduleId === sc.id) {
      setEditingScheduleId(null);
      return;
    }
    const existingCustomTimes = parseCustomTimesJson(sc.custom_times_json);
    const repeatDaysNum = Math.max(1, Math.min(90, Math.round(Number(sc.repeat_every_days) || 1)));
    setEditForm({
      title: sc.title,
      classId: String(sc.class_id),
      customClassName: '',
      board: sc.board || '',
      subject: sc.subject,
      syllabus: sc.syllabus,
      pyqReference: sc.pyq_reference || '',
      difficulty: sc.difficulty || 'PYQ',
      topicsPerTest: String(sc.topics_per_test || 1),
      questionCount: String(sc.question_count || 25),
      marksPerQ: String(sc.marks_per_q ?? 4),
      negMarks: String(sc.neg_marks ?? 1),
      durationMins: String(sc.duration_mins || 45),
      scheduleMode: existingCustomTimes.length > 0 ? 'custom_times' : 'interval',
      customTimes: existingCustomTimes.length > 0 ? existingCustomTimes : [sc.start_time || '17:00'],
      startTime: sc.start_time || '09:00',
      expireTime: sc.expire_time || '00:00',
      intervalMins: String(sc.interval_mins || 120),
      repeatEveryDays: String(repeatDaysNum),
      customRepeatDaysMode: !REPEAT_DAY_PRESETS.includes(repeatDaysNum),
      timezone: sc.timezone || 'Asia/Kolkata',
    });
    setEditingScheduleId(sc.id);
  };

  const handleSaveScheduleEdit = async (e: React.FormEvent, scheduleId: number) => {
    e.preventDefault();
    const useCustom = editForm.scheduleMode === 'custom_times';
    const cleanedTimes = Array.from(new Set(editForm.customTimes.map((t) => t.trim()).filter(Boolean))).sort();
    if (useCustom && cleanedTimes.length === 0) {
      showNotice('error', 'Please add at least 1 test live time.');
      return;
    }
    setSavingEdit(true);
    try {
      const showBoard = isSchoolClass7To12Selected(classes, editForm.classId, editForm.customClassName);
      await apiRequest(`/api/admin/schedules/${scheduleId}`, {
        method: 'PATCH',
        token,
        body: {
          title: editForm.title,
          classId: Number(editForm.classId),
          customClassName: editForm.customClassName,
          board: showBoard ? editForm.board : '',
          subject: editForm.subject,
          syllabus: editForm.syllabus,
          pyqReference: editForm.pyqReference,
          difficulty: editForm.difficulty,
          topicsPerTest: Number(editForm.topicsPerTest),
          questionCount: Number(editForm.questionCount),
          marksPerQ: Number(editForm.marksPerQ),
          negMarks: Number(editForm.negMarks),
          durationMins: Number(editForm.durationMins),
          scheduleMode: editForm.scheduleMode,
          customTimes: useCustom ? cleanedTimes : [],
          startTime: editForm.startTime,
          expireTime: editForm.expireTime,
          intervalMins: Math.max(15, Math.min(1440, Math.round(Number(editForm.intervalMins) || 120))),
          repeatEveryDays: Math.max(1, Math.min(90, Math.round(Number(editForm.repeatEveryDays) || 1))),
          timezone: editForm.timezone,
        },
      });
      setEditingScheduleId(null);
      onRefreshPublicConfig();
      showNotice('success', `Schedule "${editForm.title}" updated and next run recalculated.`);
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to save schedule changes.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRunScheduleNow = async (scheduleId: number) => {
    setRunningScheduleId(scheduleId);
    setBanner(null);
    try {
      const res = await apiRequest<{
        title: string;
        questionCount: number;
        coveredTopics: string;
        nextTopicInfo: string;
        notifiedCount: number;
      }>(`/api/admin/schedules/${scheduleId}/run-now`, { method: 'POST', token, timeoutMs: 120000 });
      showNotice(
        'success',
        `Generated "${res.title}" (${res.questionCount} MCQs on ${res.coveredTopics}). Next Topic: ${res.nextTopicInfo}. Notified ${res.notifiedCount} student(s).`
      );
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Paper generation failed.');
    } finally {
      setRunningScheduleId(null);
    }
  };

  const handlePatchSchedule = async (id: number, patch: Record<string, unknown>, msg?: string) => {
    try {
      await apiRequest(`/api/admin/schedules/${id}`, {
        method: 'PATCH',
        token,
        body: patch,
      });
      if (msg) showNotice('success', msg);
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to update schedule.');
    }
  };

  const handleDeleteSchedule = async (id: number) => {
    await apiRequest(`/api/admin/schedules/${id}`, { method: 'DELETE', token });
    if (editingScheduleId === id) setEditingScheduleId(null);
    showNotice('success', 'Schedule deleted.');
    void loadAll();
  };

  const handleGenerateOneOffAi = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiRunning(true);
    setBanner(null);
    try {
      const showBoard = isSchoolClass7To12Selected(classes, oneOffForm.classId, oneOffForm.customClassName);
      const res = await apiRequest<{ questionCount: number; notifiedCount: number; coveredTopics: string }>(
        '/api/admin/tests/generate-ai',
        {
          method: 'POST',
          token,
          timeoutMs: 120000,
          body: {
            ...oneOffForm,
            board: showBoard ? oneOffForm.board : '',
            classId: Number(oneOffForm.classId),
            topicsPerTest: Number(oneOffForm.topicsPerTest),
            questionCount: Number(oneOffForm.questionCount),
            marksPerQ: Number(oneOffForm.marksPerQ),
            negMarks: Number(oneOffForm.negMarks),
            durationMins: Number(oneOffForm.durationMins),
          },
        }
      );
      setOneOffForm((f) => ({
        ...f,
        title: '',
        customClassName: '',
        board: '',
        subject: '',
        syllabus: '',
        pyqReference: '',
      }));
      onRefreshPublicConfig();
      setTestSubTab('list');
      showNotice(
        'success',
        `Generated ${res.questionCount} bilingual MCQs (${res.coveredTopics}) and alerted ${res.notifiedCount} student(s).`
      );
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Paper generation error.');
    } finally {
      setAiRunning(false);
    }
  };

  const handleImportJson = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const parsed = JSON.parse(jsonForm.jsonText);
      const questions = Array.isArray(parsed) ? parsed : [parsed];
      const showBoard = isSchoolClass7To12Selected(classes, jsonForm.classId, jsonForm.customClassName);
      const res = await apiRequest<{ questionCount: number; notifiedCount: number }>(
        '/api/admin/tests/import-json',
        {
          method: 'POST',
          token,
          body: {
            title: jsonForm.title,
            classId: Number(jsonForm.classId),
            customClassName: jsonForm.customClassName,
            board: showBoard ? jsonForm.board : '',
            subject: jsonForm.subject,
            marksPerQ: Number(jsonForm.marksPerQ),
            negMarks: Number(jsonForm.negMarks),
            durationMins: Number(jsonForm.durationMins),
            questions,
          },
        }
      );
      setJsonForm((f) => ({ ...f, title: '', customClassName: '', board: '', subject: '', jsonText: '' }));
      onRefreshPublicConfig();
      setTestSubTab('list');
      showNotice('success', `Published ${res.questionCount} questions and notified ${res.notifiedCount} student(s).`);
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Invalid JSON format.');
    }
  };

  const handleOpenResults = async (testId: number) => {
    try {
      const data = await apiRequest<{ test: AdminTestRecord; results: NonNullable<typeof resultsModal>['results'] }>(
        `/api/admin/tests/${testId}/results`,
        { token }
      );
      setResultsModal(data);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to load results.');
    }
  };

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/classes', {
        method: 'POST',
        token,
        body: newClass,
      });
      setNewClass({ name: '', code: '', description: '' });
      onRefreshPublicConfig();
      showNotice('success', 'New class / exam track added.');
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to add class.');
    }
  };

  const filteredStudents = students.filter((s) => {
    const matchesClass = studentClassFilter === 'all' || String(s.class_id) === studentClassFilter;
    const q = studentQuery.trim().toLowerCase();
    const matchesQ =
      !q ||
      s.name.toLowerCase().includes(q) ||
      s.email.toLowerCase().includes(q) ||
      s.school.toLowerCase().includes(q) ||
      s.whatsapp.toLowerCase().includes(q);
    return matchesClass && matchesQ;
  });

  const detectedSchedTopics = countParsedTopics(schedForm.syllabus);
  const schedTopicsPerTestNum = Math.max(1, Number(schedForm.topicsPerTest) || 1);
  const schedTestsNeeded = detectedSchedTopics > 0 ? Math.ceil(detectedSchedTopics / schedTopicsPerTestNum) : 0;
  const schedIntervalNum = Math.max(15, Math.min(1440, Math.round(Number(schedForm.intervalMins) || 120)));
  const previewDailySlots = computePreviewSlots(schedForm.startTime, schedForm.expireTime, schedIntervalNum);

  const appsScriptSnippet = `// Google Apps Script Bridge (Code.gs) for Awesome Practice
// Supports: Gmail Alerts/Results + Google Drive Auto-Backup (Anti-Reset) + 5-Min Keep-Alive
// Deploy as Web App: Execute as = "Me", Who has access = "Anyone"
var BACKUP_FILENAME = "awesome_practice_backup.json";

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    if (data.type === "email") {
      MailApp.sendEmail({
        to: data.to,
        subject: data.subject,
        body: data.text,
        htmlBody: data.html || undefined
      });
      return jsonOut({ ok: true });
    }
    if (data.type === "backup_save" && data.snapshot) {
      var payload = JSON.stringify(data.snapshot);
      var files = DriveApp.getFilesByName(BACKUP_FILENAME);
      if (files.hasNext()) {
        files.next().setContent(payload);
      } else {
        DriveApp.createFile(BACKUP_FILENAME, payload, MimeType.PLAIN_TEXT);
      }
      return jsonOut({ ok: true, savedAt: new Date().toISOString() });
    }
    if (data.type === "backup_load") {
      var found = DriveApp.getFilesByName(BACKUP_FILENAME);
      if (!found.hasNext()) {
        return jsonOut({ ok: false, error: "No backup file found in Google Drive yet." });
      }
      var content = found.next().getBlob().getDataAsString();
      return jsonOut({ ok: true, snapshot: JSON.parse(content) });
    }
    return jsonOut({ ok: false, error: "Unknown action type" });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// Add a Time-Driven Trigger (Every 5 minutes) on this function to keep Render awake & run daily tests on time!
function triggerAeoScheduler() {
  UrlFetchApp.fetch("${window.location.origin}/api/cron/tick", {
    method: "post",
    headers: { "x-cron-secret": "YOUR_CRON_SECRET" }
  });
}`;

  const navItems: Array<{
    id: AdminTab;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', label: 'Overview & Logs', mobileLabel: 'Home', icon: Activity },
    { id: 'schedules', label: 'Auto Schedules', mobileLabel: 'Auto', icon: CalendarClock },
    { id: 'tests', label: 'Tests & Papers', mobileLabel: 'Tests', icon: FileText },
    { id: 'classes', label: 'Classes & Exams', mobileLabel: 'Classes', icon: Layers },
    { id: 'students', label: 'Student Database', mobileLabel: 'Students', icon: Database },
    { id: 'integrations', label: 'Setup & Script', mobileLabel: 'Setup', icon: Settings2 },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 pt-5 pb-24 sm:px-6 md:py-6">
      {/* Laptop / Desktop TOP Horizontal Tab Navigation Bar */}
      <div className="hidden items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-2 md:flex dark:border-slate-800 dark:bg-slate-900">
        <nav className="flex flex-wrap items-center gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={handleToggleAutomationPause}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
            settings.automationPaused
              ? 'border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
              : 'border border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
          }`}
        >
          {settings.automationPaused ? (
            <>
              <PlayCircle className="h-4 w-4" />
              Automation Paused
            </>
          ) : (
            <>
              <PauseCircle className="h-4 w-4" />
              Automation Active
            </>
          )}
        </button>
      </div>

      {/* Mobile Compact Mission Control Strip */}
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 md:hidden dark:border-slate-800 dark:bg-slate-900">
        <div>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Admin Mission Control</p>
          <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
            {navItems.find((n) => n.id === tab)?.label}
          </p>
        </div>
        <button
          type="button"
          onClick={handleToggleAutomationPause}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-bold ${
            settings.automationPaused
              ? 'border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
              : 'border border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
          }`}
        >
          {settings.automationPaused ? <PlayCircle className="h-3.5 w-3.5" /> : <PauseCircle className="h-3.5 w-3.5" />}
          {settings.automationPaused ? 'Paused' : 'Auto Active'}
        </button>
      </div>

      <main className="space-y-6">
        {banner && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              banner.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
            }`}
          >
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} className="p-1 opacity-70 hover:opacity-100">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            Loading mission control...
          </div>
        ) : (
          <>
            {/* TAB 1: OVERVIEW & LOGS */}
            {tab === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5 sm:gap-4">
                  {[
                    { label: 'Students', value: metrics.totalStudents },
                    { label: 'Open Tests', value: metrics.liveTests },
                    { label: 'Total Tests', value: metrics.totalTests },
                    { label: 'Auto Schedules', value: metrics.activeSchedules },
                    { label: 'Submissions', value: metrics.totalAttempts },
                  ].map((kpi) => (
                    <div
                      key={kpi.label}
                      className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</p>
                      <p className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                        {kpi.value}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-xs dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-slate-600 dark:text-slate-300">
                    <span>
                      Question Engine:{' '}
                      <strong className={geminiConfigured ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}>
                        {geminiConfigured ? 'Connected' : 'Not Configured'}
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Email Alerts: <strong className="uppercase">{gateway.emailMode}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      WhatsApp: <strong>CONTACT NUMBER ONLY</strong>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadAll()}
                    className="inline-flex items-center gap-1.5 font-semibold text-blue-700 hover:underline dark:text-blue-400"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh Logs
                  </button>
                </div>

                {!storageInfo.isPersistentDisk && !storageInfo.appsScriptEnvConfigured && (
                  <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 sm:flex-row sm:items-center dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      <div>
                        <p className="font-bold">Temporary Server Disk Detected — Protect Generated Tests &amp; Daily Schedules</p>
                        <p className="mt-0.5 leading-relaxed opacity-90">
                          Free cloud containers erase local SQLite files when sleeping/restarting. To keep tests &amp; schedules permanently across restarts, set{' '}
                          <code className="font-mono font-bold">APPS_SCRIPT_WEBHOOK_URL</code> in Render Environment Variables (with the Drive Backup script in Setup &amp; Script) or mount a Persistent Disk (<code className="font-mono font-bold">DB_PATH</code>).
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('integrations')}
                      className="shrink-0 rounded-xl bg-amber-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-800"
                    >
                      Open Backup Setup
                    </button>
                  </div>
                )}

                <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Autonomous Execution Logs
                  </h2>
                  <div className="mt-4 max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {logs.length === 0 ? (
                      <p className="py-4 text-sm text-slate-500">No execution logs recorded yet.</p>
                    ) : (
                      logs.map((l) => (
                        <div key={l.id} className="flex flex-col justify-between gap-1 py-2.5 text-sm sm:flex-row sm:items-start sm:gap-4">
                          <div>
                            <span
                              className={`mr-2 font-mono text-xs font-bold uppercase ${
                                l.status === 'success'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : l.status === 'error'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-blue-700 dark:text-blue-400'
                              }`}
                            >
                              [{l.status}]
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-white">{l.event}</span>
                            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{l.details}</p>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums sm:text-xs">
                            {new Date(l.created_at).toLocaleString('en-IN')}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Email & WhatsApp Outbox Logs
                  </h2>
                  <div className="mt-4 max-h-64 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                        <tr>
                          <th className="py-2 pr-3">Channel</th>
                          <th className="py-2 pr-3">Recipient</th>
                          <th className="py-2 pr-3">Subject</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {notifications.map((n) => (
                          <tr key={n.id}>
                            <td className="py-2 pr-3 font-mono uppercase">{n.channel}</td>
                            <td className="py-2 pr-3">{n.recipient}</td>
                            <td className="py-2 pr-3 font-medium text-slate-900 dark:text-white">{n.subject}</td>
                            <td className="py-2 pr-3 font-mono uppercase">{n.status}</td>
                            <td className="py-2 font-mono text-slate-500 tabular-nums">
                              {new Date(n.created_at).toLocaleTimeString('en-IN')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: AI AUTOMATION SCHEDULES */}
            {tab === 'schedules' && (
              <div className="space-y-6">
                <form
                  onSubmit={handleCreateSchedule}
                  className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900"
                >
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Create Topic-Wise Auto Test Schedule
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Paste numbered topics (1 to 100+). Choose how many topics per test (1, 2, 3, ..., 100) and difficulty (LOW, MEDIUM, HIGH, PYQ). Every test stays open until you delete it, and announces the next upcoming topic automatically.
                  </p>

                  <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Test / Series Name
                      </label>
                      <input
                        type="text"
                        required
                        value={schedForm.title}
                        onChange={(e) => setSchedForm({ ...schedForm, title: e.target.value })}
                        placeholder="e.g. TGT Physics Master Series"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Select Existing Class / Exam
                      </label>
                      <select
                        value={schedForm.classId}
                        onChange={(e) => setSchedForm({ ...schedForm, classId: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      >
                        {classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Or Type New Class / Exam Name
                      </label>
                      <input
                        type="text"
                        value={schedForm.customClassName}
                        onChange={(e) => setSchedForm({ ...schedForm, customClassName: e.target.value })}
                        placeholder="Leave blank to use dropdown"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Subject Name
                      </label>
                      <SubjectSelector
                        value={schedForm.subject}
                        onChange={(val) => setSchedForm({ ...schedForm, subject: val })}
                      />
                    </div>
                  </div>

                  {isSchoolClass7To12Selected(classes, schedForm.classId, schedForm.customClassName) && (
                    <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 dark:border-blue-900/50 dark:bg-blue-950/20">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <label className="block text-xs font-bold text-blue-900 dark:text-blue-200">
                            Education Board (Class 7–12)
                          </label>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400">
                            Select CBSE, ICSE, or JAC so questions follow that exact board syllabus &amp; pattern.
                          </p>
                        </div>
                        <select
                          value={schedForm.board}
                          onChange={(e) => setSchedForm({ ...schedForm, board: e.target.value })}
                          className="rounded-lg border border-blue-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-blue-800 dark:bg-slate-950 dark:text-white sm:w-56"
                        >
                          <option value="">All / General Board</option>
                          {BOARD_OPTIONS.map((b) => (
                            <option key={b} value={b}>
                              {b} Board
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Topic-Wise Numbered Syllabus
                        </label>
                        <span className="font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                          Detected: {detectedSchedTopics} topic(s)
                          {schedTestsNeeded > 0 ? ` · ${schedTestsNeeded} tests` : ''}
                        </span>
                      </div>
                      <textarea
                        required
                        rows={6}
                        value={schedForm.syllabus}
                        onChange={(e) => setSchedForm({ ...schedForm, syllabus: e.target.value })}
                        placeholder={`1. Units and Dimensions\n2. Kinematics in 1D & 2D\n3. Newton's Laws of Motion\n...\n100. Digital Logic Gates`}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        PYQ Standard & Sample Questions (Optional)
                      </label>
                      <textarea
                        rows={6}
                        value={schedForm.pyqReference}
                        onChange={(e) => setSchedForm({ ...schedForm, pyqReference: e.target.value })}
                        placeholder="Paste 2-3 reference PYQs or exam notes to match the exact exam pattern..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <div>
                      <label className="mb-1 block text-xs font-semibold">Difficulty</label>
                      <select
                        value={schedForm.difficulty}
                        onChange={(e) => setSchedForm({ ...schedForm, difficulty: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                      >
                        {DIFFICULTY_OPTIONS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">Topics / Test</label>
                      <select
                        value={schedForm.topicsPerTest}
                        onChange={(e) => setSchedForm({ ...schedForm, topicsPerTest: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                      >
                        {TOPIC_COUNT_OPTIONS.map((n) => (
                          <option key={n} value={String(n)}>
                            {n === 100 ? '100 Topics (Full)' : `${n} Topic${n > 1 ? 's' : ''}`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">MCQs / Test</label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={schedForm.questionCount}
                        onChange={(e) => setSchedForm({ ...schedForm, questionCount: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">+ Marks</label>
                      <input
                        type="number"
                        step="0.5"
                        value={schedForm.marksPerQ}
                        onChange={(e) => setSchedForm({ ...schedForm, marksPerQ: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">- Negative</label>
                      <input
                        type="number"
                        step="0.25"
                        value={schedForm.negMarks}
                        onChange={(e) => setSchedForm({ ...schedForm, negMarks: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">Exam Time (m)</label>
                      <input
                        type="number"
                        min={5}
                        value={schedForm.durationMins}
                        onChange={(e) => setSchedForm({ ...schedForm, durationMins: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  {/* Daily Live Timing Mode Box */}
                  <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-xs font-bold text-slate-900 dark:text-white">
                          Daily Test Count &amp; Exact Live Times (Kitne Test Aur Kis Baje Live Honge)
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Set 1 test (e.g. 5:00 PM), 2 tests (e.g. 10:00 AM &amp; 5:00 PM), or any number of daily slots — editable anytime.
                        </p>
                      </div>
                      <div className="inline-flex rounded-lg bg-slate-200/80 p-1 dark:bg-slate-800">
                        <button
                          type="button"
                          onClick={() => setSchedForm({ ...schedForm, scheduleMode: 'custom_times' })}
                          className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                            schedForm.scheduleMode === 'custom_times'
                              ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-400'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Custom Test Times
                        </button>
                        <button
                          type="button"
                          onClick={() => setSchedForm({ ...schedForm, scheduleMode: 'interval' })}
                          className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                            schedForm.scheduleMode === 'interval'
                              ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-400'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Fixed Interval
                        </button>
                      </div>
                    </div>

                    {/* Repeat Days Gap Selector (Daily vs Alternate / Every N Days) */}
                    <div className="mt-3 flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
                      <div>
                        <label className="block text-xs font-bold text-slate-900 dark:text-white">
                          Test Day Gap (Kitne Din Chhod Ke Test Hoga)
                        </label>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Rozana (Daily), 1-1 din chhod ke (Alternate Day), 2-2 din chhod ke, ya koi bhi custom gap chunein.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {!schedForm.customRepeatDaysMode ? (
                          <select
                            value={
                              REPEAT_DAY_PRESETS.includes(Number(schedForm.repeatEveryDays))
                                ? schedForm.repeatEveryDays
                                : 'custom'
                            }
                            onChange={(e) => {
                              if (e.target.value === 'custom') {
                                setSchedForm({ ...schedForm, customRepeatDaysMode: true });
                              } else {
                                setSchedForm({
                                  ...schedForm,
                                  repeatEveryDays: e.target.value,
                                  customRepeatDaysMode: false,
                                });
                              }
                            }}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          >
                            {REPEAT_DAY_PRESETS.map((d) => (
                              <option key={d} value={String(d)}>
                                {formatRepeatDaysLabel(d)}
                              </option>
                            ))}
                            <option value="custom">Custom Gap (Kitne Din Chhod Ke...)</option>
                          </select>
                        ) : (
                          <div className="flex items-center gap-2">
                            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                              Gap Days:
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={89}
                              value={Math.max(0, (Number(schedForm.repeatEveryDays) || 1) - 1)}
                              onChange={(e) => {
                                const gap = Math.max(0, Math.min(89, Math.round(Number(e.target.value) || 0)));
                                setSchedForm({ ...schedForm, repeatEveryDays: String(gap + 1) });
                              }}
                              className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold dark:border-slate-700 dark:bg-slate-950"
                            />
                            <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                              (Every {Math.max(1, Number(schedForm.repeatEveryDays) || 1)} day(s))
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setSchedForm({
                                  ...schedForm,
                                  customRepeatDaysMode: false,
                                  repeatEveryDays: REPEAT_DAY_PRESETS.includes(Number(schedForm.repeatEveryDays))
                                    ? schedForm.repeatEveryDays
                                    : '1',
                                })
                              }
                              className="rounded-lg border border-slate-300 p-1 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                              title="Back to presets"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {schedForm.scheduleMode === 'custom_times' ? (
                      <div className="mt-4 space-y-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="flex items-center gap-2">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Tests / Day:
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={48}
                              value={schedForm.customTimes.length}
                              onChange={(e) =>
                                setSchedForm({
                                  ...schedForm,
                                  customTimes: adjustTimeSlotsCount(schedForm.customTimes, Number(e.target.value)),
                                })
                              }
                              className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setSchedForm({
                                ...schedForm,
                                customTimes: adjustTimeSlotsCount(
                                  schedForm.customTimes,
                                  schedForm.customTimes.length + 1
                                ),
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add Test Time
                          </button>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            TZ: {schedForm.timezone}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                          {schedForm.customTimes.map((timeVal, idx) => (
                            <div
                              key={idx}
                              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                            >
                              <div className="min-w-0 flex-1">
                                <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                  Test #{idx + 1} Live Time
                                </span>
                                <div className="mt-0.5 flex items-center gap-2">
                                  <input
                                    type="time"
                                    required
                                    value={timeVal}
                                    onChange={(e) => {
                                      const next = [...schedForm.customTimes];
                                      next[idx] = e.target.value;
                                      setSchedForm({ ...schedForm, customTimes: next });
                                    }}
                                    className="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                                  />
                                  <span className="shrink-0 font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                                    {formatHHMM12(timeVal)}
                                  </span>
                                </div>
                              </div>
                              {schedForm.customTimes.length > 1 && (
                                <button
                                  type="button"
                                  title="Remove slot"
                                  onClick={() =>
                                    setSchedForm({
                                      ...schedForm,
                                      customTimes: schedForm.customTimes.filter((_, i) => i !== idx),
                                    })
                                  }
                                  className="rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>

                        <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs dark:border-blue-900/50 dark:bg-blue-950/30">
                          <span className="font-semibold text-blue-900 dark:text-blue-200">
                            {formatRepeatDaysShort(Number(schedForm.repeatEveryDays))} · {Array.from(new Set(schedForm.customTimes.filter(Boolean))).length} test(s) on active day:{' '}
                          </span>
                          <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                            {Array.from(new Set(schedForm.customTimes.filter(Boolean)))
                              .sort()
                              .map(formatHHMM12)
                              .join(' • ')}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 space-y-3">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="mb-1 block text-xs font-semibold">Start Time</label>
                            <input
                              type="time"
                              value={schedForm.startTime}
                              onChange={(e) => setSchedForm({ ...schedForm, startTime: e.target.value })}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold">No Test After</label>
                            <input
                              type="time"
                              title="Daily cutoff time (00:00 = 12:00 AM Midnight)"
                              value={schedForm.expireTime}
                              onChange={(e) => setSchedForm({ ...schedForm, expireTime: e.target.value })}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold">Next Test Interval</label>
                            {!schedForm.customIntervalMode ? (
                              <select
                                value={
                                  INTERVAL_PRESETS.includes(Number(schedForm.intervalMins))
                                    ? schedForm.intervalMins
                                    : 'custom'
                                }
                                onChange={(e) => {
                                  if (e.target.value === 'custom') {
                                    setSchedForm({ ...schedForm, customIntervalMode: true });
                                  } else {
                                    setSchedForm({
                                      ...schedForm,
                                      intervalMins: e.target.value,
                                      customIntervalMode: false,
                                    });
                                  }
                                }}
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                              >
                                {INTERVAL_PRESETS.map((m) => (
                                  <option key={m} value={String(m)}>
                                    {formatIntervalLabel(m)}
                                  </option>
                                ))}
                                <option value="custom">Custom (mins)...</option>
                              </select>
                            ) : (
                              <div className="flex gap-1">
                                <input
                                  type="number"
                                  min={15}
                                  max={1440}
                                  value={schedForm.intervalMins}
                                  onChange={(e) => setSchedForm({ ...schedForm, intervalMins: e.target.value })}
                                  placeholder="Mins"
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSchedForm({
                                      ...schedForm,
                                      customIntervalMode: false,
                                      intervalMins: INTERVAL_PRESETS.includes(Number(schedForm.intervalMins))
                                        ? schedForm.intervalMins
                                        : '120',
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 px-2 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300"
                                  title="Back to presets"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs dark:border-blue-900/50 dark:bg-blue-950/30">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-blue-900 dark:text-blue-200">
                              {formatRepeatDaysShort(Number(schedForm.repeatEveryDays))} · {previewDailySlots.length} test(s)/active day ({formatIntervalLabel(schedIntervalNum)})
                            </span>
                            <span className="font-mono text-[11px] text-blue-700 dark:text-blue-300">
                              TZ: {schedForm.timezone} ·{' '}
                              {schedForm.expireTime === '00:00'
                                ? 'No tests after 12:00 AM Midnight'
                                : `Stops after ${schedForm.expireTime}`}
                            </span>
                          </div>
                          <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
                            {previewDailySlots.join(' → ')} →{' '}
                            <span className="font-semibold text-blue-800 dark:text-blue-300">
                              {Number(schedForm.repeatEveryDays) > 1
                                ? `Resumes after ${Number(schedForm.repeatEveryDays)} days at ${previewDailySlots[0]}`
                                : `Resumes next day at ${previewDailySlots[0]}`}
                            </span>
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 sm:w-auto"
                  >
                    <Plus className="h-4 w-4" />
                    Save &amp; Arm Topic-Wise Schedule
                  </button>
                </form>

                {/* Existing Schedules */}
                <div className="space-y-3">
                  {schedules.map((sc) => {
                    let topicsArr: string[] = [];
                    try {
                      topicsArr = JSON.parse(sc.topics_json || '[]') as string[];
                    } catch {
                      topicsArr = [];
                    }
                    const totalTopics = topicsArr.length || 1;
                    const currentIdx = sc.current_topic_index % totalTopics;
                    const upcomingTopic = topicsArr[currentIdx] || sc.subject;
                    const intervalVal = sc.interval_mins || 120;
                    const repeatDaysVal = Math.max(1, Math.round(Number(sc.repeat_every_days) || 1));
                    const customTimes = parseCustomTimesJson(sc.custom_times_json);
                    const cutoffDisplay =
                      sc.expire_time === '00:00' ? '12:00 AM Cutoff' : `Until ${sc.expire_time}`;
                    const timingBadge =
                      customTimes.length > 0
                        ? `${formatRepeatDaysShort(repeatDaysVal)} · ${customTimes.length} test(s) (${customTimes.map(formatHHMM12).join(', ')})`
                        : `${formatRepeatDaysShort(repeatDaysVal)} · ${formatIntervalLabel(intervalVal)} (${sc.start_time} · ${cutoffDisplay})`;
                    const isEditingThis = editingScheduleId === sc.id;

                    return (
                      <div
                        key={sc.id}
                        className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
                              {sc.class_name}
                              {sc.board ? ` (${sc.board})` : ''} · {sc.subject} · {timingBadge} · Topic {currentIdx + 1}{' '}
                              of {totalTopics}
                            </p>
                            <h3 className="mt-0.5 font-display text-base font-bold text-slate-900 dark:text-white">
                              {sc.title}
                            </h3>
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                              Next Topic in Queue: <strong>#{currentIdx + 1}. {upcomingTopic}</strong>
                            </p>
                            <p className="mt-1.5 font-mono text-xs text-slate-500">
                              {sc.question_count} MCQs · +{sc.marks_per_q}/-{sc.neg_marks} · {sc.duration_mins} mins ·
                              Next Run: {new Date(sc.next_run_at).toLocaleString('en-IN')}
                            </p>
                            {sc.last_error && (
                              <p className="mt-1 text-xs text-red-600">Last error: {sc.last_error}</p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenEditSchedule(sc)}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                                isEditingThis
                                  ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                                  : 'border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200'
                              }`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              {isEditingThis ? 'Close Edit' : 'Edit Time & Details'}
                            </button>

                            <select
                              title="Day Frequency (Kitne Din Chhod Ke)"
                              value={String(repeatDaysVal)}
                              onChange={(e) =>
                                void handlePatchSchedule(
                                  sc.id,
                                  { repeat_every_days: Number(e.target.value) },
                                  `Updated "${sc.title}" schedule frequency to ${formatRepeatDaysLabel(Number(e.target.value))}.`
                                )
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                            >
                              {!REPEAT_DAY_PRESETS.includes(repeatDaysVal) && (
                                <option value={String(repeatDaysVal)}>{formatRepeatDaysLabel(repeatDaysVal)}</option>
                              )}
                              {REPEAT_DAY_PRESETS.map((d) => (
                                <option key={d} value={String(d)}>
                                  {formatRepeatDaysLabel(d)}
                                </option>
                              ))}
                            </select>

                            {customTimes.length === 0 && (
                              <select
                                title="Next Test Interval"
                                value={String(intervalVal)}
                                onChange={(e) =>
                                  void handlePatchSchedule(
                                    sc.id,
                                    { interval_mins: Number(e.target.value) },
                                    `Updated "${sc.title}" interval to ${formatIntervalLabel(Number(e.target.value))}.`
                                  )
                                }
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                              >
                                {!INTERVAL_PRESETS.includes(intervalVal) && (
                                  <option value={String(intervalVal)}>{formatIntervalLabel(intervalVal)}</option>
                                )}
                                {INTERVAL_PRESETS.map((m) => (
                                  <option key={m} value={String(m)}>
                                    {formatIntervalLabel(m)}
                                  </option>
                                ))}
                              </select>
                            )}

                            <select
                              title="Topics per Test"
                              value={String(sc.topics_per_test || 1)}
                              onChange={(e) =>
                                void handlePatchSchedule(
                                  sc.id,
                                  { topics_per_test: Number(e.target.value) },
                                  `Updated "${sc.title}" to ${e.target.value} topic(s) per test.`
                                )
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                            >
                              {TOPIC_COUNT_OPTIONS.map((n) => (
                                <option key={n} value={String(n)}>
                                  {n === 100 ? '100 Topics' : `${n} Topic${n > 1 ? 's' : ''}/Test`}
                                </option>
                              ))}
                            </select>

                            <select
                              title="Difficulty"
                              value={sc.difficulty}
                              onChange={(e) =>
                                void handlePatchSchedule(
                                  sc.id,
                                  { difficulty: e.target.value },
                                  `Difficulty set to ${e.target.value}.`
                                )
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                            >
                              {DIFFICULTY_OPTIONS.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              disabled={runningScheduleId === sc.id}
                              onClick={() => void handleRunScheduleNow(sc.id)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                            >
                              <Play className="h-3.5 w-3.5" />
                              {runningScheduleId === sc.id ? 'Generating...' : 'Generate Now'}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                void handlePatchSchedule(
                                  sc.id,
                                  { reset_topic_index: true },
                                  'Topic progress reset to Topic #1.'
                                )
                              }
                              title="Reset to Topic #1"
                              className="rounded-lg border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handlePatchSchedule(sc.id, { is_active: sc.is_active !== 1 })}
                              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                            >
                              {sc.is_active === 1 ? 'Pause' : 'Resume'}
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleDeleteSchedule(sc.id)}
                              className="rounded-lg border border-red-200 p-1.5 text-red-600 hover:bg-red-50 dark:border-red-900/60"
                              title="Delete Schedule"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {isEditingThis && (
                          <form
                            onSubmit={(e) => void handleSaveScheduleEdit(e, sc.id)}
                            className="mt-4 space-y-4 rounded-xl border border-blue-200 bg-blue-50/40 p-4 dark:border-blue-900/60 dark:bg-slate-950/70"
                          >
                            <div className="flex items-center justify-between">
                              <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-blue-800 dark:text-blue-300">
                                <Clock className="h-3.5 w-3.5" />
                                Edit Schedule Settings &amp; Live Timings
                              </h4>
                              <button
                                type="button"
                                onClick={() => setEditingScheduleId(null)}
                                className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400"
                              >
                                Cancel
                              </button>
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                              <div>
                                <label className="mb-1 block text-xs font-semibold">Test / Series Name</label>
                                <input
                                  type="text"
                                  required
                                  value={editForm.title}
                                  onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold">Class / Exam</label>
                                <select
                                  value={editForm.classId}
                                  onChange={(e) => setEditForm({ ...editForm, classId: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                                >
                                  {classes.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold">Or New Class/Exam</label>
                                <input
                                  type="text"
                                  value={editForm.customClassName}
                                  onChange={(e) => setEditForm({ ...editForm, customClassName: e.target.value })}
                                  placeholder="Optional"
                                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold">Subject</label>
                                <SubjectSelector
                                  value={editForm.subject}
                                  onChange={(val) => setEditForm({ ...editForm, subject: val })}
                                />
                              </div>
                            </div>

                            {isSchoolClass7To12Selected(classes, editForm.classId, editForm.customClassName) && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 dark:border-blue-900/50 dark:bg-slate-900">
                                <span className="text-xs font-bold text-blue-900 dark:text-blue-200">
                                  Education Board (Class 7–12)
                                </span>
                                <select
                                  value={editForm.board}
                                  onChange={(e) => setEditForm({ ...editForm, board: e.target.value })}
                                  className="rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-bold dark:border-blue-800 dark:bg-slate-950"
                                >
                                  <option value="">All / General Board</option>
                                  {BOARD_OPTIONS.map((b) => (
                                    <option key={b} value={b}>
                                      {b} Board
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <div>
                                <label className="mb-1 block text-xs font-semibold">Topic-Wise Syllabus</label>
                                <textarea
                                  required
                                  rows={3}
                                  value={editForm.syllabus}
                                  onChange={(e) => setEditForm({ ...editForm, syllabus: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold">PYQ / Notes (Optional)</label>
                                <textarea
                                  rows={3}
                                  value={editForm.pyqReference}
                                  onChange={(e) => setEditForm({ ...editForm, pyqReference: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                              <div>
                                <label className="mb-1 block text-xs font-semibold">Difficulty</label>
                                <select
                                  value={editForm.difficulty}
                                  onChange={(e) => setEditForm({ ...editForm, difficulty: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                                >
                                  {DIFFICULTY_OPTIONS.map((d) => (
                                    <option key={d} value={d}>
                                      {d}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold">Topics / Test</label>
                                <select
                                  value={editForm.topicsPerTest}
                                  onChange={(e) => setEditForm({ ...editForm, topicsPerTest: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                                >
                                  {TOPIC_COUNT_OPTIONS.map((n) => (
                                    <option key={n} value={String(n)}>
                                      {n === 100 ? '100 Topics' : `${n} Topic${n > 1 ? 's' : ''}`}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold">MCQs / Test</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  value={editForm.questionCount}
                                  onChange={(e) => setEditForm({ ...editForm, questionCount: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold">+ Marks</label>
                                <input
                                  type="number"
                                  step="0.5"
                                  value={editForm.marksPerQ}
                                  onChange={(e) => setEditForm({ ...editForm, marksPerQ: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold">- Neg</label>
                                <input
                                  type="number"
                                  step="0.25"
                                  value={editForm.negMarks}
                                  onChange={(e) => setEditForm({ ...editForm, negMarks: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold">Duration (m)</label>
                                <input
                                  type="number"
                                  min={5}
                                  value={editForm.durationMins}
                                  onChange={(e) => setEditForm({ ...editForm, durationMins: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                />
                              </div>
                            </div>

                            {/* Edit Daily Live Times */}
                            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-bold text-slate-900 dark:text-white">
                                  Edit Daily Live Times
                                </span>
                                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                                  <button
                                    type="button"
                                    onClick={() => setEditForm({ ...editForm, scheduleMode: 'custom_times' })}
                                    className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                                      editForm.scheduleMode === 'custom_times'
                                        ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-400'
                                        : 'text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    Custom Test Times
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditForm({ ...editForm, scheduleMode: 'interval' })}
                                    className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                                      editForm.scheduleMode === 'interval'
                                        ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-400'
                                        : 'text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    Fixed Interval
                                  </button>
                                </div>
                              </div>

                              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950">
                                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                                  Day Frequency (Kitne Din Chhod Ke):
                                </span>
                                {!editForm.customRepeatDaysMode ? (
                                  <select
                                    value={
                                      REPEAT_DAY_PRESETS.includes(Number(editForm.repeatEveryDays))
                                        ? editForm.repeatEveryDays
                                        : 'custom'
                                    }
                                    onChange={(e) => {
                                      if (e.target.value === 'custom') {
                                        setEditForm({ ...editForm, customRepeatDaysMode: true });
                                      } else {
                                        setEditForm({
                                          ...editForm,
                                          repeatEveryDays: e.target.value,
                                          customRepeatDaysMode: false,
                                        });
                                      }
                                    }}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                                  >
                                    {REPEAT_DAY_PRESETS.map((d) => (
                                      <option key={d} value={String(d)}>
                                        {formatRepeatDaysLabel(d)}
                                      </option>
                                    ))}
                                    <option value="custom">Custom Gap (Kitne Din Chhod Ke...)</option>
                                  </select>
                                ) : (
                                  <div className="flex items-center gap-2">
                                    <label className="text-[11px] font-semibold">Gap Days:</label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={89}
                                      value={Math.max(0, (Number(editForm.repeatEveryDays) || 1) - 1)}
                                      onChange={(e) => {
                                        const gap = Math.max(0, Math.min(89, Math.round(Number(e.target.value) || 0)));
                                        setEditForm({ ...editForm, repeatEveryDays: String(gap + 1) });
                                      }}
                                      className="w-16 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs font-bold dark:border-slate-700 dark:bg-slate-900"
                                    />
                                    <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                                      (Every {Math.max(1, Number(editForm.repeatEveryDays) || 1)} day(s))
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditForm({
                                          ...editForm,
                                          customRepeatDaysMode: false,
                                          repeatEveryDays: REPEAT_DAY_PRESETS.includes(Number(editForm.repeatEveryDays))
                                            ? editForm.repeatEveryDays
                                            : '1',
                                        })
                                      }
                                      className="rounded border border-slate-300 p-1 text-slate-500 dark:border-slate-700"
                                    >
                                      <X className="h-3 w-3" />
                                    </button>
                                  </div>
                                )}
                              </div>

                              {editForm.scheduleMode === 'custom_times' ? (
                                <div className="mt-3 space-y-2.5">
                                  <div className="flex flex-wrap items-center gap-3">
                                    <div className="flex items-center gap-2">
                                      <label className="text-xs font-semibold">Tests / Day:</label>
                                      <input
                                        type="number"
                                        min={1}
                                        max={48}
                                        value={editForm.customTimes.length}
                                        onChange={(e) =>
                                          setEditForm({
                                            ...editForm,
                                            customTimes: adjustTimeSlotsCount(
                                              editForm.customTimes,
                                              Number(e.target.value)
                                            ),
                                          })
                                        }
                                        className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs font-bold dark:border-slate-700 dark:bg-slate-950"
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditForm({
                                          ...editForm,
                                          customTimes: adjustTimeSlotsCount(
                                            editForm.customTimes,
                                            editForm.customTimes.length + 1
                                          ),
                                        })
                                      }
                                      className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                                    >
                                      <Plus className="h-3.5 w-3.5" />
                                      Add Time
                                    </button>
                                  </div>
                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                                    {editForm.customTimes.map((tVal, idx) => (
                                      <div
                                        key={idx}
                                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                                      >
                                        <div className="min-w-0 flex-1">
                                          <span className="block text-[10px] font-bold text-slate-500">
                                            Test #{idx + 1}
                                          </span>
                                          <div className="flex items-center gap-1.5">
                                            <input
                                              type="time"
                                              required
                                              value={tVal}
                                              onChange={(e) => {
                                                const next = [...editForm.customTimes];
                                                next[idx] = e.target.value;
                                                setEditForm({ ...editForm, customTimes: next });
                                              }}
                                              className="w-full rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                                            />
                                            <span className="shrink-0 font-mono text-[10px] font-semibold text-blue-700 dark:text-blue-400">
                                              {formatHHMM12(tVal)}
                                            </span>
                                          </div>
                                        </div>
                                        {editForm.customTimes.length > 1 && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setEditForm({
                                                ...editForm,
                                                customTimes: editForm.customTimes.filter((_, i) => i !== idx),
                                              })
                                            }
                                            className="p-1 text-slate-400 hover:text-red-600"
                                          >
                                            <X className="h-3.5 w-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              ) : (
                                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                                  <div>
                                    <label className="mb-1 block text-xs font-semibold">Start Time</label>
                                    <input
                                      type="time"
                                      value={editForm.startTime}
                                      onChange={(e) => setEditForm({ ...editForm, startTime: e.target.value })}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                                    />
                                  </div>
                                  <div>
                                    <label className="mb-1 block text-xs font-semibold">No Test After</label>
                                    <input
                                      type="time"
                                      value={editForm.expireTime}
                                      onChange={(e) => setEditForm({ ...editForm, expireTime: e.target.value })}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                                    />
                                  </div>
                                  <div>
                                    <label className="mb-1 block text-xs font-semibold">Interval (mins)</label>
                                    <input
                                      type="number"
                                      min={15}
                                      max={1440}
                                      value={editForm.intervalMins}
                                      onChange={(e) => setEditForm({ ...editForm, intervalMins: e.target.value })}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                                    />
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="submit"
                                disabled={savingEdit}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-60"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {savingEdit ? 'Saving...' : 'Save Schedule Changes'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingScheduleId(null)}
                                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                              >
                                Cancel
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 3: TESTS & AI / JSON GENERATOR */}
            {tab === 'tests' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1 dark:bg-slate-800 no-scrollbar">
                    {[
                      { id: 'list' as const, label: 'All Published Tests' },
                      { id: 'ai_once' as const, label: 'Generate Test Now' },
                      { id: 'json' as const, label: 'Manual JSON Import' },
                    ].map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setTestSubTab(sub.id)}
                        className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          testSubTab === sub.id
                            ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Tests never expire automatically — remove them here whenever you choose.
                  </p>
                </div>

                {testSubTab === 'list' && (
                  <>
                    {/* Mobile Cards for Tests */}
                    <div className="space-y-3 md:hidden">
                      {tests.map((t) => (
                        <div
                          key={t.id}
                          className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
                                {t.class_name}
                                {t.board ? ` (${t.board})` : ''} · {t.subject} · {t.difficulty}
                              </p>
                              <h3 className="mt-0.5 font-display text-base font-bold text-slate-900 dark:text-white">
                                {t.title}
                              </h3>
                              {t.covered_topics && (
                                <p className="mt-0.5 text-xs text-slate-500">{t.covered_topics}</p>
                              )}
                            </div>
                            <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-1 font-mono text-xs font-semibold dark:bg-slate-800">
                              {t.total_q} Q
                            </span>
                          </div>
                          {t.next_topic_info && (
                            <p className="mt-2 rounded-lg bg-blue-50 px-2.5 py-1.5 text-[11px] font-medium text-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
                              Next Topic Notice: {t.next_topic_info}
                            </p>
                          )}
                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                            <span className="font-mono text-xs text-slate-500">{t.attempts_count} attempt(s)</span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleOpenResults(t.id)}
                                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white dark:bg-blue-700"
                              >
                                Leaderboard / PDF
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiRequest(`/api/admin/tests/${t.id}`, { method: 'DELETE', token });
                                  showNotice('success', `Removed test "${t.title}".`);
                                  void loadAll();
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-600 dark:border-red-900/60"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Remove
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop Table for Tests */}
                    <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white md:block dark:border-slate-800 dark:bg-slate-900">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-800">
                          <tr>
                            <th className="px-4 py-3">Test & Covered Topics</th>
                            <th className="px-4 py-3">Difficulty</th>
                            <th className="px-4 py-3">MCQs</th>
                            <th className="px-4 py-3">Attempts</th>
                            <th className="px-4 py-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {tests.map((t) => (
                            <tr key={t.id}>
                              <td className="px-4 py-3">
                                <p className="font-semibold text-slate-900 dark:text-white">{t.title}</p>
                                <p className="text-xs text-slate-500">
                                  {t.class_name}
                                  {t.board ? ` (${t.board})` : ''} · {t.subject} · {t.covered_topics || t.source}
                                </p>
                                {t.next_topic_info && (
                                  <p className="mt-0.5 text-[11px] text-blue-700 dark:text-blue-400">
                                    Next Topic Notice: {t.next_topic_info}
                                  </p>
                                )}
                              </td>
                              <td className="px-4 py-3 font-mono text-xs uppercase">{t.difficulty}</td>
                              <td className="px-4 py-3 font-mono tabular-nums">{t.total_q}</td>
                              <td className="px-4 py-3 font-mono tabular-nums">{t.attempts_count}</td>
                              <td className="px-4 py-3 text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenResults(t.id)}
                                    className="rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-700"
                                  >
                                    Leaderboard / PDF
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await apiRequest(`/api/admin/tests/${t.id}`, { method: 'DELETE', token });
                                      showNotice('success', `Removed test "${t.title}".`);
                                      void loadAll();
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/60"
                                    title="Remove Test"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    Remove
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {testSubTab === 'ai_once' && (
                  <form
                    onSubmit={handleGenerateOneOffAi}
                    className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      Immediate Bilingual Paper Generator
                    </h3>
                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <input
                        type="text"
                        required
                        placeholder="Test Name"
                        value={oneOffForm.title}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, title: e.target.value })}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                      <select
                        value={oneOffForm.classId}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, classId: e.target.value })}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      >
                        {classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="Or Type New Class/Exam Name"
                        value={oneOffForm.customClassName}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, customClassName: e.target.value })}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                      <SubjectSelector
                        value={oneOffForm.subject}
                        onChange={(val) => setOneOffForm({ ...oneOffForm, subject: val })}
                      />
                    </div>
                    {isSchoolClass7To12Selected(classes, oneOffForm.classId, oneOffForm.customClassName) && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/60 px-3.5 py-2.5 dark:border-blue-900/50 dark:bg-blue-950/20">
                        <span className="text-xs font-bold text-blue-900 dark:text-blue-200">
                          Education Board (Class 7–12)
                        </span>
                        <select
                          value={oneOffForm.board}
                          onChange={(e) => setOneOffForm({ ...oneOffForm, board: e.target.value })}
                          className="rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-bold dark:border-blue-800 dark:bg-slate-950 sm:w-52"
                        >
                          <option value="">All / General Board</option>
                          {BOARD_OPTIONS.map((b) => (
                            <option key={b} value={b}>
                              {b} Board
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <textarea
                      required
                      rows={5}
                      placeholder="Paste numbered topic-wise syllabus (1. Topic A \n 2. Topic B ...)"
                      value={oneOffForm.syllabus}
                      onChange={(e) => setOneOffForm({ ...oneOffForm, syllabus: e.target.value })}
                      className="mt-4 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                    <textarea
                      rows={2}
                      placeholder="Optional PYQ reference / exam pattern..."
                      value={oneOffForm.pyqReference}
                      onChange={(e) => setOneOffForm({ ...oneOffForm, pyqReference: e.target.value })}
                      className="mt-3 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                    <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-6">
                      <select
                        value={oneOffForm.difficulty}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, difficulty: e.target.value })}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                      >
                        {DIFFICULTY_OPTIONS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                      <select
                        value={oneOffForm.topicsPerTest}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, topicsPerTest: e.target.value })}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                      >
                        {TOPIC_COUNT_OPTIONS.map((n) => (
                          <option key={n} value={String(n)}>
                            {n === 100 ? '100 Topics' : `${n} Topic${n > 1 ? 's' : ''}`}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={oneOffForm.questionCount}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, questionCount: e.target.value })}
                        placeholder="MCQs"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                      <input
                        type="number"
                        step="0.5"
                        value={oneOffForm.marksPerQ}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, marksPerQ: e.target.value })}
                        placeholder="+Marks"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                      <input
                        type="number"
                        step="0.25"
                        value={oneOffForm.negMarks}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, negMarks: e.target.value })}
                        placeholder="-Neg"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                      <input
                        type="number"
                        min={5}
                        value={oneOffForm.durationMins}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, durationMins: e.target.value })}
                        placeholder="Mins"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <button
                        type="submit"
                        disabled={aiRunning}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 sm:w-auto"
                      >
                        <Sparkles className="h-4 w-4" />
                        {aiRunning ? 'Generating Bilingual Paper...' : 'Generate & Publish Live Now'}
                      </button>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        1–25 MCQs = 1 server request. Supports book-style Math ($...$), Chemistry ($\ce{'{...}'}$), and 2D structures ([chem:c1ccccc1]).
                      </p>
                    </div>
                  </form>
                )}

                {testSubTab === 'json' && (
                  <form
                    onSubmit={handleImportJson}
                    className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      Manual JSON Test Import
                    </h3>
                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <input
                        type="text"
                        required
                        placeholder="Test Name"
                        value={jsonForm.title}
                        onChange={(e) => setJsonForm({ ...jsonForm, title: e.target.value })}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                      <select
                        value={jsonForm.classId}
                        onChange={(e) => setJsonForm({ ...jsonForm, classId: e.target.value })}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      >
                        {classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="Or Type New Class/Exam Name"
                        value={jsonForm.customClassName}
                        onChange={(e) => setJsonForm({ ...jsonForm, customClassName: e.target.value })}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                      <SubjectSelector
                        value={jsonForm.subject}
                        onChange={(val) => setJsonForm({ ...jsonForm, subject: val })}
                      />
                    </div>
                    {isSchoolClass7To12Selected(classes, jsonForm.classId, jsonForm.customClassName) && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/60 px-3.5 py-2.5 dark:border-blue-900/50 dark:bg-blue-950/20">
                        <span className="text-xs font-bold text-blue-900 dark:text-blue-200">
                          Education Board (Class 7–12)
                        </span>
                        <select
                          value={jsonForm.board}
                          onChange={(e) => setJsonForm({ ...jsonForm, board: e.target.value })}
                          className="rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-bold dark:border-blue-800 dark:bg-slate-950 sm:w-52"
                        >
                          <option value="">All / General Board</option>
                          {BOARD_OPTIONS.map((b) => (
                            <option key={b} value={b}>
                              {b} Board
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <textarea
                      required
                      rows={7}
                      placeholder='[{"en":"...","hi":"...","options_en":["A","B","C","D"],"options_hi":["A","B","C","D"],"ans":0,"explanation":"..."}]'
                      value={jsonForm.jsonText}
                      onChange={(e) => setJsonForm({ ...jsonForm, jsonText: e.target.value })}
                      className="mt-4 w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                    <button
                      type="submit"
                      className="mt-4 w-full rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 sm:w-auto"
                    >
                      Publish JSON Test
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* TAB 4: CLASSES & EXAMS */}
            {tab === 'classes' && (
              <div className="space-y-6">
                <form
                  onSubmit={handleCreateClass}
                  className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900"
                >
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Add New Class or Exam Category
                  </h2>
                  <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <input
                      type="text"
                      required
                      placeholder="Display Name (e.g. BPSC TRE Science)"
                      value={newClass.name}
                      onChange={(e) => setNewClass({ ...newClass, name: e.target.value })}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Short Code (e.g. BPSC-SCI)"
                      value={newClass.code}
                      onChange={(e) => setNewClass({ ...newClass, code: e.target.value })}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-base sm:text-sm uppercase dark:border-slate-700 dark:bg-slate-950"
                    />
                    <input
                      type="text"
                      placeholder="Description"
                      value={newClass.description}
                      onChange={(e) => setNewClass({ ...newClass, description: e.target.value })}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <button
                    type="submit"
                    className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 sm:w-auto"
                  >
                    <FolderPlus className="h-4 w-4" />
                    Add Class / Exam
                  </button>
                </form>

                {/* Mobile Cards for Classes */}
                <div className="space-y-3 md:hidden">
                  {classes.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white">{c.name}</p>
                        <p className="mt-0.5 font-mono text-xs text-slate-500">
                          {c.code} · {c.student_count ?? 0} students · {c.test_count ?? 0} tests
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/classes/${c.id}`, {
                              method: 'PATCH',
                              token,
                              body: { is_active: c.is_active !== 1 },
                            });
                            onRefreshPublicConfig();
                            void loadAll();
                          }}
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700"
                        >
                          {c.is_active === 1 ? 'Active' : 'Disabled'}
                        </button>
                        {(c.student_count ?? 0) === 0 && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/classes/${c.id}`, { method: 'DELETE', token });
                              onRefreshPublicConfig();
                              void loadAll();
                            }}
                            className="p-1.5 text-red-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table for Classes */}
                <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white md:block dark:border-slate-800 dark:bg-slate-900">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-800">
                      <tr>
                        <th className="px-4 py-3">Class / Exam</th>
                        <th className="px-4 py-3">Code</th>
                        <th className="px-4 py-3">Students</th>
                        <th className="px-4 py-3">Tests</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {classes.map((c) => (
                        <tr key={c.id}>
                          <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">{c.name}</td>
                          <td className="px-4 py-3 font-mono text-xs">{c.code}</td>
                          <td className="px-4 py-3 font-mono tabular-nums">{c.student_count ?? 0}</td>
                          <td className="px-4 py-3 font-mono tabular-nums">{c.test_count ?? 0}</td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiRequest(`/api/admin/classes/${c.id}`, {
                                    method: 'PATCH',
                                    token,
                                    body: { is_active: c.is_active !== 1 },
                                  });
                                  onRefreshPublicConfig();
                                  void loadAll();
                                }}
                                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold dark:border-slate-700"
                              >
                                {c.is_active === 1 ? 'Active' : 'Disabled'}
                              </button>
                              {(c.student_count ?? 0) === 0 && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiRequest(`/api/admin/classes/${c.id}`, { method: 'DELETE', token });
                                    onRefreshPublicConfig();
                                    void loadAll();
                                  }}
                                  className="p-1 text-red-600"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 5: STUDENT DATABASE */}
            {tab === 'students' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-1 flex-wrap items-center gap-3">
                    <div className="relative min-w-[200px] flex-1">
                      <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        value={studentQuery}
                        onChange={(e) => setStudentQuery(e.target.value)}
                        placeholder="Search name, email, school, WhatsApp..."
                        className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <select
                      value={studentClassFilter}
                      onChange={(e) => setStudentClassFilter(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="all">All Classes</option>
                      {classes.map((c) => (
                        <option key={c.id} value={String(c.id)}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => exportStudentsToExcel(filteredStudents, settings.branding)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 sm:w-auto whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    Download Excel (.xlsx)
                  </button>
                </div>

                {/* Mobile Cards for Students */}
                <div className="space-y-3 md:hidden">
                  {filteredStudents.length === 0 ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                      No verified students match this filter yet.
                    </div>
                  ) : (
                    filteredStudents.map((s) => (
                      <div
                        key={s.id}
                        className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">{s.name}</p>
                            <p className="text-xs text-slate-500">{s.school} · {s.class_name}</p>
                          </div>
                          <span className="rounded-lg bg-blue-50 px-2 py-0.5 font-mono text-xs font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                            {s.tests_taken} tests
                          </span>
                        </div>
                        <div className="mt-2.5 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                          <p className="truncate">{s.email}</p>
                          <p className="font-mono">WA: {s.whatsapp} · Guardian: {s.guardian_phone}</p>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Desktop Table for Students */}
                <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white md:block dark:border-slate-800 dark:bg-slate-900">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-800">
                      <tr>
                        <th className="px-4 py-3">Student</th>
                        <th className="px-4 py-3">Class</th>
                        <th className="px-4 py-3">Email & WhatsApp</th>
                        <th className="px-4 py-3">Guardian</th>
                        <th className="px-4 py-3">Tests</th>
                        <th className="px-4 py-3">Avg Acc.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredStudents.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                            No verified students match this filter yet.
                          </td>
                        </tr>
                      ) : (
                        filteredStudents.map((s) => (
                          <tr key={s.id}>
                            <td className="px-4 py-3">
                              <p className="font-semibold text-slate-900 dark:text-white">{s.name}</p>
                              <p className="text-xs text-slate-500">{s.school}</p>
                            </td>
                            <td className="px-4 py-3 text-xs font-medium">{s.class_name}</td>
                            <td className="px-4 py-3 text-xs">
                              <p>{s.email}</p>
                              <p className="font-mono text-slate-500">{s.whatsapp}</p>
                            </td>
                            <td className="px-4 py-3 font-mono text-xs">{s.guardian_phone}</td>
                            <td className="px-4 py-3 font-mono tabular-nums">{s.tests_taken}</td>
                            <td className="px-4 py-3 font-mono tabular-nums">{s.avg_accuracy ?? 0}%</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 6: INTEGRATIONS & GOOGLE SCRIPT */}
            {tab === 'integrations' && (
              <div className="space-y-6">
                <form
                  onSubmit={handleSaveSettings}
                  className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900"
                >
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Portal Branding & Google Apps Script Bridge
                  </h2>
                  <div className="mt-4 space-y-4">
                    <div>
                      <label className="mb-1 block text-xs font-semibold">Organization / Olympiad Title</label>
                      <input
                        type="text"
                        value={settings.branding}
                        onChange={(e) => setSettings({ ...settings, branding: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold">
                        Optional Google Apps Script Web App URL (for sending Emails via your Gmail)
                      </label>
                      <input
                        type="url"
                        placeholder="https://script.google.com/macros/s/.../exec"
                        value={settings.appsScriptWebhookUrl}
                        onChange={(e) => setSettings({ ...settings, appsScriptWebhookUrl: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>
                    <button
                      type="submit"
                      className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 sm:w-auto"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Save Configuration
                    </button>
                  </form>

                  <form
                    onSubmit={handleSendTestEmail}
                    className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      Test Email Delivery (Verify Apps Script / Gateway)
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Current Email Mode: <strong className="uppercase text-slate-800 dark:text-slate-200">{gateway.emailMode}</strong>. Save your Apps Script URL above first, then send a 1-click test email.
                    </p>
                    <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                      <input
                        type="email"
                        required
                        placeholder="your-email@gmail.com"
                        value={testEmailTo}
                        onChange={(e) => setTestEmailTo(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                      <button
                        type="submit"
                        disabled={testingEmail}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                      >
                        {testingEmail ? 'Sending...' : 'Send Test Email'}
                      </button>
                    </div>
                  </form>

                {/* Database Persistence & Anti-Reset Cloud Backup */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <HardDrive className="h-5 w-5 text-blue-700 dark:text-blue-400" />
                        <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                          Database Persistence &amp; Cloud Backup (Anti-Reset)
                        </h3>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Storage Mode:{' '}
                        <strong className={storageInfo.isPersistentDisk ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                          {storageInfo.isPersistentDisk ? 'Persistent Disk Active' : 'Temporary Container Disk'}
                        </strong>{' '}
                        · Env Backup URL:{' '}
                        <strong className={storageInfo.appsScriptEnvConfigured ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                          {storageInfo.appsScriptEnvConfigured ? 'Configured in Render Env' : 'Not in Server Env'}
                        </strong>
                      </p>
                      {cloudBackupStatus.lastSyncAt && (
                        <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                          Last Google Drive Cloud Sync: {new Date(cloudBackupStatus.lastSyncAt).toLocaleString('en-IN')}
                        </p>
                      )}
                      {cloudBackupStatus.lastError && (
                        <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                          Last Cloud Sync Note: {cloudBackupStatus.lastError}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      disabled={backupBusy !== null}
                      onClick={() => void handleDownloadBackup()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {backupBusy === 'export' ? 'Exporting...' : 'Download Full Backup (.json)'}
                    </button>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                      <Upload className="h-3.5 w-3.5" />
                      <span>{backupBusy === 'restore' ? 'Restoring...' : 'Restore from .json File'}</span>
                      <input
                        type="file"
                        accept=".json,application/json"
                        disabled={backupBusy !== null}
                        onChange={(e) => void handleRestoreJsonFile(e)}
                        className="hidden"
                      />
                    </label>

                    <button
                      type="button"
                      disabled={backupBusy !== null}
                      onClick={() => void handleCloudSyncNow()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-bold text-white hover:bg-blue-800 disabled:opacity-60"
                    >
                      <Cloud className="h-3.5 w-3.5" />
                      {backupBusy === 'cloud_sync' ? 'Syncing Drive...' : 'Sync Backup to Google Drive'}
                    </button>

                    <button
                      type="button"
                      disabled={backupBusy !== null}
                      onClick={() => void handleCloudRestoreNow()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {backupBusy === 'cloud_restore' ? 'Restoring Drive...' : 'Restore from Google Drive'}
                    </button>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    Tip for Render Free Tier: Deploy the updated <code className="font-mono font-semibold">Code.gs</code> below, add{' '}
                    <code className="font-mono font-semibold">APPS_SCRIPT_WEBHOOK_URL</code> in Render Environment Variables, and enable the 5-minute{' '}
                    <code className="font-mono font-semibold">triggerAeoScheduler</code> trigger in Apps Script. Every generated test &amp; schedule will auto-save to Google Drive and auto-restore on server restart.
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                        Ready-to-Use Google Apps Script (Code.gs — Email + Drive Auto-Backup + Scheduler)
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Paste into script.google.com → Deploy → New deployment (or Manage deployments → Edit → New version) → Web App (Execute as: Me, Who has access: Anyone).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(appsScriptSnippet);
                        showNotice('success', 'Google Apps Script copied to clipboard.');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy Script
                    </button>
                  </div>
                  <pre className="mt-4 overflow-x-auto rounded-xl bg-slate-950 p-4 font-mono text-xs text-emerald-300">
                    {appsScriptSnippet}
                  </pre>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Mobile Native App BOTTOM Navigation Bar for Admin (All 6 Tabs at Bottom) */}
      <nav
        aria-label="Admin Mobile Navigation"
        className="fixed bottom-0 inset-x-0 z-40 grid grid-cols-6 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden dark:border-slate-800 dark:bg-slate-900/95"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[10px] transition-colors ${
                active
                  ? 'font-bold text-blue-700 dark:text-blue-400'
                  : 'font-medium text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate max-w-full px-0.5">{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Results & Export Modal */}
      {resultsModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 p-0 sm:items-center sm:p-4">
          <div className="max-h-[85vh] w-full max-w-4xl overflow-hidden rounded-t-2xl border border-slate-200 bg-white sm:rounded-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800 sm:px-6">
              <div className="min-w-0">
                <h3 className="truncate font-display text-base font-bold text-slate-900 dark:text-white sm:text-lg">
                  {resultsModal.test.title} — Merit List
                </h3>
                <p className="text-xs text-slate-500">
                  {resultsModal.test.class_name} · {resultsModal.results.length} submission(s)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportTestResultsToPdf(settings.branding, resultsModal.test, resultsModal.results)
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-blue-800 sm:px-3"
                >
                  <FileText className="h-3.5 w-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() => exportTestResultsToExcel(resultsModal.test, resultsModal.results)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 sm:px-3"
                >
                  <Download className="h-3.5 w-3.5" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => setResultsModal(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="max-h-[65vh] overflow-y-auto p-4 sm:p-6">
              {resultsModal.results.length === 0 ? (
                <p className="text-center text-sm text-slate-500">No students have submitted this test yet.</p>
              ) : (
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                    <tr>
                      <th className="py-2 pr-2 sm:pr-3">Rank</th>
                      <th className="py-2 pr-2 sm:pr-3">Student</th>
                      <th className="hidden py-2 pr-3 sm:table-cell">Email</th>
                      <th className="py-2 pr-2 sm:pr-3">Score</th>
                      <th className="py-2 pr-2 sm:pr-3">Acc.</th>
                      <th className="hidden py-2 sm:table-cell">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {resultsModal.results.map((r, idx) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-2 font-mono font-bold tabular-nums sm:pr-3">#{r.rank ?? idx + 1}</td>
                        <td className="py-2.5 pr-2 sm:pr-3">
                          <p className="font-semibold text-slate-900 dark:text-white">{r.student_name}</p>
                          <p className="text-[11px] text-slate-500">{r.school}</p>
                        </td>
                        <td className="hidden py-2.5 pr-3 text-xs sm:table-cell">{r.email}</td>
                        <td className="py-2.5 pr-2 font-mono font-semibold tabular-nums sm:pr-3">{r.score}</td>
                        <td className="py-2.5 pr-2 font-mono tabular-nums sm:pr-3">{r.accuracy}%</td>
                        <td className="hidden py-2.5 text-xs sm:table-cell">{r.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
