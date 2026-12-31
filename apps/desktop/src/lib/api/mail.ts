/** Explicit, one-shot mail actions. Credentials are supplied per request. */
import { invoke } from '@tauri-apps/api/core';

export interface MailEndpoint {
  expected_host: string;
  expected_port: number;
}

export interface InboxHeader {
  from: string;
  subject: string;
  date: string;
}

export interface InboxRequest extends MailEndpoint {
  login: string;
  app_password: string;
}

export interface SendMailRequest extends InboxRequest {
  expected_from: string;
  recipient: string;
  subject: string;
  body: string;
}

export function previewInbox(request: InboxRequest): Promise<InboxHeader[]> {
  return invoke<InboxHeader[]>('preview_imap_inbox', { ...request });
}

export function sendMail(request: SendMailRequest): Promise<void> {
  return invoke<void>('send_smtp_message', { ...request });
}
