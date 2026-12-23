-- Bell notifications can point at a SyncHub item. Older rows stay NULL.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS hub_item_id varchar;
DO $$ BEGIN
  ALTER TABLE notifications ADD CONSTRAINT notifications_hub_item_id_hub_items_id_fk
    FOREIGN KEY (hub_item_id) REFERENCES hub_items(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS notifications_hub_item_id_idx ON notifications (hub_item_id);
