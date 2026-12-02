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
  MessageSquare,
  PauseCircle,
  Pencil,
  Play,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Share2,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import {
  exportStudentsToExcel,
  exportTestResultsToExcel,
  exportTestResultsToPdf,
} from '../utils/exports';
import { buildWhatsappUrl, formatWaDigits } from '../utils/whatsapp';
import type {
  AdminEditableQuestion,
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
        className={`gloss-input w-full rounded-xl px-3 py-2 text-base sm:text-sm ${className}`}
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
          className="gloss-input w-full rounded-xl border-blue-500/60 px-3 py-2 text-base sm:text-sm dark:border-blue-400/60"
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
  const [diagnosingEngine, setDiagnosingEngine] = useState(false);
  const [engineDiag, setEngineDiag] = useState<{
    ok: boolean;
    keyCount: number;
    latencyMs: number;
    message: string;
    discoveredModels: string[];
  } | null>(null);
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

  // Students filters & action states
  const [studentQuery, setStudentQuery] = useState('');
  const [studentClassFilter, setStudentClassFilter] = useState('all');
  const [confirmDeleteStudentId, setConfirmDeleteStudentId] = useState<number | null>(null);
  const [studentBusyId, setStudentBusyId] = useState<number | null>(null);

  // Paper & Question Editor modal state
  const [paperEditorModal, setPaperEditorModal] = useState<{
    test: AdminTestRecord;
    questions: AdminEditableQuestion[];
  } | null>(null);
  const [editingQuestionId, setEditingQuestionId] = useState<number | null>(null);
  const [questionDraft, setQuestionDraft] = useState<AdminEditableQuestion | null>(null);
  const [savingPaperEdit, setSavingPaperEdit] = useState(false);

  // Direct Student WhatsApp Share modal for tests
  const [shareTestModal, setShareTestModal] = useState<{
    test: AdminTestRecord;
    search: string;
    showAllStudents: boolean;
  } | null>(null);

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

  const handleDiagnoseEngine = async () => {
    setDiagnosingEngine(true);
    try {
      const data = await apiRequest<{
        ok: boolean;
        keyCount: number;
        latencyMs: number;
        message: string;
        discoveredModels: string[];
      }>('/api/admin/engine-diagnostics', { token, timeoutMs: 35000 });
      setEngineDiag(data);
      if (data.ok) {
        showNotice('success', `Question engine online (${data.latencyMs}ms · ${data.keyCount} key).`);
      } else {
        showNotice('error', data.message);
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Diagnostics failed.');
    } finally {
      setDiagnosingEngine(false);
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
      void loadAll();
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

  const handleOpenPaperEditor = async (testId: number) => {
    try {
      const data = await apiRequest<{ test: AdminTestRecord; questions: AdminEditableQuestion[] }>(
        `/api/admin/tests/${testId}/questions`,
        { token }
      );
      setPaperEditorModal(data);
      setEditingQuestionId(null);
      setQuestionDraft(null);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to load paper questions.');
    }
  };

  const handleSaveTestMeta = async () => {
    if (!paperEditorModal) return;
    setSavingPaperEdit(true);
    try {
      const t = paperEditorModal.test;
      await apiRequest(`/api/admin/tests/${t.id}`, {
        method: 'PATCH',
        token,
        body: {
          title: t.title,
          subject: t.subject,
          difficulty: t.difficulty,
          marksPerQ: Number(t.marks_per_q),
          negMarks: Number(t.neg_marks),
          durationMins: Number(t.duration_mins),
        },
      });
      showNotice('success', `Updated test settings for "${t.title}".`);
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to update test.');
    } finally {
      setSavingPaperEdit(false);
    }
  };

  const handleSaveEditedQuestion = async () => {
    if (!questionDraft || !paperEditorModal) return;
    setSavingPaperEdit(true);
    try {
      await apiRequest(`/api/admin/questions/${questionDraft.id}`, {
        method: 'PATCH',
        token,
        body: {
          topic: questionDraft.topic,
          en: questionDraft.en,
          hi: questionDraft.hi,
          options_en: questionDraft.options_en,
          options_hi: questionDraft.options_hi,
          ans: questionDraft.ans,
          explanation_en: questionDraft.explanation_en,
          explanation_hi: questionDraft.explanation_hi,
        },
      });
      setPaperEditorModal((prev) =>
        prev
          ? {
              ...prev,
              questions: prev.questions.map((q) => (q.id === questionDraft.id ? questionDraft : q)),
            }
          : prev
      );
      setEditingQuestionId(null);
      setQuestionDraft(null);
      showNotice('success', 'Question & answer key saved.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to save question.');
    } finally {
      setSavingPaperEdit(false);
    }
  };

  const handleAdminStudentPatch = async (
    studentId: number,
    patch: { classId?: number; resetDeviceLock?: boolean },
    successMsg: string
  ) => {
    setStudentBusyId(studentId);
    try {
      await apiRequest(`/api/admin/students/${studentId}`, {
        method: 'PATCH',
        token,
        body: patch,
      });
      showNotice('success', successMsg);
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not update student.');
    } finally {
      setStudentBusyId(null);
    }
  };

  const handleDeleteStudent = async (studentId: number, studentName: string) => {
    setStudentBusyId(studentId);
    try {
      await apiRequest(`/api/admin/students/${studentId}`, { method: 'DELETE', token });
      setConfirmDeleteStudentId(null);
      showNotice('success', `Removed student "${studentName}".`);
      void loadAll();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not remove student.');
    } finally {
      setStudentBusyId(null);
    }
  };

  const buildTestWhatsappHref = (t: AdminTestRecord, targetStudent?: { name: string; whatsapp: string }) => {
    const greeting = targetStudent ? `Hello ${targetStudent.name},\n\n` : '';
    const text = `${greeting}📝 *${t.title}* (${t.class_name})\nSubject: ${t.subject} | ${t.difficulty}\nQuestions: ${t.total_q} MCQs | Duration: ${t.duration_mins} Mins\n\nAttempt LIVE now on ${settings.branding}:\n${window.location.origin}`;
    return buildWhatsappUrl(targetStudent?.whatsapp, text);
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
      <div className="gloss-panel hidden overflow-hidden rounded-2xl md:block">
        <div className="spectrum-line" />
        <div className="flex items-center justify-between gap-4 p-2">
          <nav className="flex flex-wrap items-center gap-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                    active
                      ? 'gloss-btn-blue'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white'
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
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
              settings.automationPaused ? 'gloss-btn-gold' : 'gloss-btn-emerald'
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
      </div>

      {/* Mobile Compact Mission Control Strip */}
      <div className="gloss-panel flex items-center justify-between gap-3 rounded-2xl px-4 py-3 md:hidden">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-yellow-600 dark:text-yellow-300">
            Admin Mission Control
          </p>
          <p className="font-display text-sm font-extrabold text-slate-900 dark:text-white">
            {navItems.find((n) => n.id === tab)?.label}
          </p>
        </div>
        <button
          type="button"
          onClick={handleToggleAutomationPause}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-bold ${
            settings.automationPaused ? 'gloss-btn-gold' : 'gloss-btn-emerald'
          }`}
        >
          {settings.automationPaused ? <PlayCircle className="h-3.5 w-3.5" /> : <PauseCircle className="h-3.5 w-3.5" />}
          {settings.automationPaused ? 'Paused' : 'Auto Active'}
        </button>
      </div>

      <main className="space-y-6">
        {banner && (
          <div
            className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm font-medium ${
              banner.type === 'success'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200'
                : 'border-red-300 bg-red-50 text-red-900 dark:border-red-500/40 dark:bg-red-500/15 dark:text-red-200'
            }`}
          >
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} className="p-1 opacity-70 hover:opacity-100">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {loading ? (
          <div className="gloss-panel rounded-2xl p-12 text-center text-sm text-slate-500 dark:text-slate-300">
            Loading mission control...
          </div>
        ) : (
          <>
            {/* TAB 1: OVERVIEW & LOGS */}
            {tab === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5 sm:gap-4">
                  {[
                    {
                      label: 'Students',
                      value: metrics.totalStudents,
                      bar: 'bg-blue-500',
                      accent: 'text-blue-700 dark:text-blue-300',
                    },
                    {
                      label: 'Open Tests',
                      value: metrics.liveTests,
                      bar: 'bg-emerald-500',
                      accent: 'text-emerald-700 dark:text-emerald-300',
                    },
                    {
                      label: 'Total Tests',
                      value: metrics.totalTests,
                      bar: 'bg-slate-400 dark:bg-white',
                      accent: 'text-slate-900 dark:text-white',
                    },
                    {
                      label: 'Auto Schedules',
                      value: metrics.activeSchedules,
                      bar: 'bg-yellow-400',
                      accent: 'text-amber-700 dark:text-yellow-300',
                    },
                    {
                      label: 'Submissions',
                      value: metrics.totalAttempts,
                      bar: 'bg-red-500',
                      accent: 'text-red-700 dark:text-red-300',
                    },
                  ].map((kpi) => (
                    <div key={kpi.label} className="gloss-panel overflow-hidden rounded-2xl">
                      <div className={`h-1 ${kpi.bar}`} />
                      <div className="p-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          {kpi.label}
                        </p>
                        <p className={`mt-1.5 font-mono text-2xl font-extrabold tabular-nums ${kpi.accent}`}>
                          {kpi.value}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="gloss-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl px-5 py-4 text-xs">
                  <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-slate-700 dark:text-slate-200">
                    <span>
                      Question Engine:{' '}
                      <strong className={geminiConfigured ? 'text-emerald-600 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'}>
                        {geminiConfigured ? 'Connected' : 'Not Configured'}
                      </strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-400 dark:text-white/25">·</span>
                    <span>
                      Email Alerts:{' '}
                      <strong className="uppercase text-blue-700 dark:text-blue-300">{gateway.emailMode}</strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-400 dark:text-white/25">·</span>
                    <span>
                      WhatsApp: <strong className="text-yellow-700 dark:text-yellow-300">CONTACT NUMBER ONLY</strong>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadAll()}
                    className="gloss-btn-blue inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh Logs
                  </button>
                </div>

                {!storageInfo.isPersistentDisk && !storageInfo.appsScriptEnvConfigured && (
                  <div className="gloss-panel flex flex-col justify-between gap-3 rounded-2xl border-amber-300/80 p-4 text-xs text-amber-950 sm:flex-row sm:items-center dark:border-yellow-400/40 dark:text-yellow-100">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-yellow-300" />
                      <div>
                        <p className="font-bold text-slate-900 dark:text-yellow-200">
                          Temporary Server Disk Detected — Protect Generated Tests &amp; Daily Schedules
                        </p>
                        <p className="mt-0.5 leading-relaxed opacity-90 dark:text-slate-300">
                          Free cloud containers erase local SQLite files when sleeping/restarting. To keep tests &amp; schedules permanently across restarts, set{' '}
                          <code className="font-mono font-bold text-yellow-700 dark:text-yellow-300">APPS_SCRIPT_WEBHOOK_URL</code> in Render Environment Variables (with the Drive Backup script in Setup &amp; Script) or mount a Persistent Disk (<code className="font-mono font-bold text-blue-700 dark:text-blue-300">DB_PATH</code>).
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('integrations')}
                      className="gloss-btn-gold shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold"
                    >
                      Open Backup Setup
                    </button>
                  </div>
                )}

                <div className="gloss-panel rounded-2xl p-5 sm:p-6">
                  <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                    Autonomous Execution Logs
                  </h2>
                  <div className="mt-4 max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-white/10">
                    {logs.length === 0 ? (
                      <p className="py-4 text-sm text-slate-500 dark:text-slate-400">No execution logs recorded yet.</p>
                    ) : (
                      logs.map((l) => (
                        <div key={l.id} className="flex flex-col justify-between gap-1 py-2.5 text-sm sm:flex-row sm:items-start sm:gap-4">
                          <div>
                            <span
                              className={`mr-2 font-mono text-xs font-bold uppercase ${
                                l.status === 'success'
                                  ? 'text-emerald-600 dark:text-emerald-300'
                                  : l.status === 'error'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-blue-600 dark:text-blue-300'
                              }`}
                            >
                              [{l.status}]
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-white">{l.event}</span>
                            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{l.details}</p>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400 sm:text-xs">
                            {new Date(l.created_at).toLocaleString('en-IN')}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="gloss-panel rounded-2xl p-5 sm:p-6">
                  <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                    Email & WhatsApp Outbox Logs
                  </h2>
                  <div className="mt-4 max-h-64 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-slate-500 dark:border-white/15 dark:text-slate-400">
                        <tr>
                          <th className="py-2 pr-3">Channel</th>
                          <th className="py-2 pr-3">Recipient</th>
                          <th className="py-2 pr-3">Subject</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                        {notifications.map((n) => (
                          <tr key={n.id}>
                            <td className="py-2 pr-3 font-mono font-semibold uppercase text-blue-700 dark:text-blue-300">{n.channel}</td>
                            <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">{n.recipient}</td>
                            <td className="py-2 pr-3 font-medium text-slate-900 dark:text-white">{n.subject}</td>
                            <td className="py-2 pr-3 font-mono uppercase text-emerald-700 dark:text-emerald-300">{n.status}</td>
                            <td className="py-2 font-mono text-slate-500 tabular-nums dark:text-slate-400">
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
                  className="gloss-panel overflow-hidden rounded-2xl"
                >
                  <div className="spectrum-line" />
                  <div className="p-5 sm:p-6">
                  <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                    Create Topic-Wise Auto Test Schedule
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Paste numbered topics (1 to 100+). Choose how many topics per test (1, 2, 3, ..., 100) and difficulty (LOW, MEDIUM, HIGH, PYQ). Every test stays open until you delete it, and announces the next upcoming topic automatically.
                  </p>

                  <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Test / Series Name
                      </label>
                      <input
                        type="text"
                        required
                        value={schedForm.title}
                        onChange={(e) => setSchedForm({ ...schedForm, title: e.target.value })}
                        placeholder="e.g. TGT Physics Master Series"
                        className="gloss-input w-full rounded-xl px-3 py-2 text-base sm:text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Select Existing Class / Exam
                      </label>
                      <select
                        value={schedForm.classId}
                        onChange={(e) => setSchedForm({ ...schedForm, classId: e.target.value })}
                        className="gloss-input w-full rounded-xl px-3 py-2 text-base sm:text-sm"
                      >
                        {classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Or Type New Class / Exam Name
                      </label>
                      <input
                        type="text"
                        value={schedForm.customClassName}
                        onChange={(e) => setSchedForm({ ...schedForm, customClassName: e.target.value })}
                        placeholder="Leave blank to use dropdown"
                        className="gloss-input w-full rounded-xl px-3 py-2 text-base sm:text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Subject Name
                      </label>
                      <SubjectSelector
                        value={schedForm.subject}
                        onChange={(val) => setSchedForm({ ...schedForm, subject: val })}
                      />
                    </div>
                  </div>

                  {isSchoolClass7To12Selected(classes, schedForm.classId, schedForm.customClassName) && (
                    <div className="gloss-subpanel mt-4 rounded-xl border-blue-500/35 p-3.5">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <label className="block text-xs font-bold text-blue-700 dark:text-blue-300">
                            Education Board (Class 7–12)
                          </label>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400">
                            Select CBSE, ICSE, or JAC so questions follow that exact board syllabus &amp; pattern.
                          </p>
                        </div>
                        <select
                          value={schedForm.board}
                          onChange={(e) => setSchedForm({ ...schedForm, board: e.target.value })}
                          className="gloss-input rounded-xl border-blue-500/40 px-3 py-2 text-xs font-bold sm:w-56"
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
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Topic-Wise Numbered Syllabus
                        </label>
                        <span className="font-mono text-[11px] font-bold text-blue-700 dark:text-yellow-300">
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
                        className="gloss-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        PYQ Standard & Sample Questions (Optional)
                      </label>
                      <textarea
                        rows={6}
                        value={schedForm.pyqReference}
                        onChange={(e) => setSchedForm({ ...schedForm, pyqReference: e.target.value })}
                        placeholder="Paste 2-3 reference PYQs or exam notes to match the exact exam pattern..."
                        className="gloss-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Difficulty</label>
                      <select
                        value={schedForm.difficulty}
                        onChange={(e) => setSchedForm({ ...schedForm, difficulty: e.target.value })}
                        className="gloss-input w-full rounded-xl px-2.5 py-2 text-xs font-semibold"
                      >
                        {DIFFICULTY_OPTIONS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Topics / Test</label>
                      <select
                        value={schedForm.topicsPerTest}
                        onChange={(e) => setSchedForm({ ...schedForm, topicsPerTest: e.target.value })}
                        className="gloss-input w-full rounded-xl px-2.5 py-2 font-mono text-xs font-semibold"
                      >
                        {TOPIC_COUNT_OPTIONS.map((n) => (
                          <option key={n} value={String(n)}>
                            {n === 100 ? '100 Topics (Full)' : `${n} Topic${n > 1 ? 's' : ''}`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">MCQs / Test</label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={schedForm.questionCount}
                        onChange={(e) => setSchedForm({ ...schedForm, questionCount: e.target.value })}
                        className="gloss-input w-full rounded-xl px-2.5 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-emerald-700 dark:text-emerald-300">+ Marks</label>
                      <input
                        type="number"
                        step="0.5"
                        value={schedForm.marksPerQ}
                        onChange={(e) => setSchedForm({ ...schedForm, marksPerQ: e.target.value })}
                        className="gloss-input w-full rounded-xl px-2.5 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-red-600 dark:text-red-400">- Negative</label>
                      <input
                        type="number"
                        step="0.25"
                        value={schedForm.negMarks}
                        onChange={(e) => setSchedForm({ ...schedForm, negMarks: e.target.value })}
                        className="gloss-input w-full rounded-xl px-2.5 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Exam Time (m)</label>
                      <input
                        type="number"
                        min={5}
                        value={schedForm.durationMins}
                        onChange={(e) => setSchedForm({ ...schedForm, durationMins: e.target.value })}
                        className="gloss-input w-full rounded-xl px-2.5 py-2 font-mono text-xs"
                      />
                    </div>
                  </div>

                  {/* Daily Live Timing Mode Box */}
                  <div className="gloss-subpanel mt-4 rounded-xl p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-xs font-bold text-slate-900 dark:text-white">
                          Daily Test Count &amp; Exact Live Times (Kitne Test Aur Kis Baje Live Honge)
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Set 1 test (e.g. 5:00 PM), 2 tests (e.g. 10:00 AM &amp; 5:00 PM), or any number of daily slots — editable anytime.
                        </p>
                      </div>
                      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-white/10 dark:bg-[#05070d]">
                        <button
                          type="button"
                          onClick={() => setSchedForm({ ...schedForm, scheduleMode: 'custom_times' })}
                          className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                            schedForm.scheduleMode === 'custom_times'
                              ? 'gloss-btn-blue'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Custom Test Times
                        </button>
                        <button
                          type="button"
                          onClick={() => setSchedForm({ ...schedForm, scheduleMode: 'interval' })}
                          className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                            schedForm.scheduleMode === 'interval'
                              ? 'gloss-btn-blue'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Fixed Interval
                        </button>
                      </div>
                    </div>

                    {/* Repeat Days Gap Selector (Daily vs Alternate / Every N Days) */}
                    <div className="gloss-subpanel mt-3 flex flex-col gap-2.5 rounded-xl p-3 sm:flex-row sm:items-center sm:justify-between">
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
                            className="gloss-input rounded-xl px-3 py-1.5 text-xs font-semibold"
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
                              className="gloss-input w-20 rounded-xl px-2.5 py-1.5 font-mono text-xs font-bold"
                            />
                            <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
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
                              className="gloss-subpanel rounded-lg p-1 text-slate-500 hover:text-white"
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
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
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
                              className="gloss-input w-20 rounded-xl px-2.5 py-1.5 font-mono text-xs font-bold"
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
                            className="gloss-btn-blue inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold"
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
                              className="gloss-subpanel flex items-center justify-between gap-2 rounded-xl px-3 py-2"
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
                                    className="gloss-input w-full rounded-lg px-2 py-1 font-mono text-xs font-semibold"
                                  />
                                  <span className="shrink-0 font-mono text-[11px] font-bold text-blue-700 dark:text-yellow-300">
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
                                  className="rounded-lg p-1 text-slate-400 hover:bg-red-500/20 hover:text-red-400"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>

                        <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs dark:border-blue-500/35 dark:bg-blue-500/10">
                          <span className="font-semibold text-blue-900 dark:text-blue-200">
                            {formatRepeatDaysShort(Number(schedForm.repeatEveryDays))} · {Array.from(new Set(schedForm.customTimes.filter(Boolean))).length} test(s) on active day:{' '}
                          </span>
                          <span className="font-mono text-[11px] text-slate-700 dark:text-yellow-300">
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
                            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Start Time</label>
                            <input
                              type="time"
                              value={schedForm.startTime}
                              onChange={(e) => setSchedForm({ ...schedForm, startTime: e.target.value })}
                              className="gloss-input w-full rounded-xl px-2.5 py-2 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">No Test After</label>
                            <input
                              type="time"
                              title="Daily cutoff time (00:00 = 12:00 AM Midnight)"
                              value={schedForm.expireTime}
                              onChange={(e) => setSchedForm({ ...schedForm, expireTime: e.target.value })}
                              className="gloss-input w-full rounded-xl px-2.5 py-2 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Next Test Interval</label>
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
                                className="gloss-input w-full rounded-xl px-2.5 py-2 font-mono text-xs font-semibold"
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
                                  className="gloss-input w-full rounded-xl px-2 py-2 font-mono text-xs"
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
                                  className="gloss-subpanel rounded-xl px-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
                                  title="Back to presets"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs dark:border-blue-500/35 dark:bg-blue-500/10">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-blue-900 dark:text-blue-200">
                              {formatRepeatDaysShort(Number(schedForm.repeatEveryDays))} · {previewDailySlots.length} test(s)/active day ({formatIntervalLabel(schedIntervalNum)})
                            </span>
                            <span className="font-mono text-[11px] text-blue-700 dark:text-yellow-300">
                              TZ: {schedForm.timezone} ·{' '}
                              {schedForm.expireTime === '00:00'
                                ? 'No tests after 12:00 AM Midnight'
                                : `Stops after ${schedForm.expireTime}`}
                            </span>
                          </div>
                          <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
                            {previewDailySlots.join(' → ')} →{' '}
                            <span className="font-semibold text-blue-800 dark:text-emerald-300">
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
                    className="gloss-btn-blue mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold sm:w-auto"
                  >
                    <Plus className="h-4 w-4" />
                    Save &amp; Arm Topic-Wise Schedule
                  </button>
                  </div>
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
                        className="gloss-panel rounded-2xl p-5"
                      >
                        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-blue-700 dark:text-blue-300">
                              {sc.class_name}
                              {sc.board ? ` (${sc.board})` : ''} · {sc.subject} · {timingBadge} · Topic {currentIdx + 1}{' '}
                              of {totalTopics}
                            </p>
                            <h3 className="mt-0.5 font-display text-base font-extrabold text-slate-900 dark:text-white">
                              {sc.title}
                            </h3>
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                              Next Topic in Queue:{' '}
                              <strong className="text-yellow-700 dark:text-yellow-300">
                                #{currentIdx + 1}. {upcomingTopic}
                              </strong>
                            </p>
                            <p className="mt-1.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                              {sc.question_count} MCQs · +{sc.marks_per_q}/-{sc.neg_marks} · {sc.duration_mins} mins ·
                              Next Run: {new Date(sc.next_run_at).toLocaleString('en-IN')}
                            </p>
                            {sc.last_error && (
                              <p className="mt-1 text-xs font-semibold text-red-600 dark:text-red-400">
                                Last error: {sc.last_error}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenEditSchedule(sc)}
                              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                                isEditingThis
                                  ? 'gloss-btn-blue'
                                  : 'gloss-subpanel text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10'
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
                              className="gloss-input rounded-xl px-2.5 py-1.5 text-xs font-semibold"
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
                                className="gloss-input rounded-xl px-2.5 py-1.5 font-mono text-xs font-semibold"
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
                              className="gloss-input rounded-xl px-2.5 py-1.5 font-mono text-xs font-semibold"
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
                              className="gloss-input rounded-xl px-2.5 py-1.5 text-xs font-semibold"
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
                              className="gloss-btn-emerald inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold disabled:opacity-50 whitespace-nowrap"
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
                              className="gloss-subpanel rounded-xl p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handlePatchSchedule(sc.id, { is_active: sc.is_active !== 1 })}
                              className="gloss-subpanel rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
                            >
                              {sc.is_active === 1 ? 'Pause' : 'Resume'}
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleDeleteSchedule(sc.id)}
                              className="gloss-btn-crimson rounded-xl p-1.5"
                              title="Delete Schedule"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {isEditingThis && (
                          <form
                            onSubmit={(e) => void handleSaveScheduleEdit(e, sc.id)}
                            className="gloss-subpanel mt-4 space-y-4 rounded-2xl border-blue-500/35 p-4"
                          >
                            <div className="flex items-center justify-between">
                              <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                                <Clock className="h-3.5 w-3.5" />
                                Edit Schedule Settings &amp; Live Timings
                              </h4>
                              <button
                                type="button"
                                onClick={() => setEditingScheduleId(null)}
                                className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-300 dark:hover:text-white"
                              >
                                Cancel
                              </button>
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Test / Series Name</label>
                                <input
                                  type="text"
                                  required
                                  value={editForm.title}
                                  onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                                  className="gloss-input w-full rounded-xl px-3 py-2 text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Class / Exam</label>
                                <select
                                  value={editForm.classId}
                                  onChange={(e) => setEditForm({ ...editForm, classId: e.target.value })}
                                  className="gloss-input w-full rounded-xl px-3 py-2 text-xs"
                                >
                                  {classes.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Or New Class/Exam</label>
                                <input
                                  type="text"
                                  value={editForm.customClassName}
                                  onChange={(e) => setEditForm({ ...editForm, customClassName: e.target.value })}
                                  placeholder="Optional"
                                  className="gloss-input w-full rounded-xl px-3 py-2 text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Subject</label>
                                <SubjectSelector
                                  value={editForm.subject}
                                  onChange={(val) => setEditForm({ ...editForm, subject: val })}
                                />
                              </div>
                            </div>

                            {isSchoolClass7To12Selected(classes, editForm.classId, editForm.customClassName) && (
                              <div className="gloss-subpanel flex flex-wrap items-center justify-between gap-2 rounded-xl border-blue-500/35 px-3 py-2">
                                <span className="text-xs font-bold text-blue-700 dark:text-blue-300">
                                  Education Board (Class 7–12)
                                </span>
                                <select
                                  value={editForm.board}
                                  onChange={(e) => setEditForm({ ...editForm, board: e.target.value })}
                                  className="gloss-input rounded-xl px-3 py-1.5 text-xs font-bold"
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
                                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Topic-Wise Syllabus</label>
                                <textarea
                                  required
                                  rows={3}
                                  value={editForm.syllabus}
                                  onChange={(e) => setEditForm({ ...editForm, syllabus: e.target.value })}
                                  className="gloss-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">PYQ / Notes (Optional)</label>
                                <textarea
                                  rows={3}
                                  value={editForm.pyqReference}
                                  onChange={(e) => setEditForm({ ...editForm, pyqReference: e.target.value })}
                                  className="gloss-input w-full rounded-xl px-3 py-2 text-xs"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Difficulty</label>
                                <select
                                  value={editForm.difficulty}
                                  onChange={(e) => setEditForm({ ...editForm, difficulty: e.target.value })}
                                  className="gloss-input w-full rounded-xl px-2.5 py-1.5 text-xs font-semibold"
                                >
                                  {DIFFICULTY_OPTIONS.map((d) => (
                                    <option key={d} value={d}>
                                      {d}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Topics / Test</label>
                                <select
                                  value={editForm.topicsPerTest}
                                  onChange={(e) => setEditForm({ ...editForm, topicsPerTest: e.target.value })}
                                  className="gloss-input w-full rounded-xl px-2.5 py-1.5 font-mono text-xs font-semibold"
                                >
                                  {TOPIC_COUNT_OPTIONS.map((n) => (
                                    <option key={n} value={String(n)}>
                                      {n === 100 ? '100 Topics' : `${n} Topic${n > 1 ? 's' : ''}`}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">MCQs / Test</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  value={editForm.questionCount}
                                  onChange={(e) => setEditForm({ ...editForm, questionCount: e.target.value })}
                                  className="gloss-input w-full rounded-xl px-2.5 py-1.5 font-mono text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-emerald-700 dark:text-emerald-300">+ Marks</label>
                                <input
                                  type="number"
                                  step="0.5"
                                  value={editForm.marksPerQ}
                                  onChange={(e) => setEditForm({ ...editForm, marksPerQ: e.target.value })}
                                  className="gloss-input w-full rounded-xl px-2.5 py-1.5 font-mono text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-red-600 dark:text-red-400">- Neg</label>
                                <input
                                  type="number"
                                  step="0.25"
                                  value={editForm.negMarks}
                                  onChange={(e) => setEditForm({ ...editForm, negMarks: e.target.value })}
                                  className="gloss-input w-full rounded-xl px-2.5 py-1.5 font-mono text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Duration (m)</label>
                                <input
                                  type="number"
                                  min={5}
                                  value={editForm.durationMins}
                                  onChange={(e) => setEditForm({ ...editForm, durationMins: e.target.value })}
                                  className="gloss-input w-full rounded-xl px-2.5 py-1.5 font-mono text-xs"
                                />
                              </div>
                            </div>

                            {/* Edit Daily Live Times */}
                            <div className="gloss-subpanel rounded-xl p-3.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-bold text-slate-900 dark:text-white">
                                  Edit Daily Live Times
                                </span>
                                <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 dark:border-white/10 dark:bg-[#05070d]">
                                  <button
                                    type="button"
                                    onClick={() => setEditForm({ ...editForm, scheduleMode: 'custom_times' })}
                                    className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                                      editForm.scheduleMode === 'custom_times'
                                        ? 'gloss-btn-blue'
                                        : 'text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    Custom Test Times
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditForm({ ...editForm, scheduleMode: 'interval' })}
                                    className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                                      editForm.scheduleMode === 'interval'
                                        ? 'gloss-btn-blue'
                                        : 'text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    Fixed Interval
                                  </button>
                                </div>
                              </div>

                              <div className="gloss-subpanel mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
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
                                    className="gloss-input rounded-xl px-2.5 py-1 text-xs font-semibold"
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
                                      className="gloss-input w-16 rounded-lg px-2 py-1 font-mono text-xs font-bold"
                                    />
                                    <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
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
                                      className="gloss-subpanel rounded-lg p-1 text-slate-500 dark:text-slate-300"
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
                                        className="gloss-input w-20 rounded-xl px-2.5 py-1 font-mono text-xs font-bold"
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
                                      className="gloss-btn-blue inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-bold"
                                    >
                                      <Plus className="h-3.5 w-3.5" />
                                      Add Time
                                    </button>
                                  </div>
                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                                    {editForm.customTimes.map((tVal, idx) => (
                                      <div
                                        key={idx}
                                        className="gloss-subpanel flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5"
                                      >
                                        <div className="min-w-0 flex-1">
                                          <span className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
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
                                              className="gloss-input w-full rounded-lg px-1.5 py-0.5 font-mono text-xs"
                                            />
                                            <span className="shrink-0 font-mono text-[10px] font-bold text-blue-700 dark:text-yellow-300">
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
                                            className="p-1 text-slate-400 hover:text-red-400"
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
                                      className="gloss-input w-full rounded-xl px-2.5 py-1.5 font-mono text-xs"
                                    />
                                  </div>
                                  <div>
                                    <label className="mb-1 block text-xs font-semibold">No Test After</label>
                                    <input
                                      type="time"
                                      value={editForm.expireTime}
                                      onChange={(e) => setEditForm({ ...editForm, expireTime: e.target.value })}
                                      className="gloss-input w-full rounded-xl px-2.5 py-1.5 font-mono text-xs"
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
                                      className="gloss-input w-full rounded-xl px-2.5 py-1.5 font-mono text-xs"
                                    />
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="submit"
                                disabled={savingEdit}
                                className="gloss-btn-blue inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-60"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {savingEdit ? 'Saving...' : 'Save Schedule Changes'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingScheduleId(null)}
                                className="gloss-subpanel rounded-xl px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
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
                  <div className="gloss-subpanel flex max-w-full items-center gap-1 overflow-x-auto rounded-xl p-1 no-scrollbar">
                    {[
                      { id: 'list' as const, label: 'All Published Tests' },
                      { id: 'ai_once' as const, label: 'Generate Test Now' },
                      { id: 'json' as const, label: 'Manual JSON Import' },
                    ].map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setTestSubTab(sub.id)}
                        className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                          testSubTab === sub.id
                            ? 'gloss-btn-blue'
                            : 'text-slate-600 dark:text-slate-300 dark:hover:text-white'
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
                          className="gloss-panel rounded-2xl p-4"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-blue-700 dark:text-blue-300">
                                {t.class_name}
                                {t.board ? ` (${t.board})` : ''} · {t.subject} · {t.difficulty}
                              </p>
                              <h3 className="mt-0.5 font-display text-base font-extrabold text-slate-900 dark:text-white">
                                {t.title}
                              </h3>
                              {t.covered_topics && (
                                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-300">{t.covered_topics}</p>
                              )}
                            </div>
                            <span className="gloss-subpanel shrink-0 rounded-lg px-2 py-1 font-mono text-xs font-bold text-slate-800 dark:text-white">
                              {t.total_q} Q
                            </span>
                          </div>
                          {t.next_topic_info && (
                            <p className="mt-2 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-medium text-blue-800 dark:border-blue-500/35 dark:bg-blue-500/15 dark:text-blue-200">
                              Next Topic Notice: {t.next_topic_info}
                            </p>
                          )}
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-white/10">
                            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{t.attempts_count} attempt(s)</span>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setShareTestModal({ test: t, search: '', showAllStudents: false })}
                                className="gloss-btn-emerald inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                              >
                                <Share2 className="h-3.5 w-3.5" />
                                Share
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleOpenPaperEditor(t.id)}
                                className="gloss-btn-blue inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Edit Qs
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleOpenResults(t.id)}
                                className="gloss-btn-gold rounded-xl px-3 py-1.5 text-xs font-bold"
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
                                className="gloss-btn-crimson inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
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
                    <div className="gloss-panel hidden overflow-x-auto rounded-2xl md:block">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-white/15 dark:text-slate-400">
                          <tr>
                            <th className="px-4 py-3">Test & Covered Topics</th>
                            <th className="px-4 py-3">Difficulty</th>
                            <th className="px-4 py-3">MCQs</th>
                            <th className="px-4 py-3">Attempts</th>
                            <th className="px-4 py-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                          {tests.map((t) => (
                            <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.03]">
                              <td className="px-4 py-3">
                                <p className="font-bold text-slate-900 dark:text-white">{t.title}</p>
                                <p className="text-xs text-slate-500 dark:text-slate-300">
                                  {t.class_name}
                                  {t.board ? ` (${t.board})` : ''} · {t.subject} · {t.covered_topics || t.source}
                                </p>
                                {t.next_topic_info && (
                                  <p className="mt-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300">
                                    Next Topic Notice: {t.next_topic_info}
                                  </p>
                                )}
                              </td>
                              <td className="px-4 py-3 font-mono text-xs font-bold uppercase text-yellow-700 dark:text-yellow-300">{t.difficulty}</td>
                              <td className="px-4 py-3 font-mono font-bold tabular-nums text-slate-900 dark:text-white">{t.total_q}</td>
                              <td className="px-4 py-3 font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{t.attempts_count}</td>
                              <td className="px-4 py-3 text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setShareTestModal({ test: t, search: '', showAllStudents: false })}
                                    className="gloss-btn-emerald inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                                  >
                                    <Share2 className="h-3.5 w-3.5" />
                                    WhatsApp
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenPaperEditor(t.id)}
                                    className="gloss-btn-blue inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                    Edit Paper
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenResults(t.id)}
                                    className="gloss-btn-gold rounded-xl px-2.5 py-1.5 text-xs font-bold"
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
                                    className="gloss-btn-crimson inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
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
                    className="gloss-panel overflow-hidden rounded-2xl"
                  >
                    <div className="spectrum-line" />
                    <div className="p-5 sm:p-6">
                    <h3 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                      Immediate Bilingual Paper Generator
                    </h3>
                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <input
                        type="text"
                        required
                        placeholder="Test Name"
                        value={oneOffForm.title}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, title: e.target.value })}
                        className="gloss-input rounded-xl px-3 py-2 text-base sm:text-sm"
                      />
                      <select
                        value={oneOffForm.classId}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, classId: e.target.value })}
                        className="gloss-input rounded-xl px-3 py-2 text-base sm:text-sm"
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
                        className="gloss-input rounded-xl px-3 py-2 text-base sm:text-sm"
                      />
                      <SubjectSelector
                        value={oneOffForm.subject}
                        onChange={(val) => setOneOffForm({ ...oneOffForm, subject: val })}
                      />
                    </div>
                    {isSchoolClass7To12Selected(classes, oneOffForm.classId, oneOffForm.customClassName) && (
                      <div className="gloss-subpanel mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border-blue-500/35 px-3.5 py-2.5">
                        <span className="text-xs font-bold text-blue-700 dark:text-blue-300">
                          Education Board (Class 7–12)
                        </span>
                        <select
                          value={oneOffForm.board}
                          onChange={(e) => setOneOffForm({ ...oneOffForm, board: e.target.value })}
                          className="gloss-input rounded-xl px-3 py-1.5 text-xs font-bold sm:w-52"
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
                      className="gloss-input mt-4 w-full rounded-xl px-3 py-2 font-mono text-xs"
                    />
                    <textarea
                      rows={2}
                      placeholder="Optional PYQ reference / exam pattern..."
                      value={oneOffForm.pyqReference}
                      onChange={(e) => setOneOffForm({ ...oneOffForm, pyqReference: e.target.value })}
                      className="gloss-input mt-3 w-full rounded-xl px-3 py-2 text-xs"
                    />
                    <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-6">
                      <select
                        value={oneOffForm.difficulty}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, difficulty: e.target.value })}
                        className="gloss-input rounded-xl px-3 py-2 text-xs font-semibold"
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
                        className="gloss-input rounded-xl px-2.5 py-2 font-mono text-xs font-semibold"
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
                        className="gloss-input rounded-xl px-3 py-2 font-mono text-xs"
                      />
                      <input
                        type="number"
                        step="0.5"
                        value={oneOffForm.marksPerQ}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, marksPerQ: e.target.value })}
                        placeholder="+Marks"
                        className="gloss-input rounded-xl px-3 py-2 font-mono text-xs"
                      />
                      <input
                        type="number"
                        step="0.25"
                        value={oneOffForm.negMarks}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, negMarks: e.target.value })}
                        placeholder="-Neg"
                        className="gloss-input rounded-xl px-3 py-2 font-mono text-xs"
                      />
                      <input
                        type="number"
                        min={5}
                        value={oneOffForm.durationMins}
                        onChange={(e) => setOneOffForm({ ...oneOffForm, durationMins: e.target.value })}
                        placeholder="Mins"
                        className="gloss-input rounded-xl px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <button
                        type="submit"
                        disabled={aiRunning}
                        className="gloss-btn-emerald inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold disabled:opacity-60 sm:w-auto"
                      >
                        <Sparkles className="h-4 w-4" />
                        {aiRunning ? 'Generating Bilingual Paper...' : 'Generate & Publish Live Now'}
                      </button>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        1–25 MCQs = 1 server request. Supports book-style Math ($...$), Chemistry ($\ce{'{...}'}$), and 2D structures ([chem:c1ccccc1]).
                      </p>
                    </div>
                    </div>
                  </form>
                )}

                {testSubTab === 'json' && (
                  <form
                    onSubmit={handleImportJson}
                    className="gloss-panel overflow-hidden rounded-2xl"
                  >
                    <div className="spectrum-line" />
                    <div className="p-5 sm:p-6">
                    <h3 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                      Manual JSON Test Import
                    </h3>
                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <input
                        type="text"
                        required
                        placeholder="Test Name"
                        value={jsonForm.title}
                        onChange={(e) => setJsonForm({ ...jsonForm, title: e.target.value })}
                        className="gloss-input rounded-xl px-3 py-2 text-base sm:text-sm"
                      />
                      <select
                        value={jsonForm.classId}
                        onChange={(e) => setJsonForm({ ...jsonForm, classId: e.target.value })}
                        className="gloss-input rounded-xl px-3 py-2 text-base sm:text-sm"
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
                        className="gloss-input rounded-xl px-3 py-2 text-base sm:text-sm"
                      />
                      <SubjectSelector
                        value={jsonForm.subject}
                        onChange={(val) => setJsonForm({ ...jsonForm, subject: val })}
                      />
                    </div>
                    {isSchoolClass7To12Selected(classes, jsonForm.classId, jsonForm.customClassName) && (
                      <div className="gloss-subpanel mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border-blue-500/35 px-3.5 py-2.5">
                        <span className="text-xs font-bold text-blue-700 dark:text-blue-300">
                          Education Board (Class 7–12)
                        </span>
                        <select
                          value={jsonForm.board}
                          onChange={(e) => setJsonForm({ ...jsonForm, board: e.target.value })}
                          className="gloss-input rounded-xl px-3 py-1.5 text-xs font-bold sm:w-52"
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
                      className="gloss-input mt-4 w-full rounded-xl p-3 font-mono text-xs"
                    />
                    <button
                      type="submit"
                      className="gloss-btn-blue mt-4 w-full rounded-xl px-5 py-2.5 text-sm font-bold sm:w-auto"
                    >
                      Publish JSON Test
                    </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {/* TAB 4: CLASSES & EXAMS */}
            {tab === 'classes' && (
              <div className="space-y-6">
                <form
                  onSubmit={handleCreateClass}
                  className="gloss-panel overflow-hidden rounded-2xl"
                >
                  <div className="spectrum-line" />
                  <div className="p-5 sm:p-6">
                  <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                    Add New Class or Exam Category
                  </h2>
                  <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <input
                      type="text"
                      required
                      placeholder="Display Name (e.g. BPSC TRE Science)"
                      value={newClass.name}
                      onChange={(e) => setNewClass({ ...newClass, name: e.target.value })}
                      className="gloss-input rounded-xl px-3 py-2 text-base sm:text-sm"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Short Code (e.g. BPSC-SCI)"
                      value={newClass.code}
                      onChange={(e) => setNewClass({ ...newClass, code: e.target.value })}
                      className="gloss-input rounded-xl px-3 py-2 font-mono text-base sm:text-sm uppercase"
                    />
                    <input
                      type="text"
                      placeholder="Description"
                      value={newClass.description}
                      onChange={(e) => setNewClass({ ...newClass, description: e.target.value })}
                      className="gloss-input rounded-xl px-3 py-2 text-base sm:text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    className="gloss-btn-blue mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold sm:w-auto"
                  >
                    <FolderPlus className="h-4 w-4" />
                    Add Class / Exam
                  </button>
                  </div>
                </form>

                {/* Mobile Cards for Classes */}
                <div className="space-y-3 md:hidden">
                  {classes.map((c) => (
                    <div
                      key={c.id}
                      className="gloss-panel flex items-center justify-between gap-3 rounded-2xl p-4"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white">{c.name}</p>
                        <p className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-300">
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
                          className={`rounded-xl px-2.5 py-1.5 text-xs font-bold ${
                            c.is_active === 1
                              ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : 'gloss-subpanel text-slate-500 dark:text-slate-400'
                          }`}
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
                            className="p-1.5 text-red-600 dark:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table for Classes */}
                <div className="gloss-panel hidden overflow-x-auto rounded-2xl md:block">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-white/15 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-3">Class / Exam</th>
                        <th className="px-4 py-3">Code</th>
                        <th className="px-4 py-3">Students</th>
                        <th className="px-4 py-3">Tests</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                      {classes.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.03]">
                          <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">{c.name}</td>
                          <td className="px-4 py-3 font-mono text-xs text-blue-700 dark:text-blue-300">{c.code}</td>
                          <td className="px-4 py-3 font-mono font-bold tabular-nums text-slate-800 dark:text-white">{c.student_count ?? 0}</td>
                          <td className="px-4 py-3 font-mono font-bold tabular-nums text-yellow-700 dark:text-yellow-300">{c.test_count ?? 0}</td>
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
                                className={`rounded-xl px-2.5 py-1 text-xs font-bold ${
                                  c.is_active === 1
                                    ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                                    : 'gloss-subpanel text-slate-500 dark:text-slate-400'
                                }`}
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
                                  className="p-1 text-red-600 hover:text-red-400 dark:text-red-400"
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
                <div className="gloss-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
                  <div className="flex flex-1 flex-wrap items-center gap-3">
                    <div className="relative min-w-[200px] flex-1">
                      <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        value={studentQuery}
                        onChange={(e) => setStudentQuery(e.target.value)}
                        placeholder="Search name, email, school, WhatsApp..."
                        className="gloss-input w-full rounded-xl py-2 pl-9 pr-3 text-base sm:text-sm"
                      />
                    </div>
                    <select
                      value={studentClassFilter}
                      onChange={(e) => setStudentClassFilter(e.target.value)}
                      className="gloss-input rounded-xl px-3 py-2 text-base sm:text-sm"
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
                    className="gloss-btn-emerald inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold sm:w-auto whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    Download Excel (.xlsx)
                  </button>
                </div>

                {/* Mobile Cards for Students */}
                <div className="space-y-3 md:hidden">
                  {filteredStudents.length === 0 ? (
                    <div className="gloss-panel rounded-2xl p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                      No verified students match this filter yet.
                    </div>
                  ) : (
                    filteredStudents.map((s) => {
                      const waDigits = s.whatsapp.replace(/\D/g, '');
                      const busy = studentBusyId === s.id;
                      return (
                        <div key={s.id} className="gloss-panel rounded-2xl p-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-3">
                              {s.photo_data ? (
                                <img
                                  src={s.photo_data}
                                  alt={s.name}
                                  className="h-11 w-11 shrink-0 rounded-xl border border-blue-400/50 object-cover"
                                />
                              ) : (
                                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-blue-500/20 font-display text-sm font-bold text-blue-300">
                                  {s.name.slice(0, 1).toUpperCase()}
                                </span>
                              )}
                              <div className="min-w-0">
                                <p className="truncate font-bold text-slate-900 dark:text-white">{s.name}</p>
                                <p className="truncate text-xs text-slate-500 dark:text-slate-300">{s.school}</p>
                              </div>
                            </div>
                            <span className="rounded-lg border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-xs font-bold text-blue-700 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300">
                              {s.tests_taken} tests
                            </span>
                          </div>
                          <div className="mt-2.5 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                            <p className="truncate">{s.email}</p>
                            <p className="font-mono text-emerald-700 dark:text-emerald-300">WA: {s.whatsapp} · Guardian: {s.guardian_phone}</p>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
                            <select
                              value={s.class_id}
                              disabled={busy}
                              onChange={(e) =>
                                void handleAdminStudentPatch(
                                  s.id,
                                  { classId: Number(e.target.value) },
                                  `Updated class track for ${s.name}.`
                                )
                              }
                              className="gloss-input rounded-xl px-2.5 py-1.5 text-xs font-semibold"
                            >
                              {classes.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>

                            {waDigits.length >= 10 && (
                              <a
                                href={`https://wa.me/${waDigits.length === 10 ? `91${waDigits}` : waDigits}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="gloss-btn-emerald inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                              >
                                <MessageSquare className="h-3.5 w-3.5" />
                                Chat
                              </a>
                            )}

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleAdminStudentPatch(
                                  s.id,
                                  { resetDeviceLock: true },
                                  `Device lock reset for ${s.name}.`
                                )
                              }
                              className="gloss-btn-gold inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                            >
                              <Unlock className="h-3.5 w-3.5" />
                              Unlock Device
                            </button>

                            {confirmDeleteStudentId === s.id ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDeleteStudent(s.id, s.name)}
                                className="gloss-btn-crimson rounded-xl px-2.5 py-1.5 text-xs font-extrabold"
                              >
                                Confirm Remove?
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmDeleteStudentId(s.id)}
                                className="gloss-btn-crimson inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table for Students */}
                <div className="gloss-panel hidden overflow-x-auto rounded-2xl md:block">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-white/15 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-3">Student</th>
                        <th className="px-4 py-3">Class Track</th>
                        <th className="px-4 py-3">Email & WhatsApp</th>
                        <th className="px-4 py-3">Guardian</th>
                        <th className="px-4 py-3">Tests / Acc.</th>
                        <th className="px-4 py-3 text-right">Controls</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                      {filteredStudents.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                            No verified students match this filter yet.
                          </td>
                        </tr>
                      ) : (
                        filteredStudents.map((s) => {
                          const waDigits = s.whatsapp.replace(/\D/g, '');
                          const busy = studentBusyId === s.id;
                          return (
                            <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.03]">
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-3">
                                  {s.photo_data ? (
                                    <img
                                      src={s.photo_data}
                                      alt={s.name}
                                      className="h-9 w-9 shrink-0 rounded-xl border border-blue-400/50 object-cover"
                                    />
                                  ) : (
                                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-blue-500/20 font-display text-xs font-bold text-blue-300">
                                      {s.name.slice(0, 1).toUpperCase()}
                                    </span>
                                  )}
                                  <div>
                                    <p className="font-bold text-slate-900 dark:text-white">{s.name}</p>
                                    <p className="text-xs text-slate-500 dark:text-slate-300">{s.school}</p>
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <select
                                  value={s.class_id}
                                  disabled={busy}
                                  onChange={(e) =>
                                    void handleAdminStudentPatch(
                                      s.id,
                                      { classId: Number(e.target.value) },
                                      `Updated class track for ${s.name}.`
                                    )
                                  }
                                  className="gloss-input rounded-xl px-2.5 py-1 text-xs font-semibold"
                                >
                                  {classes.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="px-4 py-3 text-xs">
                                <p className="text-slate-800 dark:text-slate-200">{s.email}</p>
                                <div className="mt-0.5 flex items-center gap-2">
                                  <span className="font-mono text-emerald-700 dark:text-emerald-300">{s.whatsapp}</span>
                                  {waDigits.length >= 10 && (
                                    <a
                                      href={`https://wa.me/${waDigits.length === 10 ? `91${waDigits}` : waDigits}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="font-bold text-emerald-500 hover:underline"
                                    >
                                      Chat
                                    </a>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">{s.guardian_phone}</td>
                              <td className="px-4 py-3 font-mono font-bold tabular-nums">
                                <span className="text-white">{s.tests_taken}</span>{' '}
                                <span className="text-xs text-yellow-400">({s.avg_accuracy ?? 0}%)</span>
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleAdminStudentPatch(
                                        s.id,
                                        { resetDeviceLock: true },
                                        `Device lock cleared for ${s.name}.`
                                      )
                                    }
                                    title="Allow login on another device"
                                    className="gloss-btn-gold inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                                  >
                                    <Unlock className="h-3.5 w-3.5" />
                                    Unlock
                                  </button>
                                  {confirmDeleteStudentId === s.id ? (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleDeleteStudent(s.id, s.name)}
                                      className="gloss-btn-crimson rounded-xl px-2.5 py-1.5 text-xs font-extrabold"
                                    >
                                      Confirm?
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => setConfirmDeleteStudentId(s.id)}
                                      className="gloss-btn-crimson inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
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
                  className="gloss-panel overflow-hidden rounded-2xl"
                >
                  <div className="spectrum-line" />
                  <div className="p-5 sm:p-6">
                  <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                    Portal Branding & Google Apps Script Bridge
                  </h2>
                  <div className="mt-4 space-y-4">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">Organization / Olympiad Title</label>
                      <input
                        type="text"
                        value={settings.branding}
                        onChange={(e) => setSettings({ ...settings, branding: e.target.value })}
                        className="gloss-input w-full rounded-xl px-3 py-2 text-base sm:text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Optional Google Apps Script Web App URL (for sending Emails via your Gmail)
                      </label>
                      <input
                        type="url"
                        placeholder="https://script.google.com/macros/s/.../exec"
                        value={settings.appsScriptWebhookUrl}
                        onChange={(e) => setSettings({ ...settings, appsScriptWebhookUrl: e.target.value })}
                        className="gloss-input w-full rounded-xl px-3 py-2 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="gloss-btn-blue mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold sm:w-auto"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Save Configuration
                  </button>
                  </div>
                </form>

                <form
                  onSubmit={handleSendTestEmail}
                  className="gloss-panel rounded-2xl p-5 sm:p-6"
                >
                  <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                    Test Email Delivery (Verify Apps Script / Gateway)
                  </h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Current Email Mode: <strong className="uppercase text-blue-700 dark:text-blue-300">{gateway.emailMode}</strong>. Save your Apps Script URL above first, then send a 1-click test email.
                  </p>
                  <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                    <input
                      type="email"
                      required
                      placeholder="your-email@gmail.com"
                      value={testEmailTo}
                      onChange={(e) => setTestEmailTo(e.target.value)}
                      className="gloss-input flex-1 rounded-xl px-3 py-2 text-base sm:text-sm"
                    />
                    <button
                      type="submit"
                      disabled={testingEmail}
                      className="gloss-btn-emerald inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold disabled:opacity-60"
                    >
                      {testingEmail ? 'Sending...' : 'Send Test Email'}
                    </button>
                  </div>
                </form>

                <div className="gloss-panel rounded-2xl p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                        Question Engine Live Health Check
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Verify server API key connectivity, response speed, and active model availability.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={diagnosingEngine}
                      onClick={() => void handleDiagnoseEngine()}
                      className="gloss-btn-blue inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold disabled:opacity-60"
                    >
                      <Activity className="h-4 w-4" />
                      {diagnosingEngine ? 'Testing Engine...' : 'Test Question Engine'}
                    </button>
                  </div>
                  {engineDiag && (
                    <div
                      className={`mt-4 rounded-xl border p-3.5 text-xs ${
                        engineDiag.ok
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                          : 'border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200'
                      }`}
                    >
                      <p className="font-bold">
                        {engineDiag.ok ? 'Engine Online' : 'Engine Issue Detected'} · Keys: {engineDiag.keyCount} · {engineDiag.latencyMs}ms
                      </p>
                      <p className="mt-1">{engineDiag.message}</p>
                      {engineDiag.discoveredModels.length > 0 && (
                        <p className="mt-1.5 font-mono text-[11px] opacity-85">
                          Available models: {engineDiag.discoveredModels.join(', ')}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Database Persistence & Anti-Reset Cloud Backup */}
                <div className="gloss-panel rounded-2xl p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <HardDrive className="h-5 w-5 text-blue-700 dark:text-blue-400" />
                        <h3 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                          Database Persistence &amp; Cloud Backup (Anti-Reset)
                        </h3>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Storage Mode:{' '}
                        <strong className={storageInfo.isPersistentDisk ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-yellow-300'}>
                          {storageInfo.isPersistentDisk ? 'Persistent Disk Active' : 'Temporary Container Disk'}
                        </strong>{' '}
                        · Env Backup URL:{' '}
                        <strong className={storageInfo.appsScriptEnvConfigured ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-yellow-300'}>
                          {storageInfo.appsScriptEnvConfigured ? 'Configured in Render Env' : 'Not in Server Env'}
                        </strong>
                      </p>
                      {cloudBackupStatus.lastSyncAt && (
                        <p className="mt-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                          Last Google Drive Cloud Sync: {new Date(cloudBackupStatus.lastSyncAt).toLocaleString('en-IN')}
                        </p>
                      )}
                      {cloudBackupStatus.lastError && (
                        <p className="mt-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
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
                      className="gloss-subpanel inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-60 dark:text-white dark:hover:bg-white/10"
                    >
                      <Download className="h-3.5 w-3.5 text-blue-500 dark:text-blue-300" />
                      {backupBusy === 'export' ? 'Exporting...' : 'Download Full Backup (.json)'}
                    </button>

                    <label className="gloss-subpanel inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 dark:text-white dark:hover:bg-white/10">
                      <Upload className="h-3.5 w-3.5 text-yellow-600 dark:text-yellow-300" />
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
                      className="gloss-btn-blue inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-60"
                    >
                      <Cloud className="h-3.5 w-3.5" />
                      {backupBusy === 'cloud_sync' ? 'Syncing Drive...' : 'Sync Backup to Google Drive'}
                    </button>

                    <button
                      type="button"
                      disabled={backupBusy !== null}
                      onClick={() => void handleCloudRestoreNow()}
                      className="gloss-btn-emerald inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-60"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {backupBusy === 'cloud_restore' ? 'Restoring Drive...' : 'Restore from Google Drive'}
                    </button>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    Tip for Render Free Tier: Deploy the updated <code className="font-mono font-semibold text-yellow-700 dark:text-yellow-300">Code.gs</code> below, add{' '}
                    <code className="font-mono font-semibold text-blue-700 dark:text-blue-300">APPS_SCRIPT_WEBHOOK_URL</code> in Render Environment Variables, and enable the 5-minute{' '}
                    <code className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">triggerAeoScheduler</code> trigger in Apps Script. Every generated test &amp; schedule will auto-save to Google Drive and auto-restore on server restart.
                  </p>
                </div>

                <div className="gloss-panel rounded-2xl p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                        Ready-to-Use Google Apps Script (Code.gs — Email + Drive Auto-Backup + Scheduler)
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Paste into script.google.com → Deploy → New deployment (or Manage deployments → Edit → New version) → Web App (Execute as: Me, Who has access: Anyone).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(appsScriptSnippet);
                        showNotice('success', 'Google Apps Script copied to clipboard.');
                      }}
                      className="gloss-btn-gold inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy Script
                    </button>
                  </div>
                  <pre className="mt-4 overflow-x-auto rounded-2xl border border-white/10 bg-[#03050a] p-4 font-mono text-xs text-emerald-300">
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
        className="gloss-header fixed bottom-0 inset-x-0 z-40 grid grid-cols-6 border-t border-slate-200 pb-[env(safe-area-inset-bottom)] md:hidden dark:border-white/10"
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
                  ? 'font-extrabold text-blue-700 dark:text-blue-400'
                  : 'font-medium text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate max-w-full px-0.5">{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Paper & Question Editor Modal */}
      {paperEditorModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/85 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="gloss-panel flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl">
            <div className="spectrum-line" />
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
              <div className="min-w-0">
                <h3 className="truncate font-display text-base font-extrabold text-white sm:text-lg">
                  Edit Test Paper &amp; Question Key
                </h3>
                <p className="text-xs text-slate-400">
                  {paperEditorModal.test.class_name} · {paperEditorModal.questions.length} Question(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPaperEditorModal(null);
                  setEditingQuestionId(null);
                }}
                className="rounded-xl p-1.5 text-slate-300 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {/* Test Details Editor */}
              <div className="gloss-subpanel rounded-2xl p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-yellow-400">
                  Test Settings
                </p>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <input
                    type="text"
                    value={paperEditorModal.test.title}
                    onChange={(e) =>
                      setPaperEditorModal((p) => (p ? { ...p, test: { ...p.test, title: e.target.value } } : p))
                    }
                    placeholder="Test Title"
                    className="gloss-input rounded-xl px-3 py-2 text-xs sm:col-span-2"
                  />
                  <input
                    type="text"
                    value={paperEditorModal.test.subject}
                    onChange={(e) =>
                      setPaperEditorModal((p) => (p ? { ...p, test: { ...p.test, subject: e.target.value } } : p))
                    }
                    placeholder="Subject"
                    className="gloss-input rounded-xl px-3 py-2 text-xs"
                  />
                  <input
                    type="number"
                    step="0.5"
                    value={paperEditorModal.test.marks_per_q}
                    onChange={(e) =>
                      setPaperEditorModal((p) =>
                        p ? { ...p, test: { ...p.test, marks_per_q: Number(e.target.value) } } : p
                      )
                    }
                    placeholder="+Marks"
                    className="gloss-input rounded-xl px-3 py-2 font-mono text-xs"
                  />
                  <input
                    type="number"
                    step="0.25"
                    value={paperEditorModal.test.neg_marks}
                    onChange={(e) =>
                      setPaperEditorModal((p) =>
                        p ? { ...p, test: { ...p.test, neg_marks: Number(e.target.value) } } : p
                      )
                    }
                    placeholder="-Neg"
                    className="gloss-input rounded-xl px-3 py-2 font-mono text-xs"
                  />
                  <input
                    type="number"
                    min={5}
                    value={paperEditorModal.test.duration_mins}
                    onChange={(e) =>
                      setPaperEditorModal((p) =>
                        p ? { ...p, test: { ...p.test, duration_mins: Number(e.target.value) } } : p
                      )
                    }
                    placeholder="Duration Mins"
                    className="gloss-input rounded-xl px-3 py-2 font-mono text-xs"
                  />
                </div>
                <button
                  type="button"
                  disabled={savingPaperEdit}
                  onClick={() => void handleSaveTestMeta()}
                  className="gloss-btn-emerald mt-3 rounded-xl px-4 py-2 text-xs font-extrabold disabled:opacity-60"
                >
                  Save Test Settings
                </button>
              </div>

              {/* Questions List */}
              <div className="space-y-3">
                {paperEditorModal.questions.map((q, idx) => {
                  const isEditing = editingQuestionId === q.id && questionDraft;
                  return (
                    <div key={q.id} className="gloss-subpanel rounded-2xl p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-mono text-xs font-bold text-blue-400">
                            Q{idx + 1} · {q.topic} · Answer Option ({q.ans + 1})
                          </p>
                          <p className="mt-1 text-sm font-semibold text-white">{q.en}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditing) {
                              setEditingQuestionId(null);
                              setQuestionDraft(null);
                            } else {
                              setEditingQuestionId(q.id);
                              setQuestionDraft({
                                ...q,
                                options_en: [...q.options_en],
                                options_hi: [...q.options_hi],
                              });
                            }
                          }}
                          className="gloss-btn-blue shrink-0 rounded-xl px-3 py-1.5 text-xs font-bold"
                        >
                          {isEditing ? 'Close' : 'Edit Q'}
                        </button>
                      </div>

                      {isEditing && questionDraft && (
                        <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-slate-300">Topic</label>
                              <input
                                type="text"
                                value={questionDraft.topic}
                                onChange={(e) => setQuestionDraft({ ...questionDraft, topic: e.target.value })}
                                className="gloss-input w-full rounded-xl px-3 py-2 text-xs"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-slate-300">Correct Answer Key</label>
                              <select
                                value={questionDraft.ans}
                                onChange={(e) => setQuestionDraft({ ...questionDraft, ans: Number(e.target.value) })}
                                className="gloss-input w-full rounded-xl px-3 py-2 text-xs font-bold"
                              >
                                <option value={0}>Option 1</option>
                                <option value={1}>Option 2</option>
                                <option value={2}>Option 3</option>
                                <option value={3}>Option 4</option>
                              </select>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-slate-300">Question (English)</label>
                              <textarea
                                rows={2}
                                value={questionDraft.en}
                                onChange={(e) => setQuestionDraft({ ...questionDraft, en: e.target.value })}
                                className="gloss-input w-full rounded-xl px-3 py-2 text-xs"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-slate-300">Question (Hindi)</label>
                              <textarea
                                rows={2}
                                value={questionDraft.hi}
                                onChange={(e) => setQuestionDraft({ ...questionDraft, hi: e.target.value })}
                                className="gloss-input w-full rounded-xl px-3 py-2 text-xs"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {[0, 1, 2, 3].map((optIdx) => (
                              <div key={optIdx} className="space-y-1.5 rounded-xl border border-white/10 p-2.5">
                                <label className="block text-[10px] font-bold uppercase text-yellow-300">
                                  Option {optIdx + 1} {questionDraft.ans === optIdx ? '(Correct)' : ''}
                                </label>
                                <input
                                  type="text"
                                  value={questionDraft.options_en[optIdx] || ''}
                                  onChange={(e) => {
                                    const next = [...questionDraft.options_en];
                                    next[optIdx] = e.target.value;
                                    setQuestionDraft({ ...questionDraft, options_en: next });
                                  }}
                                  placeholder={`English Option ${optIdx + 1}`}
                                  className="gloss-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                                />
                                <input
                                  type="text"
                                  value={questionDraft.options_hi[optIdx] || ''}
                                  onChange={(e) => {
                                    const next = [...questionDraft.options_hi];
                                    next[optIdx] = e.target.value;
                                    setQuestionDraft({ ...questionDraft, options_hi: next });
                                  }}
                                  placeholder={`Hindi Option ${optIdx + 1}`}
                                  className="gloss-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                                />
                              </div>
                            ))}
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-slate-300">Explanation (EN)</label>
                              <textarea
                                rows={2}
                                value={questionDraft.explanation_en}
                                onChange={(e) => setQuestionDraft({ ...questionDraft, explanation_en: e.target.value })}
                                className="gloss-input w-full rounded-xl px-3 py-2 text-xs"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-slate-300">Explanation (HI)</label>
                              <textarea
                                rows={2}
                                value={questionDraft.explanation_hi}
                                onChange={(e) => setQuestionDraft({ ...questionDraft, explanation_hi: e.target.value })}
                                className="gloss-input w-full rounded-xl px-3 py-2 text-xs"
                              />
                            </div>
                          </div>

                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingQuestionId(null);
                                setQuestionDraft(null);
                              }}
                              className="gloss-subpanel rounded-xl px-3.5 py-2 text-xs font-bold text-slate-200"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={savingPaperEdit}
                              onClick={() => void handleSaveEditedQuestion()}
                              className="gloss-btn-emerald rounded-xl px-4 py-2 text-xs font-extrabold disabled:opacity-60"
                            >
                              {savingPaperEdit ? 'Saving...' : 'Save Question'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Results & Export Modal */}
      {resultsModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="gloss-panel max-h-[85vh] w-full max-w-4xl overflow-hidden rounded-t-3xl sm:rounded-3xl">
            <div className="spectrum-line" />
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-white/15 sm:px-6">
              <div className="min-w-0">
                <h3 className="truncate font-display text-base font-extrabold text-slate-900 dark:text-white sm:text-lg">
                  {resultsModal.test.title} — Merit List
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {resultsModal.test.class_name} · {resultsModal.results.length} submission(s)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportTestResultsToPdf(settings.branding, resultsModal.test, resultsModal.results)
                  }
                  className="gloss-btn-blue inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold sm:px-3"
                >
                  <FileText className="h-3.5 w-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() => exportTestResultsToExcel(resultsModal.test, resultsModal.results)}
                  className="gloss-btn-emerald inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold sm:px-3"
                >
                  <Download className="h-3.5 w-3.5" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => setResultsModal(null)}
                  className="rounded-xl p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="max-h-[65vh] overflow-y-auto p-4 sm:p-6">
              {resultsModal.results.length === 0 ? (
                <p className="text-center text-sm text-slate-500 dark:text-slate-400">No students have submitted this test yet.</p>
              ) : (
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-white/15 dark:text-slate-400">
                    <tr>
                      <th className="py-2 pr-2 sm:pr-3">Rank</th>
                      <th className="py-2 pr-2 sm:pr-3">Student</th>
                      <th className="hidden py-2 pr-3 sm:table-cell">Email</th>
                      <th className="py-2 pr-2 sm:pr-3">Score</th>
                      <th className="py-2 pr-2 sm:pr-3">Acc.</th>
                      <th className="hidden py-2 pr-3 sm:table-cell">Status</th>
                      <th className="py-2 text-right">WhatsApp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                    {resultsModal.results.map((r, idx) => {
                      const maxScore = Number((resultsModal.test.total_q * resultsModal.test.marks_per_q).toFixed(2));
                      const resultMsg = `🏆 *${settings.branding} Official Result*\nHello ${r.student_name},\nTest: *${resultsModal.test.title}*\nScore: *${r.score}/${maxScore}* | Accuracy: *${r.accuracy}%* | Rank: *#${r.rank ?? idx + 1}/${resultsModal.results.length}*\n\nView full solutions on portal:\n${window.location.origin}`;
                      const hasWa = Boolean(formatWaDigits(r.whatsapp));
                      return (
                        <tr key={r.id}>
                          <td className="py-2.5 pr-2 font-mono font-extrabold tabular-nums text-yellow-700 dark:text-yellow-300 sm:pr-3">
                            #{r.rank ?? idx + 1}
                          </td>
                          <td className="py-2.5 pr-2 sm:pr-3">
                            <p className="font-bold text-slate-900 dark:text-white">{r.student_name}</p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">{r.school}</p>
                          </td>
                          <td className="hidden py-2.5 pr-3 text-xs text-slate-600 dark:text-slate-300 sm:table-cell">{r.email}</td>
                          <td className="py-2.5 pr-2 font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-300 sm:pr-3">{r.score}</td>
                          <td className="py-2.5 pr-2 font-mono font-bold tabular-nums text-blue-700 dark:text-blue-300 sm:pr-3">{r.accuracy}%</td>
                          <td className="hidden py-2.5 pr-3 text-xs text-slate-600 dark:text-slate-300 sm:table-cell">{r.status}</td>
                          <td className="py-2.5 text-right">
                            <a
                              href={buildWhatsappUrl(r.whatsapp, resultMsg)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="gloss-btn-emerald inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-extrabold whitespace-nowrap"
                            >
                              <Share2 className="h-3 w-3" />
                              {hasWa ? 'Send' : 'Share'}
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Direct Student WhatsApp Share Modal for Published Tests */}
      {shareTestModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="gloss-panel max-h-[85vh] w-full max-w-2xl overflow-hidden rounded-t-3xl sm:rounded-3xl">
            <div className="spectrum-line" />
            <div className="flex items-center justify-between gap-3 border-b border-white/15 px-5 py-4">
              <div className="min-w-0">
                <h3 className="truncate font-display text-base font-extrabold text-white sm:text-lg">
                  Share Test Directly on Student WhatsApp
                </h3>
                <p className="truncate text-xs text-slate-400">
                  {shareTestModal.test.title} · {shareTestModal.test.class_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShareTestModal(null)}
                className="rounded-xl p-1.5 text-slate-300 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={shareTestModal.search}
                    onChange={(e) => setShareTestModal({ ...shareTestModal, search: e.target.value })}
                    placeholder="Search student name or number..."
                    className="gloss-input w-full rounded-xl py-2 pl-9 pr-3 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setShareTestModal({
                      ...shareTestModal,
                      showAllStudents: !shareTestModal.showAllStudents,
                    })
                  }
                  className="gloss-subpanel rounded-xl px-3 py-2 text-xs font-bold text-slate-200"
                >
                  {shareTestModal.showAllStudents ? 'Batch Only' : 'Show All Students'}
                </button>
                <a
                  href={buildTestWhatsappHref(shareTestModal.test)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gloss-btn-blue inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  WhatsApp Group / Any Chat
                </a>
              </div>

              <div className="max-h-[52vh] space-y-2 overflow-y-auto pr-1">
                {(() => {
                  const q = shareTestModal.search.trim().toLowerCase();
                  const list = students.filter((s) => {
                    const matchBatch = shareTestModal.showAllStudents || s.class_id === shareTestModal.test.class_id;
                    const matchQuery =
                      !q ||
                      s.name.toLowerCase().includes(q) ||
                      s.whatsapp.toLowerCase().includes(q) ||
                      s.school.toLowerCase().includes(q);
                    return matchBatch && matchQuery && Boolean(formatWaDigits(s.whatsapp));
                  });

                  if (list.length === 0) {
                    return (
                      <div className="gloss-subpanel rounded-2xl p-6 text-center text-xs text-slate-400">
                        No students with a valid WhatsApp number match this batch/filter. Use &quot;Show All Students&quot; or &quot;WhatsApp Group / Any Chat&quot;.
                      </div>
                    );
                  }

                  return list.map((s) => (
                    <div
                      key={s.id}
                      className="gloss-subpanel flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        {s.photo_data ? (
                          <img
                            src={s.photo_data}
                            alt={s.name}
                            className="h-9 w-9 shrink-0 rounded-xl border border-emerald-400/50 object-cover"
                          />
                        ) : (
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-emerald-500/20 font-display text-xs font-bold text-emerald-300">
                            {s.name.slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-white">{s.name}</p>
                          <p className="truncate font-mono text-[11px] text-emerald-300">
                            {s.whatsapp} · {s.class_name}
                          </p>
                        </div>
                      </div>
                      <a
                        href={buildTestWhatsappHref(shareTestModal.test, s)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="gloss-btn-emerald inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Send Now
                      </a>
                    </div>
                  ));
                })()}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
