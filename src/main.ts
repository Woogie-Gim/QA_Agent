import * as dotenv from "dotenv";
import * as path from "path";
import { app, BrowserWindow, ipcMain, dialog } from "electron";
import { getDevices, screenshot, hasDevice, dumpTree, parseElements } from "./adb";
import { loadScenario } from "./scenario";
import { runScenario, requestStop } from "./agent";
import { writeReport } from "./report";
import { mkdir } from "fs/promises";
import { judge } from "./vlm";
import { initLogger } from "./logger";

// 패키징 시 extraResources는 resources 폴더에 복사됨
const baseDir = app.isPackaged
  ? process.resourcesPath              // resources 폴더
  : path.join(__dirname, "..");        // 개발 시 프로젝트 루트

// 산출물은 실행 파일 옆에 두어 접근성 확보
const outputDir = app.isPackaged
  ? path.dirname(app.getPath("exe"))
  : path.join(__dirname, "..");

const reportsDir = path.join(outputDir, "reports");

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
    },
  });
  win.loadFile(path.join(__dirname, "../renderer/index.html"));
}

// UI가 "get-devices" 요청하면 ADB 실행해서 결과 반환
ipcMain.handle("get-devices", async () => {
  return await getDevices();
});

// 스크린샷 찍어서 reports 폴더에 저장
ipcMain.handle("take-screenshot", async () => {
  if (!(await hasDevice())) {
    return { ok: false, message: "연결된 기기가 없습니다." };
  }
  await mkdir(reportsDir, { recursive: true });
  const savePath = path.join(reportsDir, `shot_${Date.now()}.png`);
  const saved = await screenshot(savePath);
  return { ok: true, path: saved };
});

// 파일 선택창 열어서 시나리오 JSON 불러오기
ipcMain.handle("load-scenario", async () => {
  const result = await dialog.showOpenDialog({
    defaultPath: path.join(baseDir, "scenarios"), // scenarios 폴더에서 시작
    properties: ["openFile"],
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (result.canceled) return null;
  return await loadScenario(result.filePaths[0]);
});

// .env 로드. 다른 모듈보다 먼저 실행되어야 함
dotenv.config({ path: path.join(baseDir, ".env") });

ipcMain.handle("run-scenario", async (event, scenario) => {
  if (!process.env.ANTHROPIC_API_KEY) {
    return { error: "API 키가 설정되지 않았습니다. resources 폴더의 .env 파일을 확인하세요." };
  }
  // 스크린샷 저장 전에 폴더 보장
  await mkdir(reportsDir, { recursive: true });

  // onProgress를 렌더러로 전송. 스텝마다 이벤트 쏨
  const { results, stats } = await runScenario(scenario, reportsDir, (r) => {
    event.sender.send("step-progress", r);
  });

  // 실행 끝나면 엑셀 리포트 저장
  const reportPath = path.join(reportsDir, `${scenario.name}_${Date.now()}.xlsx`);
  const summary = await writeReport(results, scenario.name, reportPath);

  return { results, report: summary, stats };
});

// 현재 화면의 요소 목록 반환. actionHint 맞추기와 트리 검증용
ipcMain.handle("inspect-tree", async () => {
  if (!(await hasDevice())) {
    return { ok: false, message: "연결된 기기가 없습니다." };
  }
  const elements = parseElements(await dumpTree());
  return { ok: true, elements };
});

// API 연결 확인. 스크린샷 한 장으로 단발 호출
ipcMain.handle("test-api", async () => {
  if (!process.env.ANTHROPIC_API_KEY) {
    return {
      ok: false,
      message: "API 키가 설정되지 않았습니다. resources 폴더에 .env 파일을 만들고 ANTHROPIC_API_KEY를 입력하세요.",
    };
  }
  if (!(await hasDevice())) {
    return { ok: false, message: "연결된 기기가 없습니다." };
  }
  await mkdir(reportsDir, { recursive: true });
  const shotPath = path.join(reportsDir, `apitest_${Date.now()}.png`);
  await screenshot(shotPath);

  const testStep = {
    name: "API 연결 확인",
    actionHint: "버튼",
    actionType: "tap" as const,
    expect: "화면이 정상 표시됨",
  };

  try {
    const v = await judge(shotPath, testStep);
    return { ok: true, result: v };
  } catch (e) {
    return { ok: false, message: String(e) };
  }
});

// 실행 중인 시나리오 중지 요청
ipcMain.handle("stop-scenario", async () => {
  requestStop();
  return { ok: true };
});

// 앱 시작 시 로그 폴더 초기화 후 창 생성
app.whenReady().then(async () => {
  await initLogger(path.join(reportsDir, "logs"));
  createWindow();
});

// 모든 창 닫히면 앱 종료 (mac 제외 관례)
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
