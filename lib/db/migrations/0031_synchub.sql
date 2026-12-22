DO $$ BEGIN
  CREATE TYPE hub_item_type AS ENUM ('service_request', 'extra_work', 'project');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE hub_status AS ENUM ('needs_routing', 'submitted', 'acknowledged', 'price_sent', 'approved', 'work_done', 'completed', 'cancelled', 'declined', 'handled_outside');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE hub_side AS ENUM ('hoa', 'contractor');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE hub_lane AS ENUM ('everyone', 'board', 'company');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE hub_file_kind AS ENUM ('item_photo', 'completion_photo', 'message_photo', 'reopen_photo', 'outside_photo', 'quote_pdf', 'invoice_pdf', 'outside_pdf', 'override_proof');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE hub_screen_rec AS ENUM ('approve', 'none', 'decline');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE hub_override_state AS ENUM ('pending', 'confirmed', 'disputed', 'taken_back');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE communities ADD COLUMN IF NOT EXISTS approval_limit_cents integer NOT NULL DEFAULT 50000;
DO $$ BEGIN
  ALTER TABLE communities ADD CONSTRAINT communities_approval_limit_check CHECK (approval_limit_cents >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS crew_features boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS crew_features_requested_at timestamp,
  ADD COLUMN IF NOT EXISTS crew_features_requested_by varchar REFERENCES users(id);
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS extra_contractor_reason text;
CREATE SEQUENCE IF NOT EXISTS hub_item_number_seq START WITH 1001;

CREATE TABLE IF NOT EXISTS hub_items (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  number integer NOT NULL DEFAULT nextval('hub_item_number_seq'),
  community_id varchar NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  type hub_item_type NOT NULL,
  category service_category NOT NULL,
  title text NOT NULL,
  description text,
  safety boolean NOT NULL DEFAULT false,
  latitude double precision,
  longitude double precision,
  location_text text,
  require_completion_photo boolean NOT NULL DEFAULT true,
  created_side hub_side NOT NULL,
  created_by varchar NOT NULL REFERENCES users(id),
  status hub_status NOT NULL,
  contractor_company_id varchar REFERENCES companies(id) ON DELETE RESTRICT,
  routed_at timestamp,
  routed_by varchar REFERENCES users(id),
  acknowledged_at timestamp,
  acknowledged_by varchar REFERENCES users(id),
  planned_date date,
  crew_user_id varchar REFERENCES users(id) ON DELETE SET NULL,
  price_cents integer,
  price_sent_at timestamp,
  price_sent_by varchar REFERENCES users(id),
  price_round integer NOT NULL DEFAULT 0,
  screened_at timestamp,
  screened_by varchar REFERENCES users(id),
  screen_rec hub_screen_rec,
  screen_note text,
  approved_at timestamp,
  approved_by varchar REFERENCES users(id),
  approval_note text,
  approved_by_override_id varchar,
  declined_at timestamp,
  declined_by varchar REFERENCES users(id),
  decline_note text,
  revision_requested_at timestamp,
  revision_requested_by varchar REFERENCES users(id),
  revision_note text,
  work_done_at timestamp,
  work_done_by varchar REFERENCES users(id),
  completed_on date,
  completed_at timestamp,
  completed_by varchar REFERENCES users(id),
  completion_note text,
  reopened_at timestamp,
  reopened_by varchar REFERENCES users(id),
  reopen_reason varchar,
  reopen_note text,
  reopen_count integer NOT NULL DEFAULT 0,
  cancelled_at timestamp,
  cancelled_by varchar REFERENCES users(id),
  cancel_reason varchar,
  cancel_note text,
  outside_at timestamp,
  outside_by varchar REFERENCES users(id),
  outside_reason varchar,
  outside_vendor text,
  outside_note text,
  outside_done_on date,
  follow_up_of_item_id varchar REFERENCES hub_items(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT hub_items_routing_check CHECK (status = 'needs_routing' OR contractor_company_id IS NOT NULL),
  CONSTRAINT hub_items_project_check CHECK (type <> 'project'),
  CONSTRAINT hub_items_price_check CHECK (price_cents >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_items_number_idx ON hub_items (number);
CREATE INDEX IF NOT EXISTS hub_items_community_id_status_idx ON hub_items (community_id,status);
CREATE INDEX IF NOT EXISTS hub_items_contractor_company_id_status_idx ON hub_items (contractor_company_id,status);
CREATE INDEX IF NOT EXISTS hub_items_crew_user_id_idx ON hub_items (crew_user_id) WHERE crew_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hub_items_follow_up_of_item_id_idx ON hub_items (follow_up_of_item_id);

CREATE TABLE IF NOT EXISTS hub_item_companies (
  item_id varchar NOT NULL REFERENCES hub_items(id) ON DELETE CASCADE,
  company_id varchar NOT NULL REFERENCES companies(id),
  added_at timestamp NOT NULL DEFAULT now(),
  removed_at timestamp,
  PRIMARY KEY (item_id,company_id)
);
CREATE INDEX IF NOT EXISTS hub_item_companies_company_id_idx ON hub_item_companies (company_id);

CREATE TABLE IF NOT EXISTS hub_events (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id varchar NOT NULL REFERENCES hub_items(id) ON DELETE CASCADE,
  at timestamp NOT NULL DEFAULT now(),
  actor_user_id varchar REFERENCES users(id),
  kind varchar(40) NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  shows_in_everyone boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS hub_events_item_id_at_idx ON hub_events (item_id,at);

CREATE TABLE IF NOT EXISTS hub_messages (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id varchar NOT NULL REFERENCES hub_items(id) ON DELETE CASCADE,
  lane hub_lane NOT NULL,
  lane_company_id varchar REFERENCES companies(id),
  author_user_id varchar NOT NULL REFERENCES users(id),
  author_as_support boolean NOT NULL DEFAULT false,
  body text NOT NULL,
  reply_to_message_id varchar REFERENCES hub_messages(id) ON DELETE SET NULL,
  mentions jsonb NOT NULL DEFAULT '[]',
  crew_visible boolean NOT NULL DEFAULT false,
  client_key varchar(64) NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  edited_at timestamp,
  deleted_at timestamp,
  deleted_by varchar REFERENCES users(id),
  delete_reason text,
  CONSTRAINT hub_messages_lane_check CHECK ((lane = 'company') = (lane_company_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_messages_item_id_author_user_id_client_key_idx ON hub_messages (item_id,author_user_id,client_key);
CREATE INDEX IF NOT EXISTS hub_messages_item_id_lane_lane_company_id_created_at_idx ON hub_messages (item_id,lane,lane_company_id,created_at);

CREATE TABLE IF NOT EXISTS hub_overrides (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id varchar NOT NULL REFERENCES hub_items(id) ON DELETE CASCADE,
  staff_user_id varchar NOT NULL REFERENCES users(id),
  action varchar(20) NOT NULL,
  price_round integer NOT NULL,
  authorized_by_user_id varchar NOT NULL REFERENCES users(id),
  authorized_via varchar(20) NOT NULL,
  authorized_at timestamp NOT NULL,
  reason text NOT NULL,
  state hub_override_state NOT NULL DEFAULT 'pending',
  answered_at timestamp,
  answer_note text,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hub_overrides_authorized_by_user_id_state_idx ON hub_overrides (authorized_by_user_id,state);
CREATE INDEX IF NOT EXISTS hub_overrides_created_at_idx ON hub_overrides (created_at);
DO $$ BEGIN
  ALTER TABLE hub_items ADD CONSTRAINT hub_items_approved_by_override_id_hub_overrides_id_fk
    FOREIGN KEY (approved_by_override_id) REFERENCES hub_overrides(id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS hub_files (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id varchar NOT NULL REFERENCES hub_items(id) ON DELETE CASCADE,
  message_id varchar REFERENCES hub_messages(id) ON DELETE CASCADE,
  override_id varchar REFERENCES hub_overrides(id),
  kind hub_file_kind NOT NULL,
  object_path text NOT NULL,
  content_type varchar(100) NOT NULL,
  file_name text,
  price_round integer,
  uploaded_by varchar NOT NULL REFERENCES users(id),
  idempotency_key varchar(64) NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_files_item_id_idempotency_key_idx ON hub_files (item_id,idempotency_key);
CREATE INDEX IF NOT EXISTS hub_files_item_id_kind_idx ON hub_files (item_id,kind);

CREATE TABLE IF NOT EXISTS hub_reads (
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id varchar NOT NULL REFERENCES hub_items(id) ON DELETE CASCADE,
  lane_key varchar(60) NOT NULL,
  last_read_at timestamp NOT NULL,
  PRIMARY KEY (user_id,item_id,lane_key)
);


CREATE TABLE IF NOT EXISTS hub_banner_seen (
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id varchar NOT NULL REFERENCES hub_events(id) ON DELETE CASCADE,
  seen_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,event_id)
);


CREATE TABLE IF NOT EXISTS hub_alert_bundles (
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id varchar NOT NULL REFERENCES hub_items(id) ON DELETE CASCADE,
  last_alert_at timestamp NOT NULL,
  notification_id varchar REFERENCES notifications(id) ON DELETE SET NULL,
  count_since integer NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id,item_id)
);

-- Only the parent item's foreign-key cascade may remove history.
CREATE OR REPLACE FUNCTION hub_guard_event_history() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_exists boolean;
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    EXECUTE format('SELECT EXISTS (SELECT FROM %I.hub_items WHERE id = $1)', TG_TABLE_SCHEMA)
      INTO parent_exists USING OLD.item_id;
    IF NOT parent_exists THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION 'hub_events is insert-only';
END $$;

CREATE OR REPLACE TRIGGER hub_events_insert_only
  BEFORE UPDATE OR DELETE ON hub_events
  FOR EACH ROW EXECUTE FUNCTION hub_guard_event_history();
