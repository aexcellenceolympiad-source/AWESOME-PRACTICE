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
import StudentPhotoPicker from './StudentPhotoPicker';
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
  const [step, setStep] = useState<'welcome' | 'google' | 'profile' | 'photo_optional'>(
    sessionNotice ? 'google' : 'welcome'
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [crestFailed, setCrestFailed] = useState(false);
  const [heroFailed, setHeroFailed] = useState(false);

  const [registrationToken, setRegistrationToken] = useState('');
  const [googleEmail, setGoogleEmail] = useState('');

  const [name, setName] = useState('');
  const [school, setSchool] = useState('');
  const [classId, setClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [whatsapp, setWhatsapp] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [photoData, setPhotoData] = useState('');
  const [pendingLoginSession, setPendingLoginSession] = useState<{ token: string; student: StudentProfile } | null>(null);

  useEffect(() => {
    if (!classId && classes.length > 0) {
      setClassId(String(classes[0].id));
    }
  }, [classes, classId]);

  useEffect(() => {
    if (sessionNotice) {
      setStep('google');
    }
  }, [sessionNotice]);

  const enterLoginScreen = (preferredClassId?: number) => {
    if (preferredClassId) {
      setClassId(String(preferredClassId));
    }
    setError('');
    setStep('google');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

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
        if (!res.student.photo_data) {
          setPendingLoginSession({ token: res.token, student: res.student });
          setPhotoData('');
          setStep('photo_optional');
          return;
        }
        onStudentSuccess(res.token, res.student);
        return;
      }

      setRegistrationToken(res.registrationToken);
      setGoogleEmail(res.googleProfile.email);
      setName(res.googleProfile.name || cred.user.displayName || '');
      setPhotoData('');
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
          photoData,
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

  const handleSaveReturningPhoto = async () => {
    if (!pendingLoginSession) return;
    if (!photoData) {
      onStudentSuccess(pendingLoginSession.token, pendingLoginSession.student);
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; student?: StudentProfile }>('/api/auth/preferences', {
        method: 'PATCH',
        token: pendingLoginSession.token,
        body: { photoData },
      });
      onStudentSuccess(pendingLoginSession.token, res.student || { ...pendingLoginSession.student, photo_data: photoData });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save photo.');
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchGoogleAccount = async () => {
    setError('');
    setRegistrationToken('');
    setGoogleEmail('');
    setPendingLoginSession(null);
    setPhotoData('');
    setStep('google');
    await signOut(auth).catch(() => {});
  };

  if (step === 'welcome') {
    return (
      <div className="mx-auto max-w-6xl px-4 pt-6 pb-24 sm:px-6 md:py-10">
        {/* Dominant Bilingual Hero Split */}
        <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12 lg:gap-8">
          {/* Left Hero Proposition + Action */}
          <div className="gloss-panel flex flex-col justify-between overflow-hidden rounded-3xl lg:col-span-7">
            <div className="spectrum-line w-full" />
            <div className="flex flex-1 flex-col justify-between p-6 sm:p-9 lg:p-10">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tracking-wider text-yellow-600 dark:text-yellow-400">
                  <span>{branding}</span>
                  <span aria-hidden="true">·</span>
                  <span>Bilingual Competitive Arena</span>
                  <span aria-hidden="true">·</span>
                  <span>EN / हिंदी</span>
                </div>

                {/* Main Bilingual Headline */}
                <h1
                  className="mt-4 font-display font-extrabold leading-[1.08] tracking-tight text-slate-900 dark:text-white"
                  style={{ fontSize: 'clamp(2.25rem, 4.5vw, 3.75rem)', textWrap: 'balance' }}
                >
                  <span className="bg-gradient-to-r from-yellow-300 via-emerald-300 to-blue-400 bg-clip-text text-transparent">
                    टॉप करना है क्या?
                  </span>
                  <span className="mt-2 block text-slate-900 dark:text-white">
                    Want to Top Your Exams?
                  </span>
                </h1>

                {/* Bilingual Unlimited Practice Value Proposition */}
                <div className="mt-6 space-y-3 border-t border-slate-200 pt-5 dark:border-white/10">
                  <p className="font-display text-lg font-bold leading-snug text-emerald-700 dark:text-emerald-300 sm:text-xl">
                    असीमित टॉपिक-वाइज प्रैक्टिस करें — हिंदी और अंग्रेज़ी दोनों में!
                  </p>
                  <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-200 sm:text-base">
                    <strong className="text-slate-900 dark:text-white">Practice Unlimited Topic-Wise Tests</strong> with daily scheduled PYQ papers, instant live leaderboard ranks, step-by-step solutions, and your personal Mistake Revision Book.
                  </p>
                </div>

                {/* Single Primary CTA */}
                <div className="mt-7 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => enterLoginScreen()}
                    className="gloss-btn-emerald inline-flex min-h-[52px] items-center justify-center gap-3 rounded-2xl px-7 py-3.5 text-sm font-extrabold sm:text-base whitespace-nowrap shrink-0"
                  >
                    <span>शुरू करें — Login / Sign In</span>
                    <ArrowRight className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAdminModal}
                    className="inline-flex min-h-[44px] items-center gap-1.5 px-2 text-xs font-bold text-yellow-600 underline-offset-4 hover:underline dark:text-yellow-400 whitespace-nowrap shrink-0 sm:text-sm"
                  >
                    <KeyRound className="h-4 w-4" />
                    Admin Console
                  </button>
                </div>
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-white/10 dark:text-slate-300">
                <span>100% Bilingual (हिंदी + English)</span>
                <span aria-hidden="true">·</span>
                <span>Live CBT Timer &amp; Instant Rank</span>
                <span aria-hidden="true">·</span>
                <span>Scorecard PDF &amp; WhatsApp Share</span>
              </div>
            </div>
          </div>

          {/* Right Media + Numbered Bilingual Feature Pillars */}
          <div className="gloss-panel flex flex-col justify-between overflow-hidden rounded-3xl lg:col-span-5">
            <div className="relative h-48 w-full overflow-hidden border-b border-slate-200 bg-[#05070d] sm:h-56 dark:border-white/10">
              {!heroFailed ? (
                <img
                  src="/src/assets/images/obsidian_hero_prism_1796142400438.jpg"
                  alt="Awesome Practice Spectrum Showcase"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div
                  className="h-full w-full"
                  style={{
                    background:
                      'radial-gradient(circle at 20% 30%, rgba(59,130,246,0.45), transparent 55%), radial-gradient(circle at 50% 40%, rgba(16,185,129,0.4), transparent 55%), radial-gradient(circle at 80% 35%, rgba(250,204,21,0.35), transparent 55%), #05070d',
                  }}
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#070a12] via-[#070a12]/50 to-transparent" />
              <div className="absolute bottom-4 left-5 right-5 flex items-center gap-3.5">
                {!crestFailed ? (
                  <img
                    src="/src/assets/images/obsidian_olympiad_crest_1796142401025.jpg"
                    alt="Awesome Practice Crest"
                    referrerPolicy="no-referrer"
                    onError={() => setCrestFailed(true)}
                    className="h-12 w-12 shrink-0 rounded-2xl border border-white/25 object-cover shadow-lg sm:h-14 sm:w-14"
                  />
                ) : (
                  <div className="gloss-btn-blue flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl sm:h-14 sm:w-14">
                    <ShieldCheck className="h-6 w-6 text-white" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate font-display text-lg font-extrabold text-white">
                    {branding}
                  </p>
                  <p className="text-xs text-slate-300">
                    रोज़ नए सवाल · Daily Live Mock Series
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-1 flex-col justify-between divide-y divide-slate-200 px-6 py-4 dark:divide-white/10">
              <div className="py-3.5">
                <p className="font-display text-sm font-bold text-blue-700 dark:text-blue-300">
                  01. टॉपिक-वाइज अनलिमिटेड प्रैक्टिस / Topic-Wise Practice
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  हर चैप्टर और टॉपिक के चुनिंदा PYQ व हाई-लेवल प्रश्नों का रोज़ नियमित अभ्यास।
                </p>
              </div>
              <div className="py-3.5">
                <p className="font-display text-sm font-bold text-yellow-700 dark:text-yellow-300">
                  02. हिंदी और अंग्रेज़ी दोनों / Live Dual-Language CBT
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  टेस्ट के बीच एक क्लिक में प्रश्न और हल हिंदी या English में देखें — लाजवाब मैथ व केमिस्ट्री फॉर्मेट के साथ।
                </p>
              </div>
              <div className="py-3.5">
                <p className="font-display text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  03. तुरंत रैंक, PDF व डाउट सॉल्वर / Instant Rank &amp; Coach
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  सबमिट करते ही ऑल-बैच रैंक, PDF स्कोरकार्ड, WhatsApp शेयर और Ravish Sir डाउट सॉल्वर।
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Active Exam Tracks Strip */}
        {classes.length > 0 && (
          <div className="mt-6">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-slate-700 dark:text-slate-200 sm:text-base">
                उपलब्ध परीक्षा बैच · Active Exam Tracks ({classes.length})
              </h2>
              <button
                type="button"
                onClick={() => enterLoginScreen()}
                className="text-xs font-bold text-blue-600 hover:underline dark:text-blue-400"
              >
                Login &amp; Join Batch →
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {classes.slice(0, 4).map((cls) => (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => enterLoginScreen(cls.id)}
                  className="gloss-panel flex items-center justify-between gap-3 rounded-2xl p-4 text-left transition-transform hover:-translate-y-0.5"
                >
                  <div className="min-w-0">
                    <p className="truncate font-display text-sm font-extrabold text-slate-900 dark:text-white">
                      {cls.name}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-300">
                      {cls.description || 'Topic-wise daily live tests'}
                    </p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-emerald-500" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 pt-6 pb-24 sm:px-6 md:py-10">
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12 lg:gap-8">
        {/* Left Institutional Column (appears after auth form on mobile phones) */}
        <div className="gloss-panel order-2 flex flex-col justify-between overflow-hidden rounded-3xl lg:order-1 lg:col-span-6">
          {/* 16:9 Obsidian Glass Prism Showcase */}
          <div className="relative h-44 w-full overflow-hidden border-b border-slate-200 bg-[#05070d] sm:h-52 dark:border-white/10">
            {!heroFailed ? (
              <img
                src="/src/assets/images/obsidian_hero_prism_1796142400438.jpg"
                alt="Awesome Practice Spectrum Showcase"
                referrerPolicy="no-referrer"
                onError={() => setHeroFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div
                className="h-full w-full"
                style={{
                  background:
                    'radial-gradient(circle at 20% 30%, rgba(59,130,246,0.45), transparent 55%), radial-gradient(circle at 50% 40%, rgba(16,185,129,0.4), transparent 55%), radial-gradient(circle at 80% 35%, rgba(250,204,21,0.35), transparent 55%), #05070d',
                }}
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#070a12] via-[#070a12]/55 to-transparent" />
            <div className="absolute bottom-4 left-5 right-5 flex items-center gap-3.5 sm:left-7 sm:right-7">
              {!crestFailed ? (
                <img
                  src="/src/assets/images/obsidian_olympiad_crest_1796142401025.jpg"
                  alt="Awesome Practice Institutional Crest"
                  referrerPolicy="no-referrer"
                  onError={() => setCrestFailed(true)}
                  className="h-14 w-14 shrink-0 rounded-2xl border border-white/25 object-cover shadow-lg sm:h-16 sm:w-16"
                />
              ) : (
                <div className="gloss-btn-blue flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl sm:h-16 sm:w-16">
                  <ShieldCheck className="h-7 w-7 text-white sm:h-8 sm:w-8" />
                </div>
              )}
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-widest text-yellow-400">
                  Official Examination Portal
                </p>
                <h1
                  className="truncate font-display text-xl font-extrabold tracking-tight text-white sm:text-2xl"
                  style={{ textWrap: 'balance' }}
                >
                  {branding}
                </h1>
              </div>
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-between p-5 sm:p-8">
            <div>
              <h2
                className="font-display text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-3xl"
                style={{ textWrap: 'balance' }}
              >
                Bilingual Competitive &amp; Practice Exam Portal
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:mt-3 sm:text-base">
                Attempt scheduled PYQ practice tests inside the portal with live bilingual switching, server-enforced timers, automated evaluation, and official email scorecards.
              </p>

              <div className="mt-6 space-y-4 border-t border-slate-200 pt-5 dark:border-white/10 sm:mt-7 sm:pt-6">
                <div className="flex items-start gap-3.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-blue-500/35 bg-blue-500/15 text-blue-600 dark:text-blue-400">
                    <CheckCircle2 className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      One-Click Google Sign-In (No OTP)
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 sm:text-sm">
                      Students sign in directly with Google — no OTP codes or student passwords required.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-yellow-400/35 bg-yellow-400/15 text-yellow-600 dark:text-yellow-400">
                    <Smartphone className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      Stay Logged In Until Exit · Single-Device Lock
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 sm:text-sm">
                      Your device remains signed in permanently until you click Exit. Signing in on a new device requires Google login and automatically signs out the old device.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      Email Alerts &amp; Official Results
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 sm:text-sm">
                      Receive email notifications whenever a new test goes live and receive your ranked scorecard on completion.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-slate-200 pt-4 text-sm dark:border-white/10 sm:mt-8 sm:pt-5">
              <span className="text-slate-600 dark:text-slate-300">
                Active Tracks:{' '}
                <strong className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {classes.length}
                </strong>
              </span>
              <button
                type="button"
                onClick={onOpenAdminModal}
                className="inline-flex items-center gap-1.5 font-semibold text-yellow-600 underline-offset-4 hover:underline dark:text-yellow-400 whitespace-nowrap shrink-0"
              >
                <KeyRound className="h-4 w-4" />
                Admin Console
              </button>
            </div>
          </div>
        </div>

        {/* Right Auth Card (appears FIRST on mobile screens for instant app login) */}
        <div className="gloss-panel order-1 flex flex-col overflow-hidden rounded-3xl lg:order-2 lg:col-span-6">
          <div className="spectrum-line w-full" />
          <div className="flex flex-1 flex-col justify-center p-5 sm:p-8">
            <div className="mb-6">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-widest text-blue-600 dark:text-blue-400">
                  {step === 'google'
                    ? 'Candidate Authentication'
                    : step === 'photo_optional'
                    ? 'Candidate Admit Photo'
                    : 'Profile Verification'}
                </p>
                {step === 'google' && (
                  <button
                    type="button"
                    onClick={() => setStep('welcome')}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                  >
                    ← Back
                  </button>
                )}
              </div>
              <h2 className="mt-1 font-display text-2xl font-extrabold text-slate-900 dark:text-white sm:text-3xl">
                {step === 'google'
                  ? 'Student Sign In'
                  : step === 'photo_optional'
                  ? 'Add Your Selfie or Photo'
                  : 'Complete Student Profile'}
              </h2>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 sm:text-sm">
                {step === 'google'
                  ? 'Sign in with your Google account — upload a quick selfie or photo right after.'
                  : step === 'photo_optional'
                  ? `Welcome back, ${pendingLoginSession?.student.name || 'Student'}! Take a quick live selfie or upload your photo (optional).`
                  : 'One-time profile setup with selfie/photo for your Google account.'}
              </p>
            </div>

            {sessionNotice && (
              <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-yellow-400/40 bg-yellow-400/10 p-3.5 text-sm font-medium text-yellow-900 dark:text-yellow-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-yellow-600 dark:text-yellow-400" />
                <span>{sessionNotice}</span>
              </div>
            )}

            {error && (
              <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 text-sm font-medium text-red-800 dark:text-red-300">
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
                  className="gloss-btn-blue inline-flex w-full items-center justify-center gap-3 rounded-2xl px-5 py-4 text-sm font-extrabold disabled:opacity-60"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white shadow-sm">
                    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
                  </span>
                  <span>{loading ? 'Signing in with Google...' : 'Continue with Google'}</span>
                  <ArrowRight className="h-4 w-4 text-white/90" />
                </button>

                <div className="gloss-subpanel rounded-2xl p-4 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  <p className="font-bold text-slate-900 dark:text-white">
                    How Student Login Works:
                  </p>
                  <ul className="mt-2.5 list-disc space-y-1.5 pl-4">
                    <li>New &amp; existing students both sign in with Google above (no OTP needed).</li>
                    <li>Once signed in, you stay logged in permanently on this device until you click Exit.</li>
                    <li>Logging in from a second device requires Google verification and ends the previous device&apos;s session.</li>
                  </ul>
                </div>

                <div className="flex items-center justify-between border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">
                  <span>Password access is reserved for Admin only.</span>
                  <button
                    type="button"
                    onClick={onOpenAdminModal}
                    className="font-bold text-yellow-600 hover:underline dark:text-yellow-400"
                  >
                    Admin Login →
                  </button>
                </div>
              </div>
            ) : step === 'photo_optional' && pendingLoginSession ? (
              <div className="space-y-5">
                <StudentPhotoPicker
                  value={photoData}
                  studentName={pendingLoginSession.student.name}
                  onChange={setPhotoData}
                  compact
                />
                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <button
                    type="button"
                    disabled={loading || !photoData}
                    onClick={() => void handleSaveReturningPhoto()}
                    className="gloss-btn-emerald inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-extrabold disabled:opacity-50"
                  >
                    {loading ? 'Saving Photo...' : 'Save Photo & Enter Dashboard'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => onStudentSuccess(pendingLoginSession.token, pendingLoginSession.student)}
                    className="gloss-subpanel rounded-xl px-4 py-3 text-sm font-bold text-slate-700 hover:brightness-110 dark:text-slate-200"
                  >
                    Skip for Now →
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCompleteProfile} className="space-y-4">
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-emerald-700 dark:text-emerald-300">
                      Google Verified
                    </p>
                    <p className="truncate font-mono text-emerald-800 dark:text-emerald-200">
                      {googleEmail}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSwitchGoogleAccount()}
                    className="gloss-subpanel shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-bold text-emerald-700 hover:brightness-110 dark:text-emerald-300"
                  >
                    Change Account
                  </button>
                </div>

                <StudentPhotoPicker
                  value={photoData}
                  studentName={name || 'Student'}
                  onChange={setPhotoData}
                  compact
                />

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Student Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Aarav Kumar"
                      className="gloss-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      School / Institution
                    </label>
                    <input
                      type="text"
                      required
                      value={school}
                      onChange={(e) => setSchool(e.target.value)}
                      placeholder="e.g. DAV Ranchi"
                      className="gloss-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Target Class / Exam Track
                  </label>
                  <select
                    required
                    value={classId}
                    onChange={(e) => setClassId(e.target.value)}
                    className="gloss-input w-full rounded-xl px-3.5 py-2.5 text-sm"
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
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      WhatsApp Number (Required)
                    </label>
                    <div className="relative">
                      <MessageSquare className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-emerald-500" />
                      <input
                        type="tel"
                        required
                        value={whatsapp}
                        onChange={(e) => setWhatsapp(e.target.value)}
                        placeholder="10-digit WhatsApp no."
                        className="gloss-input w-full rounded-xl py-2.5 pl-10 pr-3.5 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Guardian Phone Number
                    </label>
                    <input
                      type="tel"
                      required
                      value={guardianPhone}
                      onChange={(e) => setGuardianPhone(e.target.value)}
                      placeholder="Parent / Guardian no."
                      className="gloss-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="gloss-btn-emerald inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-extrabold disabled:opacity-60"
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
    </div>
  );
}
