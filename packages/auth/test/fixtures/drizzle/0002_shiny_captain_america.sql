CREATE TABLE "sign_up_limit" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "sign_up_limit_key_window_start_pk" PRIMARY KEY("key","window_start")
);
