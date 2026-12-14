CREATE TABLE "assume_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" text,
	"actor_user_id" uuid,
	"actor_email" text,
	"target_user_id" uuid,
	"target_email" text,
	"kind" text NOT NULL,
	"mode" text,
	"environment" text NOT NULL,
	"client_address" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "impersonating_user_id" uuid;--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "view_as_user" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assume_event" ADD CONSTRAINT "assume_event_actor_user_id_app_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assume_event" ADD CONSTRAINT "assume_event_target_user_id_app_user_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assume_event_session_id_idx" ON "assume_event" USING btree ("session_id");--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_impersonating_user_id_app_user_id_fk" FOREIGN KEY ("impersonating_user_id") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;