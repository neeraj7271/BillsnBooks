import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  EmailMessage,
  EmailProvider,
  EmailProviderName,
  EmailSendResult,
  MAX_ATTACHMENT_BYTES,
} from './email.types';
import { SesEmailProvider } from './providers/ses.provider';
import { AzureEmailProvider } from './providers/azure.provider';
import { LogEmailProvider } from './providers/log.provider';

/**
 * Sends email through whichever provider the environment selects, so the same
 * code runs on AWS or Azure.
 *
 * Env:
 *   EMAIL_PROVIDER           ses | azure | log   (default: log, which sends nothing)
 *   EMAIL_FALLBACK_PROVIDER  optional ses | azure, tried when the primary fails
 *   EMAIL_FROM_ADDRESS       e.g. noreply@billsnbooks.in (default sender)
 *   EMAIL_FROM_NAME          e.g. BillsnBooks
 * Provider-specific settings are documented on each provider class.
 */
@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger(EmailService.name);
  private readonly providers: Record<EmailProviderName, EmailProvider> = {
    ses: new SesEmailProvider(),
    azure: new AzureEmailProvider(),
    log: new LogEmailProvider(),
  };

  onModuleInit(): void {
    const primary = this.primaryName();
    const fallback = this.fallbackName();
    if (!this.providers[primary].isConfigured()) {
      this.logger.warn(`EMAIL_PROVIDER=${primary} is missing its settings; emails will fail until it is configured.`);
    }
    if (fallback && !this.providers[fallback].isConfigured()) {
      this.logger.warn(`EMAIL_FALLBACK_PROVIDER=${fallback} is missing its settings and will be skipped.`);
    }
    if (primary === 'log') {
      this.logger.warn('EMAIL_PROVIDER is "log": emails are written to the log and NOT sent.');
    }
    if (primary !== 'log' && !process.env.EMAIL_FROM_ADDRESS) {
      this.logger.warn('EMAIL_FROM_ADDRESS is not set; set it to a sender verified with your provider.');
    }
    this.logger.log(`Email provider: ${primary}${fallback ? ` (fallback: ${fallback})` : ''}`);
  }

  /** True when a real provider (not the log provider) is selected and configured. */
  isDeliveryEnabled(): boolean {
    const primary = this.primaryName();
    return primary !== 'log' && this.providers[primary].isConfigured();
  }

  /** Never throws: every outcome comes back as a result the caller can record. */
  async send(message: EmailMessage): Promise<EmailSendResult> {
    const problem = this.validate(message);
    if (problem) {
      return { status: 'FAILED', provider: 'none', error: problem };
    }

    const from = {
      address: process.env.EMAIL_FROM_ADDRESS || 'noreply@localhost',
      name: process.env.EMAIL_FROM_NAME || 'BillsnBooks',
    };
    const withText: EmailMessage = { ...message, text: message.text ?? htmlToText(message.html) };

    const order: EmailProviderName[] = [this.primaryName()];
    const fallback = this.fallbackName();
    if (fallback && fallback !== order[0]) order.push(fallback);

    let lastError = 'No email provider is configured.';
    for (const name of order) {
      const provider = this.providers[name];
      if (!provider.isConfigured()) {
        lastError = `Email provider "${name}" is not configured.`;
        continue;
      }
      try {
        return await provider.send(withText, from);
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        this.logger.error(`Email via ${name} failed: ${lastError}`);
      }
    }
    return { status: 'FAILED', provider: 'none', error: lastError };
  }

  private primaryName(): EmailProviderName {
    return parseProvider(process.env.EMAIL_PROVIDER) ?? 'log';
  }

  private fallbackName(): EmailProviderName | null {
    const name = parseProvider(process.env.EMAIL_FALLBACK_PROVIDER);
    return name && name !== 'log' ? name : null;
  }

  private validate(message: EmailMessage): string | null {
    const all = [...message.to, ...(message.cc ?? []), ...(message.bcc ?? [])];
    if (message.to.length === 0) return 'At least one recipient is required.';
    const bad = all.find((a) => !EMAIL_RE.test(a));
    if (bad) return `Invalid email address: ${bad}`;
    if (!message.subject.trim()) return 'Subject is required.';
    const attachmentBytes = (message.attachments ?? []).reduce((n, a) => n + a.content.length, 0);
    if (attachmentBytes > MAX_ATTACHMENT_BYTES) {
      return `Attachments total ${(attachmentBytes / 1048576).toFixed(1)} MB; the limit is ${MAX_ATTACHMENT_BYTES / 1048576} MB.`;
    }
    return null;
  }
}

const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

function parseProvider(value?: string): EmailProviderName | null {
  const v = (value || '').trim().toLowerCase();
  return v === 'ses' || v === 'azure' || v === 'log' ? v : null;
}

function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li)>/gi, '\n')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
