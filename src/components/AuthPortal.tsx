import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  MessageSquare,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { apiRequest } from '../api';
import { getOrCreateDeviceId } from '../App';
import { auth, googleProvider } from '../firebase';
import type { ExamClass, StudentProfile } from '../types';

interface AuthPortalProps {
  branding: string;
  classes: ExamClass[];
  sessionNotice?: string;
  onClearNotice?: () => void;
  onStudentSuccess: (token: string, student: StudentProfile) => void;
  onOpenAdminModal: () => void;
}

export default function AuthPortal({
  branding,
  classes,
  sessionNotice,
  onClearNotice,
  onStudentSuccess,
  onOpenAdminModal,
}: AuthPortalProps) {
  const [step, setStep] = useState<'google' | 'profile'>('google');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [crestFailed, setCrestFailed] = useState(false);

  const [registrationToken, setRegistrationToken] = useState('');
  const [googleEmail, setGoogleEmail] = useState('');

  const [name, setName] = useState('');
  const [school, setSchool] = useState('');
  const [classId, setClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [whatsapp, setWhatsapp] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');

  useEffect(() => {
    if (!classId && classes.length > 0) {
      setClassId(String(classes[0].id));
    }
  }, [classes, classId]);

  const handleGoogleSignIn = async () => {
    setError('');
    onClearNotice?.();
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const idToken = await cred.user.getIdToken(true);
      const deviceId = getOrCreateDeviceId();

      const res = await apiRequest<
        | { needsProfile: false; token: string; student: StudentProfile }
        | {
            needsProfile: true;
            registrationToken: string;
            googleProfile: { email: string; name: string };
          }
      >('/api/auth/google', {
        method: 'POST',
        body: { idToken, deviceId },
      });

      if (!res.needsProfile) {
        onStudentSuccess(res.token, res.student);
        return;
      }

      setRegistrationToken(res.registrationToken);
      setGoogleEmail(res.googleProfile.email);
      setName(res.googleProfile.name || cred.user.displayName || '');
      setStep('profile');
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Google sign-in popup was closed. Please click "Continue with Google" to sign in.');
      } else if (code === 'auth/popup-blocked') {
        setError('Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.');
      } else if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setError(
          `Domain "${host}" is not yet authorized in Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else {
        setError(err instanceof Error ? err.message : 'Google Sign-In failed. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const deviceId = getOrCreateDeviceId();
      const res = await apiRequest<{ token: string; student: StudentProfile }>('/api/auth/google/complete', {
        method: 'POST',
        body: {
          registrationToken,
          name,
          school,
          classId: Number(classId || classes[0]?.id),
          whatsapp,
          guardianPhone,
          deviceId,
        },
      });
      onStudentSuccess(res.token, res.student);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save student profile.');
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchGoogleAccount = async () => {
    setError('');
    setRegistrationToken('');
    setGoogleEmail('');
    setStep('google');
    await signOut(auth).catch(() => {});
  };

  return (
    <div className="mx-auto max-w-6xl px-4 pt-5 pb-24 sm:px-6 md:py-10">
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12 lg:gap-8">
        {/* Left Institutional Column (appears after auth form on mobile phones) */}
        <div className="order-2 flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 sm:p-8 dark:border-slate-800 dark:bg-slate-900 lg:order-1 lg:col-span-6">
          <div>
            <div className="mb-5 flex items-center gap-3.5 sm:mb-6 sm:gap-4">
              {!crestFailed ? (
                <img
                  src="/src/assets/images/aeo_crest_1795277669031.jpg"
                  alt="Awesome Practice Institutional Crest"
                  referrerPolicy="no-referrer"
                  onError={() => setCrestFailed(true)}
                  className="h-14 w-14 rounded-xl border border-slate-200 object-cover dark:border-slate-700 sm:h-16 sm:w-16"
                />
              ) : (
                <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300 sm:h-16 sm:w-16">
                  <ShieldCheck className="h-7 w-7 sm:h-8 sm:w-8" />
                </div>
              )}
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Official Examination Portal
                </p>
                <h1
                  className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl"
                  style={{ textWrap: 'balance' }}
                >
                  {branding}
                </h1>
              </div>
            </div>

            <h2
              className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl"
              style={{ textWrap: 'balance' }}
            >
              Bilingual Competitive &amp; Practice Exam Portal
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:mt-3 sm:text-base">
              Attempt scheduled PYQ practice tests inside the portal with live bilingual switching, server-enforced timers, automated evaluation, and official email scorecards.
            </p>

            <div className="mt-6 space-y-3.5 border-t border-slate-100 pt-5 dark:border-slate-800 sm:mt-8 sm:space-y-4 sm:pt-6">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    One-Click Google Sign-In (No OTP)
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 sm:text-sm">
                    Students sign in directly with Google — no OTP codes or student passwords required.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Stay Logged In Until Exit · Single-Device Lock
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 sm:text-sm">
                    Your device remains signed in permanently until you click Exit. Signing in on a new device requires Google login and automatically signs out the old device.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Email Alerts &amp; Official Results
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 sm:text-sm">
                    Receive email notifications whenever a new test goes live and receive your ranked scorecard on completion.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4 text-sm dark:border-slate-800 sm:mt-8 sm:pt-5">
            <span className="text-slate-500 dark:text-slate-400">
              Active Tracks: <strong className="font-mono text-slate-800 dark:text-slate-200">{classes.length}</strong>
            </span>
            <button
              type="button"
              onClick={onOpenAdminModal}
              className="inline-flex items-center gap-1.5 font-medium text-slate-600 underline-offset-4 hover:text-blue-700 hover:underline dark:text-slate-300 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
            >
              <KeyRound className="h-4 w-4" />
              Admin Console
            </button>
          </div>
        </div>

        {/* Right Auth Card (appears FIRST on mobile screens for instant app login) */}
        <div className="order-1 flex flex-col justify-center rounded-2xl border border-slate-200 bg-white p-5 sm:p-8 dark:border-slate-800 dark:bg-slate-900 lg:order-2 lg:col-span-6">
          <div className="mb-6">
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white sm:text-2xl">
              {step === 'google' ? 'Student Sign In' : 'Complete Student Profile'}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
              {step === 'google'
                ? 'Sign in with your Google account — no OTP or password needed.'
                : 'One-time profile setup for your Google account.'}
            </p>
          </div>

          {sessionNotice && (
            <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{sessionNotice}</span>
            </div>
          )}

          {error && (
            <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {step === 'google' ? (
            <div className="space-y-5">
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-5 py-3.5 text-sm font-bold text-slate-900 shadow-sm transition-all hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-600/30 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:hover:bg-slate-800"
              >
                <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>{loading ? 'Signing in with Google...' : 'Continue with Google'}</span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </button>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                <p className="font-semibold text-slate-800 dark:text-slate-100">
                  How Student Login Works:
                </p>
                <ul className="mt-2 list-disc space-y-1.5 pl-4">
                  <li>New &amp; existing students both sign in with Google above (no OTP needed).</li>
                  <li>Once signed in, you stay logged in permanently on this device until you click Exit.</li>
                  <li>Logging in from a second device requires Google verification and ends the previous device&apos;s session.</li>
                </ul>
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <span>Password access is reserved for Admin only.</span>
                <button
                  type="button"
                  onClick={onOpenAdminModal}
                  className="font-semibold text-blue-700 hover:underline dark:text-blue-400"
                >
                  Admin Login →
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleCompleteProfile} className="space-y-4">
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs dark:border-emerald-900/50 dark:bg-emerald-950/30">
                <div className="min-w-0">
                  <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                    Google Verified
                  </p>
                  <p className="truncate font-mono text-emerald-700 dark:text-emerald-300">
                    {googleEmail}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSwitchGoogleAccount()}
                  className="shrink-0 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-200"
                >
                  Change Account
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Student Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Aarav Kumar"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    School / Institution
                  </label>
                  <input
                    type="text"
                    required
                    value={school}
                    onChange={(e) => setSchool(e.target.value)}
                    placeholder="e.g. DAV Ranchi"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Target Class / Exam Track
                </label>
                <select
                  required
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="">Select Class / Exam</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    WhatsApp Number (Required)
                  </label>
                  <div className="relative">
                    <MessageSquare className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                    <input
                      type="tel"
                      required
                      value={whatsapp}
                      onChange={(e) => setWhatsapp(e.target.value)}
                      placeholder="10-digit WhatsApp no."
                      className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Guardian Phone Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={guardianPhone}
                    onChange={(e) => setGuardianPhone(e.target.value)}
                    placeholder="Parent / Guardian no."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
                >
                  {loading ? 'Saving Profile...' : 'Complete Setup & Enter Portal'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
