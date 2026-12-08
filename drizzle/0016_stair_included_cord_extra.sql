UPDATE "pricing_versions" SET "data" = jsonb_set("data", '{options}', (
  SELECT jsonb_agg(CASE e->>'id'
    WHEN 'extra-stair' THEN e || '{"active":false}'::jsonb
    WHEN 'extra-cable' THEN e || '{"name":{"fr":"Rallonge supplémentaire (20 pi)","en":"Extra extension cord (20 ft)"},"description":{"fr":"Une rallonge est incluse avec la remorque. Ajoutez une rallonge de 20 pi si la prise est plus loin.","en":"One extension cord is included with the trailer. Add a 20 ft extension cord if the outlet is farther away."}}'::jsonb
    ELSE e END ORDER BY t.ord)
  FROM jsonb_array_elements("data"->'options') WITH ORDINALITY AS t(e, ord)
)) WHERE jsonb_typeof("data"->'options') = 'array' AND jsonb_array_length("data"->'options') > 0;
--> statement-breakpoint
UPDATE "trailer_models" SET "description" = btrim("description" || ' Escalier inclus.') WHERE "description" IS NOT NULL AND "description" NOT LIKE '%Escalier%';
