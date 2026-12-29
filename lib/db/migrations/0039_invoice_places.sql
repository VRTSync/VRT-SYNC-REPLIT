-- Where finished work happened: one or more map items, or the whole property.
CREATE TABLE IF NOT EXISTS hub_item_assets (
  item_id varchar NOT NULL REFERENCES hub_items(id) ON DELETE CASCADE,
  asset_id varchar NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, asset_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS hub_item_assets_asset_idx ON hub_item_assets(asset_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS invoice_assets (
  invoice_id varchar NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  asset_id varchar NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  PRIMARY KEY (invoice_id, asset_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS invoice_assets_asset_idx ON invoice_assets(asset_id);
--> statement-breakpoint
ALTER TABLE hub_items ADD COLUMN IF NOT EXISTS whole_property boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS whole_property boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS title text;
--> statement-breakpoint
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS category service_category;
--> statement-breakpoint
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS pdf_name text;
--> statement-breakpoint
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS created_by varchar REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
-- The amount on an invoice is optional.
ALTER TABLE invoices ALTER COLUMN cost DROP NOT NULL;
--> statement-breakpoint
-- Five sample invoices left at Miramonte Ranch from March 16, 2026. Removal approved December 29, 2026.
DELETE FROM invoices
WHERE community_id = '52882f7d-097c-46aa-935e-9c5e01f5072c'
  AND source IS NULL AND contractor_company_id IS NULL AND pdf_object_key IS NULL
  AND id IN (
    '9c62647d-713b-4060-801c-1a3c106244cb',
    'e9874f52-3313-42e6-89ac-3ec9a215c988',
    '5cd4ed9b-7dc0-41ee-b442-bb0746f1ca72',
    '2b7d479f-a177-442a-a576-36a4d0ef67b0',
    'bf3f2565-d01a-4df6-bbfc-f2f4dda2089c'
  );
