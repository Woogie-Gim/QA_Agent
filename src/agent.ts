import { Scenario } from "./scenario";
import { judge } from "./vlm";
import { screenshot, hasDevice, tap, inputText, wait } from "./adb";
import * as path from "path";

// 스텝 하나의 실행 결과
export interface StepResult {
  step: number;
  name: string;
  verdict: "PASS" | "FAIL";
  reason: string;
  tries?: number;
  x?: number;
  y?: number;
  screenshot?: string;
}

// 중지 요청 플래그
let stopRequested = false;

// UI에서 중지 요청 시 호출
export function requestStop(): void {
  stopRequested = true;
}

// 실행 통계
export interface RunStats {
  elapsedSec: number;
  apiCalls: number;
}

// 시나리오를 스텝별로 실행. onProgress로 진행 상황을 UI에 흘려보냄
export async function runScenario(
  scenario: Scenario,
  reportsDir: string,
  onProgress: (r: StepResult) => void
): Promise<{ results: StepResult[]; stats: RunStats }> {
  stopRequested = false;
  const results: StepResult[] = [];
  const startedAt = Date.now();
  let apiCalls = 0;

  for (let i = 0; i < scenario.steps.length; i++) {
    if (stopRequested) break;

    const step = scenario.steps[i];
    let result: StepResult;

    try {
      if (!(await hasDevice())) {
        result = { step: i + 1, name: step.name, verdict: "FAIL", reason: "기기 연결 끊김" };
        results.push(result);
        onProgress(result);
        continue;
      }

      // 요소 미발견 시 재시도. 기본 3회, 시나리오에서 retry로 조정
      const maxTry = (step.retry ?? 3) + 1;
      let v = null;
      let shot = "";
      let tries = 0;

      for (let t = 1; t <= maxTry; t++) {
        if (stopRequested) break;
        tries = t;
        shot = path.join(reportsDir, `${scenario.name}_${i + 1}.png`);
        await screenshot(shot);
        v = await judge(shot, step);
        apiCalls++;
        if (v.found) break;
        if (t < maxTry) {
          onProgress({
            step: i + 1, name: step.name, verdict: "FAIL",
            reason: `요소 미발견. 재시도 ${t}/${maxTry - 1}`,
          });
          await wait(2.0);
        }
      }

      if (!v || !v.found) {
        result = {
          step: i + 1, name: step.name, verdict: "FAIL",
          reason: `${maxTry}회 시도 후 실패: ${v?.reason ?? "판단 없음"}`,
          tries,
        };
      } else {
        if (step.actionType === "tap") {
          await tap(v.x, v.y);
        } else if (step.actionType === "input") {
          await tap(v.x, v.y);
          await inputText(step.text ?? "");
        }

        await wait(step.postDelay ?? 1.0);
        result = {
          step: i + 1, name: step.name,
          verdict: v.verdict, reason: v.reason,
          tries, x: v.x, y: v.y, screenshot: shot,
        };
      }
    } catch (e) {
      result = { step: i + 1, name: step.name, verdict: "FAIL", reason: `예외: ${e}`, tries: 0 };
    }

    results.push(result);
    onProgress(result);
  }

  return {
    results,
    stats: {
      elapsedSec: Math.round((Date.now() - startedAt) / 1000),
      apiCalls,
    },
  };
}