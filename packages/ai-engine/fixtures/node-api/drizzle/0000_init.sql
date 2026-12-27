CREATE TABLE "users" ("id" uuid PRIMARY KEY, "email" text NOT NULL UNIQUE);
CREATE TABLE "todos" ("id" uuid PRIMARY KEY, "owner_id" uuid NOT NULL, "title" text NOT NULL);
