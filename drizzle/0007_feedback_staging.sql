ALTER TYPE "public"."notification_kind" ADD VALUE 'ping';--> statement-breakpoint
ALTER TABLE "post_boosts" ADD COLUMN "emoji" text DEFAULT '👍' NOT NULL;--> statement-breakpoint
ALTER TABLE "post_boosts" DROP CONSTRAINT "post_boosts_post_id_user_id_pk";--> statement-breakpoint
ALTER TABLE "post_boosts" ADD CONSTRAINT "post_boosts_post_id_user_id_emoji_pk" PRIMARY KEY("post_id","user_id","emoji");--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "gbp_review_count" integer;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "gbp_rating" real;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "gbp_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "compensations" ADD COLUMN "approver_user_id" uuid;--> statement-breakpoint
ALTER TABLE "complaint_posts" ADD COLUMN "doc" jsonb;--> statement-breakpoint
ALTER TABLE "google_reviews" ADD COLUMN "ack_role" text;--> statement-breakpoint
ALTER TABLE "raport_inputs" ADD COLUMN "total" integer;--> statement-breakpoint
ALTER TABLE "survey_responses" ADD COLUMN "aspect" text;--> statement-breakpoint
ALTER TABLE "survey_responses" ADD COLUMN "source_key" text;--> statement-breakpoint
ALTER TABLE "compensations" ADD CONSTRAINT "compensations_approver_user_id_users_id_fk" FOREIGN KEY ("approver_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_source_key_unique" UNIQUE("source_key");--> statement-breakpoint
UPDATE "survey_samples" SET "sent" = "filled", "filled" = 0 WHERE "filled" > 0;
