import { Router } from "express";
import { isoDay } from "../../shared/domain.ts";
import { tx } from "../db.ts";
import { Problem } from "../services/common.ts";
import {
  exportBackup,
  parseBackup,
  restoreBackup,
  restoreFailure,
} from "../services/backup.ts";

const app = Router();

app.get("/api/backup/export", async (_req, res) => {
  const snapshot = await tx((c) => exportBackup(c));
  const day = isoDay(snapshot.exported_at);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="liubai-backup-${day}.json"`,
  );
  res.json(snapshot);
});

app.post("/api/backup/restore", async (req, res) => {
  const snapshot = parseBackup(req.body);
  try {
    await tx((c) => restoreBackup(c, snapshot));
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw restoreFailure(error);
  }
  res.json({
    ok: true,
    restored_at: new Date().toISOString(),
    counts: {
      subjects: snapshot.subjects.length,
      exams: snapshot.exams.length,
      tasks: snapshot.tasks.length,
      sessions: snapshot.sessions.length,
      reviews: snapshot.reviews.length,
    },
  });
});

export default app;
