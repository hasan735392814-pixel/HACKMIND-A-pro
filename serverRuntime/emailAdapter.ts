import { randomBytes } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { redactSensitiveText } from './monitoring.ts';

export interface OutgoingEmailPayload {
  toUid: string;
  toEmail?: string;
  subject: string;
  textBody: string;
  category: string;
  hackathonId?: string;
  dedupeKey?: string;
}

export interface EmailDispatchResult {
  status: 'sent_webhook' | 'queued_outbox' | 'skipped_no_recipient';
  outboxId?: string;
}

/**
 * Free, vendor-neutral email adapter.
 * - When EMAIL_WEBHOOK_URL is configured (e.g., an internal relay or free SMTP bridge),
 *   posts structured JSON with optional EMAIL_WEBHOOK_TOKEN bearer header.
 * - Otherwise queues the message durably in the server-only `emailOutbox` collection
 *   so no email is ever silently dropped or falsely reported as delivered.
 */
export async function dispatchEmailNotification(params: {
  db: Firestore | null;
  payload: OutgoingEmailPayload;
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
}): Promise<EmailDispatchResult> {
  const env = params.env ?? process.env;
  const fetchFn = params.fetchFn ?? fetch;
  const webhookUrl = (env.EMAIL_WEBHOOK_URL || '').trim();
  const webhookToken = (env.EMAIL_WEBHOOK_TOKEN || '').trim();
  const senderEmail = (env.NOTIFICATION_SENDER_EMAIL || 'noreply@hackmind-ai-pro.local').trim();

  if (!params.payload.toUid && !params.payload.toEmail) {
    return { status: 'skipped_no_recipient' };
  }

  const cleanSubject = params.payload.subject.trim().slice(0, 160);
  const cleanBody = params.payload.textBody.trim().slice(0, 4000);
  const outboxId = `em_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`;

  if (webhookUrl && /^https:\/\//i.test(webhookUrl)) {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (webhookToken) {
        headers.Authorization = `Bearer ${webhookToken}`;
      }
      const response = await fetchFn(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: outboxId,
          from: senderEmail,
          toUid: params.payload.toUid,
          toEmail: params.payload.toEmail || null,
          subject: cleanSubject,
          text: cleanBody,
          category: params.payload.category,
          hackathonId: params.payload.hackathonId || null,
          createdAtIso: new Date().toISOString()
        })
      });
      if (response.ok) {
        return { status: 'sent_webhook', outboxId };
      }
    } catch (err) {
      // Fall through cleanly to durable outbox queue
      if (params.db) {
        await params.db
          .collection('emailOutbox')
          .doc(outboxId)
          .set({
            id: outboxId,
            toUid: params.payload.toUid,
            toEmail: params.payload.toEmail || null,
            subject: cleanSubject,
            textBody: cleanBody,
            category: params.payload.category,
            hackathonId: params.payload.hackathonId || null,
            dedupeKey: params.payload.dedupeKey || null,
            deliveryStatus: 'queued_retry',
            lastError: redactSensitiveText(err),
            createdAt: new Date()
          })
          .catch(() => {});
        return { status: 'queued_outbox', outboxId };
      }
    }
  }

  if (params.db) {
    await params.db
      .collection('emailOutbox')
      .doc(outboxId)
      .set({
        id: outboxId,
        toUid: params.payload.toUid,
        toEmail: params.payload.toEmail || null,
        subject: cleanSubject,
        textBody: cleanBody,
        category: params.payload.category,
        hackathonId: params.payload.hackathonId || null,
        dedupeKey: params.payload.dedupeKey || null,
        deliveryStatus: 'queued_no_provider',
        createdAt: new Date()
      });
  }

  return { status: 'queued_outbox', outboxId };
}
