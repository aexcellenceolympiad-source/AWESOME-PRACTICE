import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { AdminStudentRecord, AdminTestRecord } from '../types';

export function exportStudentsToExcel(students: AdminStudentRecord[], branding: string): void {
  const rows = students.map((s, idx) => ({
    'S.No': idx + 1,
    'Student Name': s.name,
    School: s.school,
    'Class / Exam': s.class_name,
    Email: s.email,
    'WhatsApp Number': s.whatsapp,
    'Guardian Phone': s.guardian_phone,
    'Email Alerts': s.email_alerts ? 'Enabled' : 'Paused',
    'Tests Taken': s.tests_taken,
    'Avg Accuracy (%)': s.avg_accuracy ?? 0,
    'Joined At': new Date(s.created_at).toLocaleString('en-IN'),
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Students');
  const safeBrand = branding.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 20);
  XLSX.writeFile(wb, `${safeBrand}_Students_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportTestResultsToExcel(
  test: AdminTestRecord,
  results: Array<{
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
  }>
): void {
  const maxScore = Number((test.total_q * test.marks_per_q).toFixed(2));
  const rows = results.map((r, idx) => ({
    Rank: r.rank ?? idx + 1,
    'Student Name': r.student_name,
    School: r.school,
    Email: r.email,
    WhatsApp: r.whatsapp,
    Score: `${r.score} / ${maxScore}`,
    Correct: r.correct_count,
    Wrong: r.wrong_count,
    Unattempted: r.unattempted_count,
    'Accuracy (%)': r.accuracy,
    Status: r.status,
    'Submitted At': r.submitted_at ? new Date(r.submitted_at).toLocaleString('en-IN') : '',
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Results');
  XLSX.writeFile(wb, `Awesome_Practice_Results_${test.title.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`);
}

export function exportTestResultsToPdf(
  branding: string,
  test: AdminTestRecord,
  results: Array<{
    rank: number | null;
    student_name: string;
    school: string;
    email: string;
    score: number;
    correct_count: number;
    wrong_count: number;
    accuracy: number;
    status: string;
  }>
): void {
  const doc = new jsPDF({ orientation: 'landscape' });
  const maxScore = Number((test.total_q * test.marks_per_q).toFixed(2));

  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(branding, 14, 16);

  doc.setFontSize(11);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Official Result Merit List — ${test.title} (${test.class_name} · ${test.subject}) | Total Marks: ${maxScore} | Participants: ${results.length}`,
    14,
    24
  );

  autoTable(doc, {
    startY: 30,
    head: [['Rank', 'Student Name', 'School', 'Email', 'Score', 'Correct', 'Wrong', 'Accuracy', 'Submission']],
    body: results.map((r, idx) => [
      `#${r.rank ?? idx + 1}`,
      r.student_name,
      r.school,
      r.email,
      `${r.score} / ${maxScore}`,
      String(r.correct_count),
      String(r.wrong_count),
      `${r.accuracy}%`,
      r.status,
    ]),
    styles: { fontSize: 9, cellPadding: 3 },
    headStyles: { fillColor: [29, 78, 216], textColor: 255 },
  });

  doc.save(`Awesome_Practice_Merit_List_${test.title.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`);
}

export function downloadStudentScorecardPdf(params: {
  branding: string;
  studentName: string;
  school: string;
  className: string;
  email: string;
  testTitle: string;
  subject: string;
  score: number;
  maxScore: number;
  correctCount: number;
  wrongCount: number;
  unattemptedCount: number;
  accuracy: number;
  rank: number | null;
  totalParticipants: number;
  submittedAt: string | null;
}): void {
  const doc = new jsPDF();

  doc.setFillColor(29, 78, 216);
  doc.rect(0, 0, 210, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.text(params.branding, 14, 15);
  doc.setFontSize(10);
  doc.text('Official Verified Examination Scorecard', 14, 24);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(13);
  doc.text(params.testTitle, 14, 48);
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(`${params.className} · ${params.subject}`, 14, 55);

  autoTable(doc, {
    startY: 64,
    theme: 'grid',
    head: [['Candidate Field', 'Verified Record']],
    body: [
      ['Student Name', params.studentName],
      ['School / Institution', params.school],
      ['Registered Email', params.email],
      ['Score Obtained', `${params.score} / ${params.maxScore}`],
      ['Rank', params.rank ? `#${params.rank} of ${params.totalParticipants}` : 'Pending Finalization'],
      ['Correct / Wrong / Unattempted', `${params.correctCount} / ${params.wrongCount} / ${params.unattemptedCount}`],
      ['Accuracy', `${params.accuracy}%`],
      ['Submitted At', params.submittedAt ? new Date(params.submittedAt).toLocaleString('en-IN') : 'Completed'],
    ],
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
  });

  doc.save(`Awesome_Practice_Scorecard_${params.testTitle.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`);
}
