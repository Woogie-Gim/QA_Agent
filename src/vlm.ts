import { Step } from "./scenario";
import Anthropic from "@anthropic-ai/sdk";
import { readFile } from "fs/promises";
import { applyMask, MaskRegion } from "./mask";
import { writeLog, nowKst } from "./logger";
import path from "path";

// 전송 전 가릴 영역. 비율 기준 (좌상단 기준 x, y, 폭, 높이)
// 예시: 좌상단 버전 정보 및 GID 표시 영역
const MASK_REGIONS: MaskRegion[] = [
  { x: 0, y: 0, width: 0.25, height: 0.2 },
];

// VLM 판단 결과. 좌표와 검증을 함께 반환
export interface Verdict {
  found: boolean;
  x: number;
  y: number;
  verdict: "PASS" | "FAIL";
  reason: string;
}

const USE_MOCK = false;

const MODEL = "claude-sonnet-5";

// 스크린샷과 스텝을 받아 대상 좌표와 판정 반환
export async function judge(shotPath: string, step: Step): Promise<Verdict> {
  if (USE_MOCK) {
    return mockJudge(step);
  }
  // API 호출 실패 시 최대 3회까지 재시도
  let lastError: unknown = null;
  for (let t = 1; t <= 3; t++) {
    try {
      return await realJudge(shotPath, step, t);
    } catch (e) {
      lastError = e;
      if (t < 3) await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw lastError;
}

// 목: 화면 중앙 좌표를 반환하는 흉내. input 스텝만 FAIL로 완주 검증
function mockJudge(step: Step): Verdict {
  if (step.actionType === "input") {
    return { found: false, x: 0, y: 0, verdict: "FAIL", reason: `목: '${step.actionHint}' 대상 못 찾음(가정)` };
  }
  return { found: true, x: 540, y: 1200, verdict: "PASS", reason: `목: '${step.actionHint}' 대상 확인(가정)` };
}

// PNG 헤더에서 이미지 크기 추출
async function getPngSize(filePath: string): Promise<{ width: number; height: number }> {
  const buf = await readFile(filePath);
  // PNG는 16~24바이트에 width, height가 빅엔디안 4바이트씩 위치
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

// 실제 Claude 호출. USE_MOCK을 false로 바꾸면 활성화
async function realJudge(shotPath: string, step: Step, attempt = 1): Promise<Verdict> {
  const client = new Anthropic(); // API 키는 환경변수 ANTHROPIC_API_KEY

  const size = await getPngSize(shotPath);
  // 민감 영역 마스킹 후 전송
  const maskedPath = shotPath.replace(".png", "_masked.png");
  const sendPath = await applyMask(shotPath, maskedPath, MASK_REGIONS);
  const imageData = await readFile(sendPath, { encoding: "base64" });

  const userText = `현재 스텝:
- 대상 요소(actionHint): ${step.actionHint}
- 동작 종류(actionType): ${step.actionType}
- 기대 상태(expect): ${step.expect}

이 스크린샷의 실제 크기는 가로 ${size.width}픽셀, 세로 ${size.height}픽셀이다.
좌표는 반드시 이 범위 안에서 반환하라. x는 0 이상 ${size.width} 이하, y는 0 이상 ${size.height} 이하다.
이미지 왼쪽 위 모서리가 (0, 0)이고 오른쪽 아래 모서리가 (${size.width}, ${size.height})이다.

이 화면에서 대상 요소의 중심 좌표와 판정을 반환하라.`;

  const started = Date.now();
  let raw = "";
  let errMsg: string | undefined;

  try {
    const resp = await client.messages.create({
      model: MODEL,
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: imageData } },
          { type: "text", text: userText },
        ],
      }],
    });

    raw = resp.content.find((b) => b.type === "text")?.text ?? "";
    const clean = raw.replace(/```json/g, "").replace(/```/g, "").trim();
    return JSON.parse(clean) as Verdict;
  } catch (e) {
    errMsg = e instanceof Error ? e.message : String(e);
    throw e;
  } finally {
    // 성공 실패 모두 전송 이력 기록
    await writeLog({
      time: nowKst(),
      step: step.name,
      attempt,
      model: MODEL,
      image: path.basename(sendPath),
      prompt: userText,
      response: raw,
      error: errMsg,
      elapsedMs: Date.now() - started,
    });
  }
}

const SYSTEM_PROMPT = `너는 모바일 게임 QA 자동화 에이전트다.
스크린샷과 현재 테스트 스텝 정보를 받아 두 가지를 판단한다.
1. 스텝의 대상 요소(actionHint)가 화면에 존재하는지와 그 중심 좌표(픽셀)
2. 현재 화면이 스텝의 기대 상태(expect)와 일치하는지

반드시 아래 JSON 형식으로만 응답한다. 다른 텍스트는 절대 포함하지 않는다.
{"found": true, "x": <정수>, "y": <정수>, "verdict": "PASS", "reason": "판단 근거"}

found가 false면 x와 y는 0으로 한다.
좌표는 사용자 메시지에 명시된 이미지 크기 범위를 반드시 지킨다.
화면이 가로 방향일 수도 있으니 세로 화면을 가정하지 마라.`;