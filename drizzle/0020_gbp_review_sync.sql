CREATE TABLE "gbp_locations" (
	"name" text PRIMARY KEY NOT NULL,
	"account" text NOT NULL,
	"title" text NOT NULL,
	"address" text,
	"store_code" text,
	"maps_url" text,
	"branch_id" uuid,
	"manual" boolean DEFAULT false NOT NULL,
	"backfilled_at" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	"last_error" text,
	CONSTRAINT "gbp_locations_branch_id_unique" UNIQUE("branch_id")
);
--> statement-breakpoint
ALTER TABLE "google_reviews" ADD COLUMN "gbp_location" text;--> statement-breakpoint
ALTER TABLE "gbp_locations" ADD CONSTRAINT "gbp_locations_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE set null ON UPDATE no action;