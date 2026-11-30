import type { DownloadTask } from "@shared/types/download";
import type { Track } from "@shared/types/player";
import { getDb } from "./index";

interface RawRow {
  task_id: string;
  track_json: string;
  quality_level: string;
  status: string;
  received: number;
  total: number;
  file_path: string | null;
  error_code: string | null;
  tag_warning: number;
  created_at: number;
  finished_at: number | null;
}

const toTask = (raw: RawRow): DownloadTask => ({
  taskId: raw.task_id,
  track: JSON.parse(raw.track_json) as Track,
  qualityLevel: raw.quality_level as DownloadTask["qualityLevel"],
  status: raw.status as DownloadTask["status"],
  received: raw.received,
  total: raw.total,
  filePath: raw.file_path ?? undefined,
  errorCode: raw.error_code ?? undefined,
  tagWarning: raw.tag_warning === 1,
  createdAt: raw.created_at,
  finishedAt: raw.finished_at ?? undefined,
});

export const upsert = (task: DownloadTask): void => {
  getDb()
    .prepare(
      `INSERT INTO download_tasks
         (task_id, track_json, quality_level, status, received, total, file_path, error_code, tag_warning, created_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(task_id) DO UPDATE SET
         track_json = excluded.track_json,
         quality_level = excluded.quality_level,
         status = excluded.status,
         received = excluded.received,
         total = excluded.total,
         file_path = excluded.file_path,
         error_code = excluded.error_code,
         tag_warning = excluded.tag_warning,
         finished_at = excluded.finished_at`,
    )
    .run(
      task.taskId,
      JSON.stringify(task.track),
      task.qualityLevel,
      task.status,
      task.received,
      task.total,
      task.filePath ?? null,
      task.errorCode ?? null,
      task.tagWarning ? 1 : 0,
      task.createdAt,
      task.finishedAt ?? null,
    );
};

export const listAll = (): DownloadTask[] => {
  const rows = getDb()
    .prepare("SELECT * FROM download_tasks ORDER BY created_at DESC")
    .all() as RawRow[];
  return rows.map(toTask);
};

export const listCompletedByQuality = (quality: string): DownloadTask[] => {
  const rows = getDb()
    .prepare("SELECT * FROM download_tasks WHERE status = 'done' AND quality_level = ?")
    .all(quality) as RawRow[];
  return rows.map(toTask);
};

export const remove = (taskId: string): void => {
  getDb().prepare("DELETE FROM download_tasks WHERE task_id = ?").run(taskId);
};

export const clearFinished = (): void => {
  getDb().prepare("DELETE FROM download_tasks WHERE status NOT IN ('queued','downloading')").run();
};

export const markInterrupted = (): void => {
  getDb()
    .prepare(
      "UPDATE download_tasks SET status = 'interrupted' WHERE status IN ('queued','downloading')",
    )
    .run();
};
