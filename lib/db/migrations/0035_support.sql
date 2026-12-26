CREATE SEQUENCE IF NOT EXISTS "public"."support_number" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "support_messages" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" varchar NOT NULL,
	"author_user_id" varchar,
	"from_staff" boolean NOT NULL,
	"internal" boolean DEFAULT false NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "support_private" CHECK (not "support_messages"."internal" or "support_messages"."from_staff"),
	CONSTRAINT "support_body" CHECK (length("support_messages"."body") between 1 and 4000)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "support_requests" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer DEFAULT nextval('support_number') NOT NULL,
	"source" text NOT NULL,
	"user_id" varchar,
	"community_id" varchar,
	"contact_name" text,
	"contact_username" text,
	"contact_reach" text,
	"contact_community" text,
	"subject" text NOT NULL,
	"page" text,
	"status" text DEFAULT 'new' NOT NULL,
	"customer_seen_at" timestamp,
	"solved_at" timestamp,
	"solved_by" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "support_requests_number_unique" UNIQUE("number"),
	CONSTRAINT "support_source" CHECK ("support_requests"."source" in ('app','sign_in')),
	CONSTRAINT "support_status" CHECK ("support_requests"."status" in ('new','working','waiting','solved')),
	CONSTRAINT "support_subject" CHECK (length("support_requests"."subject") between 1 and 120),
	CONSTRAINT "support_page" CHECK (length("support_requests"."page") <= 200)
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "support_request_id" varchar;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_request_id_support_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."support_requests"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE set null ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_solved_by_users_id_fk" FOREIGN KEY ("solved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_thread_idx" ON "support_messages" USING btree ("request_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_queue_idx" ON "support_requests" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_owner_idx" ON "support_requests" USING btree ("user_id");--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "notifications" ADD CONSTRAINT "notifications_support_request_id_support_requests_id_fk" FOREIGN KEY ("support_request_id") REFERENCES "public"."support_requests"("id") ON DELETE set null ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
