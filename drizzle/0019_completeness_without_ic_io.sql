-- Completeness no longer depends on IC / IO: cases closed with 20 (IC or IO unticked) get 30.
-- Scores Head of Patrel changed by hand are left as they are.
UPDATE "complaint_completions" SET "score_completeness" = 30, "score_total" = "score_total" + 10 WHERE "score_completeness" = 20 AND "score_edited_at" IS NULL;
