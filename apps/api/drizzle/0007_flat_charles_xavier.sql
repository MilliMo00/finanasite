CREATE TABLE "campaign_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"observed_on" date NOT NULL,
	"audience" integer,
	"signups" integer,
	"paying" integer,
	"revenue_usd" numeric(20, 4),
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "campaign_results_nonneg" CHECK (coalesce("campaign_results"."audience", 0) >= 0 and coalesce("campaign_results"."signups", 0) >= 0 and coalesce("campaign_results"."paying", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "metra_signups_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"day" date NOT NULL,
	"signups" integer NOT NULL,
	"deposited" integer NOT NULL,
	"active_deposited" integer NOT NULL,
	"active_without_deposit" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metra_traffic_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"day" date NOT NULL,
	"clicks" integer NOT NULL,
	"subscriptions" integer NOT NULL,
	"unsubscribes" integer NOT NULL,
	"bot_starts" integer NOT NULL,
	"registrations" integer NOT NULL,
	"first_deposits" integer NOT NULL,
	"redeposits" integer NOT NULL,
	"fd_revenue_usd" numeric(20, 4) NOT NULL,
	"rd_revenue_usd" numeric(20, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "links" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "outcome" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "conclusion" text;--> statement-breakpoint
ALTER TABLE "campaign_results" ADD CONSTRAINT "campaign_results_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_results" ADD CONSTRAINT "campaign_results_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_results" ADD CONSTRAINT "campaign_results_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metra_signups_daily" ADD CONSTRAINT "metra_signups_daily_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metra_traffic_daily" ADD CONSTRAINT "metra_traffic_daily_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaign_results_campaign_idx" ON "campaign_results" USING btree ("organization_id","campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "metra_signups_org_day_uq" ON "metra_signups_daily" USING btree ("organization_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "metra_traffic_org_day_uq" ON "metra_traffic_daily" USING btree ("organization_id","day");--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_outcome_chk" CHECK ("campaigns"."outcome" is null or "campaigns"."outcome" in ('worked', 'did_not_work', 'unclear'));