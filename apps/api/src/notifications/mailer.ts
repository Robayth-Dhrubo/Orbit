import nodemailer from "nodemailer";

export type NotificationEmail = { to: string; subject: string; text: string; messageId: string };
export type Mailer = { send(message: NotificationEmail): Promise<void> };

export function createSmtpMailer(config: { host: string; port: number; from: string; timeoutMs: number }): Mailer {
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: false,
    connectionTimeout: config.timeoutMs,
    greetingTimeout: config.timeoutMs,
    socketTimeout: config.timeoutMs,
  });

  return {
    async send(message) {
      await transport.sendMail({
        from: config.from,
        to: { name: "", address: message.to },
        subject: message.subject,
        text: message.text,
        messageId: message.messageId,
      });
    },
  };
}
