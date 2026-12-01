export interface ExamClass {
  id: number;
  name: string;
  code: string;
  description: string;
  is_active?: number;
  student_count?: number;
  test_count?: number;
}

export interface GatewayStatus {
  emailMode: 'smtp' | 'apps_script' | 'sandbox';
  whatsappMode: 'whatsapp_cloud' | 'apps_script' | 'sandbox' | 'contact_only';
  sandboxActive: boolean;
}

export interface StudentProfile {
  id: number;
  name: string;
  school: string;
  class_id: number;
  class_name: string;
  class_code?: string;
  email: string;
  whatsapp: string;
  guardian_phone: string;
  email_alerts: number;
  photo_data?: string;
  created_at: string;
  last_login_at: string;
}

export interface StudentTestSummary {
  id: number;
  class_id: number;
  board?: string;
  subject: string;
  title: string;
  difficulty: string;
  covered_topics: string;
  next_topic_info: string;
  never_expire: number;
  total_q: number;
  marks_per_q: number;
  neg_marks: number;
  duration_mins: number;
  starts_at: string;
  expires_at: string;
  status: 'scheduled' | 'live' | 'expired';
  review_published: number;
  source: string;
  created_at: string;
  attempt_id: number | null;
  attempt_status: string | null;
  attempt_score: number | null;
  correct_count: number | null;
  wrong_count: number | null;
  unattempted_count: number | null;
  accuracy: number | null;
  rank: number | null;
  submitted_at: string | null;
  warnings_count: number | null;
  total_participants: number;
}

export interface UpcomingScheduleInfo {
  id: number;
  title: string;
  board?: string;
  subject: string;
  difficulty: string;
  question_count: number;
  duration_mins: number;
  frequency_per_day: number;
  interval_mins: number;
  start_time?: string;
  expire_time?: string;
  custom_times_json?: string;
  repeat_every_days?: number;
  timezone?: string;
  topics_per_test: number;
  current_topic_index: number;
  topics_json: string;
  next_run_at: string;
  is_active: number;
}

export interface NotificationItem {
  id: number;
  channel: string;
  recipient?: string;
  event_type: string;
  subject: string;
  body: string;
  status: string;
  created_at: string;
}

export interface ExamQuestion {
  id: number;
  number: number;
  topic: string;
  en: string;
  hi: string;
  options_en: string[];
  options_hi: string[];
}

export interface ReviewQuestion extends ExamQuestion {
  ans: number;
  selected: number | null;
  explanation_en: string;
  explanation_hi: string;
  bookmarked?: boolean;
}

export interface MistakeBookItem {
  questionId: number;
  testId: number;
  attemptId: number | null;
  testTitle: string;
  subject: string;
  topic: string;
  en: string;
  hi: string;
  options_en: string[];
  options_hi: string[];
  ans: number;
  selected: number | null;
  explanation_en: string;
  explanation_hi: string;
  isBookmarked: boolean;
  isWrong: boolean;
  note: string;
  updatedAt: string;
}

export interface TopicStat {
  topic: string;
  total: number;
  correct: number;
  wrong: number;
  skipped: number;
  accuracy: number;
  netMarks: number;
}

export interface AiAnalysisReport {
  verdict: string;
  strategyInsight: string;
  strongTopics: string[];
  weakTopics: string[];
  actionPlan: string[];
  lang: 'en' | 'hi';
  generatedAt: string;
}

export interface AttemptResultSummary {
  attemptId: number;
  testId: number;
  score: number;
  maxScore: number;
  correctCount: number;
  wrongCount: number;
  unattemptedCount: number;
  accuracy: number;
  rank: number | null;
  cohortPercentile?: number;
}

export interface LeaderboardEntry {
  rank: number;
  studentId: number;
  studentName: string;
  school: string;
  photoData?: string;
  score: number;
  correctCount: number;
  wrongCount: number;
  accuracy: number;
  submittedAt: string;
}

export interface ScheduleRecord {
  id: number;
  title: string;
  class_id: number;
  class_name: string;
  board?: string;
  subject: string;
  syllabus: string;
  topics_json: string;
  topics_per_test: number;
  current_topic_index: number;
  pyq_reference: string;
  difficulty: string;
  question_count: number;
  marks_per_q: number;
  neg_marks: number;
  duration_mins: number;
  start_time: string;
  expire_time: string;
  frequency_per_day: number;
  interval_mins: number;
  custom_times_json?: string;
  repeat_every_days?: number;
  timezone: string;
  is_active: number;
  last_generated_at: string | null;
  next_run_at: string;
  last_error: string;
  created_at: string;
}

export interface AdminTestRecord {
  id: number;
  schedule_id: number | null;
  class_id: number;
  class_name: string;
  board?: string;
  subject: string;
  title: string;
  difficulty: string;
  covered_topics: string;
  next_topic_info: string;
  total_q: number;
  marks_per_q: number;
  neg_marks: number;
  duration_mins: number;
  starts_at: string;
  expires_at: string;
  status: 'scheduled' | 'live' | 'expired';
  review_published: number;
  source: string;
  attempts_count: number;
  created_at: string;
}

export interface AdminEditableQuestion {
  id: number;
  test_id: number;
  q_order: number;
  topic: string;
  en: string;
  hi: string;
  options_en: string[];
  options_hi: string[];
  ans: number;
  explanation_en: string;
  explanation_hi: string;
}

export interface AdminStudentRecord {
  id: number;
  name: string;
  school: string;
  class_id: number;
  class_name: string;
  email: string;
  whatsapp: string;
  guardian_phone: string;
  email_alerts: number;
  photo_data?: string;
  device_locked?: number;
  tests_taken: number;
  avg_accuracy: number | null;
  created_at: string;
  last_login_at: string;
}

export interface AutomationLog {
  id: number;
  schedule_id: number | null;
  test_id: number | null;
  event: string;
  status: 'info' | 'success' | 'error';
  details: string;
  created_at: string;
}
