CREATE TABLE IF NOT EXISTS map_print_notes (
  community_id varchar NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  map varchar NOT NULL CHECK(map IN ('property','water','trees','snow','work')),
  callout text NOT NULL DEFAULT '' CHECK(length(callout)<=120),
  notes text NOT NULL DEFAULT '' CHECK(length(notes)<=600),
  updated_by varchar REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, map)
);
