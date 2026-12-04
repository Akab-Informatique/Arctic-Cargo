ALTER TABLE "trailer_models" DROP COLUMN IF EXISTS "composed_of_model_id";
--> statement-breakpoint
ALTER TABLE "trailer_models" DROP COLUMN IF EXISTS "composed_qty";
--> statement-breakpoint
UPDATE "trailer_models" SET "name" = 'Remorque 7'' x 20''', "width_ft" = 7, "description" = 'Grand format.', "public_mode" = 'request_only', "staff_note" = '7'' x 20'' — modèle non disponible en inventaire : appeler le client, proposer 2 remorques de 7'' x 10'' et donner le prix manuellement.', "updated_at" = now()
WHERE "name" = 'Remorque 8'' x 20''' AND NOT EXISTS (SELECT 1 FROM "trailer_models" WHERE "name" = 'Remorque 7'' x 20''');
--> statement-breakpoint
INSERT INTO "trailer_models" ("name", "description", "length_ft", "width_ft", "temp_min_c", "temp_max_c", "public_visible", "public_mode", "staff_note")
SELECT 'Remorque 7'' x 20''', 'Grand format.', 20, 7, -18, 4, true, 'request_only', '7'' x 20'' — modèle non disponible en inventaire : appeler le client, proposer 2 remorques de 7'' x 10'' et donner le prix manuellement.'
WHERE NOT EXISTS (SELECT 1 FROM "trailer_models" WHERE "name" = 'Remorque 7'' x 20''');
