import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Languages,
  LayoutGrid,
  ShieldAlert,
  Trophy,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../api';
import type {
  AttemptResultSummary,
  ExamQuestion,
  LeaderboardEntry,
  ReviewQuestion,
  StudentTestSummary,
} from '../types';

interface ExamWorkspaceProps {
  token: string;
  studentId: number;
  initialMode: 'instructions' | 'review';
  selectedTest?: StudentTestSummary;
  reviewAttemptId?: number;
  onExitToDashboard: () => void;
}

export default function ExamWorkspace({
  token,
  studentId,
  initialMode,
  selectedTest,
  reviewAttemptId,
  onExitToDashboard,
}: ExamWorkspaceProps) {
  const [stage, setStage] = useState<'instructions' | 'exam' | 'result' | 'review'>(initialMode);
  const [lang, setLang] = useState<'en' | 'hi'>('en');
  const [loading, setLoading] = useState(initialMode === 'review');
  const [error, setError] = useState('');

  // Active exam state
  const [attemptId, setAttemptId] = useState<number | null>(null);
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [warningsCount, setWarningsCount] = useState(0);
  const [showPaletteMobile, setShowPaletteMobile] = useState(false);

  // Modals
  const [warningModalText, setWarningModalText] = useState<string | null>(null);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Result, Leaderboard & Review state
  const [result, setResult] = useState<AttemptResultSummary | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [testInfo, setTestInfo] = useState<{
    title: string;
    subject: string;
    coveredTopics: string;
    nextTopicInfo: string;
  } | null>(null);
  const [autoSubmitNotice, setAutoSubmitNotice] = useState('');
  const [reviewData, setReviewData] = useState<{
    testTitle: string;
    subject: string;
    coveredTopics: string;
    nextTopicInfo: string;
    attempt: AttemptResultSummary & { totalParticipants: number };
    questions: ReviewQuestion[];
  } | null>(null);

  const lastViolationTsRef = useRef<number>(0);
  const examActiveRef = useRef(false);

  useEffect(() => {
    examActiveRef.current = stage === 'exam' && attemptId !== null;
  }, [stage, attemptId]);

  const loadReviewByAttemptId = async (targetAttemptId: number) => {
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest<{
        attempt: AttemptResultSummary & { totalParticipants: number };
        test: { title: string; subject: string; covered_topics: string; next_topic_info: string };
        questions: ReviewQuestion[];
      }>(`/api/student/attempts/${targetAttemptId}/review`, { token });
      setReviewData({
        testTitle: data.test.title,
        subject: data.test.subject,
        coveredTopics: data.test.covered_topics,
        nextTopicInfo: data.test.next_topic_info,
        attempt: data.attempt,
        questions: data.questions,
      });
      setStage('review');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load review.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialMode === 'review' && reviewAttemptId) {
      void loadReviewByAttemptId(reviewAttemptId);
    }
  }, [initialMode, reviewAttemptId, token]);

  const handleStartExam = async () => {
    if (!selectedTest) return;
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest<{
        attempt: {
          id: number;
          warnings_count: number;
          answers: Record<string, number>;
          remainingSeconds: number;
        };
        questions: ExamQuestion[];
      }>(`/api/student/tests/${selectedTest.id}/start`, {
        method: 'POST',
        token,
      });

      const restoredAnswers: Record<number, number> = {};
      for (const [k, v] of Object.entries(data.attempt.answers || {})) {
        restoredAnswers[Number(k)] = Number(v);
      }

      setAttemptId(data.attempt.id);
      setQuestions(data.questions);
      setAnswers(restoredAnswers);
      setWarningsCount(data.attempt.warnings_count);
      setTimeLeft(data.attempt.remainingSeconds);
      setCurrentIdx(0);
      setStage('exam');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start exam.');
    } finally {
      setLoading(false);
    }
  };

  const finalizeSubmit = async (reason: 'manual' | 'timeout') => {
    if (!attemptId || submitting) return;
    setSubmitting(true);
    setConfirmSubmitOpen(false);
    try {
      const data = await apiRequest<{
        result: AttemptResultSummary;
        leaderboard: LeaderboardEntry[];
        testInfo: { title: string; subject: string; coveredTopics: string; nextTopicInfo: string };
      }>(`/api/student/attempts/${attemptId}/submit`, {
        method: 'POST',
        token,
        body: { reason, answers },
      });
      setResult(data.result);
      setLeaderboard(data.leaderboard || []);
      setTestInfo(data.testInfo);
      if (reason === 'timeout') {
        setAutoSubmitNotice('Time expired — your exam was automatically submitted and graded.');
      }
      setStage('result');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission error.');
    } finally {
      setSubmitting(false);
    }
  };

  // Countdown timer
  useEffect(() => {
    if (stage !== 'exam') return;
    if (timeLeft <= 0) {
      void finalizeSubmit('timeout');
      return;
    }
    const id = setInterval(() => {
      setTimeLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [stage, timeLeft]);

  // Server-enforced tab-switch / visibility proctoring
  useEffect(() => {
    if (stage !== 'exam' || !attemptId) return;

    const reportViolation = async () => {
      if (!examActiveRef.current) return;
      const now = Date.now();
      if (now - lastViolationTsRef.current < 2000) return;
      lastViolationTsRef.current = now;

      try {
        const res = await apiRequest<{
          warningsCount: number;
          autoSubmitted: boolean;
          result?: AttemptResultSummary;
          leaderboard?: LeaderboardEntry[];
          testInfo?: { title: string; subject: string; coveredTopics: string; nextTopicInfo: string };
        }>(`/api/student/attempts/${attemptId}/warning`, {
          method: 'POST',
          token,
        });
        setWarningsCount(res.warningsCount);
        if (res.autoSubmitted && res.result) {
          setResult(res.result);
          setLeaderboard(res.leaderboard || []);
          if (res.testInfo) setTestInfo(res.testInfo);
          setAutoSubmitNotice(
            'Two screen/tab changes were detected. Your exam was automatically submitted as per proctoring rules.'
          );
          setWarningModalText(null);
          setStage('result');
        } else {
          setWarningModalText(
            `Proctoring Warning (${res.warningsCount}/2): Do not switch tabs or minimize the exam window. One more violation will auto-submit your test.`
          );
        }
      } catch {
        // Ignore transient network errors
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        void reportViolation();
      }
    };
    const onWindowBlur = () => {
      void reportViolation();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [stage, attemptId, token]);

  const handleSelectOption = (questionId: number, optionIndex: number | null) => {
    setAnswers((prev) => {
      const next = { ...prev };
      if (optionIndex === null) delete next[questionId];
      else next[questionId] = optionIndex;
      return next;
    });
    if (attemptId) {
      void apiRequest(`/api/student/attempts/${attemptId}/save-answer`, {
        method: 'POST',
        token,
        body: { questionId, optionIndex },
      }).catch(() => {});
    }
  };

  if (stage === 'instructions' && selectedTest) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <button
          type="button"
          onClick={onExitToDashboard}
          className="mb-6 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Dashboard
        </button>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800">
            <div>
              <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
                {selectedTest.subject} · Difficulty: {selectedTest.difficulty}
              </p>
              <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-white">
                {selectedTest.title}
              </h1>
              {selectedTest.covered_topics && (
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Topics Covered: <strong className="text-slate-900 dark:text-slate-200">{selectedTest.covered_topics}</strong>
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
            >
              <Languages className="h-4 w-4" />
              {lang === 'en' ? 'Switch to हिंदी' : 'Switch to English'}
            </button>
          </div>

          {error && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
              {error}
            </div>
          )}

          <div className="mt-6 grid grid-cols-2 gap-4 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-4 dark:bg-slate-950">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Questions</p>
              <p className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">{selectedTest.total_q}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Duration</p>
              <p className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">{selectedTest.duration_mins} Mins</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Correct</p>
              <p className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">+{selectedTest.marks_per_q}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Wrong</p>
              <p className="font-mono font-bold text-red-700 dark:text-red-400 tabular-nums">-{selectedTest.neg_marks}</p>
            </div>
          </div>

          <ol className="mt-6 list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
            {lang === 'en' ? (
              <>
                <li>The countdown timer runs continuously once you start; time expiry triggers automatic submission.</li>
                <li>Every answer is saved instantly to the server as you select it.</li>
                <li>Do not switch browser tabs, open other apps, or minimize the window during the examination.</li>
                <li>After 2 proctoring warnings for switching away from the exam screen, your test will auto-submit immediately.</li>
                <li>You can switch between English and Hindi at any point during the exam using the A/अ button.</li>
                <li>Immediately after submission, you will see your Rank on the Live Leaderboard, detailed bilingual solutions, and the Next Upcoming Topic notice.</li>
              </>
            ) : (
              <>
                <li>परीक्षा शुरू होने के बाद टाइमर लगातार चलेगा; समय समाप्त होने पर टेस्ट अपने आप सबमिट हो जाएगा।</li>
                <li>आपके द्वारा चुना गया प्रत्येक उत्तर तुरंत सर्वर पर सुरक्षित हो जाता है।</li>
                <li>परीक्षा के दौरान ब्राउज़र टैब न बदलें, अन्य ऐप न खोलें और न ही विंडो को छोटा करें।</li>
                <li>स्क्रीन बदलने की 2 चेतावनियों के बाद आपका टेस्ट तुरंत अपने आप सबमिट हो जाएगा।</li>
                <li>परीक्षा के दौरान आप कभी भी ऊपर दिए गए A/अ बटन से अंग्रेजी और हिंदी भाषा बदल सकते हैं।</li>
                <li>सबमिट करने के तुरंत बाद आपको लाइव लीडरबोर्ड रैंक, विस्तृत समाधान, और अगले टेस्ट के टॉपिक की सूचना दिखाई देगी।</li>
              </>
            )}
          </ol>

          <button
            type="button"
            disabled={loading}
            onClick={handleStartExam}
            className="mt-8 w-full rounded-xl bg-blue-700 px-6 py-3.5 text-sm font-bold text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
          >
            {loading ? 'Preparing Secure Paper...' : lang === 'en' ? 'I Accept & Start Examination' : 'मैं निर्देश स्वीकार करता/करती हूँ — परीक्षा शुरू करें'}
          </button>
        </div>
      </div>
    );
  }

  if (stage === 'exam' && questions.length > 0) {
    const q = questions[currentIdx];
    const currentOpts = lang === 'en' ? q.options_en : q.options_hi;
    const answeredCount = Object.keys(answers).length;
    const mins = Math.floor(timeLeft / 60);
    const secs = timeLeft % 60;

    return (
      <div className="min-h-screen bg-slate-50 pb-24 lg:pb-8 dark:bg-slate-950">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-3 py-2.5 pt-[calc(0.625rem+env(safe-area-inset-top))] backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 sm:px-6">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 sm:gap-4">
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-bold text-slate-900 dark:text-white sm:text-base">
                {selectedTest?.title}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 sm:text-xs">
                Q {currentIdx + 1}/{questions.length} · Ans {answeredCount} · Warn {warningsCount}/2
              </p>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 sm:gap-1.5 sm:px-3 whitespace-nowrap shrink-0"
              >
                <Languages className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{lang === 'en' ? 'A / अ (EN)' : 'अ / A (HI)'}</span>
                <span className="sm:hidden">{lang === 'en' ? 'EN/हि' : 'हि/EN'}</span>
              </button>

              <div
                className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums sm:px-3 sm:text-sm ${
                  timeLeft < 120
                    ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300'
                    : 'border-slate-300 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white'
                }`}
              >
                {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
              </div>

              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(true)}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700 sm:px-3.5 whitespace-nowrap shrink-0"
              >
                Submit
              </button>
            </div>
          </div>
        </header>

        <div className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-3 py-4 sm:px-6 sm:py-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-8 dark:border-slate-800 dark:bg-slate-900 lg:col-span-8">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Question {currentIdx + 1} of {questions.length}</span>
              <span className="truncate max-w-[55%]">Topic: {q.topic}</span>
            </div>

            <h2 className="mt-3.5 text-base font-semibold leading-relaxed text-slate-900 dark:text-white sm:mt-4 sm:text-xl">
              {lang === 'en' ? q.en : q.hi}
            </h2>

            <div className="mt-5 space-y-2.5 sm:mt-6 sm:space-y-3">
              {currentOpts.map((opt, idx) => {
                const selected = answers[q.id] === idx;
                const letter = String.fromCharCode(65 + idx);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectOption(q.id, idx)}
                    className={`flex min-h-[54px] w-full items-center gap-3 rounded-xl border p-3.5 text-left text-sm transition-colors active:scale-[0.99] sm:gap-3.5 sm:p-4 sm:text-base ${
                      selected
                        ? 'border-blue-600 bg-blue-50 text-slate-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-900'
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold ${
                        selected
                          ? 'bg-blue-700 text-white'
                          : 'border border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      {letter}
                    </span>
                    <span className="flex-1">{opt}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-100 pt-4 dark:border-slate-800 lg:mt-8 lg:pt-5">
              <button
                type="button"
                onClick={() => handleSelectOption(q.id, null)}
                className="rounded-lg px-2 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                Clear Response
              </button>

              <div className="hidden items-center gap-2 lg:flex">
                <button
                  type="button"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Previous
                </button>
                {currentIdx < questions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800"
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmSubmitOpen(true)}
                    className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                  >
                    Finish & Submit
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Desktop Right Sidebar Palette / Mobile Slide-Up Bottom Sheet Palette */}
          <aside
            className={`${
              showPaletteMobile
                ? 'fixed inset-0 z-40 flex items-end bg-slate-950/60 lg:static lg:block lg:bg-transparent'
                : 'hidden lg:block'
            } lg:col-span-4`}
          >
            <div className="max-h-[75vh] w-full overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-5 pb-8 dark:border-slate-800 dark:bg-slate-900 lg:max-h-none lg:rounded-2xl lg:pb-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Question Palette
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Answered: <span className="font-mono font-semibold">{answeredCount}</span> · Remaining:{' '}
                    <span className="font-mono font-semibold">{questions.length - answeredCount}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPaletteMobile(false)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 lg:hidden dark:border-slate-700 dark:text-slate-300"
                >
                  Close
                </button>
              </div>

              <div className="mt-4 grid grid-cols-5 gap-2">
                {questions.map((item, idx) => {
                  const isAnswered = answers[item.id] !== undefined;
                  const isCurrent = idx === currentIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setCurrentIdx(idx);
                        setShowPaletteMobile(false);
                      }}
                      className={`h-10 rounded-lg font-mono text-xs font-bold transition-colors tabular-nums ${
                        isCurrent
                          ? 'bg-blue-700 text-white'
                          : isAnswered
                          ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowPaletteMobile(false);
                  setConfirmSubmitOpen(true);
                }}
                className="mt-6 w-full rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-700"
              >
                Submit Examination
              </button>
            </div>
          </aside>
        </div>

        {/* Mobile Fixed Bottom Exam Controls Bar */}
        <nav
          aria-label="Exam Mobile Controls"
          className="fixed bottom-0 inset-x-0 z-30 grid grid-cols-3 gap-2 border-t border-slate-200 bg-white/95 px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden dark:border-slate-800 dark:bg-slate-900/95"
        >
          <button
            type="button"
            disabled={currentIdx === 0}
            onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
            className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <ChevronLeft className="h-4 w-4" />
            Prev
          </button>
          <button
            type="button"
            onClick={() => setShowPaletteMobile((v) => !v)}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <LayoutGrid className="h-4 w-4" />
            Grid ({currentIdx + 1}/{questions.length})
          </button>
          {currentIdx < questions.length - 1 ? (
            <button
              type="button"
              onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
              className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-blue-700 text-xs font-bold text-white"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              className="inline-flex min-h-[42px] items-center justify-center rounded-xl bg-emerald-600 text-xs font-bold text-white"
            >
              Submit
            </button>
          )}
        </nav>

        {warningModalText && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
            <div className="max-w-md rounded-2xl border border-amber-300 bg-white p-6 dark:border-amber-800 dark:bg-slate-900">
              <div className="flex items-center gap-3 text-amber-700 dark:text-amber-400">
                <ShieldAlert className="h-6 w-6 shrink-0" />
                <h3 className="font-display text-lg font-bold">Proctoring Warning</h3>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                {warningModalText}
              </p>
              <button
                type="button"
                onClick={() => setWarningModalText(null)}
                className="mt-5 w-full rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-amber-700"
              >
                Return to Exam
              </button>
            </div>
          </div>
        )}

        {confirmSubmitOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
            <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Confirm Final Submission
              </h3>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                You have answered <strong className="font-mono">{answeredCount}</strong> out of{' '}
                <strong className="font-mono">{questions.length}</strong> questions. Once submitted, answers cannot be edited.
              </p>
              <div className="mt-6 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setConfirmSubmitOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  Continue Exam
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void finalizeSubmit('manual')}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  {submitting ? 'Submitting...' : 'Confirm & Submit'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (stage === 'result' && result) {
    return (
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-center">
            <CheckCircle2 className="mx-auto h-11 w-11 text-emerald-600 dark:text-emerald-400 sm:h-12 sm:w-12" />
            <h1 className="mt-3 font-display text-xl font-bold text-slate-900 dark:text-white sm:text-2xl">
              {testInfo?.title || 'Examination Submitted'}
            </h1>
            {testInfo?.coveredTopics && (
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Covered Topic(s): {testInfo.coveredTopics}
              </p>
            )}
            {autoSubmitNotice && (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                {autoSubmitNotice}
              </p>
            )}
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-5 sm:gap-4 sm:p-5 dark:bg-slate-950">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Your Rank</p>
              <p className="mt-1 font-mono text-xl font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                #{result.rank ?? 1}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Score</p>
              <p className="mt-1 font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {result.score}/{result.maxScore}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Accuracy</p>
              <p className="mt-1 font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {result.accuracy}%
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Correct</p>
              <p className="mt-1 font-mono text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {result.correctCount}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Wrong</p>
              <p className="mt-1 font-mono text-xl font-bold text-red-700 dark:text-red-400 tabular-nums">
                {result.wrongCount}
              </p>
            </div>
          </div>

          {/* Next Upcoming Topic Announcement */}
          {testInfo?.nextTopicInfo && (
            <div className="mt-5 rounded-xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-900/60 dark:bg-blue-950/40">
              <p className="text-xs font-bold uppercase tracking-wide text-blue-800 dark:text-blue-300">
                Next Test Topic Notice (Agle Test Ka Topic)
              </p>
              <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                {testInfo.nextTopicInfo}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                Prepare this topic for your upcoming scheduled test. Your result scorecard has also been emailed.
              </p>
            </div>
          )}

          <div className="mt-6 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={() => void loadReviewByAttemptId(result.attemptId)}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-800"
            >
              <BookOpenCheck className="h-4 w-4" />
              View Detailed Solutions
            </button>
            <button
              type="button"
              onClick={onExitToDashboard}
              className="min-h-[44px] rounded-xl border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Back to Dashboard
            </button>
          </div>
        </div>

        {/* Live Leaderboard Displayed Immediately After Submission */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Trophy className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white sm:text-lg">
                Live Test Leaderboard ({leaderboard.length} Participant{leaderboard.length === 1 ? '' : 's'})
              </h2>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 pr-2 sm:pr-3">Rank</th>
                  <th className="py-2.5 pr-2 sm:pr-3">Candidate</th>
                  <th className="hidden py-2.5 pr-3 sm:table-cell">School</th>
                  <th className="py-2.5 pr-2 sm:pr-3">Score</th>
                  <th className="hidden py-2.5 pr-3 sm:table-cell">Correct</th>
                  <th className="py-2.5">Acc.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {leaderboard.map((row) => {
                  const isMe = row.studentId === studentId;
                  return (
                    <tr
                      key={`${row.rank}-${row.studentId}`}
                      className={isMe ? 'bg-blue-50/70 font-semibold dark:bg-blue-950/40' : ''}
                    >
                      <td className="py-2.5 pr-2 font-mono font-bold text-blue-700 dark:text-blue-400 sm:pr-3 tabular-nums">
                        #{row.rank}
                      </td>
                      <td className="py-2.5 pr-2 text-slate-900 dark:text-white sm:pr-3">
                        <p>{row.studentName} {isMe ? '(You)' : ''}</p>
                        <p className="text-[11px] font-normal text-slate-500 sm:hidden">{row.school}</p>
                      </td>
                      <td className="hidden py-2.5 pr-3 text-xs text-slate-500 dark:text-slate-400 sm:table-cell">{row.school}</td>
                      <td className="py-2.5 pr-2 font-mono sm:pr-3 tabular-nums">
                        {row.score} / {result.maxScore}
                      </td>
                      <td className="hidden py-2.5 pr-3 font-mono sm:table-cell tabular-nums">{row.correctCount}</td>
                      <td className="py-2.5 font-mono tabular-nums">{row.accuracy}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 'review') {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={onExitToDashboard}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Dashboard
          </button>

          <button
            type="button"
            onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <Languages className="h-4 w-4" />
            {lang === 'en' ? 'Show हिंदी' : 'Show English'}
          </button>
        </div>

        {loading && (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            Loading verified answer key & explanations...
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {reviewData && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
                Solution Review · {reviewData.subject}
              </p>
              <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-white">
                {reviewData.testTitle}
              </h1>
              {reviewData.coveredTopics && (
                <p className="mt-1 text-xs text-slate-500">Topics: {reviewData.coveredTopics}</p>
              )}
              <div className="mt-4 flex flex-wrap gap-6 text-sm text-slate-700 dark:text-slate-300">
                <span>
                  Score:{' '}
                  <strong className="font-mono tabular-nums">
                    {reviewData.attempt.score}/{reviewData.attempt.maxScore}
                  </strong>
                </span>
                <span>
                  Rank:{' '}
                  <strong className="font-mono tabular-nums">
                    #{reviewData.attempt.rank ?? '-'} of {reviewData.attempt.totalParticipants}
                  </strong>
                </span>
                <span>
                  Accuracy: <strong className="font-mono tabular-nums">{reviewData.attempt.accuracy}%</strong>
                </span>
              </div>
              {reviewData.nextTopicInfo && (
                <p className="mt-3 rounded-lg bg-blue-50 px-3 py-2 text-xs font-medium text-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                  Next Scheduled Topic: {reviewData.nextTopicInfo}
                </p>
              )}
            </div>

            {reviewData.questions.map((q) => {
              const opts = lang === 'en' ? q.options_en : q.options_hi;
              const isCorrect = q.selected === q.ans;
              const isUnattempted = q.selected === null;
              return (
                <div
                  key={q.id}
                  className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-500 dark:text-slate-400">
                      Q{q.number} · {q.topic}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        isUnattempted
                          ? 'text-slate-500'
                          : isCorrect
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {isUnattempted ? (
                        'Unattempted'
                      ) : isCorrect ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5" /> Correct
                        </>
                      ) : (
                        <>
                          <XCircle className="h-3.5 w-3.5" /> Incorrect
                        </>
                      )}
                    </span>
                  </div>

                  <p className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
                    {lang === 'en' ? q.en : q.hi}
                  </p>

                  <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {opts.map((opt, idx) => {
                      const isKey = idx === q.ans;
                      const isPicked = idx === q.selected;
                      return (
                        <div
                          key={idx}
                          className={`rounded-lg border px-3.5 py-2.5 text-sm ${
                            isKey
                              ? 'border-emerald-400 bg-emerald-50 font-semibold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
                              : isPicked
                              ? 'border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200'
                              : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                          }`}
                        >
                          <span className="mr-2 font-mono font-bold">{String.fromCharCode(65 + idx)}.</span>
                          {opt}
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Explanation
                    </p>
                    <p className="mt-1 leading-relaxed">
                      {lang === 'en' ? q.explanation_en : q.explanation_hi}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return null;
}
