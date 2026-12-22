-- An HOA may cancel or use an outside vendor without assigning a contractor.
ALTER TABLE hub_items DROP CONSTRAINT IF EXISTS hub_items_routing_check,
  ADD CONSTRAINT hub_items_routing_check CHECK (
    status IN ('needs_routing','cancelled','handled_outside') OR contractor_company_id IS NOT NULL
  );
