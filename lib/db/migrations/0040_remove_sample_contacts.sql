-- Seven sample contacts left at Miramonte Ranch from March 24, 2026. Removal approved December 29, 2026.
-- Matched by id and name, so a contact that someone has since renamed is kept.
DELETE FROM contacts
WHERE community_id = '52882f7d-097c-46aa-935e-9c5e01f5072c'
  AND (id, name) IN (
    ('b7fefa53-3071-4965-9158-947c425be147', '911 Emergency'),
    ('7a35b7c8-1826-492f-9181-192505378943', 'Aqua Systems Supply'),
    ('364923d6-5ebe-41b3-8c7d-430d07962eb3', 'Aurora Utilities'),
    ('7d7a01bb-f8a0-4968-b4d0-5d47f654c5eb', 'Carlos Rivera'),
    ('77ee6f38-b7cb-48f9-92cd-7aa2c7bf2611', 'Jennifer Park'),
    ('eb770a77-3ec2-4e60-8e48-d23c6f98cf45', 'Marcus Webb'),
    ('72d40dae-970e-4046-80d8-e9668315d466', 'Patricia Hernandez')
  );
