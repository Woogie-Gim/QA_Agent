import { appendFile, mkdir } from "fs/promises";
import path from "path";

export interface PromptLog {
  time: string;
  step: string;
  attempt: number;
  model: string;
  image: string;
  prompt: string;
  response: string;
  error?: string;
  elapsedMs: number;
}

let logDir = "";

// 로그 폴더 초기화
export async function initLogger(dir: string): Promise<void> {
  logDir = dir;
  await mkdir(logDir, { recursive: true });
}

// 한국 시간 문자열
export function nowKst(): string {
  const d = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return d.toISOString().replace("Z", "+09:00");
}

// 일자별 JSONL 파일에 1건 추가
export async function writeLog(entry: PromptLog): Promise<void> {
  if (!logDir) return;
  try {
    const day = entry.time.slice(0, 10);
    const file = path.join(logDir, `prompt_log_${day}.jsonl`);
    await appendFile(file, JSON.stringify(entry) + "\n", "utf-8");
  } catch (e) {
    console.error("로그 기록 실패:", e);
  }
}