-- Custom SQL migration file, put your code below! --
-- Live updates: every committed change to a ticket, its runs, steps or actions publishes the ticket id on
-- channel `ticket_events`. NOTIFY is transactional: a rolled-back write publishes nothing, and identical
-- payloads within one transaction are delivered once. Payload carries ids only, never customer data.
CREATE OR REPLACE FUNCTION notify_ticket_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ticket uuid;
BEGIN
  IF TG_TABLE_NAME = 'tickets' THEN
    ticket := NEW.id;
  ELSIF TG_TABLE_NAME = 'agent_steps' THEN
    SELECT ticket_id INTO ticket FROM agent_runs WHERE id = NEW.run_id;
  ELSE
    ticket := NEW.ticket_id;
  END IF;
  IF ticket IS NOT NULL THEN
    PERFORM pg_notify('ticket_events', json_build_object('ticketId', ticket, 'kind', TG_TABLE_NAME)::text);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER tickets_notify AFTER INSERT OR UPDATE ON tickets
  FOR EACH ROW EXECUTE FUNCTION notify_ticket_event();
--> statement-breakpoint
CREATE TRIGGER actions_notify AFTER INSERT OR UPDATE ON actions
  FOR EACH ROW EXECUTE FUNCTION notify_ticket_event();
--> statement-breakpoint
CREATE TRIGGER agent_runs_notify AFTER INSERT OR UPDATE ON agent_runs
  FOR EACH ROW EXECUTE FUNCTION notify_ticket_event();
--> statement-breakpoint
CREATE TRIGGER agent_steps_notify AFTER INSERT ON agent_steps
  FOR EACH ROW EXECUTE FUNCTION notify_ticket_event();
