UPDATE "pricing_versions" SET "data" = jsonb_set("data", '{options}', (
  SELECT jsonb_agg(CASE
    WHEN e->>'id' = 'extra-cable' THEN e || '{"maxQuantity":0}'::jsonb
    WHEN e->>'id' ILIKE '%generat%' OR e->'name'->>'fr' ILIKE '%n_ratrice%' OR e->'name'->>'en' ILIKE '%generator%' THEN e || '{"sortOrder":1000}'::jsonb
    ELSE e END ORDER BY t.ord)
  FROM jsonb_array_elements("data"->'options') WITH ORDINALITY AS t(e, ord)
)) WHERE "status" IN ('published', 'draft') AND jsonb_typeof("data"->'options') = 'array' AND jsonb_array_length("data"->'options') > 0;
--> statement-breakpoint
UPDATE "pricing_versions" SET "data" = jsonb_set("data", '{options}', COALESCE(CASE WHEN jsonb_typeof("data"->'options') = 'array' THEN "data"->'options' END, '[]'::jsonb) || '[{"id":"padlock","name":{"fr":"Cadenas","en":"Padlock"},"description":{"fr":"Cadenas pour verrouiller la porte pendant la location.","en":"Padlock to lock the door during the rental."},"price":8.95,"billing":"flat","maxQuantity":1,"taxable":true,"active":true,"sortOrder":30}]'::jsonb)
WHERE "status" IN ('published', 'draft') AND NOT EXISTS (
  SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof("data"->'options') = 'array' THEN "data"->'options' ELSE '[]'::jsonb END) AS x WHERE x->>'id' = 'padlock'
);
