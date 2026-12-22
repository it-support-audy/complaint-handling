ALTER TABLE "complaint_posts" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "audit_entity_idx" ON "audit_log" USING btree ("entity_id");