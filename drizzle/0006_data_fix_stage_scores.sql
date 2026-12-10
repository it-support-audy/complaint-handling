-- Data fix for the 4-stage model (stage 3 = closed only; the old "solution sent" step is gone).
-- Open cases that sat at the old stage 3 (solution sent) or 4 (waiting to close) go back to
-- "investigating" so they are not displayed as closed; closed cases keep a valid stage 3.
UPDATE "complaints" SET "stage" = CASE WHEN "status" = 'closed' THEN 3 ELSE 2 END WHERE "stage" >= 3;--> statement-breakpoint
-- The old stage log could hold stage 4, which no longer exists.
UPDATE "complaint_stage_log" SET "stage" = 3 WHERE "stage" > 3;--> statement-breakpoint
-- Handling score: "solution on time" (40) was merged into "resolved on time" (now 60).
-- Recompute historical rows so they follow the new weights (total is always recalculated).
UPDATE "complaint_completions"
SET
  "score_resolved" = CASE WHEN "score_resolved" > 0 THEN 60 ELSE 0 END,
  "score_total" = "score_completeness" + (CASE WHEN "score_resolved" > 0 THEN 60 ELSE 0 END) + "score_feedback";
