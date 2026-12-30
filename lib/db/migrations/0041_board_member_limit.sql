-- How many Board Members a property can have. VRTSync staff can change it for one property.
ALTER TABLE communities ADD COLUMN IF NOT EXISTS board_member_limit integer NOT NULL DEFAULT 4;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE communities ADD CONSTRAINT communities_board_limit_check CHECK (board_member_limit BETWEEN 0 AND 50);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
