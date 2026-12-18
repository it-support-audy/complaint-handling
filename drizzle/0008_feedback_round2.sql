ALTER TYPE "public"."complaint_source" ADD VALUE 'other';--> statement-breakpoint
ALTER TABLE "complaint_completions" ADD COLUMN "score_solution" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "complaint_completions" ADD COLUMN "score_edited_by_id" uuid;--> statement-breakpoint
ALTER TABLE "complaint_completions" ADD COLUMN "score_edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "patients" ADD COLUMN "unidentified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "complaint_completions" ADD CONSTRAINT "complaint_completions_score_edited_by_id_users_id_fk" FOREIGN KEY ("score_edited_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Handling score back to four parts: solution speed 40 · resolved on time 20 · completeness 30 · feedback 10.
-- Solution speed: solution date no later than the solution target (Mild 1 / Hard 3 / Special 7 days after logging).
UPDATE "complaint_completions" AS cc
SET
  "score_solution" = CASE
    WHEN (cc."solution_date"::timestamp AT TIME ZONE 'Asia/Jakarta') <= c."created_at" + make_interval(days => CASE c."severity" WHEN 'mild' THEN 1 WHEN 'hard' THEN 3 ELSE 7 END)
    THEN 40 ELSE 0 END,
  "score_resolved" = CASE WHEN cc."score_resolved" > 0 THEN 20 ELSE 0 END
FROM "complaints" AS c
WHERE c."id" = cc."complaint_id";--> statement-breakpoint
UPDATE "complaint_completions" SET "score_total" = "score_completeness" + "score_solution" + "score_resolved" + "score_feedback";
