CREATE TYPE "public"."action_route" AS ENUM('AUTO', 'REVIEW', 'BLOCKED');--> statement-breakpoint
CREATE TYPE "public"."action_status" AS ENUM('pending_review', 'executed', 'rejected', 'blocked', 'failed');--> statement-breakpoint
CREATE TYPE "public"."action_type" AS ENUM('REFUND', 'CANCEL', 'REPLACEMENT', 'ESCALATE');--> statement-breakpoint
CREATE TYPE "public"."actor_type" AS ENUM('agent', 'reviewer', 'system');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('pending', 'processing', 'shipped', 'delivered', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."refund_status" AS ENUM('pending', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('running', 'completed', 'failed', 'timeout', 'step_limit');--> statement-breakpoint
CREATE TYPE "public"."step_kind" AS ENUM('llm', 'tool_call', 'tool_result', 'system');--> statement-breakpoint
CREATE TYPE "public"."ticket_status" AS ENUM('new', 'processing', 'auto_resolved', 'awaiting_review', 'resolved', 'closed');--> statement-breakpoint
CREATE TABLE "actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"run_id" uuid,
	"requested_order_ref" text,
	"order_id" integer,
	"type" "action_type" NOT NULL,
	"requested_amount_cents" integer,
	"amount_cents" integer,
	"route" "action_route" NOT NULL,
	"status" "action_status" NOT NULL,
	"policy_version" text NOT NULL,
	"policy_checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"agent_rationale" text,
	"reason_category" text,
	"confidence" text,
	"order_snapshot" jsonb,
	"decided_by" text,
	"decision_note" text,
	"decided_at" timestamp with time zone,
	"executed_at" timestamp with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actions_amount_positive" CHECK (amount_cents IS NULL OR amount_cents > 0),
	CONSTRAINT "actions_blocked_route_is_terminal" CHECK (route <> 'BLOCKED' OR status = 'blocked'),
	CONSTRAINT "actions_auto_route_decided" CHECK (route <> 'AUTO' OR status IN ('executed', 'failed')),
	CONSTRAINT "actions_executed_mutation_has_order" CHECK (status <> 'executed' OR type = 'ESCALATE' OR order_id IS NOT NULL),
	CONSTRAINT "actions_executed_refund_has_amount" CHECK (type <> 'REFUND' OR status <> 'executed' OR amount_cents IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"job_id" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"status" "run_status" DEFAULT 'running' NOT NULL,
	"lease_expires_at" timestamp with time zone NOT NULL,
	"model" text,
	"prompt_version" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"summary" text
);
--> statement-breakpoint
CREATE TABLE "agent_steps" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" "step_kind" NOT NULL,
	"tool_name" text,
	"payload" jsonb NOT NULL,
	"is_error" boolean DEFAULT false NOT NULL,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_type" "actor_type" NOT NULL,
	"actor" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"event" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cancellations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" integer NOT NULL,
	"action_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cancellations_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "cancellations_action_id_unique" UNIQUE("action_id")
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" integer NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_cents" integer NOT NULL,
	CONSTRAINT "order_items_quantity_positive" CHECK (quantity > 0),
	CONSTRAINT "order_items_unit_non_negative" CHECK (unit_cents >= 0)
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" integer PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"status" "order_status" NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"total_cents" integer NOT NULL,
	"paid_cents" integer NOT NULL,
	"refunded_cents" integer DEFAULT 0 NOT NULL,
	"placed_at" timestamp with time zone NOT NULL,
	"shipped_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "orders_total_non_negative" CHECK (total_cents >= 0),
	CONSTRAINT "orders_paid_non_negative" CHECK (paid_cents >= 0),
	CONSTRAINT "orders_refunded_within_paid" CHECK (refunded_cents >= 0 AND refunded_cents <= paid_cents),
	CONSTRAINT "orders_cancelled_never_shipped" CHECK (status <> 'cancelled' OR shipped_at IS NULL)
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" integer NOT NULL,
	"action_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"status" "refund_status" NOT NULL,
	"provider_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_action_id_unique" UNIQUE("action_id"),
	CONSTRAINT "refunds_amount_positive" CHECK (amount_cents > 0)
);
--> statement-breakpoint
CREATE TABLE "replacements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" integer NOT NULL,
	"action_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "replacements_action_id_unique" UNIQUE("action_id")
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"status" "ticket_status" DEFAULT 'new' NOT NULL,
	"customer_reply" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tickets_body_length" CHECK (char_length(body) BETWEEN 1 AND 5000)
);
--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_steps" ADD CONSTRAINT "agent_steps_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_action_id_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."actions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_action_id_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."actions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replacements" ADD CONSTRAINT "replacements_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replacements" ADD CONSTRAINT "replacements_action_id_actions_id_fk" FOREIGN KEY ("action_id") REFERENCES "public"."actions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "actions_status_created_idx" ON "actions" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "actions_ticket_idx" ON "actions" USING btree ("ticket_id");--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_mutation_per_order" ON "actions" USING btree ("order_id") WHERE status = 'pending_review' AND order_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_action_per_ticket" ON "actions" USING btree ("ticket_id") WHERE status = 'pending_review';--> statement-breakpoint
CREATE INDEX "agent_runs_ticket_idx" ON "agent_runs" USING btree ("ticket_id");--> statement-breakpoint
CREATE UNIQUE INDEX "one_running_run_per_ticket" ON "agent_runs" USING btree ("ticket_id") WHERE status = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "agent_steps_run_seq_unique" ON "agent_steps" USING btree ("run_id","seq");--> statement-breakpoint
CREATE INDEX "audit_events_entity_idx" ON "audit_events" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "order_items_order_idx" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "orders_customer_idx" ON "orders" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "one_live_refund_per_order" ON "refunds" USING btree ("order_id") WHERE status IN ('pending', 'succeeded');--> statement-breakpoint
CREATE INDEX "tickets_status_created_idx" ON "tickets" USING btree ("status","created_at");