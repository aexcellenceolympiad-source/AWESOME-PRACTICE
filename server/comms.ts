import nodemailer from 'nodemailer';
import { db, getSetting } from './db.ts';

export interface GatewayStatus {
  emailMode: 'smtp' | 'apps_script' | 'sandbox';
  whatsappMode: 'whatsapp_cloud' | 'apps_script' | 'sandbox';
  sandboxActive: boolean;
}

function getAppsScriptUrl(): string {
  return (process.env.APPS_SCRIPT_WEBHOOK_URL || getSetting('apps_script_webhook_url', '')).trim();
}

export function getGatewayStatus(): GatewayStatus {
  const hasSmtp = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  const hasWhatsApp = Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
  const hasAppsScript = Boolean(getAppsScriptUrl());

  const emailMode = hasSmtp ? 'smtp' : hasAppsScript ? 'apps_script' : 'sandbox';
  const whatsappMode = hasWhatsApp ? 'whatsapp_cloud' : hasAppsScript ? 'apps_script' : 'sandbox';

  return {
    emailMode,
    whatsappMode,
    sandboxActive: emailMode === 'sandbox' || whatsappMode === 'sandbox',
  };
}

function recordNotification(params: {
  studentId?: number | null;
  channel: 'email' | 'whatsapp' | 'in_app';
  recipient: string;
  eventType: string;
  subject: string;
  body: string;
  status: 'sent' | 'sandbox' | 'failed';
  errorMessage?: string;
}): void {
  db.prepare(`
    INSERT INTO notifications (student_id, channel, recipient, event_type, subject, body, status, error_message, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.studentId ?? null,
    params.channel,
    params.recipient,
    params.eventType,
    params.subject,
    params.body,
    params.status,
    params.errorMessage ?? '',
    new Date().toISOString()
  );
}

export async function dispatchEmail(params: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  eventType: string;
  studentId?: number | null;
}): Promise<{ ok: boolean; mode: string }> {
  const hasSmtp = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  const appsScriptUrl = getAppsScriptUrl();

  if (hasSmtp) {
    try {
      const port = Number(process.env.SMTP_PORT || 587);
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });

      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html || `<div style="font-family:sans-serif;line-height:1.6;">${params.text.replace(/\n/g, '<br/>')}</div>`,
      });

      recordNotification({
        studentId: params.studentId,
        channel: 'email',
        recipient: params.to,
        eventType: params.eventType,
        subject: params.subject,
        body: params.text,
        status: 'sent',
      });
      return { ok: true, mode: 'smtp' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP error';
      recordNotification({
        studentId: params.studentId,
        channel: 'email',
        recipient: params.to,
        eventType: params.eventType,
        subject: params.subject,
        body: params.text,
        status: 'failed',
        errorMessage: msg,
      });
      return { ok: false, mode: 'smtp' };
    }
  }

  if (appsScriptUrl) {
    try {
      const res = await fetch(appsScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'email',
          to: params.to,
          subject: params.subject,
          text: params.text,
          html: params.html || '',
          eventType: params.eventType,
        }),
      });
      if (!res.ok) throw new Error(`Apps Script HTTP ${res.status}`);
      recordNotification({
        studentId: params.studentId,
        channel: 'email',
        recipient: params.to,
        eventType: params.eventType,
        subject: params.subject,
        body: params.text,
        status: 'sent',
      });
      return { ok: true, mode: 'apps_script' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Apps Script webhook error';
      recordNotification({
        studentId: params.studentId,
        channel: 'email',
        recipient: params.to,
        eventType: params.eventType,
        subject: params.subject,
        body: params.text,
        status: 'failed',
        errorMessage: msg,
      });
      return { ok: false, mode: 'apps_script' };
    }
  }

  recordNotification({
    studentId: params.studentId,
    channel: 'email',
    recipient: params.to,
    eventType: params.eventType,
    subject: params.subject,
    body: params.text,
    status: 'sandbox',
  });
  return { ok: true, mode: 'sandbox' };
}

export async function dispatchWhatsAppOtp(params: {
  phone: string;
  otp: string;
  studentName: string;
}): Promise<{ ok: boolean; mode: string }> {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const appsScriptUrl = getAppsScriptUrl();
  const textBody = `AEO Verification Code for ${params.studentName}: ${params.otp}. Valid for 10 minutes.`;

  if (token && phoneId) {
    try {
      const cleanPhone = params.phone.replace(/[^\d]/g, '');
      const res = await fetch(`https://graph.facebook.com/v20.0/${phoneId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: cleanPhone,
          type: 'text',
          text: { body: textBody },
        }),
      });
      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`WhatsApp API ${res.status}: ${errBody}`);
      }
      recordNotification({
        channel: 'whatsapp',
        recipient: params.phone,
        eventType: 'otp_verification',
        subject: 'WhatsApp OTP',
        body: 'OTP dispatched via WhatsApp Cloud API',
        status: 'sent',
      });
      return { ok: true, mode: 'whatsapp_cloud' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WhatsApp dispatch error';
      recordNotification({
        channel: 'whatsapp',
        recipient: params.phone,
        eventType: 'otp_verification',
        subject: 'WhatsApp OTP',
        body: 'OTP dispatch failed',
        status: 'failed',
        errorMessage: msg,
      });
      return { ok: false, mode: 'whatsapp_cloud' };
    }
  }

  if (appsScriptUrl) {
    try {
      const res = await fetch(appsScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'whatsapp',
          to: params.phone,
          text: textBody,
          eventType: 'otp_verification',
        }),
      });
      if (!res.ok) throw new Error(`Apps Script HTTP ${res.status}`);
      recordNotification({
        channel: 'whatsapp',
        recipient: params.phone,
        eventType: 'otp_verification',
        subject: 'WhatsApp OTP',
        body: 'OTP dispatched via Apps Script webhook',
        status: 'sent',
      });
      return { ok: true, mode: 'apps_script' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Apps Script webhook error';
      recordNotification({
        channel: 'whatsapp',
        recipient: params.phone,
        eventType: 'otp_verification',
        subject: 'WhatsApp OTP',
        body: 'OTP dispatch failed',
        status: 'failed',
        errorMessage: msg,
      });
      return { ok: false, mode: 'apps_script' };
    }
  }

  recordNotification({
    channel: 'whatsapp',
    recipient: params.phone,
    eventType: 'otp_verification',
    subject: 'WhatsApp OTP',
    body: textBody,
    status: 'sandbox',
  });
  return { ok: true, mode: 'sandbox' };
}

export async function notifyTestLiveToClass(test: {
  id: number;
  classId: number;
  className: string;
  subject: string;
  title: string;
  difficulty: string;
  coveredTopics: string;
  nextTopicInfo: string;
  totalQ: number;
  durationMins: number;
}): Promise<number> {
  const students = db
    .prepare('SELECT id, name, email, email_alerts FROM students WHERE class_id = ?')
    .all(test.classId) as Array<{ id: number; name: string; email: string; email_alerts: number }>;

  const portalUrl = process.env.APP_URL || 'http://localhost:3000';
  let notifiedCount = 0;

  for (const s of students) {
    const alertTitle = `New Test Live: ${test.title} (${test.subject})`;
    const message = [
      `Hello ${s.name},`,
      ``,
      `A new test is now LIVE inside your AEO Portal for ${test.className}.`,
      `Test: ${test.title}`,
      `Subject: ${test.subject} | Difficulty: ${test.difficulty}`,
      `Covered Topic(s): ${test.coveredTopics}`,
      test.nextTopicInfo ? `Next Upcoming Topic: ${test.nextTopicInfo}` : '',
      `Total Questions: ${test.totalQ} MCQs (Bilingual EN/HI) | Duration: ${test.durationMins} Minutes`,
      ``,
      `Attempt anytime inside the AEO Software: ${portalUrl}`,
    ]
      .filter(Boolean)
      .join('\n');

    recordNotification({
      studentId: s.id,
      channel: 'in_app',
      recipient: s.email,
      eventType: 'test_live',
      subject: alertTitle,
      body: `${test.totalQ} MCQs · Topic: ${test.coveredTopics}${test.nextTopicInfo ? ` · Next: ${test.nextTopicInfo}` : ''}`,
      status: 'sent',
    });

    if (s.email_alerts === 1) {
      await dispatchEmail({
        to: s.email,
        subject: `[AEO] ${alertTitle}`,
        text: message,
        eventType: 'test_live',
        studentId: s.id,
      });
      notifiedCount += 1;
    }
  }

  return notifiedCount;
}

export async function sendResultEmailToStudent(params: {
  studentId: number;
  studentName: string;
  email: string;
  className: string;
  testTitle: string;
  subject: string;
  coveredTopics?: string;
  nextTopicInfo?: string;
  score: number;
  maxScore: number;
  correctCount: number;
  wrongCount: number;
  unattemptedCount: number;
  accuracy: number;
  rank: number | null;
  totalParticipants: number;
}): Promise<boolean> {
  const portalUrl = process.env.APP_URL || 'http://localhost:3000';
  const subjectLine = `[AEO Result] ${params.testTitle} — Score ${params.score}/${params.maxScore}`;
  const body = [
    `Hello ${params.studentName},`,
    ``,
    `Your official result for "${params.testTitle}" (${params.className} · ${params.subject}) is ready:`,
    ``,
    `Score: ${params.score} / ${params.maxScore}`,
    `Leaderboard Rank: ${params.rank ? `#${params.rank} of ${params.totalParticipants}` : 'Calculating'}`,
    `Correct: ${params.correctCount} | Wrong: ${params.wrongCount} | Unattempted: ${params.unattemptedCount}`,
    `Accuracy: ${params.accuracy}%`,
    params.nextTopicInfo ? `\nNext Test Topic(s) to Prepare: ${params.nextTopicInfo}` : '',
    ``,
    `View full Leaderboard and Bilingual Solutions inside the AEO Software: ${portalUrl}`,
  ]
    .filter(Boolean)
    .join('\n');

  const res = await dispatchEmail({
    to: params.email,
    subject: subjectLine,
    text: body,
    eventType: 'test_result',
    studentId: params.studentId,
  });

  recordNotification({
    studentId: params.studentId,
    channel: 'in_app',
    recipient: params.email,
    eventType: 'test_result',
    subject: `Result Published: ${params.testTitle}`,
    body: `Score ${params.score}/${params.maxScore} · Accuracy ${params.accuracy}%${params.rank ? ` · Rank #${params.rank}` : ''}`,
    status: 'sent',
  });

  return res.ok;
}
