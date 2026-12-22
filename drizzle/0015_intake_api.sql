ALTER TYPE "public"."complaint_source" ADD VALUE 'audy';--> statement-breakpoint
CREATE TABLE "intake_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idempotency_key" text NOT NULL,
	"system" text NOT NULL,
	"reference" text NOT NULL,
	"complaint_id" uuid,
	"ticket_no" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intake_requests_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "intake_requests" ADD CONSTRAINT "intake_requests_complaint_id_complaints_id_fk" FOREIGN KEY ("complaint_id") REFERENCES "public"."complaints"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "intake_complaint_idx" ON "intake_requests" USING btree ("complaint_id");--> statement-breakpoint
CREATE INDEX "intake_reference_idx" ON "intake_requests" USING btree ("reference");