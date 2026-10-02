import { createServer, type Server, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

interface CapturedMail {
  recipient: string;
  body: string;
}

/** Local test-only SMTP sink. Messages and codes stay in memory and are never printed. */
export class SmtpCapture {
  private server?: Server;
  private sockets = new Set<Socket>();
  private messages: CapturedMail[] = [];
  rejectMail = false;
  port = 0;

  async start(): Promise<void> {
    if (this.server) throw new Error('The isolated SMTP sink is already running.');
    this.server = createServer((socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
      socket.on('error', () => {
        /* The API may close a failed delivery. */
      });
      socket.setEncoding('utf8');
      socket.write('220 localhost test SMTP\r\n');
      let buffer = '';
      let recipient = '';
      let data: string[] | undefined;
      socket.on('data', (chunk) => {
        buffer += chunk;
        let end: number;
        while ((end = buffer.indexOf('\r\n')) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (data) {
            if (line === '.') {
              this.messages.push({ recipient, body: data.join('\r\n') });
              data = undefined;
              socket.write('250 Message accepted\r\n');
            } else data.push(line.startsWith('..') ? line.slice(1) : line);
          } else if (/^(EHLO|HELO)\b/i.test(line))
            socket.write('250-localhost\r\n250 SIZE 65536\r\n');
          else if (/^MAIL FROM:/i.test(line))
            socket.write(
              this.rejectMail ? '451 Mail temporarily unavailable\r\n' : '250 Sender accepted\r\n',
            );
          else if (/^RCPT TO:/i.test(line)) {
            recipient = line.match(/<([^>]+)>/)?.[1].toLowerCase() ?? '';
            socket.write('250 Recipient accepted\r\n');
          } else if (/^DATA$/i.test(line)) {
            data = [];
            socket.write('354 End with a dot\r\n');
          } else if (/^QUIT$/i.test(line)) {
            socket.end('221 Goodbye\r\n');
          } else if (/^RSET$/i.test(line)) {
            recipient = '';
            data = undefined;
            socket.write('250 Reset\r\n');
          } else if (/^NOOP$/i.test(line)) socket.write('250 OK\r\n');
          else socket.write('502 Unsupported test SMTP command\r\n');
        }
      });
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', resolve);
    });
    const address = this.server.address();
    if (!address || typeof address === 'string')
      throw new Error('Could not bind the isolated SMTP sink.');
    this.port = address.port;
  }

  count(recipient: string): number {
    return this.messages.filter((message) => message.recipient === recipient.toLowerCase().trim())
      .length;
  }

  async code(recipient: string, expectedCount = 1): Promise<string> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const matches = this.messages.filter(
        (message) => message.recipient === recipient.toLowerCase().trim(),
      );
      if (matches.length >= expectedCount) {
        // Text MIME may be quoted-printable or base64; inspect the message without exposing it on assertion failure.
        const mail = matches[matches.length - 1].body;
        const decoded = mail
          .replace(/=\r\n/g, '')
          .replace(/=([\da-f]{2})/gi, (_all, hex) => String.fromCharCode(parseInt(hex, 16)));
        const plainCode = decoded.match(/\b\d{6}\b/)?.[0];
        if (plainCode) return plainCode;
        for (const part of mail.split(/\r\n--[^\r\n]+\r\n/)) {
          if (!/content-transfer-encoding:\s*base64/i.test(part)) continue;
          const body = part.slice(part.indexOf('\r\n\r\n') + 4).replace(/\r\n/g, '');
          const code = Buffer.from(body, 'base64')
            .toString('utf8')
            .match(/\b\d{6}\b/)?.[0];
          if (code) return code;
        }
        throw new Error('The captured test email does not contain a six-digit code.');
      }
      await delay(10);
    }
    throw new Error('The isolated SMTP sink did not receive the expected test email.');
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    if (this.server)
      await new Promise<void>((resolve, reject) =>
        this.server!.close((error) => (error ? reject(error) : resolve())),
      );
    this.server = undefined;
    this.messages = [];
  }
}
