import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface InvitationEmail {
  to: string;
  inviteUrl: string;
  projectName: string;
  contractorName: string;
  ownerOrgName: string;
  role: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  async sendInvitation(email: InvitationEmail): Promise<'sent' | 'logged' | 'failed'> {
    const apiKey = this.config.get<string>('RESEND_API_KEY') ?? '';
    if (!apiKey) {
      if (this.config.get<string>('NODE_ENV') !== 'test') {
        this.logger.log(`Tautan undangan owner (email adapter nonaktif): ${email.inviteUrl}`);
      }
      return 'logged';
    }

    const from = this.config.get<string>('MAIL_FROM', 'Situpay <no-reply@situpay.test>');
    const html = [
      `<p>Anda diundang oleh <strong>${this.escape(email.contractorName)}</strong> untuk bergabung sebagai ${this.escape(email.role)} pada proyek <strong>${this.escape(email.projectName)}</strong> di Situpay.</p>`,
      `<p><a href="${email.inviteUrl}">Terima undangan</a></p>`,
      '<p>Tautan berlaku 7 hari dan hanya dapat dipakai sekali.</p>',
    ].join('');

    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [email.to],
          subject: `Undangan owner — ${email.projectName}`,
          html,
        }),
      });
      if (!response.ok) {
        this.logger.warn(`Resend menolak undangan (${response.status}); undangan tetap tersimpan.`);
        return 'failed';
      }
      return 'sent';
    } catch (error) {
      this.logger.warn(
        `Email undangan gagal dikirim: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      return 'failed';
    }
  }

  private escape(value: string): string {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }
}
