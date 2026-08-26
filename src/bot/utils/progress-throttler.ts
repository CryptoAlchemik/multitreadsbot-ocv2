import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { InputFile } from "grammy";

export interface ProgressThrottler {
  push(message: string): Promise<void>;
  flush(): Promise<void>;
}

export function createProgressThrottler(
  onSendUpdate: (previewText: string, logFile?: InputFile) => Promise<void>,
  intervalMs: number = 60_000
): ProgressThrottler {
  const allLines: string[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (allLines.length === 0) return;

    const tailLines = allLines.slice(-7).join("\n");
    const previewText = `📋 **Последние события:**\n\`\`\`\n${tailLines}\n\`\`\``;

    const fullContent = allLines.join("\n");
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "restore-log-"));
    const tempLogPath = path.join(tempDir, "restore.log");
    await fs.writeFile(tempLogPath, fullContent, "utf-8");

    const inputFile = new InputFile(tempLogPath, "restore.log");
    await onSendUpdate(previewText, inputFile);
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }

  return {
    async push(message: string) {
      const trimmed = message.trim();
      if (!trimmed) return;

      const newLines = trimmed.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      allLines.push(...newLines);

      if (!timer) {
        timer = setTimeout(() => {
          void flush();
        }, intervalMs);
      }
    },
    flush
  };
}
