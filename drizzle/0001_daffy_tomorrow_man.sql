ALTER TYPE "public"."notification_kind" ADD VALUE 'merged';--> statement-breakpoint
CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "complaint_members" ADD COLUMN "pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "complaint_members" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "complaint_completions" ADD COLUMN "root_cause_category" text;--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "sees_all_open" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "data_view" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "complaint_stage_log" ADD COLUMN "contacted_by_id" uuid;--> statement-breakpoint
ALTER TABLE "complaint_stage_log" ADD CONSTRAINT "complaint_stage_log_contacted_by_id_users_id_fk" FOREIGN KEY ("contacted_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;