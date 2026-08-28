import sharp from "sharp";

// 가릴 영역 정의. 비율(0~1) 기준이라 해상도가 달라도 동작
export interface MaskRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

// 설정된 영역을 검은색으로 덮은 이미지를 새 파일로 저장
export async function applyMask(
  srcPath: string,
  destPath: string,
  regions: MaskRegion[]
): Promise<string> {
  if (regions.length === 0) return srcPath;

  const img = sharp(srcPath);
  const meta = await img.metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;

  // 비율을 실제 픽셀로 변환해 검은 사각형 생성
  const overlays = regions.map((r) => {
    const rw = Math.round(r.width * w);
    const rh = Math.round(r.height * h);
    return {
      input: {
        create: { width: rw, height: rh, channels: 4 as const,
                  background: { r: 0, g: 0, b: 0, alpha: 1 } },
      },
      left: Math.round(r.x * w),
      top: Math.round(r.y * h),
    };
  });

  await img.composite(overlays).toFile(destPath);
  return destPath;
}