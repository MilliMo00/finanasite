CREATE TABLE "metra_ai_usage_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"day" date NOT NULL,
	"surface" text NOT NULL,
	"provider" text DEFAULT '' NOT NULL,
	"model" text NOT NULL,
	"request_type" text DEFAULT '' NOT NULL,
	"calls" integer,
	"tokens" bigint,
	"cost_usd" numeric(20, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metra_spend_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"amount_usd" numeric(20, 4) NOT NULL,
	"transactions" integer NOT NULL,
	"users" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metra_topups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"metra_user_id" text NOT NULL,
	"email" text,
	"amount_usd" numeric(20, 4) NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"invoice_id" text,
	"order_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "metra_ai_usage_daily" ADD CONSTRAINT "metra_ai_usage_daily_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metra_spend_daily" ADD CONSTRAINT "metra_spend_daily_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metra_topups" ADD CONSTRAINT "metra_topups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "metra_ai_org_day_uq" ON "metra_ai_usage_daily" USING btree ("organization_id","day","surface","provider","model","request_type");--> statement-breakpoint
CREATE UNIQUE INDEX "metra_spend_org_day_kind_uq" ON "metra_spend_daily" USING btree ("organization_id","day","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "metra_topups_org_ext_uq" ON "metra_topups" USING btree ("organization_id","external_id");--> statement-breakpoint
CREATE INDEX "metra_topups_org_at_idx" ON "metra_topups" USING btree ("organization_id","occurred_at");--> statement-breakpoint
CREATE INDEX "metra_topups_org_invoice_idx" ON "metra_topups" USING btree ("organization_id","invoice_id");