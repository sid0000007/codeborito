CREATE TABLE "simulations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lecture_id" uuid NOT NULL,
	"title" text NOT NULL,
	"spec" jsonb NOT NULL,
	"schema_version" integer NOT NULL,
	"dry_run_passed" boolean NOT NULL,
	"dry_runs" integer NOT NULL,
	"method" text NOT NULL,
	"refs" jsonb NOT NULL,
	"prompt_version" integer,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "simulations_lecture" UNIQUE("lecture_id"),
	CONSTRAINT "simulations_dry_run_passed" CHECK ("simulations"."dry_run_passed")
);
--> statement-breakpoint
ALTER TABLE "simulations" ADD CONSTRAINT "simulations_lecture_id_lectures_id_fk" FOREIGN KEY ("lecture_id") REFERENCES "public"."lectures"("id") ON DELETE cascade ON UPDATE no action;