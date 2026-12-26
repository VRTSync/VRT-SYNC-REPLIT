ALTER TABLE hub_items ADD COLUMN IF NOT EXISTS asset_id varchar;
DO $$ BEGIN
  ALTER TABLE hub_items ADD CONSTRAINT hub_items_asset_id_assets_id_fk
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS hub_items_asset_idx ON hub_items(asset_id) WHERE asset_id IS NOT NULL;
ALTER TABLE contract_services ADD COLUMN IF NOT EXISTS covers jsonb NOT NULL DEFAULT '[]';
CREATE TABLE IF NOT EXISTS map_suggestions (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id varchar NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  asset_id varchar REFERENCES assets(id) ON DELETE SET NULL,
  kind varchar NOT NULL CHECK(kind IN ('missing','moved','gone','details')),
  asset_type varchar, item_name text,
  latitude double precision, longitude double precision,
  note text CHECK(length(note)<=1000), photo_path text,
  status varchar NOT NULL DEFAULT 'open' CHECK(status IN ('open','fixed','declined')),
  reason text CHECK(length(reason)<=500),
  created_by varchar NOT NULL REFERENCES users(id), created_at timestamp NOT NULL DEFAULT now(),
  decided_by varchar REFERENCES users(id), decided_at timestamp,
  client_key varchar(64) NOT NULL,
  CHECK ((latitude IS NULL)=(longitude IS NULL) AND (kind NOT IN ('missing','moved') OR latitude IS NOT NULL)),
  CHECK (status <> 'declined' OR coalesce(trim(reason),'') <> ''),
  CHECK ((status='open')=(decided_by IS NULL) AND (status='open')=(decided_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS map_suggestions_retry_idx ON map_suggestions(created_by, client_key);
CREATE INDEX IF NOT EXISTS map_suggestions_list_idx ON map_suggestions(community_id,status,created_at);
