CREATE TYPE "public"."kb_category" AS ENUM('sop', 'tpl', 'script', 'policy', 'file');--> statement-breakpoint
CREATE TYPE "public"."review_unid_status" AS ENUM('not', 'rep', 'noowner');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'report';--> statement-breakpoint
ALTER TYPE "public"."complaint_source" ADD VALUE 'survey';--> statement-breakpoint
CREATE TABLE "google_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"external_id" text,
	"branch_id" uuid NOT NULL,
	"author" text NOT NULL,
	"rating" smallint NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"reviewed_at" timestamp with time zone NOT NULL,
	"reply" text,
	"replied_at" timestamp with time zone,
	"replied_by_id" uuid,
	"ack_rcp" text,
	"ack_mention" text,
	"ack_by_id" uuid,
	"ack_at" timestamp with time zone,
	"appreciation" boolean DEFAULT false NOT NULL,
	"unidentified" boolean DEFAULT false NOT NULL,
	"unid_status" "review_unid_status" DEFAULT 'not' NOT NULL,
	"complaint_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_reviews_external_id_unique" UNIQUE("external_id")
);
--> statement-breakpoint
CREATE TABLE "kb_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category" "kb_category" NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"link" text,
	"pinned" boolean DEFAULT false NOT NULL,
	"created_by_id" uuid NOT NULL,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "perf_notes" (
	"user_id" uuid NOT NULL,
	"month" text NOT NULL,
	"note" text NOT NULL,
	"updated_by_id" uuid,
	CONSTRAINT "perf_notes_user_id_month_pk" PRIMARY KEY("user_id","month")
);
--> statement-breakpoint
CREATE TABLE "raport_inputs" (
	"branch_id" uuid NOT NULL,
	"month" text NOT NULL,
	"positive" integer NOT NULL,
	"updated_by_id" uuid,
	CONSTRAINT "raport_inputs_branch_id_month_pk" PRIMARY KEY("branch_id","month")
);
--> statement-breakpoint
CREATE TABLE "sop_violations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month" text NOT NULL,
	"branch_id" uuid NOT NULL,
	"doctor_name" text NOT NULL,
	"kind" smallint NOT NULL,
	"amount" integer DEFAULT 0 NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "survey_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month" text NOT NULL,
	"file_name" text NOT NULL,
	"row_count" integer NOT NULL,
	"imported_by_id" uuid NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "survey_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"month" text NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"doctor_name" text,
	"specialist" text,
	"scores" jsonb NOT NULL,
	"recommend" smallint,
	"awareness" text,
	"comment" text,
	"respondent_name" text,
	"respondent_phone" text,
	"tag" text,
	"mentioned_name" text,
	"complaint_id" uuid
);
--> statement-breakpoint
CREATE TABLE "survey_samples" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"filled" integer DEFAULT 0 NOT NULL,
	"sent" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "survey_samples_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
CREATE TABLE "user_leaves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"reason" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "tier" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "survey_target" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "maps_url" text;--> statement-breakpoint
ALTER TABLE "complaint_completions" ADD COLUMN "specialist" text;--> statement-breakpoint
ALTER TABLE "complaint_completions" ADD COLUMN "transaction_value" integer;--> statement-breakpoint
ALTER TABLE "complaint_completions" ADD COLUMN "verified_by_id" uuid;--> statement-breakpoint
ALTER TABLE "complaint_completions" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "weekly_off" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "google_reviews" ADD CONSTRAINT "google_reviews_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_reviews" ADD CONSTRAINT "google_reviews_replied_by_id_users_id_fk" FOREIGN KEY ("replied_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_reviews" ADD CONSTRAINT "google_reviews_ack_by_id_users_id_fk" FOREIGN KEY ("ack_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_reviews" ADD CONSTRAINT "google_reviews_complaint_id_complaints_id_fk" FOREIGN KEY ("complaint_id") REFERENCES "public"."complaints"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_articles" ADD CONSTRAINT "kb_articles_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_articles" ADD CONSTRAINT "kb_articles_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perf_notes" ADD CONSTRAINT "perf_notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "perf_notes" ADD CONSTRAINT "perf_notes_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raport_inputs" ADD CONSTRAINT "raport_inputs_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raport_inputs" ADD CONSTRAINT "raport_inputs_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sop_violations" ADD CONSTRAINT "sop_violations_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sop_violations" ADD CONSTRAINT "sop_violations_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_batches" ADD CONSTRAINT "survey_batches_imported_by_id_users_id_fk" FOREIGN KEY ("imported_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_batch_id_survey_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."survey_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_complaint_id_complaints_id_fk" FOREIGN KEY ("complaint_id") REFERENCES "public"."complaints"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_samples" ADD CONSTRAINT "survey_samples_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_leaves" ADD CONSTRAINT "user_leaves_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "google_reviews_branch_idx" ON "google_reviews" USING btree ("branch_id","reviewed_at");--> statement-breakpoint
CREATE INDEX "survey_responses_month_idx" ON "survey_responses" USING btree ("month","branch_id");--> statement-breakpoint
CREATE INDEX "user_leaves_user_idx" ON "user_leaves" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "complaint_completions" ADD CONSTRAINT "complaint_completions_verified_by_id_users_id_fk" FOREIGN KEY ("verified_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;