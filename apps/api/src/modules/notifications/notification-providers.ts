import { Inject, Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { sendNotification, setVapidDetails } from 'web-push';
import { ENV, type Env } from '../../common/env';

export interface EmailSendRequest {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailSendResult {
  provider: 'resend' | 'ses' | 'smtp';
  externalId: string;
}

export interface SmsSendRequest {
  toPhone: string;
  body: string;
}

export interface PushSendRequest {
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } };
  payload: string;
}

export const EMAIL_ADAPTER = 'Phase3EmailAdapter';
export const SMS_ADAPTER = 'Phase3SmsAdapter';
export const PUSH_ADAPTER = 'Phase3PushAdapter';

export interface EmailAdapter {
  sendEmail(req: EmailSendRequest): Promise<EmailSendResult>;
}

export interface SmsAdapter {
  sendSms(req: SmsSendRequest): Promise<{ provider: 'msg91' | 'twilio' | 'noop'; externalId: string }>;
}

export interface PushAdapter {
  sendPush(req: PushSendRequest): Promise<'SENT' | 'GONE'>;
}

@Injectable()
export class EnvEmailAdapter implements EmailAdapter {
  private readonly log = new Logger('EmailAdapter');
  private readonly fromAddress: string;
  private smtpTransport?: Transporter;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.fromAddress = env.EMAIL_FROM.trim() || 'SJBIT Stage <no-reply@sjbit.edu.in>';
  }

  private getSmtpTransport(): Transporter {
    if (!this.smtpTransport) {
      const host = process.env.SMTP_HOST?.trim() || '127.0.0.1';
      const port = Number(process.env.SMTP_PORT || 1025);
      this.smtpTransport = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        ignoreTLS: port === 1025,
      });
    }
    return this.smtpTransport;
  }

  async sendEmail(req: EmailSendRequest): Promise<EmailSendResult> {
    const providerPref = (process.env.EMAIL_PROVIDER || '').toLowerCase();
    const apiKey = this.env.EMAIL_PROVIDER_API_KEY.trim();

    if ((providerPref === 'resend' || apiKey.startsWith('re_')) && apiKey) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: this.fromAddress, to: [req.to], subject: req.subject, html: req.html, text: req.text }),
      });
      if (!res.ok) throw new Error(`Resend error HTTP ${res.status}`);
      const json = (await res.json()) as { id?: string };
      return { provider: 'resend', externalId: json.id ?? 'resend-sent' };
    }

    if (providerPref === 'ses' && apiKey) {
      const endpoint = process.env.SES_SMTP_OR_HTTP_ENDPOINT?.trim();
      if (!endpoint) throw new Error('SES selected without SES_SMTP_OR_HTTP_ENDPOINT');
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: this.fromAddress, to: req.to, subject: req.subject, html: req.html, text: req.text }),
      });
      if (!res.ok) throw new Error(`SES error HTTP ${res.status}`);
      return { provider: 'ses', externalId: 'ses-sent' };
    }

    const info = await this.getSmtpTransport().sendMail({
      from: this.fromAddress,
      to: req.to,
      subject: req.subject,
      html: req.html,
      text: req.text,
    });
    this.log.debug(`SMTP email queued id=${info.messageId ?? 'ok'}`);
    return { provider: 'smtp', externalId: info.messageId || 'smtp-sent' };
  }
}

@Injectable()
export class EnvSmsAdapter implements SmsAdapter {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async sendSms(req: SmsSendRequest): Promise<{ provider: 'msg91' | 'twilio' | 'noop'; externalId: string }> {
    const apiKey = this.env.SMS_API_KEY.trim();
    if (!apiKey) return { provider: 'noop', externalId: 'sms-disabled' };

    const provider = (process.env.SMS_PROVIDER || 'msg91').toLowerCase();
    if (provider === 'twilio') {
      const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
      const from = process.env.SMS_FROM?.trim();
      if (!accountSid || !from) throw new Error('Twilio requires TWILIO_ACCOUNT_SID and SMS_FROM');
      const form = new URLSearchParams({ To: req.toPhone, From: from, Body: req.body });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${apiKey}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form,
      });
      if (!res.ok) throw new Error(`Twilio error HTTP ${res.status}`);
      const json = (await res.json()) as { sid?: string };
      return { provider: 'twilio', externalId: json.sid ?? 'twilio-sent' };
    }

    const res = await fetch('https://control.msg91.com/api/v5/flow/', {
      method: 'POST',
      headers: { authkey: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobiles: req.toPhone, message: req.body }),
    });
    if (!res.ok) throw new Error(`MSG91 error HTTP ${res.status}`);
    return { provider: 'msg91', externalId: 'msg91-sent' };
  }
}

@Injectable()
export class WebPushAdapter implements PushAdapter {
  private configured = false;

  constructor(@Inject(ENV) env: Env) {
    const pub = env.VAPID_PUBLIC_KEY.trim();
    const priv = env.VAPID_PRIVATE_KEY.trim();
    if (pub && priv) {
      setVapidDetails(`mailto:stage@${env.ALLOWED_EMAIL_DOMAIN}`, pub, priv);
      this.configured = true;
    }
  }

  async sendPush(req: PushSendRequest): Promise<'SENT' | 'GONE'> {
    if (!this.configured) return 'SENT';
    try {
      await sendNotification(
        {
          endpoint: req.subscription.endpoint,
          keys: req.subscription.keys,
        },
        req.payload,
        { TTL: 3600 },
      );
      return 'SENT';
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) return 'GONE';
      throw err;
    }
  }
}
