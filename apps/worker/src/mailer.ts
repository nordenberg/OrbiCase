// Sending email behind our own interface: today a test inbox on disk, Postmark when the
// domain is decided (section 5) – only this file changes then.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Email } from "./digest";

export interface Mailer {
  send(mail: Email): Promise<void>;
}

/** Never logs a whole address: "anna@firma.se" → "a***@firma.se". */
export const maskAddress = (a: string) => a.replace(/^(.)[^@]*/, "$1***");

/** Development: writes each email as .html and .txt to a folder (apps/worker/.mail, not in git). */
export function fileMailer(dir: string): Mailer {
  return {
    async send(mail) {
      await mkdir(dir, { recursive: true });
      const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${Math.random().toString(36).slice(2, 8)}`;
      const head = `To: ${mail.to}\nSubject: ${mail.subject}\n\n`;
      await writeFile(join(dir, `${name}.txt`), head + mail.text, "utf8");
      await writeFile(join(dir, `${name}.html`), mail.html, "utf8");
      console.log(`[mail] ${maskAddress(mail.to)} – ${mail.subject} (${name})`);
    },
  };
}
