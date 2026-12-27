CREATE TABLE "diagrams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lecture_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"caption" text NOT NULL,
	"spec" jsonb NOT NULL,
	"mermaid_source" text NOT NULL,
	"is_valid" boolean NOT NULL,
	"method" text NOT NULL,
	"refs" jsonb NOT NULL,
	"engine_version" integer NOT NULL,
	"prompt_version" integer,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diagrams_lecture_ordinal" UNIQUE("lecture_id","ordinal"),
	CONSTRAINT "diagrams_valid" CHECK ("diagrams"."is_valid")
);
--> statement-breakpoint
ALTER TABLE "diagrams" ADD CONSTRAINT "diagrams_lecture_id_lectures_id_fk" FOREIGN KEY ("lecture_id") REFERENCES "public"."lectures"("id") ON DELETE cascade ON UPDATE no action;