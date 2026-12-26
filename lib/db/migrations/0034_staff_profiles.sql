CREATE TABLE IF NOT EXISTS community_profiles (
  community_id varchar PRIMARY KEY CONSTRAINT community_profiles_community_id_communities_id_fk REFERENCES communities(id) ON DELETE CASCADE,
  stage text NOT NULL DEFAULT 'setup' CONSTRAINT community_profiles_stage_check CHECK (stage IN ('setup','live','paused')),
  management_company_id varchar CONSTRAINT community_profiles_management_company_id_companies_id_fk REFERENCES companies(id) ON DELETE SET NULL,
  self_managed boolean NOT NULL DEFAULT false,
  layers_not_needed text[] NOT NULL DEFAULT '{}',
  crm_url text,
  started_at timestamp NOT NULL DEFAULT now(),
  live_at timestamp,
  live_by varchar CONSTRAINT community_profiles_live_by_users_id_fk REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT community_profiles_management_check CHECK (NOT (self_managed AND management_company_id IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS user_activity (
  user_id varchar PRIMARY KEY CONSTRAINT user_activity_user_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
  last_active_at timestamp NOT NULL
);
--> statement-breakpoint
INSERT INTO community_profiles (community_id, stage, live_at, management_company_id)
SELECT c.id, 'live', now(), pm.company_id
FROM communities c LEFT JOIN (
  SELECT m.community_id, min(co.id) AS company_id
  FROM community_members m JOIN users u ON u.id = m.user_id
  LEFT JOIN companies co ON co.id = u.company_id AND co.kind = 'management_company'
  WHERE u.is_active AND u.role = 'property_manager'
  GROUP BY m.community_id
  HAVING count(*) = count(co.id) AND count(DISTINCT co.id) = 1
) pm ON pm.community_id = c.id
ON CONFLICT (community_id) DO NOTHING;
