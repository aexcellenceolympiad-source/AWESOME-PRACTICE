import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Languages,
  LayoutGrid,
  Send,
  Share2,
  ShieldAlert,
  Sparkles,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../api';
import { downloadStudentScorecardPdf } from '../utils/exports';
import { buildWhatsappUrl, formatWaDigits } from '../utils/whatsapp';
import MathChemText from './MathChemText';
import type {
  AiAnalysisReport,
  AttemptResultSummary,
  ExamQuestion,
  LeaderboardEntry,
  ReviewQuestion,
  StudentProfile,
  StudentTestSummary,
  TopicStat,
} from '../types';

interface ExamWorkspaceProps {
  branding?: string;
  token: string;
  student?: StudentProfile | null;
  studentId: number;
  studentName: string;
  initialMode: 'instructions' | 'review';
  selectedTest?: StudentTestSummary;
  reviewAttemptId?: number;
  onExitToDashboard: () => void;
}

type QuestionPaletteState =
  | 'not_visited'
  | 'not_answered'
  | 'answered'
  | 'marked'
  | 'answered_marked';

function getQuestionState(
  qId: number,
  answers: Record<number, number>,
  markedIds: Set<number>,
  visitedIds: Set<number>
): QuestionPaletteState {
  const hasAnswer = answers[qId] !== undefined;
  const isMarked = markedIds.has(qId);
  const isVisited = visitedIds.has(qId);

  if (hasAnswer && isMarked) return 'answered_marked';
  if (hasAnswer) return 'answered';
  if (isMarked) return 'marked';
  if (isVisited) return 'not_answered';
  return 'not_visited';
}

function getPaletteButtonClass(state: QuestionPaletteState, isCurrent: boolean): string {
  const ring = isCurrent ? 'ring-2 ring-blue-400 ring-offset-2 ring-offset-white dark:ring-offset-[#080c16]' : '';
  switch (state) {
    case 'answered':
      return `bg-emerald-500 text-white border border-emerald-400 shadow-sm shadow-emerald-500/30 ${ring}`;
    case 'not_answered':
      return `bg-red-500 text-white border border-red-400 shadow-sm shadow-red-500/30 ${ring}`;
    case 'marked':
      return `bg-yellow-400 text-[#05070d] border border-yellow-300 rounded-full shadow-sm shadow-yellow-400/30 ${ring}`;
    case 'answered_marked':
      return `bg-yellow-400 text-[#05070d] border border-yellow-300 rounded-full shadow-sm shadow-yellow-400/30 ${ring}`;
    default:
      return `bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200 dark:bg-white/10 dark:text-white dark:border-white/15 dark:hover:bg-white/15 ${ring}`;
  }
}

export default function ExamWorkspace({
  branding = 'AWESOME PRACTICE',
  token,
  student,
  studentId,
  studentName,
  initialMode,
  selectedTest,
  reviewAttemptId,
  onExitToDashboard,
}: ExamWorkspaceProps) {
  const [stage, setStage] = useState<'instructions' | 'exam' | 'result' | 'review'>(initialMode);
  const [lang, setLang] = useState<'en' | 'hi'>('en');
  const [loading, setLoading] = useState(initialMode === 'review');
  const [error, setError] = useState('');
  const [acceptedInstructions, setAcceptedInstructions] = useState(false);

  // Active CBT exam state
  const [attemptId, setAttemptId] = useState<number | null>(null);
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [markedIds, setMarkedIds] = useState<Set<number>>(new Set());
  const [visitedIds, setVisitedIds] = useState<Set<number>>(new Set());
  const [currentIdx, setCurrentIdx] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [warningsCount, setWarningsCount] = useState(0);
  const [showPaletteMobile, setShowPaletteMobile] = useState(false);
  const [questionPaperModalOpen, setQuestionPaperModalOpen] = useState(false);
  const [activeTopicFilter, setActiveTopicFilter] = useState<string>('ALL');

  // Modals & submission
  const [warningModalText, setWarningModalText] = useState<string | null>(null);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Result, Leaderboard, Review & AI Mentor state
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
    testId: number;
    testTitle: string;
    subject: string;
    difficulty: string;
    marksPerQ: number;
    negMarks: number;
    coveredTopics: string;
    nextTopicInfo: string;
    attempt: AttemptResultSummary & { id?: number; totalParticipants: number; cohortPercentile: number; submittedAt?: string | null };
    topicStats: TopicStat[];
    questions: ReviewQuestion[];
  } | null>(null);

  const [reviewFilter, setReviewFilter] = useState<'all' | 'correct' | 'wrong' | 'skipped'>('all');
  const [aiAnalysis, setAiAnalysis] = useState<AiAnalysisReport | null>(null);
  const [aiAnalysisLoading, setAiAnalysisLoading] = useState(false);
  const [aiAnalysisError, setAiAnalysisError] = useState('');
  const [bookmarkBusyId, setBookmarkBusyId] = useState<number | null>(null);

  // Per-question AI Tutor doubt state
  const [openDoubtQId, setOpenDoubtQId] = useState<number | null>(null);
  const [doubtInputs, setDoubtInputs] = useState<Record<number, string>>({});
  const [doubtAnswers, setDoubtAnswers] = useState<Record<number, string>>({});
  const [doubtLoadingQId, setDoubtLoadingQId] = useState<number | null>(null);
  const [doubtErrors, setDoubtErrors] = useState<Record<number, string>>({});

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
        attempt: AttemptResultSummary & { totalParticipants: number; cohortPercentile?: number; submittedAt?: string | null };
        test: {
          id?: number;
          title: string;
          subject: string;
          difficulty?: string;
          marks_per_q?: number;
          neg_marks?: number;
          covered_topics: string;
          next_topic_info: string;
        };
        topicStats?: TopicStat[];
        aiAnalysis?: AiAnalysisReport | null;
        questions: ReviewQuestion[];
      }>(`/api/student/attempts/${targetAttemptId}/review`, { token });

      setReviewData({
        testId: data.test.id ?? selectedTest?.id ?? 0,
        testTitle: data.test.title,
        subject: data.test.subject,
        difficulty: data.test.difficulty || 'PYQ',
        marksPerQ: data.test.marks_per_q ?? 4,
        negMarks: data.test.neg_marks ?? 1,
        coveredTopics: data.test.covered_topics,
        nextTopicInfo: data.test.next_topic_info,
        attempt: {
          ...data.attempt,
          cohortPercentile: data.attempt.cohortPercentile ?? data.attempt.accuracy,
        },
        topicStats: data.topicStats || [],
        questions: data.questions,
      });
      setAiAnalysis(data.aiAnalysis || null);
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

  const syncServerState = (
    targetAttemptId: number | null,
    payload: {
      questionId?: number;
      optionIndex?: number | null;
      markedIds?: Set<number>;
      visitedIds?: Set<number>;
    }
  ) => {
    if (!targetAttemptId) return;
    const body: Record<string, unknown> = {};
    if (payload.questionId !== undefined && Object.prototype.hasOwnProperty.call(payload, 'optionIndex')) {
      body.questionId = payload.questionId;
      body.optionIndex = payload.optionIndex;
    }
    if (payload.markedIds) {
      body.markedIds = Array.from(payload.markedIds);
    }
    if (payload.visitedIds) {
      body.visitedIds = Array.from(payload.visitedIds);
    }
    void apiRequest(`/api/student/attempts/${targetAttemptId}/save-answer`, {
      method: 'POST',
      token,
      body,
    }).catch(() => {});
  };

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
          paletteMeta?: { markedIds: number[]; visitedIds: number[] };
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
      const restoredMarked = new Set<number>(data.attempt.paletteMeta?.markedIds || []);
      const restoredVisited = new Set<number>(data.attempt.paletteMeta?.visitedIds || []);
      if (data.questions.length > 0) {
        restoredVisited.add(data.questions[0].id);
      }

      setAttemptId(data.attempt.id);
      setQuestions(data.questions);
      setAnswers(restoredAnswers);
      setMarkedIds(restoredMarked);
      setVisitedIds(restoredVisited);
      setWarningsCount(data.attempt.warnings_count);
      setTimeLeft(data.attempt.remainingSeconds);
      setCurrentIdx(0);
      setActiveTopicFilter('ALL');
      setStage('exam');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start exam.');
    } finally {
      setLoading(false);
    }
  };

  const navigateToQuestion = (targetIdx: number) => {
    if (targetIdx < 0 || targetIdx >= questions.length) return;
    const targetQ = questions[targetIdx];
    const nextVisited = new Set(visitedIds);
    if (!nextVisited.has(targetQ.id)) {
      nextVisited.add(targetQ.id);
      setVisitedIds(nextVisited);
      syncServerState(attemptId, { visitedIds: nextVisited });
    }
    setCurrentIdx(targetIdx);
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
        setAutoSubmitNotice('Time expired — your CBT exam was automatically submitted and graded.');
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
            'Two screen/tab changes were detected. Your CBT exam was automatically submitted as per proctoring rules.'
          );
          setWarningModalText(null);
          setStage('result');
        } else {
          setWarningModalText(
            `Proctoring Warning (${res.warningsCount}/2): Do not switch tabs or minimize the exam window. One more violation will auto-submit your test.`
          );
        }
      } catch {
        // Ignore transient errors
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) void reportViolation();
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
    const nextVisited = new Set(visitedIds);
    nextVisited.add(questionId);
    setVisitedIds(nextVisited);
    syncServerState(attemptId, { questionId, optionIndex, visitedIds: nextVisited });
  };

  // NTA Action 1: Save & Next (Clears mark-for-review on this Q and moves forward)
  const handleSaveAndNext = () => {
    const q = questions[currentIdx];
    if (!q) return;
    const nextMarked = new Set(markedIds);
    const hadMarked = nextMarked.delete(q.id);
    if (hadMarked) setMarkedIds(nextMarked);

    const nextIdx = currentIdx < questions.length - 1 ? currentIdx + 1 : currentIdx;
    const nextVisited = new Set(visitedIds);
    nextVisited.add(q.id);
    if (questions[nextIdx]) nextVisited.add(questions[nextIdx].id);
    setVisitedIds(nextVisited);

    syncServerState(attemptId, {
      markedIds: nextMarked,
      visitedIds: nextVisited,
    });
    setCurrentIdx(nextIdx);
  };

  // NTA Action 2: Save & Mark for Review (Evaluated if answered)
  const handleSaveAndMarkReview = () => {
    const q = questions[currentIdx];
    if (!q) return;
    const nextMarked = new Set(markedIds);
    nextMarked.add(q.id);
    setMarkedIds(nextMarked);

    const nextIdx = currentIdx < questions.length - 1 ? currentIdx + 1 : currentIdx;
    const nextVisited = new Set(visitedIds);
    nextVisited.add(q.id);
    if (questions[nextIdx]) nextVisited.add(questions[nextIdx].id);
    setVisitedIds(nextVisited);

    syncServerState(attemptId, {
      markedIds: nextMarked,
      visitedIds: nextVisited,
    });
    setCurrentIdx(nextIdx);
  };

  // NTA Action 3: Toggle Mark for Review on current Q (useful on mobile thumb bar)
  const handleToggleMarkCurrent = () => {
    const q = questions[currentIdx];
    if (!q) return;
    const nextMarked = new Set(markedIds);
    if (nextMarked.has(q.id)) nextMarked.delete(q.id);
    else nextMarked.add(q.id);
    setMarkedIds(nextMarked);
    syncServerState(attemptId, { markedIds: nextMarked });
  };

  const distinctTopics = useMemo(() => {
    const list: string[] = [];
    const seen = new Set<string>();
    for (const q of questions) {
      const t = (q.topic || 'General').trim();
      if (t && !seen.has(t)) {
        seen.add(t);
        list.push(t);
      }
    }
    return list;
  }, [questions]);

  const paletteCounts = useMemo(() => {
    const counts = {
      not_visited: 0,
      not_answered: 0,
      answered: 0,
      marked: 0,
      answered_marked: 0,
    };
    for (const q of questions) {
      const st = getQuestionState(q.id, answers, markedIds, visitedIds);
      counts[st] += 1;
    }
    return counts;
  }, [questions, answers, markedIds, visitedIds]);

  const handleRequestAiAnalysis = async (targetAttemptId: number, force = false) => {
    setAiAnalysisLoading(true);
    setAiAnalysisError('');
    try {
      const res = await apiRequest<{ analysis: AiAnalysisReport }>(
        `/api/student/attempts/${targetAttemptId}/ai-analysis`,
        {
          method: 'POST',
          token,
          timeoutMs: 90000,
          body: { lang, force },
        }
      );
      setAiAnalysis(res.analysis);
    } catch (err) {
      setAiAnalysisError(err instanceof Error ? err.message : 'Unable to generate performance analysis right now.');
    } finally {
      setAiAnalysisLoading(false);
    }
  };

  const handleAskQuestionDoubt = async (questionId: number, customPrompt?: string) => {
    if (!reviewData) return;
    const promptText = (customPrompt ?? doubtInputs[questionId] ?? '').trim();
    if (!promptText) return;

    setDoubtLoadingQId(questionId);
    setDoubtErrors((prev) => ({ ...prev, [questionId]: '' }));
    try {
      const resolvedAttemptId = reviewData.attempt.attemptId ?? reviewData.attempt.id ?? 0;
      const res = await apiRequest<{ answer: string }>(
        `/api/student/attempts/${resolvedAttemptId}/ai-doubt`,
        {
          method: 'POST',
          token,
          timeoutMs: 90000,
          body: { questionId, doubtPrompt: promptText, lang },
        }
      );
      setDoubtAnswers((prev) => ({ ...prev, [questionId]: res.answer }));
      if (!customPrompt) {
        setDoubtInputs((prev) => ({ ...prev, [questionId]: '' }));
      }
    } catch (err) {
      setDoubtErrors((prev) => ({
        ...prev,
        [questionId]: err instanceof Error ? err.message : 'Doubt Solver could not answer right now.',
      }));
    } finally {
      setDoubtLoadingQId(null);
    }
  };

  const handleToggleBookmark = async (questionId: number) => {
    if (!reviewData || bookmarkBusyId === questionId) return;
    setBookmarkBusyId(questionId);
    try {
      const res = await apiRequest<{ ok: boolean; bookmarked: boolean }>('/api/student/bookmarks/toggle', {
        method: 'POST',
        token,
        body: { questionId, testId: reviewData.testId },
      });
      setReviewData((prev) =>
        prev
          ? {
              ...prev,
              questions: prev.questions.map((item) =>
                item.id === questionId ? { ...item, bookmarked: res.bookmarked } : item
              ),
            }
          : prev
      );
    } catch {
      // Non-fatal bookmark toggle error
    } finally {
      setBookmarkBusyId(null);
    }
  };

  // ==================== STAGE 1: NTA JEE MAIN INSTRUCTIONS ====================
  if (stage === 'instructions' && selectedTest) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
        <button
          type="button"
          onClick={onExitToDashboard}
          className="mb-5 inline-flex items-center gap-1.5 text-sm font-bold text-slate-600 hover:text-slate-900 dark:text-blue-400 dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Dashboard
        </button>

        <div className="gloss-panel overflow-hidden rounded-3xl">
          <div className="spectrum-line w-full" />
          <div className="p-5 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5 dark:border-white/10">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-yellow-400">
                  NTA CBT Examination Mode · {selectedTest.subject} · {selectedTest.difficulty}
                </p>
                <h1 className="mt-1 font-display text-xl font-extrabold text-slate-900 dark:text-white sm:text-2xl">
                  {selectedTest.title}
                </h1>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
                  Candidate: <strong className="text-slate-900 dark:text-white">{studentName}</strong>
                  {selectedTest.covered_topics ? ` · Topics: ${selectedTest.covered_topics}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
                className="gloss-btn-blue inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold whitespace-nowrap shrink-0"
              >
                <Languages className="h-4 w-4" />
                {lang === 'en' ? 'Switch to हिंदी' : 'Switch to English'}
              </button>
            </div>

            {error && (
              <div className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 text-sm font-medium text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <div className="gloss-subpanel mt-5 grid grid-cols-2 gap-4 rounded-2xl p-4 text-sm sm:grid-cols-4">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Total Questions</p>
                <p className="font-mono text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">{selectedTest.total_q}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Duration</p>
                <p className="font-mono text-lg font-extrabold text-yellow-600 dark:text-yellow-400 tabular-nums">{selectedTest.duration_mins} Mins</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Correct Answer</p>
                <p className="font-mono text-lg font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">+{selectedTest.marks_per_q}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Negative Marking</p>
                <p className="font-mono text-lg font-extrabold text-red-600 dark:text-red-400 tabular-nums">-{selectedTest.neg_marks}</p>
              </div>
            </div>

            {/* NTA 5-State Question Palette Legend */}
            <div className="gloss-subpanel mt-6 rounded-2xl p-4">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {lang === 'en'
                  ? 'Question Palette Symbols (JEE Main NTA CBT Standard)'
                  : 'प्रश्न पैलेट प्रतीक (JEE Main NTA CBT मानक)'}
              </h2>
              <div className="mt-3 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
                <div className="flex items-center gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 font-mono font-bold text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-white">
                    1
                  </span>
                  <span className="text-slate-700 dark:text-slate-200">
                    {lang === 'en' ? 'Not Visited — You have not opened the question yet.' : 'देखा नहीं गया — आपने अभी प्रश्न नहीं खोला है।'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-red-400 bg-red-500 font-mono font-bold text-white">
                    2
                  </span>
                  <span className="text-slate-700 dark:text-slate-200">
                    {lang === 'en' ? 'Not Answered — Visited but no option saved.' : 'उत्तर नहीं दिया — देखा गया पर उत्तर नहीं चुना।'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-400 bg-emerald-500 font-mono font-bold text-white">
                    3
                  </span>
                  <span className="text-slate-700 dark:text-slate-200">
                    {lang === 'en' ? 'Answered — Saved and counted for evaluation.' : 'उत्तर दिया गया — मूल्यांकन में गिना जाएगा।'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-yellow-300 bg-yellow-400 font-mono font-extrabold text-[#05070d]">
                    4
                  </span>
                  <span className="text-slate-700 dark:text-slate-200">
                    {lang === 'en' ? 'Marked for Review (No answer) — NOT evaluated.' : 'समीक्षा के लिए चिह्नित (बिना उत्तर) — मूल्यांकन नहीं।'}
                  </span>
                </div>
                <div className="flex items-center gap-3 sm:col-span-2">
                  <span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-yellow-300 bg-yellow-400 font-mono font-extrabold text-[#05070d]">
                    5
                    <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-500 text-white">
                      <Check className="h-2.5 w-2.5" />
                    </span>
                  </span>
                  <span className="text-slate-700 dark:text-slate-200">
                    {lang === 'en'
                      ? 'Answered & Marked for Review — WILL BE CONSIDERED for evaluation.'
                      : 'उत्तर दिया और समीक्षा के लिए चिह्नित — मूल्यांकन में गिना जाएगा।'}
                  </span>
                </div>
              </div>
            </div>

            <ol className="mt-5 list-decimal space-y-2 pl-5 text-xs leading-relaxed text-slate-700 sm:text-sm dark:text-slate-200">
              {lang === 'en' ? (
                <>
                  <li>The countdown timer runs continuously on the server; auto-submission occurs when time reaches 00:00.</li>
                  <li>Use Save & Next, Save & Mark for Review, Clear, and Topic tabs just like NTA JEE Main CBT.</li>
                  <li>Do not switch browser tabs or minimize the exam screen (2 proctoring warnings trigger auto-submission).</li>
                  <li>After submitting, unlock Rank, NTA Percentile, Topic-wise Breakdown, Performance Coach &amp; Ravish Sir Step-by-Step Doubt Solver.</li>
                </>
              ) : (
                <>
                  <li>टाइमर सर्वर पर लगातार चलता है; समय 00:00 होते ही टेस्ट अपने आप सबमिट हो जाएगा।</li>
                  <li>Save &amp; Next, Save &amp; Mark for Review, Clear और Topic टैब का उपयोग JEE Main CBT की तरह करें।</li>
                  <li>परीक्षा के दौरान टैब न बदलें (2 चेतावनियों पर टेस्ट स्वतः सबमिट हो जाएगा)।</li>
                  <li>सबमिट के बाद तुरंत Rank, Percentile, Topic-wise Analysis, Performance Coach और Ravish Sir Step-by-Step Doubt Solver मिलेगा।</li>
                </>
              )}
            </ol>

            <label className="gloss-subpanel mt-5 flex cursor-pointer items-start gap-2.5 rounded-xl p-3.5 text-xs text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={acceptedInstructions}
                onChange={(e) => setAcceptedInstructions(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-emerald-500"
              />
              <span>
                {lang === 'en'
                  ? 'I have read and understood all CBT examination instructions and proctoring rules.'
                  : 'मैंने सभी CBT परीक्षा निर्देश और प्रॉक्टरिंग नियम पढ़ और समझ लिए हैं।'}
              </span>
            </label>

            <button
              type="button"
              disabled={loading || !acceptedInstructions}
              onClick={handleStartExam}
              className="gloss-btn-emerald mt-5 min-h-[48px] w-full rounded-xl px-6 py-3 text-sm font-extrabold disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading
                ? 'Loading CBT Question Paper...'
                : lang === 'en'
                ? 'Proceed to CBT Examination'
                : 'CBT परीक्षा शुरू करें'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== STAGE 2: AUTHENTIC NTA JEE MAIN CBT EXAM ====================
  if (stage === 'exam' && questions.length > 0) {
    const q = questions[currentIdx];
    const currentOpts = lang === 'en' ? q.options_en : q.options_hi;
    const mins = Math.floor(timeLeft / 60);
    const secs = timeLeft % 60;
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    const isMarkedCurrent = markedIds.has(q.id);

    const visibleQuestions =
      activeTopicFilter === 'ALL'
        ? questions.map((item, idx) => ({ item, idx }))
        : questions
            .map((item, idx) => ({ item, idx }))
            .filter(({ item }) => (item.topic || 'General').trim() === activeTopicFilter);

    return (
      <div className="obsidian-canvas min-h-screen pb-24 lg:pb-8">
        {/* Authentic Top CBT Strip */}
        <header className="gloss-header sticky top-0 z-20 px-3 py-2.5 pt-[calc(0.625rem+env(safe-area-inset-top))] sm:px-6">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 sm:gap-4">
            <div className="min-w-0">
              <p className="truncate font-display text-sm font-extrabold text-slate-900 dark:text-white sm:text-base">
                {selectedTest?.title}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-300 sm:text-xs">
                {studentName} · Q {currentIdx + 1}/{questions.length} · Warn{' '}
                <span className={warningsCount > 0 ? 'font-bold text-red-500' : 'text-emerald-500'}>
                  {warningsCount}/2
                </span>
              </p>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setQuestionPaperModalOpen(true)}
                className="gloss-subpanel hidden items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-700 hover:brightness-110 sm:inline-flex dark:text-white whitespace-nowrap shrink-0"
              >
                <FileText className="h-3.5 w-3.5 text-blue-400" />
                Question Paper
              </button>

              <button
                type="button"
                onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
                className="gloss-btn-blue inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold sm:px-3 whitespace-nowrap shrink-0"
              >
                <Languages className="h-3.5 w-3.5" />
                <span>{lang === 'en' ? 'EN/हि' : 'हि/EN'}</span>
              </button>

              <div
                className={`rounded-xl border px-2.5 py-1.5 font-mono text-xs font-extrabold tabular-nums sm:px-3.5 sm:text-sm ${
                  timeLeft < 300
                    ? 'border-red-400/50 bg-red-500/20 text-red-600 dark:text-red-300'
                    : 'border-yellow-400/40 bg-yellow-400/15 text-yellow-700 dark:text-yellow-300'
                }`}
              >
                {hrs > 0 ? `${String(hrs).padStart(2, '0')}:` : ''}
                {String(remMins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
              </div>

              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(true)}
                className="gloss-btn-emerald rounded-xl px-3 py-1.5 text-xs font-extrabold sm:px-4 whitespace-nowrap shrink-0"
              >
                Submit
              </button>
            </div>
          </div>

          {/* Topic / Section Navigation Strip (JEE Main Subject/Section Tabs) */}
          {distinctTopics.length > 1 && (
            <div className="mx-auto mt-2 flex max-w-7xl items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              <button
                type="button"
                onClick={() => setActiveTopicFilter('ALL')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shrink-0 ${
                  activeTopicFilter === 'ALL'
                    ? 'gloss-btn-blue'
                    : 'gloss-subpanel text-slate-600 dark:text-slate-300'
                }`}
              >
                All Questions ({questions.length})
              </button>
              {distinctTopics.map((topicName) => {
                const count = questions.filter((item) => (item.topic || 'General').trim() === topicName).length;
                const active = activeTopicFilter === topicName;
                return (
                  <button
                    key={topicName}
                    type="button"
                    onClick={() => {
                      setActiveTopicFilter(topicName);
                      const firstMatch = questions.findIndex((item) => (item.topic || 'General').trim() === topicName);
                      if (firstMatch >= 0) navigateToQuestion(firstMatch);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shrink-0 ${
                      active
                        ? 'gloss-btn-blue'
                        : 'gloss-subpanel text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {topicName} ({count})
                  </button>
                );
              })}
            </div>
          )}
        </header>

        <div className="mx-auto grid max-w-7xl grid-cols-1 gap-5 px-3 py-4 sm:px-6 sm:py-5 lg:grid-cols-12">
          {/* LEFT: Main NTA Question Canvas */}
          <div className="gloss-panel flex flex-col justify-between overflow-hidden rounded-3xl lg:col-span-8">
            <div className="spectrum-line w-full" />
            <div className="flex flex-1 flex-col justify-between p-4 sm:p-7">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 text-xs dark:border-white/10">
                  <span className="font-mono font-extrabold text-blue-600 dark:text-blue-400">
                    Question No. {currentIdx + 1} of {questions.length}
                  </span>
                  <div className="flex items-center gap-3 text-slate-500 dark:text-slate-300">
                    <span className="max-w-[180px] truncate font-medium sm:max-w-xs">{q.topic}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      +{selectedTest?.marks_per_q ?? 4}
                    </span>
                    <span className="font-mono font-bold text-red-600 dark:text-red-400">
                      -{selectedTest?.neg_marks ?? 1}
                    </span>
                  </div>
                </div>

                {isMarkedCurrent && (
                  <p className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-bold text-yellow-600 dark:text-yellow-400">
                    <Bookmark className="h-3.5 w-3.5" />
                    {answers[q.id] !== undefined
                      ? 'Answered & Marked for Review (Will be evaluated)'
                      : 'Marked for Review'}
                  </p>
                )}

                <h2 className="mt-4 text-base font-semibold leading-relaxed text-slate-900 dark:text-white sm:text-xl">
                  <MathChemText text={lang === 'en' ? q.en : q.hi} />
                </h2>

                <div className="mt-5 space-y-2.5 sm:mt-6 sm:space-y-3">
                  {currentOpts.map((opt, idx) => {
                    const selected = answers[q.id] === idx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleSelectOption(q.id, idx)}
                        className={`flex min-h-[54px] w-full items-center gap-3.5 rounded-2xl border p-3.5 text-left text-sm transition-all active:scale-[0.99] sm:p-4 sm:text-base ${
                          selected
                            ? 'border-blue-400 bg-blue-500/20 text-slate-900 shadow-lg shadow-blue-500/20 dark:text-white'
                            : 'gloss-subpanel text-slate-700 hover:border-blue-400/50 dark:text-slate-100'
                        }`}
                      >
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-bold ${
                            selected
                              ? 'gloss-btn-blue border-blue-300 text-white'
                              : 'border-slate-300 bg-white text-slate-700 dark:border-white/20 dark:bg-white/5 dark:text-white'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <MathChemText text={opt} compact className="flex-1" />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* NTA JEE Main Action Buttons */}
              <div className="mt-6 border-t border-slate-200 pt-4 dark:border-white/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSaveAndNext}
                      className="gloss-btn-emerald hidden min-h-[40px] items-center justify-center rounded-xl px-4 py-2 text-xs font-extrabold lg:inline-flex whitespace-nowrap"
                    >
                      Save & Next
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveAndMarkReview}
                      className="gloss-btn-gold min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-extrabold whitespace-nowrap"
                    >
                      {answers[q.id] !== undefined ? 'Save & Mark for Review' : 'Mark for Review & Next'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectOption(q.id, null)}
                      className="gloss-subpanel min-h-[40px] rounded-xl px-3 py-2 text-xs font-bold text-red-600 hover:brightness-110 dark:text-red-400 whitespace-nowrap"
                    >
                      Clear Response
                    </button>
                  </div>

                  <div className="hidden items-center gap-2 lg:flex">
                    <button
                      type="button"
                      disabled={currentIdx === 0}
                      onClick={() => navigateToQuestion(currentIdx - 1)}
                      className="gloss-subpanel inline-flex min-h-[40px] items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-700 disabled:opacity-40 dark:text-white"
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={currentIdx === questions.length - 1}
                      onClick={() => navigateToQuestion(currentIdx + 1)}
                      className="gloss-btn-blue inline-flex min-h-[40px] items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT SIDEBAR: NTA 5-State Question Palette (Desktop + Mobile Sheet) */}
          <aside
            className={`${
              showPaletteMobile
                ? 'fixed inset-0 z-40 flex items-end bg-black/75 backdrop-blur-sm lg:static lg:block lg:bg-transparent lg:backdrop-blur-none'
                : 'hidden lg:block'
            } lg:col-span-4`}
          >
            <div className="gloss-panel max-h-[82vh] w-full overflow-y-auto rounded-t-2xl p-5 pb-8 lg:max-h-none lg:rounded-3xl lg:pb-5">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-white/10">
                <div>
                  <h3 className="font-display text-sm font-extrabold text-slate-900 dark:text-white">
                    NTA Question Palette
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-300">
                    {studentName} · {activeTopicFilter === 'ALL' ? 'All Sections' : activeTopicFilter}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPaletteMobile(false)}
                  className="gloss-subpanel rounded-lg px-2.5 py-1 text-xs font-bold text-slate-600 lg:hidden dark:text-white"
                >
                  Close
                </button>
              </div>

              {/* 5-State Live Counter Legend */}
              <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-700 dark:text-slate-200">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-500 font-mono font-bold text-white tabular-nums">
                    {paletteCounts.answered}
                  </span>
                  <span>Answered</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-red-500 font-mono font-bold text-white tabular-nums">
                    {paletteCounts.not_answered}
                  </span>
                  <span>Not Answered</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-slate-100 font-mono font-bold text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-white tabular-nums">
                    {paletteCounts.not_visited}
                  </span>
                  <span>Not Visited</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-yellow-400 font-mono font-extrabold text-[#05070d] tabular-nums">
                    {paletteCounts.marked}
                  </span>
                  <span>Marked Review</span>
                </div>
                <div className="col-span-2 flex items-center gap-2">
                  <span className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-yellow-400 font-mono font-extrabold text-[#05070d] tabular-nums">
                    {paletteCounts.answered_marked}
                    <span className="absolute -bottom-0.5 -right-0.5 flex h-3 w-3 items-center justify-center rounded-full bg-emerald-500 text-white">
                      <Check className="h-2 w-2" />
                    </span>
                  </span>
                  <span>Answered & Marked for Review (Evaluated)</span>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-5 gap-2">
                {visibleQuestions.map(({ item, idx }) => {
                  const st = getQuestionState(item.id, answers, markedIds, visitedIds);
                  const isCurrent = idx === currentIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        navigateToQuestion(idx);
                        setShowPaletteMobile(false);
                      }}
                      className={`relative flex h-10 items-center justify-center font-mono text-xs font-bold transition-all tabular-nums ${
                        st === 'marked' || st === 'answered_marked' ? 'rounded-full' : 'rounded-lg'
                      } ${getPaletteButtonClass(st, isCurrent)}`}
                    >
                      {idx + 1}
                      {st === 'answered_marked' && (
                        <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-500 text-white">
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="mt-5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowPaletteMobile(false);
                    setQuestionPaperModalOpen(true);
                  }}
                  className="gloss-subpanel inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:brightness-110 dark:text-white"
                >
                  <FileText className="h-3.5 w-3.5 text-blue-400" />
                  Full Paper
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPaletteMobile(false);
                    setConfirmSubmitOpen(true);
                  }}
                  className="gloss-btn-emerald min-h-[40px] rounded-xl px-3 py-2 text-xs font-extrabold"
                >
                  Submit Test
                </button>
              </div>
            </div>
          </aside>
        </div>

        {/* Mobile Thumb-Zone Fixed Bottom CBT Bar */}
        <nav
          aria-label="Exam Mobile Controls"
          className="gloss-header fixed bottom-0 inset-x-0 z-30 grid grid-cols-4 gap-1.5 border-t border-slate-200 px-2.5 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:hidden dark:border-white/10"
        >
          <button
            type="button"
            disabled={currentIdx === 0}
            onClick={() => navigateToQuestion(currentIdx - 1)}
            className="gloss-subpanel inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl text-xs font-bold text-slate-700 disabled:opacity-40 dark:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
            Prev
          </button>
          <button
            type="button"
            onClick={handleToggleMarkCurrent}
            className={`inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl text-xs font-extrabold ${
              isMarkedCurrent
                ? 'gloss-btn-gold'
                : 'gloss-subpanel text-slate-700 dark:text-yellow-300'
            }`}
          >
            <Bookmark className="h-3.5 w-3.5" />
            Mark
          </button>
          <button
            type="button"
            onClick={() => setShowPaletteMobile((v) => !v)}
            className="gloss-subpanel inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl font-mono text-xs font-bold text-slate-800 dark:text-blue-300"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            {currentIdx + 1}/{questions.length}
          </button>
          {currentIdx < questions.length - 1 ? (
            <button
              type="button"
              onClick={handleSaveAndNext}
              className="gloss-btn-emerald inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl text-xs font-extrabold"
            >
              Save & Next
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              className="gloss-btn-blue inline-flex min-h-[44px] items-center justify-center rounded-xl text-xs font-extrabold"
            >
              Submit
            </button>
          )}
        </nav>

        {/* Full Question Paper Overview Modal */}
        {questionPaperModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
            <div className="gloss-panel max-h-[85vh] w-full max-w-3xl overflow-hidden rounded-2xl">
              <div className="spectrum-line w-full" />
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
                <div>
                  <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                    Question Paper Overview ({questions.length} Questions)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Click any question to jump directly to it.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuestionPaperModalOpen(false)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto p-5 dark:divide-white/10">
                {questions.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      navigateToQuestion(idx);
                      setQuestionPaperModalOpen(false);
                    }}
                    className="block w-full py-3 text-left hover:bg-slate-50/70 dark:hover:bg-white/[0.03]"
                  >
                    <p className="font-mono text-xs font-bold text-blue-600 dark:text-yellow-400">
                      Q{idx + 1} · {item.topic}
                    </p>
                    <div className="mt-1 text-sm text-slate-800 dark:text-slate-100">
                      <MathChemText text={lang === 'en' ? item.en : item.hi} compact />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {warningModalText && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
            <div className="gloss-panel max-w-md overflow-hidden rounded-2xl border border-yellow-400/50">
              <div className="h-1 w-full bg-gradient-to-r from-red-500 via-yellow-400 to-red-500" />
              <div className="p-6">
                <div className="flex items-center gap-3 text-yellow-600 dark:text-yellow-400">
                  <ShieldAlert className="h-6 w-6 shrink-0" />
                  <h3 className="font-display text-lg font-extrabold">Proctoring Warning</h3>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                  {warningModalText}
                </p>
                <button
                  type="button"
                  onClick={() => setWarningModalText(null)}
                  className="gloss-btn-gold mt-5 w-full rounded-xl px-4 py-2.5 text-sm font-extrabold"
                >
                  Return to Exam
                </button>
              </div>
            </div>
          </div>
        )}

        {confirmSubmitOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
            <div className="gloss-panel w-full max-w-md overflow-hidden rounded-2xl">
              <div className="spectrum-line w-full" />
              <div className="p-6">
                <h3 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                  Exam Submission Summary
                </h3>
                <div className="gloss-subpanel mt-4 space-y-2 rounded-xl p-4 text-xs">
                  <div className="flex justify-between">
                    <span>Answered (Saved)</span>
                    <strong className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {paletteCounts.answered}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Answered & Marked for Review (Evaluated)</span>
                    <strong className="font-mono text-yellow-600 dark:text-yellow-400 tabular-nums">
                      {paletteCounts.answered_marked}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Marked for Review only (Not Evaluated)</span>
                    <strong className="font-mono text-slate-700 dark:text-slate-200 tabular-nums">
                      {paletteCounts.marked}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Not Answered / Not Visited</span>
                    <strong className="font-mono text-red-600 dark:text-red-400 tabular-nums">
                      {paletteCounts.not_answered + paletteCounts.not_visited}
                    </strong>
                  </div>
                </div>
                <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
                  Total Evaluated Questions:{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {paletteCounts.answered + paletteCounts.answered_marked} / {questions.length}
                  </strong>
                  . Once submitted, answers cannot be edited.
                </p>
                <div className="mt-5 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setConfirmSubmitOpen(false)}
                    className="gloss-subpanel rounded-xl px-4 py-2 text-sm font-bold text-slate-700 dark:text-white"
                  >
                    Continue Exam
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void finalizeSubmit('manual')}
                    className="gloss-btn-emerald rounded-xl px-4 py-2 text-sm font-extrabold disabled:opacity-60"
                  >
                    {submitting ? 'Submitting...' : 'Confirm & Submit'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== STAGE 3: POST-EXAM SCORECARD & LEADERBOARD ====================
  if (stage === 'result' && result) {
    const totalParticipants = Math.max(1, leaderboard.length);
    const estPercentile =
      totalParticipants > 1 && result.rank
        ? Number((((totalParticipants - result.rank + 1) / totalParticipants) * 100).toFixed(2))
        : result.maxScore > 0
        ? Number(Math.max(0, Math.min(100, (result.score / result.maxScore) * 100)).toFixed(2))
        : 0;

    return (
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        <div className="gloss-panel overflow-hidden rounded-3xl">
          <div className="spectrum-line w-full" />
          <div className="p-5 sm:p-8">
            <div className="text-center">
              <CheckCircle2 className="mx-auto h-11 w-11 text-emerald-500 dark:text-emerald-400 sm:h-12 sm:w-12" />
              <h1 className="mt-3 font-display text-2xl font-extrabold text-slate-900 dark:text-white sm:text-3xl">
                {testInfo?.title || 'Examination Submitted'}
              </h1>
              {testInfo?.coveredTopics && (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
                  Covered Topic(s): {testInfo.coveredTopics}
                </p>
              )}
              {autoSubmitNotice && (
                <p className="mt-3 rounded-xl border border-yellow-400/40 bg-yellow-400/10 px-3 py-2 text-xs font-semibold text-yellow-800 dark:text-yellow-300">
                  {autoSubmitNotice}
                </p>
              )}
            </div>

            <div className="gloss-subpanel mt-6 grid grid-cols-2 gap-3 rounded-2xl p-4 sm:grid-cols-5 sm:gap-4 sm:p-5">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Rank</p>
                <p className="mt-1 font-mono text-xl font-extrabold text-yellow-600 dark:text-yellow-400 tabular-nums">
                  #{result.rank ?? 1}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {totalParticipants > 1 ? 'Percentile' : 'Score Index'}
                </p>
                <p className="mt-1 font-mono text-xl font-extrabold text-blue-600 dark:text-blue-400 tabular-nums">
                  {estPercentile}%
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Score</p>
                <p className="mt-1 font-mono text-xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                  {result.score}/{result.maxScore}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Accuracy</p>
                <p className="mt-1 font-mono text-xl font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {result.accuracy}%
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Correct / Wrong</p>
                <p className="mt-1 font-mono text-xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                  <span className="text-emerald-500">{result.correctCount}</span> /{' '}
                  <span className="text-red-500">{result.wrongCount}</span>
                </p>
              </div>
            </div>

            {/* Next Upcoming Topic Announcement */}
            {testInfo?.nextTopicInfo && (
              <div className="mt-5 rounded-2xl border border-blue-500/35 bg-blue-500/10 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-yellow-400">
                  Next Test Topic Notice (Agle Test Ka Topic)
                </p>
                <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white">
                  {testInfo.nextTopicInfo}
                </p>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  Prepare this topic for your upcoming scheduled test. Open Detailed Solutions below to unlock Performance Coach &amp; Ravish Sir Doubt Solver.
                </p>
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void loadReviewByAttemptId(result.attemptId)}
                className="gloss-btn-blue inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-extrabold"
              >
                <Sparkles className="h-4 w-4" />
                Open Solutions + Performance Coach
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadStudentScorecardPdf({
                    branding,
                    studentName,
                    school: student?.school || 'Awesome Practice Candidate',
                    className: student?.class_name || testInfo?.subject || 'Exam Track',
                    email: student?.email || '',
                    testTitle: testInfo?.title || 'CBT Test',
                    subject: testInfo?.subject || 'General',
                    score: result.score,
                    maxScore: result.maxScore,
                    correctCount: result.correctCount,
                    wrongCount: result.wrongCount,
                    unattemptedCount: result.unattemptedCount,
                    accuracy: result.accuracy,
                    rank: result.rank,
                    totalParticipants,
                    submittedAt: new Date().toISOString(),
                  })
                }
                className="gloss-btn-gold inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold"
              >
                <Download className="h-4 w-4" />
                Download Scorecard PDF
              </button>
              {(() => {
                const msg = `🏆 *${branding} Official Result*\nStudent: ${studentName}\nTest: ${testInfo?.title || 'Practice Test'}\nScore: ${result.score}/${result.maxScore} | Accuracy: ${result.accuracy}% | Rank: #${result.rank ?? 1}/${totalParticipants}`;
                const studentWa = formatWaDigits(student?.whatsapp);
                const guardianWa = formatWaDigits(student?.guardian_phone);
                return (
                  <>
                    <a
                      href={buildWhatsappUrl(student?.whatsapp, msg)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="gloss-btn-emerald inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold"
                    >
                      <Share2 className="h-4 w-4" />
                      {studentWa ? 'Send to My WhatsApp' : 'Share on WhatsApp'}
                    </a>
                    {guardianWa && guardianWa !== studentWa && (
                      <a
                        href={buildWhatsappUrl(student?.guardian_phone, msg)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="gloss-btn-blue inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold"
                      >
                        <Share2 className="h-4 w-4" />
                        Send to Guardian WA
                      </a>
                    )}
                  </>
                );
              })()}
              <button
                type="button"
                onClick={onExitToDashboard}
                className="gloss-subpanel min-h-[44px] rounded-xl px-5 py-2.5 text-sm font-bold text-slate-700 hover:brightness-110 dark:text-white"
              >
                Back to Dashboard
              </button>
            </div>
          </div>
        </div>

        {/* Live Leaderboard Displayed Immediately After Submission */}
        <div className="gloss-panel rounded-3xl p-5 sm:p-6">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-yellow-500 dark:text-yellow-400" />
            <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white sm:text-lg">
              Live Test Leaderboard ({leaderboard.length} Participant{leaderboard.length === 1 ? '' : 's'})
            </h2>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-slate-200 text-xs font-bold uppercase text-slate-500 dark:border-white/10 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 pr-2 sm:pr-3">Rank</th>
                  <th className="py-2.5 pr-2 sm:pr-3">Candidate</th>
                  <th className="hidden py-2.5 pr-3 sm:table-cell">School</th>
                  <th className="py-2.5 pr-2 sm:pr-3">Score</th>
                  <th className="hidden py-2.5 pr-3 sm:table-cell">Correct</th>
                  <th className="py-2.5">Acc.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                {leaderboard.map((row) => {
                  const isMe = row.studentId === studentId;
                  return (
                    <tr
                      key={`${row.rank}-${row.studentId}`}
                      className={isMe ? 'bg-blue-500/15 font-semibold' : ''}
                    >
                      <td className="py-2.5 pr-2 font-mono font-bold text-yellow-600 dark:text-yellow-400 sm:pr-3 tabular-nums">
                        #{row.rank}
                      </td>
                      <td className="py-2.5 pr-2 text-slate-900 dark:text-white sm:pr-3">
                        <div className="flex items-center gap-2.5">
                          {row.photoData ? (
                            <img
                              src={row.photoData}
                              alt={row.studentName}
                              className="h-7 w-7 shrink-0 rounded-full border border-blue-400/50 object-cover"
                            />
                          ) : (
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/15 bg-blue-500/20 font-mono text-[11px] font-bold text-blue-300">
                              {row.studentName.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <div>
                            <p>
                              {row.studentName} {isMe ? '(You)' : ''}
                            </p>
                            <p className="text-[11px] font-normal text-slate-500 sm:hidden">{row.school}</p>
                          </div>
                        </div>
                      </td>
                      <td className="hidden py-2.5 pr-3 text-xs text-slate-500 dark:text-slate-400 sm:table-cell">
                        {row.school}
                      </td>
                      <td className="py-2.5 pr-2 font-mono font-bold sm:pr-3 tabular-nums">
                        {row.score} / {result.maxScore}
                      </td>
                      <td className="hidden py-2.5 pr-3 font-mono text-emerald-500 sm:table-cell tabular-nums">{row.correctCount}</td>
                      <td className="py-2.5 font-mono font-bold text-emerald-500 tabular-nums">{row.accuracy}%</td>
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

  // ==================== STAGE 4: SOLUTION REVIEW + JEE MAIN AI EXAM COACH & DOUBT TUTOR ====================
  if (stage === 'review') {
    const filteredReviewQuestions = reviewData
      ? reviewData.questions.filter((q) => {
          if (reviewFilter === 'correct') return q.selected === q.ans;
          if (reviewFilter === 'wrong') return q.selected !== null && q.selected !== q.ans;
          if (reviewFilter === 'skipped') return q.selected === null;
          return true;
        })
      : [];

    return (
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={onExitToDashboard}
            className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-600 hover:text-slate-900 dark:text-blue-400 dark:hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Dashboard
          </button>

          <button
            type="button"
            onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
            className="gloss-btn-blue inline-flex items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs font-bold"
          >
            <Languages className="h-4 w-4" />
            {lang === 'en' ? 'Show हिंदी' : 'Show English'}
          </button>
        </div>

        {loading && (
          <div className="gloss-panel rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-300">
            Loading verified answer key, topic matrix &amp; performance analytics...
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 rounded-2xl border border-yellow-400/40 bg-yellow-400/10 p-6 text-sm text-yellow-800 dark:text-yellow-300">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {reviewData && (
          <div className="space-y-6">
            {/* Scorecard & Marks Breakdown */}
            <div className="gloss-panel overflow-hidden rounded-3xl">
              <div className="spectrum-line w-full" />
              <div className="p-5 sm:p-6">
                <p className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-yellow-400">
                  JEE Main Style Scorecard & Solutions · {reviewData.subject} · {reviewData.difficulty}
                </p>
                <h1 className="mt-1 font-display text-2xl font-extrabold text-slate-900 dark:text-white sm:text-3xl">
                  {reviewData.testTitle}
                </h1>
                {reviewData.coveredTopics && (
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">Topics: {reviewData.coveredTopics}</p>
                )}

                <div className="gloss-subpanel mt-4 grid grid-cols-2 gap-3 rounded-2xl p-4 sm:grid-cols-5">
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Final Score</p>
                    <p className="font-mono text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                      {reviewData.attempt.score}/{reviewData.attempt.maxScore}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Rank</p>
                    <p className="font-mono text-lg font-extrabold text-yellow-600 dark:text-yellow-400 tabular-nums">
                      #{reviewData.attempt.rank ?? '-'} / {reviewData.attempt.totalParticipants}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {reviewData.attempt.totalParticipants > 1 ? 'Percentile' : 'Score %'}
                    </p>
                    <p className="font-mono text-lg font-extrabold text-blue-600 dark:text-blue-400 tabular-nums">
                      {reviewData.attempt.cohortPercentile}%
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Positive Gained</p>
                    <p className="font-mono text-lg font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      +{Number((reviewData.attempt.correctCount * reviewData.marksPerQ).toFixed(2))}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Lost to Negative</p>
                    <p className="font-mono text-lg font-extrabold text-red-600 dark:text-red-400 tabular-nums">
                      -{Number((reviewData.attempt.wrongCount * reviewData.negMarks).toFixed(2))}
                    </p>
                  </div>
                </div>

                {reviewData.nextTopicInfo && (
                  <p className="mt-3 rounded-xl border border-blue-500/35 bg-blue-500/10 px-3 py-2 text-xs font-semibold text-blue-800 dark:text-blue-300">
                    Next Scheduled Topic: {reviewData.nextTopicInfo}
                  </p>
                )}
              </div>
            </div>

            {/* JEE Main AI Exam Coach Card */}
            <div className="gloss-panel rounded-3xl p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Sparkles className="h-5 w-5 text-yellow-500 dark:text-yellow-400" />
                  <div>
                    <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white sm:text-lg">
                      Smart Exam Coach &amp; Weakness Diagnosis
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-300">
                      Personalized feedback on your accuracy, negative-marking traps, and next-test revision plan.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={aiAnalysisLoading}
                  onClick={() =>
                    void handleRequestAiAnalysis(
                      reviewData.attempt.attemptId ?? reviewData.attempt.id ?? 0,
                      Boolean(aiAnalysis && aiAnalysis.lang !== lang) || Boolean(aiAnalysis)
                    )
                  }
                  className="gloss-btn-gold inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {aiAnalysisLoading
                    ? 'Analyzing Attempt...'
                    : aiAnalysis
                    ? `Refresh Report (${lang === 'hi' ? 'हिंदी' : 'EN'})`
                    : `Analyze Attempt (${lang === 'hi' ? 'हिंदी' : 'EN'})`}
                </button>
              </div>

              {aiAnalysisError && (
                <div className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs font-semibold text-red-700 dark:text-red-300">
                  {aiAnalysisError}
                </div>
              )}

              {aiAnalysis && (
                <div className="mt-4 space-y-4 border-t border-slate-200 pt-4 dark:border-white/10">
                  <p className="text-sm font-medium leading-relaxed text-slate-800 dark:text-white">
                    <MathChemText text={aiAnalysis.verdict} compact />
                  </p>
                  <p className="gloss-subpanel rounded-xl p-3.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                    <strong className="text-yellow-600 dark:text-yellow-400">Exam Strategy Insight: </strong>
                    <MathChemText text={aiAnalysis.strategyInsight} compact />
                  </p>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4">
                      <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">Strong Topics</p>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-200">
                        {aiAnalysis.strongTopics.length > 0 ? (
                          aiAnalysis.strongTopics.map((t, idx) => <li key={idx}>{t}</li>)
                        ) : (
                          <li>Complete more questions to build strong-topic signals.</li>
                        )}
                      </ul>
                    </div>

                    <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-4">
                      <p className="text-xs font-bold text-red-700 dark:text-red-300">Priority Revision Topics</p>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-200">
                        {aiAnalysis.weakTopics.length > 0 ? (
                          aiAnalysis.weakTopics.map((t, idx) => <li key={idx}>{t}</li>)
                        ) : (
                          <li>No weak topics flagged in this attempt.</li>
                        )}
                      </ul>
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">3-Step Action Plan</p>
                    <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                      {aiAnalysis.actionPlan.map((step, idx) => (
                        <li key={idx}>
                          <MathChemText text={step} compact />
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              )}
            </div>

            {/* Topic-Wise Accuracy Matrix */}
            {reviewData.topicStats.length > 0 && (
              <div className="gloss-panel rounded-3xl p-5 sm:p-6">
                <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                  Topic-Wise Accuracy & Marks Breakdown
                </h2>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-white/10 dark:text-slate-400">
                      <tr>
                        <th className="py-2 pr-3">Topic</th>
                        <th className="py-2 pr-3">Correct</th>
                        <th className="py-2 pr-3">Wrong</th>
                        <th className="py-2 pr-3">Skipped</th>
                        <th className="py-2 pr-3">Accuracy</th>
                        <th className="py-2">Net Marks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/10">
                      {reviewData.topicStats.map((ts) => (
                        <tr key={ts.topic}>
                          <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-white">{ts.topic}</td>
                          <td className="py-2.5 pr-3 font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {ts.correct}/{ts.total}
                          </td>
                          <td className="py-2.5 pr-3 font-mono font-bold text-red-600 dark:text-red-400 tabular-nums">
                            {ts.wrong}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-500 dark:text-slate-400 tabular-nums">{ts.skipped}</td>
                          <td className="py-2.5 pr-3 font-mono font-bold text-blue-600 dark:text-blue-400 tabular-nums">{ts.accuracy}%</td>
                          <td className="py-2.5 font-mono font-extrabold text-yellow-600 dark:text-yellow-400 tabular-nums">{ts.netMarks}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Question Filter Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                Question-by-Question Solutions &amp; Ravish Sir Step-by-Step
              </h2>
              <div className="gloss-panel flex items-center gap-1 rounded-xl p-1">
                {[
                  { id: 'all' as const, label: `All (${reviewData.questions.length})` },
                  { id: 'correct' as const, label: `Correct (${reviewData.attempt.correctCount})` },
                  { id: 'wrong' as const, label: `Wrong (${reviewData.attempt.wrongCount})` },
                  { id: 'skipped' as const, label: `Skipped (${reviewData.attempt.unattemptedCount})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setReviewFilter(f.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all whitespace-nowrap ${
                      reviewFilter === f.id
                        ? 'gloss-btn-blue'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredReviewQuestions.map((q) => {
              const opts = lang === 'en' ? q.options_en : q.options_hi;
              const isCorrect = q.selected === q.ans;
              const isUnattempted = q.selected === null;
              const doubtOpen = openDoubtQId === q.id;
              const doubtLoading = doubtLoadingQId === q.id;
              const doubtReply = doubtAnswers[q.id];
              const doubtErr = doubtErrors[q.id];

              return (
                <div
                  key={q.id}
                  className="gloss-panel rounded-3xl p-5 sm:p-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-blue-600 dark:text-yellow-400">
                      Q{q.number} · {q.topic}
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={bookmarkBusyId === q.id}
                        onClick={() => void handleToggleBookmark(q.id)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition-all ${
                          q.bookmarked
                            ? 'gloss-btn-gold'
                            : 'gloss-subpanel text-slate-600 hover:brightness-110 dark:text-slate-300'
                        }`}
                      >
                        <Bookmark className="h-3 w-3" />
                        {q.bookmarked ? 'Saved in Mistake Book' : 'Save for Revision'}
                      </button>
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          isUnattempted
                            ? 'text-slate-500 dark:text-slate-400'
                            : isCorrect
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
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
                  </div>

                  <div className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
                    <MathChemText text={lang === 'en' ? q.en : q.hi} />
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {opts.map((opt, idx) => {
                      const isKey = idx === q.ans;
                      const isPicked = idx === q.selected;
                      return (
                        <div
                          key={idx}
                          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm ${
                            isKey
                              ? 'border-emerald-400/50 bg-emerald-500/15 font-bold text-emerald-900 dark:text-emerald-200'
                              : isPicked
                              ? 'border-red-400/50 bg-red-500/15 text-red-900 dark:text-red-200'
                              : 'gloss-subpanel text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <span className="shrink-0 font-mono font-bold">({idx + 1})</span>
                          <MathChemText text={opt} compact className="flex-1" />
                        </div>
                      );
                    })}
                  </div>

                  <div className="gloss-subpanel mt-4 rounded-2xl p-4 text-sm text-slate-700 dark:text-slate-200">
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                      Official Solution
                    </p>
                    <div className="mt-1 leading-relaxed">
                      <MathChemText text={lang === 'en' ? q.explanation_en : q.explanation_hi} />
                    </div>
                  </div>

                  {/* Per-Question AI Doubt Tutor Drawer */}
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => setOpenDoubtQId(doubtOpen ? null : q.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:underline dark:text-yellow-400"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {doubtOpen ? 'Hide Ravish Sir Doubt Solver' : 'Ask Ravish Sir / Step-by-Step & Shortcut'}
                    </button>

                    {doubtOpen && (
                      <div className="mt-3 rounded-2xl border border-blue-500/35 bg-blue-500/10 p-4">
                        <div className="flex flex-wrap gap-2">
                          {[
                            lang === 'hi' ? 'Step-by-step आसान हल समझाएं' : 'Explain step-by-step clearly',
                            lang === 'hi' ? 'JEE Shortcut ट्रिक और फॉर्मूला बताएं' : 'Show JEE shortcut trick & key formula',
                            ...(q.selected !== null && q.selected !== q.ans
                              ? [lang === 'hi' ? 'मेरा चुना हुआ विकल्प गलत क्यों है?' : 'Why is my selected option wrong?']
                              : []),
                          ].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              disabled={doubtLoading}
                              onClick={() => void handleAskQuestionDoubt(q.id, preset)}
                              className="gloss-subpanel rounded-lg px-2.5 py-1.5 text-[11px] font-bold text-blue-700 hover:brightness-110 disabled:opacity-50 dark:text-blue-300"
                            >
                              {preset}
                            </button>
                          ))}
                        </div>

                        <div className="mt-3 flex gap-2">
                          <input
                            type="text"
                            value={doubtInputs[q.id] || ''}
                            onChange={(e) => setDoubtInputs((prev) => ({ ...prev, [q.id]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleAskQuestionDoubt(q.id);
                              }
                            }}
                            placeholder={
                              lang === 'hi'
                                ? 'इस प्रश्न से जुड़ा कोई भी डाउट लिखें...'
                                : 'Type any doubt about this question...'
                            }
                            className="gloss-input flex-1 rounded-xl px-3 py-2 text-xs"
                          />
                          <button
                            type="button"
                            disabled={doubtLoading || !(doubtInputs[q.id] || '').trim()}
                            onClick={() => void handleAskQuestionDoubt(q.id)}
                            className="gloss-btn-gold inline-flex items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-extrabold disabled:opacity-50"
                          >
                            <Send className="h-3.5 w-3.5" />
                            {doubtLoading ? 'Thinking...' : 'Ask Ravish Sir'}
                          </button>
                        </div>

                        {doubtErr && <p className="mt-2 text-xs font-semibold text-red-500">{doubtErr}</p>}

                        {doubtReply && (
                          <div className="gloss-subpanel mt-3 whitespace-pre-line rounded-xl p-3.5 text-xs leading-relaxed text-slate-800 dark:text-white">
                            <MathChemText text={doubtReply} />
                          </div>
                        )}
                      </div>
                    )}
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
