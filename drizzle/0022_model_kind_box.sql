ALTER TABLE "trailer_models" ADD COLUMN "kind" text DEFAULT 'trailer' NOT NULL;
--> statement-breakpoint
INSERT INTO "trailer_models" ("name", "description", "length_ft", "width_ft", "kind", "public_visible", "public_mode", "staff_note")
SELECT 'Boîte 7'' x 10''', 'Boîte réfrigérée livrée directement au sol (sans remorque), 7 pi x 10 pi, hauteur intérieure de 8 pi. Modes congelé, réfrigéré et chauffage. Escalier inclus.', 10, 7, 'box',
  COALESCE((SELECT "public_visible" FROM "trailer_models" WHERE "kind" = 'trailer' AND "length_ft" = 10 AND "width_ft" = 7 ORDER BY "created_at" LIMIT 1), true),
  COALESCE((SELECT "public_mode" FROM "trailer_models" WHERE "kind" = 'trailer' AND "length_ft" = 10 AND "width_ft" = 7 ORDER BY "created_at" LIMIT 1), 'bookable'),
  'Boîte au sol : même tarification que la remorque 7'' x 10''. Ajouter les unités (boîtes) dans Flotte pour les rendre disponibles.'
WHERE NOT EXISTS (SELECT 1 FROM "trailer_models" WHERE "name" = 'Boîte 7'' x 10''');
--> statement-breakpoint
INSERT INTO "trailer_models" ("name", "description", "length_ft", "width_ft", "kind", "public_visible", "public_mode", "staff_note")
SELECT 'Boîte 7'' x 20''', 'Boîte réfrigérée livrée directement au sol (sans remorque), 7 pi x 20 pi, hauteur intérieure de 8 pi. Modes congelé, réfrigéré et chauffage. Escalier inclus.', 20, 7, 'box',
  COALESCE((SELECT "public_visible" FROM "trailer_models" WHERE "kind" = 'trailer' AND "length_ft" = 20 AND "width_ft" = 7 ORDER BY "created_at" LIMIT 1), true),
  COALESCE((SELECT "public_mode" FROM "trailer_models" WHERE "kind" = 'trailer' AND "length_ft" = 20 AND "width_ft" = 7 ORDER BY "created_at" LIMIT 1), 'request_only'),
  'Boîte au sol : même tarification que la remorque 7'' x 20''. Ajouter les unités (boîtes) dans Flotte pour les rendre disponibles.'
WHERE NOT EXISTS (SELECT 1 FROM "trailer_models" WHERE "name" = 'Boîte 7'' x 20''');
