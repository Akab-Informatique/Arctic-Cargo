UPDATE "pricing_versions" SET "data" = jsonb_set("data", '{options}', (
  SELECT jsonb_agg(CASE e->>'id'
    WHEN 'extra-stair' THEN e || '{"name":{"fr":"Escalier","en":"Stair"},"description":{"fr":"Escalier d''accès à la remorque. Non inclus par défaut : ajoutez-le si vous en avez besoin.","en":"Access stair for the trailer. Not included by default: add it if you need it."}}'::jsonb
    WHEN 'extra-cable' THEN e || '{"name":{"fr":"Rallonge électrique","en":"Extension cord"},"description":{"fr":"Rallonge pour brancher la remorque au bâtiment (20 pi 220 V ou 25 pi 110 V). Non incluse par défaut : ajoutez-la si vous en avez besoin.","en":"Extension cord to plug the trailer into the building (20 ft 220 V or 25 ft 110 V). Not included by default: add it if you need it."}}'::jsonb
    ELSE e END ORDER BY t.ord)
  FROM jsonb_array_elements("data"->'options') WITH ORDINALITY AS t(e, ord)
)) WHERE jsonb_typeof("data"->'options') = 'array' AND jsonb_array_length("data"->'options') > 0;
--> statement-breakpoint
UPDATE "trailer_models" SET "description" = btrim(replace("description", 'Escalier et câbles de branchement inclus.', '')) WHERE "description" LIKE '%Escalier et câbles de branchement inclus.%';
--> statement-breakpoint
UPDATE "trailer_models" SET "capacity_notes" = btrim(replace("capacity_notes", 'Escalier et câbles de branchement inclus.', '')) WHERE "capacity_notes" LIKE '%Escalier et câbles de branchement inclus.%';
