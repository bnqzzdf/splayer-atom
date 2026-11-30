import type { LyricLine } from "@shared/types/lyrics";

const ADVANCE_NO_OVERLAP = 600;
const ADVANCE_OVERLAP = 400;
const OVERLAP_BOUNDARY_RATIO = 0.3;

export const applyScrollPreroll = (sourceLines: readonly LyricLine[]): LyricLine[] => {
  const lines = sourceLines.map((line) => ({ ...line }));

  let prevLineStartTime = 0;
  let prevLineEndTime = 0;
  let prevGroupStartTime = 0;
  let prevGroupEndTime = 0;
  let hasPrevLine = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    if (line.isBG) continue;

    const originalStartTime = line.startTime;
    const originalEndTime = line.endTime;

    let advance: number;
    let boundary: number;

    if (hasPrevLine) {
      const hadGap = originalStartTime >= prevLineEndTime;
      if (hadGap) {
        advance = ADVANCE_NO_OVERLAP;
        boundary = prevGroupEndTime;
      } else {
        advance = ADVANCE_OVERLAP;
        boundary =
          prevLineStartTime + (prevLineEndTime - prevLineStartTime) * OVERLAP_BOUNDARY_RATIO;
      }
    } else {
      advance = ADVANCE_NO_OVERLAP;
      boundary = 0;
    }

    const newStart = Math.max(boundary, originalStartTime - advance);
    if (newStart < line.startTime) line.startTime = newStart;

    const bg = lines[lineIdx + 1];
    if (bg?.isBG) bg.startTime = line.startTime;

    if (
      hasPrevLine &&
      originalStartTime < prevGroupEndTime &&
      originalEndTime > prevGroupStartTime
    ) {
      prevGroupStartTime = Math.min(prevGroupStartTime, originalStartTime);
      prevGroupEndTime = Math.max(prevGroupEndTime, originalEndTime);
    } else {
      prevGroupStartTime = originalStartTime;
      prevGroupEndTime = originalEndTime;
    }

    prevLineStartTime = originalStartTime;
    prevLineEndTime = originalEndTime;
    hasPrevLine = true;
  }

  return lines;
};
