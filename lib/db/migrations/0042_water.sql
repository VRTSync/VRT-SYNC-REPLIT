-- Water bills by meter. Entered by VRTSync staff.
CREATE TABLE IF NOT EXISTS water_meters (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id varchar NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  number text NOT NULL,
  name text NOT NULL,
  unit varchar NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT water_meters_unit_check CHECK (unit IN ('gal','kgal','ccf'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS water_meters_number_idx ON water_meters(community_id, lower(number));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS water_bills (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  meter_id varchar NOT NULL REFERENCES water_meters(id) ON DELETE CASCADE,
  start_on date NOT NULL,
  end_on date NOT NULL,
  gallons double precision NOT NULL,
  cost_cents integer,
  source text NOT NULL,
  created_by varchar REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT water_bills_dates_check CHECK (end_on >= start_on),
  CONSTRAINT water_bills_amounts_check CHECK (gallons >= 0 AND (cost_cents IS NULL OR cost_cents >= 0))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS water_bills_meter_idx ON water_bills(meter_id, end_on);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS water_notes (
  meter_id varchar NOT NULL REFERENCES water_meters(id) ON DELETE CASCADE,
  month varchar NOT NULL,
  text text,
  item_id varchar REFERENCES hub_items(id) ON DELETE SET NULL,
  updated_by varchar REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (meter_id, month),
  CONSTRAINT water_notes_month_check CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS water_notes_item_idx ON water_notes(item_id);
