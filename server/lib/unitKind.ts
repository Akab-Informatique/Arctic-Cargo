import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { asUnitKind, type UnitKind } from "../../shared/unitKind.ts";

/** Kind (trailer or box) of the model of a fleet unit; trailer when unknown. */
export async function kindOfTrailer(trailerId: string | null | undefined): Promise<UnitKind> {
  if (!trailerId) return "trailer";
  const [r] = await db().select({ k: schema.trailerModels.kind }).from(schema.trailers)
    .leftJoin(schema.trailerModels, eq(schema.trailerModels.id, schema.trailers.modelId)).where(eq(schema.trailers.id, trailerId));
  return asUnitKind(r?.k);
}
