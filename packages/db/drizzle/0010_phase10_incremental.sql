CREATE TABLE "file_facts" (
	"repository_id" uuid NOT NULL,
	"analyzer_version" integer NOT NULL,
	"path" text NOT NULL,
	"blob_sha" text NOT NULL,
	"facts" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "file_facts_repository_id_analyzer_version_path_blob_sha_pk" PRIMARY KEY("repository_id","analyzer_version","path","blob_sha")
);
--> statement-breakpoint
ALTER TABLE "repository_configuration" ADD COLUMN "last_polled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "repository_configuration" ADD COLUMN "last_remote_sha" text;--> statement-breakpoint
ALTER TABLE "file_facts" ADD CONSTRAINT "file_facts_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE cascade ON UPDATE no action;