// Fleet map (portal page "Carte"): positions of the units on a given day.
import { Hono } from "hono";
import { z } from "zod";
import { fleetMapData } from "../lib/fleetMap.ts";
import { requireModule, type Env } from "../lib/auth.ts";
import { readQuery } from "../lib/http.ts";
import { torontoDateKey } from "../lib/scheduling.ts";

export const fleetMapRoutes = new Hono<Env>();
fleetMapRoutes.use("*", requireModule("fleet_map"));

fleetMapRoutes.get("/", async (c) => {
  const q = readQuery(c, z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }));
  return c.json(await fleetMapData(q.date ?? torontoDateKey(new Date())));
});
