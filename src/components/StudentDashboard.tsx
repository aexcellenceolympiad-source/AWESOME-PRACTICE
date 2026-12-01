import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Bookmark,
  BookMarked,
  BookOpenCheck,
  Camera,
  Download,
  Eye,
  Flame,
  Languages,
  LayoutGrid,
  Play,
  RefreshCw,
  CheckCircle2,
  CalendarClock,
  MailCheck,
  AlertCircle,
  Share2,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';
import { downloadStudentScorecardPdf } from '../utils/exports';
import { buildWhatsappUrl } from '../utils/whatsapp';
import MathChemText from './MathChemText';
import StudentPhotoPicker from './StudentPhotoPicker';
import type {
  ExamClass,
  LeaderboardEntry,
  MistakeBookItem,
  NotificationItem,
  StudentProfile,
  StudentTestSummary,
  UpcomingScheduleInfo,
} from '../types';

interface StudentDashboardProps {
  branding: string;
  token: string;
  student: StudentProfile;
  initialClasses?: ExamClass[];
  onStartTest: (test: StudentTestSummary) => void;
  onOpenReview: (attemptId: number) => void;
  onUpdateStudent: (student: StudentProfile) => void;
}

type DashboardTab = 'all' | 'tests' | 'schedule' | 'mistakes' | 'results' | 'alerts';

export default function StudentDashboard({
  branding,
  token,
  student,
  initialClasses = [],
  onStartTest,
  onOpenReview,
  onUpdateStudent,
}: StudentDashboardProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'tests' : 'all'
  );
  const [tests, setTests] = useState<StudentTestSummary[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [schedules, setSchedules] = useState<UpcomingScheduleInfo[]>([]);
  const [availableClasses, setAvailableClasses] = useState<ExamClass[]>(initialClasses);
  const [switchingClass, setSwitchingClass] = useState(false);
  const [switchNotice, setSwitchNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());

  const [leaderboardModal, setLeaderboardModal] = useState<{
    test: { title: string; subject: string; covered_topics: string; next_topic_info: string; maxScore: number };
    entries: LeaderboardEntry[];
  } | null>(null);

  // Student Photo / Selfie modal state
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [draftPhoto, setDraftPhoto] = useState(student.photo_data || '');
  const [savingPhoto, setSavingPhoto] = useState(false);

  // Browser push-style alert state
  const [browserAlertsEnabled, setBrowserAlertsEnabled] = useState<boolean>(() => {
    try {
      return (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        localStorage.getItem('ap_browser_alerts_v1') === '1'
      );
    } catch {
      return false;
    }
  });
  const knownLiveIdsRef = useRef<Set<number> | null>(null);

  // Mistake & Revision Book state
  const [mistakeItems, setMistakeItems] = useState<MistakeBookItem[]>([]);
  const [mistakeLoading, setMistakeLoading] = useState(false);
  const [mistakeFilter, setMistakeFilter] = useState<'all' | 'bookmarked' | 'wrong'>('all');
  const [mistakeLang, setMistakeLang] = useState<'en' | 'hi'>('en');
  const [revealedMistakeIds, setRevealedMistakeIds] = useState<Set<number>>(new Set());

  const loadMistakeBook = async () => {
    setMistakeLoading(true);
    try {
      const res = await apiRequest<{ items: MistakeBookItem[] }>('/api/student/mistake-book', { token });
      setMistakeItems(res.items || []);
    } catch {
      // Non-fatal
    } finally {
      setMistakeLoading(false);
    }
  };

  const loadDashboard = async (silent = false) => {
    try {
      const data = await apiRequest<{
        tests: StudentTestSummary[];
        notifications: NotificationItem[];
        upcomingSchedules: UpcomingScheduleInfo[];
        classes?: ExamClass[];
        student?: StudentProfile;
      }>('/api/student/dashboard', { token });
      setError('');
      setTests(data.tests);
      setNotifications(data.notifications);
      setSchedules(data.upcomingSchedules);
      if (Array.isArray(data.classes) && data.classes.length > 0) {
        setAvailableClasses(data.classes);
      }
      if (
        data.student &&
        (data.student.class_id !== student.class_id || (data.student.photo_data || '') !== (student.photo_data || ''))
      ) {
        onUpdateStudent(data.student);
      }

      const currentLive = data.tests.filter(
        (t) => t.status === 'live' && (!t.attempt_status || t.attempt_status === 'in_progress')
      );
      if (knownLiveIdsRef.current === null) {
        knownLiveIdsRef.current = new Set(currentLive.map((t) => t.id));
      } else {
        const newlyArrived = currentLive.filter((t) => !knownLiveIdsRef.current!.has(t.id));
        if (newlyArrived.length > 0) {
          for (const item of newlyArrived) knownLiveIdsRef.current.add(item.id);
          if (
            browserAlertsEnabled &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted'
          ) {
            const first = newlyArrived[0];
            try {
              new Notification(`New Live Test: ${first.title}`, {
                body: `${first.subject} · ${first.total_q} MCQs · ${first.duration_mins} Mins`,
              });
            } catch {
              // Ignore notification error
            }
          }
        }
      }
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard(false);
    void loadMistakeBook();
    const poll = setInterval(() => void loadDashboard(true), 20000);
    const ticker = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(ticker);
    };
  }, [token]);

  const toggleEmailAlerts = async () => {
    const nextVal = student.email_alerts !== 1;
    try {
      await apiRequest('/api/auth/preferences', {
        method: 'PATCH',
        token,
        body: { emailAlerts: nextVal },
      });
      onUpdateStudent({ ...student, email_alerts: nextVal ? 1 : 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update preference.');
    }
  };

  const handleClassChange = async (newClassIdStr: string) => {
    const newClassId = Number(newClassIdStr);
    if (!Number.isInteger(newClassId) || newClassId === student.class_id) return;
    setError('');
    setSwitchNotice('');
    setSwitchingClass(true);
    try {
      const res = await apiRequest<{ ok: boolean; student?: StudentProfile }>('/api/auth/preferences', {
        method: 'PATCH',
        token,
        body: { classId: newClassId },
      });
      if (res.student) {
        onUpdateStudent(res.student);
        setSwitchNotice(`Exam / Class switched to ${res.student.class_name}.`);
      }
      await loadDashboard(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch exam track.');
    } finally {
      setSwitchingClass(false);
    }
  };

  const openLeaderboard = async (testId: number) => {
    try {
      const data = await apiRequest<{
        test: { title: string; subject: string; covered_topics: string; next_topic_info: string; maxScore: number };
        leaderboard: LeaderboardEntry[];
      }>(`/api/student/tests/${testId}/leaderboard`, { token });
      setLeaderboardModal({ test: data.test, entries: data.leaderboard });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load leaderboard.');
    }
  };

  const handleSavePhoto = async () => {
    setSavingPhoto(true);
    setError('');
    try {
      const res = await apiRequest<{ ok: boolean; student?: StudentProfile }>('/api/auth/preferences', {
        method: 'PATCH',
        token,
        body: { photoData: draftPhoto },
      });
      if (res.student) onUpdateStudent(res.student);
      else onUpdateStudent({ ...student, photo_data: draftPhoto });
      setPhotoModalOpen(false);
      setSwitchNotice(draftPhoto ? 'Student profile photo updated.' : 'Profile photo removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile photo.');
    } finally {
      setSavingPhoto(false);
    }
  };

  const handleToggleBrowserAlerts = async () => {
    if (typeof Notification === 'undefined') {
      setError('Browser notifications are not supported on this device.');
      return;
    }
    if (browserAlertsEnabled) {
      setBrowserAlertsEnabled(false);
      try {
        localStorage.setItem('ap_browser_alerts_v1', '0');
      } catch {
        // Ignore storage error
      }
      return;
    }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm === 'granted') {
      setBrowserAlertsEnabled(true);
      try {
        localStorage.setItem('ap_browser_alerts_v1', '1');
      } catch {
        // Ignore storage error
      }
      setSwitchNotice('Live Test Browser Alerts enabled.');
    } else {
      setError('Notification permission was declined. Enable notifications in your browser settings to receive live test alerts.');
    }
  };

  const handleToggleMistakeBookmark = async (questionId: number, testId: number) => {
    try {
      const res = await apiRequest<{ ok: boolean; bookmarked: boolean }>('/api/student/bookmarks/toggle', {
        method: 'POST',
        token,
        body: { questionId, testId },
      });
      setMistakeItems((prev) =>
        prev
          .map((item) => (item.questionId === questionId ? { ...item, isBookmarked: res.bookmarked } : item))
          .filter((item) => item.isBookmarked || item.isWrong)
      );
    } catch {
      // Ignore error
    }
  };

  const formatCountdown = (targetIso: string) => {
    const diffSec = Math.max(0, Math.floor((new Date(targetIso).getTime() - nowMs) / 1000));
    const hrs = Math.floor(diffSec / 3600);
    const mins = Math.floor((diffSec % 3600) / 60);
    const secs = diffSec % 60;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const formatIntervalBadge = (mins?: number) => {
    const safe = Math.max(15, Math.round(Number(mins) || 120));
    if (safe % 60 === 0) {
      const hrs = safe / 60;
      return `Every ${hrs} hr${hrs > 1 ? 's' : ''}`;
    }
    if (safe === 90) return 'Every 1.5 hrs';
    return `Every ${safe} mins`;
  };

  const formatScheduleTimingSummary = (sc: UpcomingScheduleInfo) => {
    const repeatDays = Math.max(1, Math.round(Number(sc.repeat_every_days) || 1));
    const dayBadge =
      repeatDays === 1
        ? 'Daily'
        : repeatDays === 2
        ? 'Alternate Day (Every 2 Days)'
        : repeatDays === 7
        ? 'Weekly (Every 7 Days)'
        : `${repeatDays - 1} Day Gap (Every ${repeatDays} Days)`;

    if (sc.custom_times_json) {
      try {
        const parsed = JSON.parse(sc.custom_times_json) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const labels = parsed
            .map((t) => String(t).trim())
            .filter((t) => /^\d{1,2}:\d{2}$/.test(t))
            .map((hhmm) => {
              const [h, m] = hhmm.split(':').map(Number);
              const ampm = h >= 12 ? 'PM' : 'AM';
              const h12 = h % 12 === 0 ? 12 : h % 12;
              return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
            });
          if (labels.length > 0) {
            return `${dayBadge} · ${labels.length} test(s) at ${labels.join(', ')}`;
          }
        }
      } catch {
        // Fallback to interval formatting
      }
    }
    return `${dayBadge} · ${formatIntervalBadge(sc.interval_mins)}${sc.start_time ? ` · From ${sc.start_time}` : ''}${
      sc.expire_time === '00:00'
        ? ' · Pauses after 12 AM'
        : sc.expire_time
        ? ` · Cutoff ${sc.expire_time}`
        : ''
    }`;
  };

  // Tests never auto-expire — available until attempted by the student or removed by Admin
  const liveTests = tests.filter(
    (t) => t.status === 'live' && (!t.attempt_status || t.attempt_status === 'in_progress')
  );
  const completedTests = tests.filter((t) => t.attempt_status && t.attempt_status !== 'in_progress');

  const analytics = useMemo(() => {
    const ordered = [...completedTests].sort((a, b) =>
      String(a.submitted_at || a.created_at).localeCompare(String(b.submitted_at || b.created_at))
    );
    const totalMcqsSolved = ordered.reduce((acc, t) => acc + (t.correct_count || 0) + (t.wrong_count || 0), 0);
    const avgAccuracy =
      ordered.length > 0
        ? Number((ordered.reduce((acc, t) => acc + (t.accuracy ?? 0), 0) / ordered.length).toFixed(1))
        : 0;
    const ranks = ordered.map((t) => t.rank).filter((r): r is number => typeof r === 'number' && r > 0);
    const bestRank = ranks.length > 0 ? Math.min(...ranks) : null;

    // Practice streak in consecutive days
    const daySet = new Set(
      ordered
        .map((t) => t.submitted_at || t.created_at)
        .filter(Boolean)
        .map((iso) => new Date(iso).toLocaleDateString('en-CA'))
    );
    let streakDays = 0;
    const cursor = new Date();
    const todayKey = cursor.toLocaleDateString('en-CA');
    if (!daySet.has(todayKey)) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (daySet.has(cursor.toLocaleDateString('en-CA'))) {
      streakDays += 1;
      cursor.setDate(cursor.getDate() - 1);
    }

    const recentPoints = ordered.slice(-10).map((t) => ({
      id: t.id,
      label: t.title.length > 14 ? `${t.title.slice(0, 12)}…` : t.title,
      accuracy: Math.max(0, Math.min(100, Number(t.accuracy ?? 0))),
      scorePct:
        t.total_q * t.marks_per_q > 0
          ? Math.max(0, Math.min(100, Number((((t.attempt_score ?? 0) / (t.total_q * t.marks_per_q)) * 100).toFixed(1))))
          : 0,
    }));

    return { totalMcqsSolved, avgAccuracy, bestRank, streakDays, recentPoints };
  }, [completedTests]);

  // If user is on 'all' and resizes to mobile, treat 'tests' as focused mobile tab
  const effectiveMobileTab: Exclude<DashboardTab, 'all'> = activeTab === 'all' ? 'tests' : activeTab;
  const showTests = activeTab === 'all' || effectiveMobileTab === 'tests';
  const showSchedule = activeTab === 'all' || effectiveMobileTab === 'schedule';
  const showMistakes = activeTab === 'mistakes';
  const showAlerts = activeTab === 'all' || effectiveMobileTab === 'alerts';
  const showResults = activeTab === 'all' || effectiveMobileTab === 'results';

  const topTabs: Array<{
    id: DashboardTab;
    label: string;
    count?: number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'all', label: 'All Overview', icon: LayoutGrid },
    { id: 'tests', label: 'Live Tests', count: liveTests.length, icon: BookOpenCheck },
    { id: 'schedule', label: 'Auto Schedule', count: schedules.length, icon: CalendarClock },
    { id: 'mistakes', label: 'Mistake Book', count: mistakeItems.length, icon: BookMarked },
    { id: 'results', label: 'Results & Ranks', count: completedTests.length, icon: Trophy },
    { id: 'alerts', label: 'Alerts', count: notifications.length, icon: Bell },
  ];

  const mobileBottomTabs: Array<{
    id: Exclude<DashboardTab, 'all'>;
    label: string;
    count?: number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'tests', label: 'Tests', count: liveTests.length, icon: BookOpenCheck },
    { id: 'schedule', label: 'Schedule', count: schedules.length, icon: CalendarClock },
    { id: 'mistakes', label: 'Revision', count: mistakeItems.length, icon: BookMarked },
    { id: 'results', label: 'Results', count: completedTests.length, icon: Trophy },
    { id: 'alerts', label: 'Alerts', count: notifications.length, icon: Bell },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pt-5 pb-24 sm:px-6 md:py-8">
      {/* Laptop / Desktop TOP Tabs */}
      <div className="gloss-panel hidden items-center justify-between gap-4 rounded-2xl p-2 md:flex">
        <div className="flex flex-wrap items-center gap-1.5">
          {topTabs.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                  active
                    ? 'gloss-btn-blue'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
                {typeof item.count === 'number' && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-white/25 text-white'
                        : 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-yellow-300'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="gloss-subpanel inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-700 hover:brightness-110 dark:text-emerald-300 whitespace-nowrap shrink-0"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Sync Now
        </button>
      </div>

      {/* Candidate Header Summary */}
      <div className="gloss-panel overflow-hidden rounded-3xl">
        <div className="spectrum-line w-full" />
        <div className="flex flex-col justify-between gap-4 p-5 sm:p-6 md:flex-row md:items-center">
          <div className="flex min-w-0 items-center gap-4">
            <button
              type="button"
              onClick={() => {
                setDraftPhoto(student.photo_data || '');
                setPhotoModalOpen(true);
              }}
              title="Update Selfie / Profile Photo"
              className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl border-2 border-blue-400/60 bg-gradient-to-br from-blue-600/30 via-emerald-500/20 to-yellow-400/25 shadow-lg sm:h-20 sm:w-20"
            >
              {student.photo_data ? (
                <img src={student.photo_data} alt={student.name} className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center font-display text-xl font-extrabold text-blue-300">
                  {student.name.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="absolute bottom-1 right-1 flex h-6 w-6 items-center justify-center rounded-lg bg-[#05070d]/85 text-yellow-400 border border-white/20">
                <Camera className="h-3.5 w-3.5" />
              </span>
            </button>

            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-yellow-400">
                Verified Candidate · {student.class_name} · {student.school}
              </p>
              <h1 className="mt-1 truncate font-display text-2xl font-extrabold text-slate-900 dark:text-white sm:text-3xl">
                Welcome, {student.name}
              </h1>
              <p className="mt-1 truncate text-xs text-slate-600 dark:text-slate-300 sm:text-sm">
                {student.email} · <span className="font-mono text-emerald-600 dark:text-emerald-400">{student.whatsapp}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            {availableClasses.length > 0 && (
              <div className="gloss-subpanel flex items-center gap-2 rounded-xl px-3 py-2">
                <label
                  htmlFor="student-exam-track-select"
                  className="text-[11px] font-bold uppercase tracking-wide text-blue-600 dark:text-blue-400 whitespace-nowrap"
                >
                  Exam:
                </label>
                <select
                  id="student-exam-track-select"
                  value={student.class_id}
                  disabled={switchingClass}
                  onChange={(e) => void handleClassChange(e.target.value)}
                  className="bg-transparent text-xs font-extrabold text-slate-900 outline-none dark:text-white disabled:opacity-60"
                >
                  {availableClasses.map((c) => (
                    <option key={c.id} value={c.id} className="bg-white text-slate-900 dark:bg-[#0b101d] dark:text-white">
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={toggleEmailAlerts}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                student.email_alerts === 1
                  ? 'gloss-btn-emerald'
                  : 'gloss-subpanel text-slate-700 dark:text-slate-300'
              }`}
            >
              <MailCheck className="h-4 w-4" />
              Email Alerts: {student.email_alerts === 1 ? 'On' : 'Paused'}
            </button>

            <button
              type="button"
              onClick={() => void handleToggleBrowserAlerts()}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                browserAlertsEnabled
                  ? 'gloss-btn-gold'
                  : 'gloss-subpanel text-slate-700 dark:text-slate-300'
              }`}
            >
              <BellRing className="h-4 w-4" />
              {browserAlertsEnabled ? 'Push Alerts: On' : 'Push Alerts'}
            </button>

            <button
              type="button"
              onClick={() => {
                setDraftPhoto(student.photo_data || '');
                setPhotoModalOpen(true);
              }}
              className="gloss-subpanel inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-700 hover:brightness-110 dark:text-blue-300 whitespace-nowrap shrink-0"
            >
              <Camera className="h-3.5 w-3.5" />
              {student.photo_data ? 'Update Photo' : 'Add Selfie'}
            </button>

            <button
              type="button"
              onClick={() => {
                void loadDashboard();
                void loadMistakeBook();
              }}
              className="gloss-subpanel inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-700 md:hidden dark:text-emerald-300 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {switchNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-sm font-semibold text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{switchNotice}</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm font-semibold text-red-800 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Available Examinations */}
      {showTests && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white sm:text-xl">
              Available Examinations ({liveTests.length})
            </h2>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              NTA CBT Mode · Performance Coach &amp; Doubt Solver after submit
            </span>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2].map((n) => (
                <div key={n} className="gloss-panel h-48 rounded-2xl p-6 opacity-60" />
              ))}
            </div>
          ) : liveTests.length === 0 ? (
            <div className="gloss-panel rounded-2xl p-8 text-center">
              <p className="text-sm font-semibold text-slate-800 dark:text-white">
                All currently published tests for {student.class_name} have been attempted.
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                You will receive an email notification as soon as the next scheduled paper is published.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {liveTests.map((t) => (
                <div
                  key={t.id}
                  className="gloss-panel flex flex-col justify-between overflow-hidden rounded-2xl"
                >
                  <div className="h-1 w-full bg-gradient-to-r from-emerald-400 via-blue-500 to-yellow-400" />
                  <div className="flex flex-1 flex-col justify-between p-5 sm:p-6">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                        Open · {t.subject}
                        {t.board ? ` · ${t.board}` : ''} · {t.difficulty}
                      </p>
                      <h3 className="mt-1.5 font-display text-lg font-extrabold text-slate-900 dark:text-white">
                        {t.title}
                      </h3>
                      {t.covered_topics && (
                        <p className="mt-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                          Topic(s): {t.covered_topics}
                        </p>
                      )}
                      <div className="gloss-subpanel mt-4 space-y-2 rounded-xl p-3 text-sm text-slate-700 dark:text-slate-200">
                        <p className="flex justify-between">
                          <span className="text-slate-500 dark:text-slate-400">Questions</span>
                          <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">{t.total_q} MCQs</span>
                        </p>
                        <p className="flex justify-between">
                          <span className="text-slate-500 dark:text-slate-400">Duration</span>
                          <span className="font-mono font-bold text-yellow-600 dark:text-yellow-400 tabular-nums">{t.duration_mins} Mins</span>
                        </p>
                        <p className="flex justify-between">
                          <span className="text-slate-500 dark:text-slate-400">Marking</span>
                          <span className="font-mono font-bold tabular-nums">
                            <span className="text-emerald-600 dark:text-emerald-400">+{t.marks_per_q}</span>
                            {' / '}
                            <span className="text-red-600 dark:text-red-400">-{t.neg_marks}</span>
                          </span>
                        </p>
                      </div>
                      {t.next_topic_info && (
                        <p className="mt-2.5 rounded-xl border border-yellow-400/30 bg-yellow-400/10 px-3 py-2 text-xs text-slate-700 dark:text-yellow-200">
                          Next Scheduled Topic: <strong className="text-slate-900 dark:text-yellow-300">{t.next_topic_info}</strong>
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onStartTest(t)}
                      className="gloss-btn-emerald mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold"
                    >
                      <Play className="h-4 w-4" />
                      {t.attempt_status === 'in_progress' ? 'Resume CBT Test' : 'Start CBT Test'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Upcoming Automated AI Slots & Notifications */}
      {(showSchedule || showAlerts) && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {showSchedule && (
            <section className={`space-y-4 ${showAlerts ? 'lg:col-span-6' : 'lg:col-span-12'}`}>
              <div className="flex items-center gap-2">
                <CalendarClock className="h-5 w-5 text-yellow-500 dark:text-yellow-400" />
                <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                  Upcoming Automated Test Schedule
                </h2>
              </div>

              {schedules.length === 0 ? (
                <div className="gloss-panel rounded-2xl p-6 text-sm text-slate-500 dark:text-slate-400">
                  No recurring test schedules are currently active for {student.class_name}.
                </div>
              ) : (
                <div className="space-y-3">
                  {schedules.map((sc) => {
                    let nextTopicLabel = '';
                    try {
                      const list = JSON.parse(sc.topics_json || '[]') as string[];
                      if (list.length > 0) {
                        const idx = sc.current_topic_index % list.length;
                        nextTopicLabel = `${idx + 1}. ${list[idx]}`;
                      }
                    } catch {
                      nextTopicLabel = '';
                    }
                    return (
                      <div
                        key={sc.id}
                        className="gloss-panel flex items-center justify-between gap-4 rounded-2xl p-4"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-display text-base font-bold text-slate-900 dark:text-white">{sc.title}</p>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-300">
                            {sc.subject}
                            {sc.board ? ` · ${sc.board}` : ''} · {sc.difficulty} · {sc.question_count} MCQs ·{' '}
                            {sc.topics_per_test} Topic(s)/Test
                          </p>
                          <p className="mt-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                            {formatScheduleTimingSummary(sc)}
                          </p>
                          {nextTopicLabel && (
                            <p className="mt-1 truncate text-xs font-semibold text-blue-600 dark:text-blue-400">
                              Upcoming Topic: {nextTopicLabel}
                            </p>
                          )}
                        </div>
                        <div className="gloss-subpanel shrink-0 rounded-xl px-3 py-2 text-right">
                          <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Next Paper In</p>
                          <p className="font-mono text-sm font-extrabold text-yellow-600 dark:text-yellow-400 tabular-nums">
                            {formatCountdown(sc.next_run_at)}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                            {new Date(sc.next_run_at).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {showAlerts && (
            <section className={`space-y-4 ${showSchedule ? 'lg:col-span-6' : 'lg:col-span-12'}`}>
              <div className="flex items-center gap-2">
                <Bell className="h-5 w-5 text-blue-500 dark:text-blue-400" />
                <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                  Recent Alerts & Result Emails
                </h2>
              </div>

              {notifications.length === 0 ? (
                <div className="gloss-panel rounded-2xl p-6 text-sm text-slate-500 dark:text-slate-400">
                  Notifications for newly generated tests and published results will appear here.
                </div>
              ) : (
                <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className="gloss-panel rounded-2xl p-4"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className={`font-bold uppercase tracking-wide ${
                            n.channel === 'email'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-blue-600 dark:text-blue-400'
                          }`}
                        >
                          {n.channel === 'email' ? 'Email Dispatched' : 'Portal Alert'}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {new Date(n.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">{n.subject}</p>
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">{n.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Mistake & Revision Book Section */}
      {showMistakes && (
        <section className="space-y-4">
          <div className="gloss-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 sm:p-5">
            <div>
              <div className="flex items-center gap-2">
                <BookMarked className="h-5 w-5 text-yellow-500 dark:text-yellow-400" />
                <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white sm:text-xl">
                  Mistake &amp; Revision Book ({mistakeItems.length})
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                Every incorrect question &amp; bookmarked question from your tests stays here for active recall practice.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="gloss-subpanel flex items-center gap-1 rounded-xl p-1">
                {[
                  { id: 'all' as const, label: `All (${mistakeItems.length})` },
                  { id: 'bookmarked' as const, label: `Bookmarked (${mistakeItems.filter((i) => i.isBookmarked).length})` },
                  { id: 'wrong' as const, label: `Wrong (${mistakeItems.filter((i) => i.isWrong).length})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setMistakeFilter(f.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-all ${
                      mistakeFilter === f.id ? 'gloss-btn-blue' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setMistakeLang((l) => (l === 'en' ? 'hi' : 'en'))}
                className="gloss-btn-gold inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold"
              >
                <Languages className="h-3.5 w-3.5" />
                {mistakeLang === 'en' ? 'हिंदी में देखें' : 'English'}
              </button>
            </div>
          </div>

          {mistakeLoading ? (
            <div className="gloss-panel rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-300">
              Loading your Mistake &amp; Revision Book...
            </div>
          ) : mistakeItems.filter((item) => {
              if (mistakeFilter === 'bookmarked') return item.isBookmarked;
              if (mistakeFilter === 'wrong') return item.isWrong;
              return true;
            }).length === 0 ? (
            <div className="gloss-panel rounded-2xl p-8 text-center">
              <p className="text-sm font-semibold text-slate-800 dark:text-white">
                No questions in this filter yet.
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Incorrect questions appear automatically after test submission, or bookmark important questions inside Solution Review.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {mistakeItems
                .filter((item) => {
                  if (mistakeFilter === 'bookmarked') return item.isBookmarked;
                  if (mistakeFilter === 'wrong') return item.isWrong;
                  return true;
                })
                .map((item) => {
                  const revealed = revealedMistakeIds.has(item.questionId);
                  const opts = mistakeLang === 'hi' ? item.options_hi : item.options_en;
                  return (
                    <div key={item.questionId} className="gloss-panel rounded-2xl p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-bold text-blue-600 dark:text-yellow-400">
                          {item.subject} · {item.topic}
                        </span>
                        <div className="flex items-center gap-2">
                          {item.isWrong && (
                            <span className="font-bold text-red-600 dark:text-red-400">Wrong Attempt</span>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleToggleMistakeBookmark(item.questionId, item.testId)}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                              item.isBookmarked ? 'gloss-btn-gold' : 'gloss-subpanel text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <Bookmark className="h-3 w-3" />
                            {item.isBookmarked ? 'Bookmarked' : 'Bookmark'}
                          </button>
                        </div>
                      </div>

                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        From: {item.testTitle}
                      </p>

                      <div className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
                        <MathChemText text={mistakeLang === 'hi' ? item.hi : item.en} />
                      </div>

                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {opts.map((opt, idx) => {
                          const isAns = revealed && idx === item.ans;
                          const isOldWrong = revealed && idx === item.selected && idx !== item.ans;
                          return (
                            <div
                              key={idx}
                              className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs sm:text-sm ${
                                isAns
                                  ? 'border-emerald-400/50 bg-emerald-500/15 font-bold text-emerald-900 dark:text-emerald-200'
                                  : isOldWrong
                                  ? 'border-red-400/50 bg-red-500/15 text-red-900 dark:text-red-200'
                                  : 'gloss-subpanel text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              <span className="font-mono font-bold">({idx + 1})</span>
                              <MathChemText text={opt} compact className="flex-1" />
                            </div>
                          );
                        })}
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedMistakeIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.questionId)) next.delete(item.questionId);
                              else next.add(item.questionId);
                              return next;
                            })
                          }
                          className="gloss-btn-blue inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          {revealed ? 'Hide Answer (Flashcard)' : 'Reveal Answer & Explanation'}
                        </button>
                      </div>

                      {revealed && (
                        <div className="gloss-subpanel mt-3 rounded-xl p-3.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                          <p className="font-bold uppercase text-emerald-600 dark:text-emerald-400">
                            Correct Option: ({item.ans + 1})
                          </p>
                          <div className="mt-1">
                            <MathChemText text={mistakeLang === 'hi' ? item.explanation_hi : item.explanation_en} />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </section>
      )}

      {/* Completed Results + Progress Analytics — Mobile Card Stack + Desktop Table */}
      {showResults && (
        <section className="space-y-4">
          {completedTests.length > 0 && (
            <div className="gloss-panel overflow-hidden rounded-3xl p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <TrendingUp className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
                  <div>
                    <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white sm:text-lg">
                      Performance Analytics &amp; Study Streak
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Accuracy &amp; net score percentage progression across your completed tests.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-center sm:gap-3">
                  <div className="gloss-subpanel rounded-xl px-3 py-2">
                    <p className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Streak</p>
                    <p className="flex items-center gap-1 font-mono text-sm font-extrabold text-yellow-600 dark:text-yellow-400 tabular-nums">
                      <Flame className="h-3.5 w-3.5" />
                      {analytics.streakDays} day{analytics.streakDays === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="gloss-subpanel rounded-xl px-3 py-2">
                    <p className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">MCQs Solved</p>
                    <p className="font-mono text-sm font-extrabold text-blue-600 dark:text-blue-400 tabular-nums">
                      {analytics.totalMcqsSolved}
                    </p>
                  </div>
                  <div className="gloss-subpanel rounded-xl px-3 py-2">
                    <p className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Avg Accuracy</p>
                    <p className="font-mono text-sm font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {analytics.avgAccuracy}%
                    </p>
                  </div>
                  <div className="gloss-subpanel rounded-xl px-3 py-2">
                    <p className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Best Rank</p>
                    <p className="font-mono text-sm font-extrabold text-yellow-600 dark:text-yellow-400 tabular-nums">
                      {analytics.bestRank ? `#${analytics.bestRank}` : '-'}
                    </p>
                  </div>
                </div>
              </div>

              {analytics.recentPoints.length >= 2 && (
                <div className="gloss-subpanel mt-4 rounded-2xl p-4">
                  <svg viewBox="0 0 600 150" className="h-36 w-full overflow-visible" role="img" aria-label="Accuracy trend chart">
                    <defs>
                      <linearGradient id="apAccFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10b981" stopOpacity="0.35" />
                        <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    {[25, 50, 75, 100].map((pct) => {
                      const y = 120 - (pct / 100) * 100;
                      return (
                        <g key={pct}>
                          <line x1="36" y1={y} x2="585" y2={y} stroke="currentColor" strokeOpacity="0.12" strokeDasharray="3 3" />
                          <text x="6" y={y + 4} fontSize="10" fill="currentColor" opacity="0.55">
                            {pct}%
                          </text>
                        </g>
                      );
                    })}
                    {(() => {
                      const pts = analytics.recentPoints.map((p, idx) => {
                        const x =
                          analytics.recentPoints.length === 1
                            ? 310
                            : 48 + (idx / (analytics.recentPoints.length - 1)) * 525;
                        const y = 120 - (p.accuracy / 100) * 100;
                        return { x, y, ...p };
                      });
                      const linePath = pts.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ');
                      const areaPath = `${linePath} L ${pts[pts.length - 1].x} 120 L ${pts[0].x} 120 Z`;
                      return (
                        <>
                          <path d={areaPath} fill="url(#apAccFill)" />
                          <path d={linePath} fill="none" stroke="#10b981" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                          {pts.map((pt) => (
                            <g key={pt.id}>
                              <circle cx={pt.x} cy={pt.y} r="5" fill="#facc15" stroke="#05070d" strokeWidth="2" />
                              <text x={pt.x} y={140} textAnchor="middle" fontSize="9.5" fill="currentColor" opacity="0.72">
                                {pt.label}
                              </text>
                            </g>
                          ))}
                        </>
                      );
                    })()}
                  </svg>
                </div>
              )}
            </div>
          )}

          <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white sm:text-xl">
            Completed Examinations, Leaderboards &amp; Solutions ({completedTests.length})
          </h2>

          {completedTests.length === 0 ? (
            <div className="gloss-panel rounded-2xl p-6 text-sm text-slate-500 dark:text-slate-400">
              You have not completed any tests yet. Once you submit a test, your Rank, Live Leaderboard, PDF Scorecard, and Bilingual Solutions appear immediately.
            </div>
          ) : (
            <>
              {/* Mobile Native Cards */}
              <div className="space-y-3 md:hidden">
                {completedTests.map((t) => {
                  const maxScore = Number((t.total_q * t.marks_per_q).toFixed(2));
                  return (
                    <div
                      key={t.id}
                      className="gloss-panel rounded-2xl p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                            {t.subject}
                            {t.board ? ` · ${t.board}` : ''} · Solutions Ready
                          </p>
                          <h3 className="mt-0.5 font-display text-base font-extrabold text-slate-900 dark:text-white">
                            {t.title}
                          </h3>
                          {t.covered_topics && (
                            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-300">{t.covered_topics}</p>
                          )}
                        </div>
                        <span className="shrink-0 rounded-lg border border-yellow-400/40 bg-yellow-400/15 px-2.5 py-1 font-mono text-xs font-extrabold text-yellow-700 dark:text-yellow-300 tabular-nums">
                          {t.rank ? `#${t.rank}/${t.total_participants}` : 'Ranked'}
                        </span>
                      </div>

                      <div className="gloss-subpanel mt-3 grid grid-cols-2 gap-2 rounded-xl p-3 text-xs">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Score</span>
                          <p className="font-mono text-sm font-extrabold text-slate-900 dark:text-white tabular-nums">
                            {t.attempt_score} / {maxScore}
                          </p>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Accuracy</span>
                          <p className="font-mono text-sm font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {t.accuracy ?? 0}%
                          </p>
                        </div>
                      </div>

                      {t.next_topic_info && (
                        <p className="mt-2.5 rounded-xl border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-xs font-medium text-blue-800 dark:text-blue-300">
                          Next Topic: {t.next_topic_info}
                        </p>
                      )}

                      <div className="mt-3 grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => void openLeaderboard(t.id)}
                          className="gloss-btn-gold inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl px-2 text-xs font-extrabold"
                        >
                          <Trophy className="h-3.5 w-3.5" />
                          Rank
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadStudentScorecardPdf({
                              branding,
                              studentName: student.name,
                              school: student.school,
                              className: student.class_name,
                              email: student.email,
                              testTitle: t.title,
                              subject: t.subject,
                              score: t.attempt_score ?? 0,
                              maxScore,
                              correctCount: t.correct_count ?? 0,
                              wrongCount: t.wrong_count ?? 0,
                              unattemptedCount: t.unattempted_count ?? 0,
                              accuracy: t.accuracy ?? 0,
                              rank: t.rank,
                              totalParticipants: t.total_participants,
                              submittedAt: t.submitted_at,
                            })
                          }
                          className="gloss-subpanel inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl px-2 text-xs font-bold text-slate-700 dark:text-white"
                        >
                          <Download className="h-3.5 w-3.5" />
                          PDF
                        </button>
                        <a
                          href={buildWhatsappUrl(
                            student.whatsapp,
                            `🏆 *${branding} Official Result*\nStudent: ${student.name}\nTest: ${t.title}\nScore: ${t.attempt_score ?? 0}/${maxScore} | Accuracy: ${t.accuracy ?? 0}% | Rank: ${t.rank ? `#${t.rank}/${t.total_participants}` : 'Ranked'}`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="gloss-btn-emerald inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl px-2 text-xs font-extrabold"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                          WhatsApp
                        </a>
                        {t.attempt_id && (
                          <button
                            type="button"
                            onClick={() => onOpenReview(t.attempt_id!)}
                            className="gloss-btn-blue inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl px-2 text-xs font-bold"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Review
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="gloss-panel hidden overflow-x-auto rounded-2xl md:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-500 dark:border-white/10 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3.5">Examination & Topic</th>
                      <th className="px-4 py-3.5">Score</th>
                      <th className="px-4 py-3.5">Accuracy</th>
                      <th className="px-4 py-3.5">Rank</th>
                      <th className="px-4 py-3.5">Status</th>
                      <th className="px-4 py-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                    {completedTests.map((t) => {
                      const maxScore = Number((t.total_q * t.marks_per_q).toFixed(2));
                      return (
                        <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.03]">
                          <td className="px-4 py-3.5">
                            <p className="font-bold text-slate-900 dark:text-white">{t.title}</p>
                            <p className="text-xs text-slate-500 dark:text-slate-300">
                              {t.subject} · {t.covered_topics || `${t.total_q} MCQs`}
                            </p>
                            {t.next_topic_info && (
                              <p className="mt-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                                Next Topic: {t.next_topic_info}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3.5 font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                            {t.attempt_score} / {maxScore}
                          </td>
                          <td className="px-4 py-3.5 font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {t.accuracy ?? 0}%
                          </td>
                          <td className="px-4 py-3.5 font-mono font-bold text-yellow-600 dark:text-yellow-400 tabular-nums">
                            {t.rank ? `#${t.rank} of ${t.total_participants}` : 'Ranked'}
                          </td>
                          <td className="px-4 py-3.5 text-xs">
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Solutions Ready
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void openLeaderboard(t.id)}
                                className="gloss-btn-gold inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-extrabold whitespace-nowrap shrink-0"
                              >
                                <Trophy className="h-3.5 w-3.5" />
                                Leaderboard
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  downloadStudentScorecardPdf({
                                    branding,
                                    studentName: student.name,
                                    school: student.school,
                                    className: student.class_name,
                                    email: student.email,
                                    testTitle: t.title,
                                    subject: t.subject,
                                    score: t.attempt_score ?? 0,
                                    maxScore,
                                    correctCount: t.correct_count ?? 0,
                                    wrongCount: t.wrong_count ?? 0,
                                    unattemptedCount: t.unattempted_count ?? 0,
                                    accuracy: t.accuracy ?? 0,
                                    rank: t.rank,
                                    totalParticipants: t.total_participants,
                                    submittedAt: t.submitted_at,
                                  })
                                }
                                className="gloss-subpanel inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:brightness-110 dark:text-white whitespace-nowrap shrink-0"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Scorecard
                              </button>
                              <a
                                href={buildWhatsappUrl(
                                  student.whatsapp,
                                  `🏆 *${branding} Official Result*\nStudent: ${student.name}\nTest: ${t.title}\nScore: ${t.attempt_score ?? 0}/${maxScore} | Accuracy: ${t.accuracy ?? 0}% | Rank: ${t.rank ? `#${t.rank}/${t.total_participants}` : 'Ranked'}`
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="gloss-btn-emerald inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-extrabold whitespace-nowrap shrink-0"
                              >
                                <Share2 className="h-3.5 w-3.5" />
                                WhatsApp
                              </a>
                              {t.attempt_id && (
                                <button
                                  type="button"
                                  onClick={() => onOpenReview(t.attempt_id!)}
                                  className="gloss-btn-blue inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold whitespace-nowrap shrink-0"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                  Review &amp; Coach
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {/* Mobile Native App BOTTOM Navigation Bar */}
      <nav
        aria-label="Student Mobile Navigation"
        className="gloss-header fixed bottom-0 inset-x-0 z-40 grid grid-cols-5 border-t border-slate-200 pb-[env(safe-area-inset-bottom)] md:hidden dark:border-white/10"
      >
        {mobileBottomTabs.map((item) => {
          const Icon = item.icon;
          const active = effectiveMobileTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`relative flex flex-col items-center justify-center gap-1 py-2.5 text-[10px] transition-colors ${
                active
                  ? 'font-extrabold text-blue-600 dark:text-yellow-400'
                  : 'font-semibold text-slate-500 dark:text-slate-300'
              }`}
            >
              <div className="relative">
                <Icon className="h-5 w-5" />
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="absolute -right-2.5 -top-1 rounded-full bg-blue-600 px-1 font-mono text-[9px] font-bold text-white">
                    {item.count}
                  </span>
                )}
              </div>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Update Profile Photo / Selfie Modal */}
      {photoModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="gloss-panel w-full max-w-lg overflow-hidden rounded-t-2xl sm:rounded-2xl">
            <div className="spectrum-line w-full" />
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
              <div className="flex items-center gap-2">
                <Camera className="h-5 w-5 text-blue-400" />
                <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                  Candidate Selfie &amp; Profile Photo
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPhotoModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-5">
              <StudentPhotoPicker
                value={draftPhoto}
                studentName={student.name}
                onChange={setDraftPhoto}
              />
              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setPhotoModalOpen(false)}
                  className="gloss-subpanel rounded-xl px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingPhoto}
                  onClick={() => void handleSavePhoto()}
                  className="gloss-btn-emerald inline-flex items-center gap-1.5 rounded-xl px-5 py-2 text-xs font-extrabold disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {savingPhoto ? 'Saving...' : 'Save Photo'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Leaderboard Modal (Bottom Sheet on Mobile, Dialog on Desktop) */}
      {leaderboardModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="gloss-panel max-h-[85vh] w-full max-w-3xl overflow-hidden rounded-t-2xl sm:rounded-2xl">
            <div className="spectrum-line w-full" />
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-white/10 sm:px-6">
              <div className="flex min-w-0 items-center gap-2.5">
                <Trophy className="h-5 w-5 shrink-0 text-yellow-500 dark:text-yellow-400" />
                <div className="min-w-0">
                  <h3 className="truncate font-display text-base font-extrabold text-slate-900 dark:text-white sm:text-lg">
                    {leaderboardModal.test.title}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {leaderboardModal.test.subject} · {leaderboardModal.entries.length} Participant(s)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLeaderboardModal(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[65vh] overflow-y-auto p-4 sm:p-6">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-white/10 dark:text-slate-400">
                  <tr>
                    <th className="py-2 pr-2 sm:pr-3">Rank</th>
                    <th className="py-2 pr-2 sm:pr-3">Candidate</th>
                    <th className="hidden py-2 pr-3 sm:table-cell">School</th>
                    <th className="py-2 pr-2 sm:pr-3">Score</th>
                    <th className="py-2">Acc.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                  {leaderboardModal.entries.map((entry) => {
                    const isMe = entry.studentId === student.id;
                    return (
                      <tr
                        key={`${entry.rank}-${entry.studentId}`}
                        className={isMe ? 'bg-blue-500/15 font-semibold' : ''}
                      >
                        <td className="py-2.5 pr-2 font-mono font-bold text-yellow-600 dark:text-yellow-400 sm:pr-3 tabular-nums">
                          #{entry.rank}
                        </td>
                        <td className="py-2.5 pr-2 text-slate-900 dark:text-white sm:pr-3">
                          <div className="flex items-center gap-2.5">
                            {entry.photoData ? (
                              <img
                                src={entry.photoData}
                                alt={entry.studentName}
                                className="h-7 w-7 shrink-0 rounded-full border border-blue-400/50 object-cover"
                              />
                            ) : (
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/15 bg-blue-500/20 font-mono text-[11px] font-bold text-blue-300">
                                {entry.studentName.slice(0, 1).toUpperCase()}
                              </span>
                            )}
                            <div>
                              <p>{entry.studentName} {isMe ? '(You)' : ''}</p>
                              <p className="text-[11px] font-normal text-slate-500 sm:hidden">{entry.school}</p>
                            </div>
                          </div>
                        </td>
                        <td className="hidden py-2.5 pr-3 text-xs text-slate-500 dark:text-slate-400 sm:table-cell">{entry.school}</td>
                        <td className="py-2.5 pr-2 font-mono font-bold sm:pr-3 tabular-nums">
                          {entry.score} / {leaderboardModal.test.maxScore}
                        </td>
                        <td className="py-2.5 font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">{entry.accuracy}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
