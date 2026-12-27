CREATE TABLE "concept_prerequisites" (
	"concept_key" text NOT NULL,
	"prerequisite_key" text NOT NULL,
	CONSTRAINT "concept_prerequisites_concept_key_prerequisite_key_pk" PRIMARY KEY("concept_key","prerequisite_key")
);
--> statement-breakpoint
CREATE TABLE "concepts" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"phase_key" text NOT NULL,
	"description" text NOT NULL,
	"signal_kinds" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"repository_id" uuid,
	"job_run_id" uuid,
	"purpose" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6),
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "phase_definitions" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"ordinal" integer NOT NULL,
	"description" text NOT NULL,
	"signal_kinds" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "phase_detections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repository_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"analysis_run_id" uuid NOT NULL,
	"detector_version" integer NOT NULL,
	"status" text NOT NULL,
	"current_phase" text,
	"method" text,
	"confidence" real,
	"rationale" text,
	"result" jsonb,
	"error" text,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "phase_detections_run_version" UNIQUE("analysis_run_id","detector_version")
);
--> statement-breakpoint
CREATE TABLE "repository_concepts" (
	"detection_id" uuid NOT NULL,
	"concept_key" text NOT NULL,
	"confidence" real NOT NULL,
	"occurrences" integer NOT NULL,
	"evidence" jsonb NOT NULL,
	CONSTRAINT "repository_concepts_detection_id_concept_key_pk" PRIMARY KEY("detection_id","concept_key")
);
--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD COLUMN "file_kinds" jsonb;--> statement-breakpoint
ALTER TABLE "concept_prerequisites" ADD CONSTRAINT "concept_prerequisites_concept_key_concepts_key_fk" FOREIGN KEY ("concept_key") REFERENCES "public"."concepts"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_prerequisites" ADD CONSTRAINT "concept_prerequisites_prerequisite_key_concepts_key_fk" FOREIGN KEY ("prerequisite_key") REFERENCES "public"."concepts"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concepts" ADD CONSTRAINT "concepts_phase_key_phase_definitions_key_fk" FOREIGN KEY ("phase_key") REFERENCES "public"."phase_definitions"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_job_run_id_job_runs_id_fk" FOREIGN KEY ("job_run_id") REFERENCES "public"."job_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_detections" ADD CONSTRAINT "phase_detections_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_detections" ADD CONSTRAINT "phase_detections_snapshot_id_repository_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."repository_snapshots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_detections" ADD CONSTRAINT "phase_detections_analysis_run_id_analysis_runs_id_fk" FOREIGN KEY ("analysis_run_id") REFERENCES "public"."analysis_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phase_detections" ADD CONSTRAINT "phase_detections_current_phase_phase_definitions_key_fk" FOREIGN KEY ("current_phase") REFERENCES "public"."phase_definitions"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_concepts" ADD CONSTRAINT "repository_concepts_detection_id_phase_detections_id_fk" FOREIGN KEY ("detection_id") REFERENCES "public"."phase_detections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_concepts" ADD CONSTRAINT "repository_concepts_concept_key_concepts_key_fk" FOREIGN KEY ("concept_key") REFERENCES "public"."concepts"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_usage_recent" ON "llm_usage" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "llm_usage_project" ON "llm_usage" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "phase_detections_repository_recent" ON "phase_detections" USING btree ("repository_id","created_at");