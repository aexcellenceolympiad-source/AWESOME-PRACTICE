import React, { useEffect, useState } from 'react';
import { KeyRound, Lock, LogOut, Moon, ShieldCheck, Sun, UserCheck, X } from 'lucide-react';
import { apiRequest } from './api';
import AuthPortal from './components/AuthPortal';
import StudentDashboard from './components/StudentDashboard';
import ExamWorkspace from './components/ExamWorkspace';
import AdminMissionControl from './components/AdminMissionControl';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import type { ExamClass, GatewayStatus, StudentProfile, StudentTestSummary } from './types';

type ActiveRoute =
  | { view: 'auth' }
  | { view: 'dashboard' }
  | { view: 'exam'; test: StudentTestSummary }
  | { view: 'review'; attemptId: number }
  | { view: 'admin' };

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [branding, setBranding] = useState('ACADEMIC EXCELLENCE OLYMPIAD');
  const [classes, setClasses] = useState<ExamClass[]>([]);
  const [gateway, setGateway] = useState<GatewayStatus>({
    emailMode: 'sandbox',
    whatsappMode: 'contact_only',
    sandboxActive: true,
  });

  // In-memory session tokens (never persisted in localStorage/sessionStorage)
  const [studentToken, setStudentToken] = useState<string | null>(null);
  const [student, setStudent] = useState<StudentProfile | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [route, setRoute] = useState<ActiveRoute>({ view: 'auth' });

  // Admin auth modal state
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminSetupRequired, setAdminSetupRequired] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirm, setAdminConfirm] = useState('');
  const [adminAuthError, setAdminAuthError] = useState('');
  const [adminAuthLoading, setAdminAuthLoading] = useState(false);

  const loadPublicConfig = async () => {
    try {
      const cfg = await apiRequest<{
        branding: string;
        classes: ExamClass[];
        gateway: GatewayStatus;
      }>('/api/public/config');
      setBranding(cfg.branding);
      setClasses(cfg.classes);
      setGateway(cfg.gateway);
    } catch {
      // Keep fallback branding until server responds
    }
  };

  useEffect(() => {
    void loadPublicConfig();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', darkMode ? '#0f172a' : '#1d4ed8');
    }
  }, [darkMode]);

  const openAdminAccess = async () => {
    if (adminToken) {
      setRoute({ view: 'admin' });
      return;
    }
    setAdminAuthError('');
    setAdminPassword('');
    setAdminConfirm('');
    setAdminModalOpen(true);
    try {
      const status = await apiRequest<{ setupRequired: boolean }>('/api/admin/auth-status');
      setAdminSetupRequired(status.setupRequired);
    } catch {
      setAdminSetupRequired(false);
    }
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminAuthError('');

    if (adminSetupRequired && adminPassword !== adminConfirm) {
      setAdminAuthError('Passwords do not match.');
      return;
    }

    setAdminAuthLoading(true);
    try {
      const endpoint = adminSetupRequired ? '/api/admin/setup' : '/api/admin/login';
      const res = await apiRequest<{ token: string }>(endpoint, {
        method: 'POST',
        body: { password: adminPassword },
      });
      setAdminToken(res.token);
      setAdminModalOpen(false);
      setRoute({ view: 'admin' });
    } catch (err) {
      setAdminAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAdminAuthLoading(false);
    }
  };

  const handleStudentLogout = () => {
    setStudentToken(null);
    setStudent(null);
    setRoute({ view: 'auth' });
  };

  const handleAdminLogout = () => {
    setAdminToken(null);
    setRoute(student && studentToken ? { view: 'dashboard' } : { view: 'auth' });
  };

  const isInExamScreen = route.view === 'exam';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
      {/* Adaptive App Header: Compact app bar on Mobile, 3-Zone Top Bar on Laptop/Desktop */}
      {!isInExamScreen && (
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
            {/* Zone 1: Brand Emblem + Wordmark */}
            <button
              type="button"
              onClick={() => {
                if (route.view === 'admin' && adminToken) return;
                setRoute(student && studentToken ? { view: 'dashboard' } : { view: 'auth' });
              }}
              className="flex min-w-0 items-center gap-2.5 text-left"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white shadow-sm">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <span className="truncate font-display text-sm font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-base md:text-lg">
                {branding}
              </span>
            </button>

            {/* Zone 2: Laptop/Desktop Top Navigation Links */}
            <nav className="hidden items-center gap-5 text-sm font-medium text-slate-600 dark:text-slate-300 md:flex">
              <button
                type="button"
                onClick={() => setRoute(student && studentToken ? { view: 'dashboard' } : { view: 'auth' })}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  route.view === 'auth' || route.view === 'dashboard' || route.view === 'review'
                    ? 'font-semibold text-blue-700 dark:text-blue-400'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {student ? 'Dashboard' : 'Student Portal'}
              </button>
              <button
                type="button"
                onClick={() => void openAdminAccess()}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  route.view === 'admin'
                    ? 'font-semibold text-blue-700 dark:text-blue-400'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Admin Console
              </button>
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
              >
                {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                {darkMode ? 'Light' : 'Dark'}
              </button>
            </nav>

            {/* Zone 3: Quick Actions + In-App PWA Install */}
            <div className="flex items-center gap-2 shrink-0">
              <div className="hidden sm:block">
                <PWAInstallButton />
              </div>
              <div className="sm:hidden">
                <PWAInstallButton compact />
              </div>

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label="Toggle theme"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 md:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              {route.view === 'admin' ? (
                <button
                  type="button"
                  onClick={handleAdminLogout}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 sm:px-4 sm:py-2 whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Exit Admin</span>
                  <span className="sm:hidden">Exit</span>
                </button>
              ) : student && studentToken ? (
                <button
                  type="button"
                  onClick={handleStudentLogout}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 sm:px-4 sm:py-2 whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign Out</span>
                  <span className="sm:hidden">Out</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void openAdminAccess()}
                  className="hidden rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-800 md:inline-flex whitespace-nowrap shrink-0"
                >
                  Admin Console
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      {/* Active Route View */}
      {route.view === 'auth' && (
        <AuthPortal
          branding={branding}
          classes={classes}
          gateway={gateway}
          onStudentSuccess={(tok, prof) => {
            setStudentToken(tok);
            setStudent(prof);
            setRoute({ view: 'dashboard' });
          }}
          onOpenAdminModal={() => void openAdminAccess()}
        />
      )}

      {route.view === 'dashboard' && student && studentToken && (
        <StudentDashboard
          branding={branding}
          token={studentToken}
          student={student}
          onStartTest={(test) => setRoute({ view: 'exam', test })}
          onOpenReview={(attemptId) => setRoute({ view: 'review', attemptId })}
          onUpdateStudent={setStudent}
        />
      )}

      {route.view === 'exam' && student && studentToken && (
        <ExamWorkspace
          token={studentToken}
          studentId={student.id}
          studentName={student.name}
          initialMode="instructions"
          selectedTest={route.test}
          onExitToDashboard={() => setRoute({ view: 'dashboard' })}
        />
      )}

      {route.view === 'review' && student && studentToken && (
        <ExamWorkspace
          token={studentToken}
          studentId={student.id}
          studentName={student.name}
          initialMode="review"
          reviewAttemptId={route.attemptId}
          onExitToDashboard={() => setRoute({ view: 'dashboard' })}
        />
      )}

      {route.view === 'admin' && adminToken && (
        <AdminMissionControl
          token={adminToken}
          onRefreshPublicConfig={() => void loadPublicConfig()}
        />
      )}

      {/* Mobile Bottom App Navigation Bar for Auth Landing View */}
      {route.view === 'auth' && (
        <nav
          aria-label="Mobile Navigation"
          className="fixed bottom-0 inset-x-0 z-40 grid grid-cols-3 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden dark:border-slate-800 dark:bg-slate-900/95"
        >
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-semibold text-blue-700 dark:text-blue-400"
          >
            <UserCheck className="h-5 w-5" />
            <span>Student</span>
          </button>
          <button
            type="button"
            onClick={() => void openAdminAccess()}
            className="flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium text-slate-600 dark:text-slate-300"
          >
            <KeyRound className="h-5 w-5" />
            <span>Admin</span>
          </button>
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium text-slate-600 dark:text-slate-300"
          >
            {darkMode ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            <span>{darkMode ? 'Light' : 'Dark'}</span>
          </button>
        </nav>
      )}

      {/* Admin Setup / Sign-In Modal */}
      {adminModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/70 p-4 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="h-5 w-5 text-blue-700 dark:text-blue-400" />
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {adminSetupRequired ? 'First-Run Admin Setup' : 'Admin Console Sign In'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAdminModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {adminSetupRequired
                ? 'Set your private Admin password once to lock and claim the Mission Control console (or configure ADMIN_PASSCODE in Secrets).'
                : 'Enter your Admin password to manage AI schedules, classes, tests, and student records.'}
            </p>

            {adminAuthError && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
                {adminAuthError}
              </div>
            )}

            <form onSubmit={handleAdminSubmit} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {adminSetupRequired ? 'Create Admin Password (min 6 chars)' : 'Admin Password'}
                </label>
                <input
                  type="password"
                  required
                  minLength={adminSetupRequired ? 6 : 1}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              {adminSetupRequired && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Confirm Admin Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={adminConfirm}
                    onChange={(e) => setAdminConfirm(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm outline-none focus:border-blue-600 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={adminAuthLoading}
                className="w-full rounded-xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {adminAuthLoading
                  ? 'Authenticating...'
                  : adminSetupRequired
                  ? 'Claim & Open Admin Console'
                  : 'Unlock Admin Console'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Offline Status Banner */}
      <OfflineIndicator />

      {/* Quiet Footer (Desktop/Laptop only so Mobile maintains pure native-app bottom bar) */}
      {!isInExamScreen && (
        <footer className="hidden border-t border-slate-200 bg-white py-5 text-center text-xs text-slate-500 md:block dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          {branding} · Autonomous Examination & Evaluation Platform
        </footer>
      )}
    </div>
  );
}
