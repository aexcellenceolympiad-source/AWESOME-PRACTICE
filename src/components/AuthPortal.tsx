import React, { useState } from 'react';
import { Mail, MessageSquare, ShieldCheck, ArrowRight, CheckCircle2, AlertCircle, KeyRound } from 'lucide-react';
import { apiRequest } from '../api';
import type { ExamClass, GatewayStatus, StudentProfile } from '../types';

interface AuthPortalProps {
  branding: string;
  classes: ExamClass[];
  gateway: GatewayStatus;
  onStudentSuccess: (token: string, student: StudentProfile) => void;
  onOpenAdminModal: () => void;
}

export default function AuthPortal({
  branding,
  classes,
  gateway,
  onStudentSuccess,
  onOpenAdminModal,
}: AuthPortalProps) {
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [step, setStep] = useState<'form' | 'otp'>('form');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [crestFailed, setCrestFailed] = useState(false);

  const [name, setName] = useState('');
  const [school, setSchool] = useState('');
  const [classId, setClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');

  const [challengeId, setChallengeId] = useState('');
  const [emailOtp, setEmailOtp] = useState('');
  const [whatsappOtp, setWhatsappOtp] = useState('');
  const [sandboxPreview, setSandboxPreview] = useState<{ emailOtp?: string; whatsappOtp?: string } | null>(null);

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{
        challengeId: string;
        sandboxOtpPreview?: { emailOtp?: string; whatsappOtp?: string };
      }>('/api/auth/send-otp', {
        method: 'POST',
        body:
          mode === 'signup'
            ? {
                mode: 'signup',
                name,
                school,
                classId: Number(classId || classes[0]?.id),
                email,
                whatsapp,
                guardianPhone,
              }
            : {
                mode: 'login',
                email,
                whatsapp,
              },
      });
      setChallengeId(res.challengeId);
      setSandboxPreview(res.sandboxOtpPreview ?? null);
      setStep('otp');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send OTPs.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; student: StudentProfile }>('/api/auth/verify-otp', {
        method: 'POST',
        body: { challengeId, emailOtp, whatsappOtp },
      });
      onStudentSuccess(res.token, res.student);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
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
                  alt="Academic Excellence Olympiad Institutional Crest"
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
                <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-2xl" style={{ textWrap: 'balance' }}>
                  {branding}
                </h1>
              </div>
            </div>

            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl" style={{ textWrap: 'balance' }}>
              Autonomous Bilingual Olympiad & Competitive Testing
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:mt-3 sm:text-base">
              Attempt scheduled AI-curated PYQ tests inside the portal with live bilingual switching, server-enforced timers, automated evaluation, and official email scorecards.
            </p>

            <div className="mt-6 space-y-3.5 border-t border-slate-100 pt-5 dark:border-slate-800 sm:mt-8 sm:space-y-4 sm:pt-6">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">Dual Identity Verification</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 sm:text-sm">
                    Both Email and WhatsApp verification are mandatory for registration and re-login.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">Tamper-Proof Exam Execution</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 sm:text-sm">
                    Answer keys remain strictly on the server until submission. Tab switches are tracked server-side.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">Email Alerts & Official Results</p>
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
        <div className="order-1 rounded-2xl border border-slate-200 bg-white p-5 sm:p-8 dark:border-slate-800 dark:bg-slate-900 lg:order-2 lg:col-span-6">
          <div className="mb-6 flex items-center justify-between gap-4">
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {step === 'form' ? 'Student Verification Portal' : 'Enter Dual Verification Codes'}
            </h2>
            {step === 'form' && (
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setError('');
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    mode === 'signup'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  New Student
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    mode === 'login'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  Existing Login
                </button>
              </div>
            )}
          </div>

          {error && (
            <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {step === 'form' ? (
            <form onSubmit={handleSendOtp} className="space-y-4">
              {mode === 'signup' && (
                <>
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
                </>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Student Email Address (Required for Alerts & Results)
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="student@example.com"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div className={mode === 'signup' ? 'grid grid-cols-1 gap-4 sm:grid-cols-2' : ''}>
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

                {mode === 'signup' && (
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
                )}
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
                >
                  {loading ? 'Sending Verification OTPs...' : 'Send Dual OTP (Email + WhatsApp)'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                Delivery Channels: Email (
                {gateway.emailMode === 'smtp'
                  ? 'SMTP'
                  : gateway.emailMode === 'apps_script'
                    ? 'Apps Script HTTPS'
                    : 'Sandbox Preview'}
                ) · WhatsApp (
                {gateway.whatsappMode === 'whatsapp_cloud'
                  ? 'Cloud API'
                  : gateway.whatsappMode === 'apps_script'
                    ? 'Apps Script HTTPS'
                    : 'Sandbox Preview'}
                )
                {gateway.sandboxActive ? ' — Sandbox codes will preview on the next step.' : ''}
              </p>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Verification codes sent to <strong className="text-slate-900 dark:text-white">{email}</strong> and{' '}
                <strong className="text-slate-900 dark:text-white">{whatsapp}</strong>.
              </p>

              {sandboxPreview && (sandboxPreview.emailOtp || sandboxPreview.whatsappOtp) && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <p className="font-semibold">Sandbox Gateway Active (Test OTP Preview)</p>
                  <div className="mt-1.5 flex flex-wrap gap-4 font-mono">
                    {sandboxPreview.emailOtp && <span>Email OTP: {sandboxPreview.emailOtp}</span>}
                    {sandboxPreview.whatsappOtp && <span>WhatsApp OTP: {sandboxPreview.whatsappOtp}</span>}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Email 6-Digit OTP
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={emailOtp}
                    onChange={(e) => setEmailOtp(e.target.value)}
                    placeholder="000000"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-center font-mono text-lg tracking-widest text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    WhatsApp 6-Digit OTP
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={whatsappOtp}
                    onChange={(e) => setWhatsappOtp(e.target.value)}
                    placeholder="000000"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-center font-mono text-lg tracking-widest text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setStep('form');
                    setError('');
                  }}
                  className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
                >
                  {loading ? 'Verifying...' : 'Verify Both & Enter Portal'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
