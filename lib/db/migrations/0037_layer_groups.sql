-- Four more kinds of work, matching the new map layer groups.
ALTER TYPE service_category ADD VALUE IF NOT EXISTS 'buildings';
--> statement-breakpoint
ALTER TYPE service_category ADD VALUE IF NOT EXISTS 'pavement';
--> statement-breakpoint
ALTER TYPE service_category ADD VALUE IF NOT EXISTS 'amenities';
--> statement-breakpoint
ALTER TYPE service_category ADD VALUE IF NOT EXISTS 'site';
--> statement-breakpoint
ALTER TABLE asset_types ADD COLUMN IF NOT EXISTS color text;
--> statement-breakpoint
INSERT INTO asset_types (key,label,layer_key,sub_layer_key,allowed_geometry,required_keys,optional_keys,sort_order,is_active,color) VALUES
  ('annual_bed','Annual Bed','community','annual_bed','["polygon","point"]','[]','["name","sqFt","plantingNotes"]',4,true,'#d946ef'),
  ('building','Building','buildings','building','["polygon","point"]','[]','["name","units","sqFt","roof"]',0,true,'#f59e0b'),
  ('garage','Garage','buildings','garage','["polygon","point"]','[]','["name","units","sqFt"]',1,true,'#c08457'),
  ('asphalt','Asphalt','pavement','asphalt','["polygon","line"]','[]','["name","sqFt","lastSealed"]',0,true,'#94a3b8'),
  ('sidewalk','Sidewalk','pavement','sidewalk','["polygon","line"]','[]','["name","sqFt"]',1,true,'#e2d9c8'),
  ('curb','Curb','pavement','curb','["line","polygon"]','[]','["name"]',2,true,'#a8a29e'),
  ('pool','Pool','amenities','pool','["polygon","point"]','[]','["name","sqFt","season"]',0,true,'#22d3ee'),
  ('clubhouse','Clubhouse','amenities','clubhouse','["polygon","point"]','[]','["name","sqFt"]',1,true,'#a78bfa'),
  ('playground','Playground','amenities','playground','["polygon","point"]','[]','["name"]',2,true,'#fb923c'),
  ('court','Court','amenities','court','["polygon","point"]','[]','["name","sport"]',3,true,'#84cc16'),
  ('dumpster','Dumpster','site','dumpster','["point","polygon"]','[]','["name","pickupDays"]',0,true,'#dc2626'),
  ('mailbox','Mailbox','site','mailbox','["point"]','[]','["name","units"]',1,true,'#4f46e5'),
  ('light','Light','site','light','["point"]','[]','["name","poleNumber"]',2,true,'#facc15'),
  ('sign','Sign','site','sign','["point"]','[]','["name"]',3,true,'#0ea5e9')
ON CONFLICT DO NOTHING;
