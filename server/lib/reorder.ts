// What to prefill to book the same thing again: shared by "Recommander" (/compte) and the annual re-booking email link.
import { desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { optionsOf } from "../../shared/pricingConfig.ts";
import { configFor } from "./pricingVersions.ts";

type BR = typeof schema.bookingRequests.$inferSelect;
type Rental = typeof schema.rentals.$inferSelect;

export const prefillOf = (r: BR) => ({
  firstName: r.firstName, lastName: r.lastName, phone: r.phone, company: r.company,
  street: r.deliveryStreet, city: r.deliveryCity, postalCode: r.deliveryPostalCode, province: r.deliveryProvince || "QC", country: r.deliveryCountry || "Canada",
  ownInsurance: r.hasOwnInsurance,
});

/** Details to prefill the booking form: from the most recent request made with this email, else from the customer record. */
export async function prefillFor(email: string) {
  const [r] = await db().select().from(schema.bookingRequests).where(sql`lower(${schema.bookingRequests.email}) = ${email}`).orderBy(desc(schema.bookingRequests.createdAt)).limit(1);
  if (r) return prefillOf(r);
  const [cu] = await db().select().from(schema.customers).where(sql`lower(${schema.customers.email}) = ${email}`).orderBy(desc(schema.customers.createdAt)).limit(1);
  if (!cu) return null;
  const [first, ...rest] = cu.contactName.trim().split(/\s+/);
  return { firstName: first ?? "", lastName: rest.join(" "), phone: cu.phone, company: cu.company, street: "", city: "", postalCode: "", province: "QC", country: "Canada", ownInsurance: false };
}

/** Same model, same address, same (still offered) options, same contact: everything but the dates. Resolved on the server from the rental. */
export async function reorderPayload(r: Rental, email: string) {
  const [t] = await db().select({ modelId: schema.trailers.modelId }).from(schema.trailers).where(eq(schema.trailers.id, r.trailerId));
  const [req] = await db().select().from(schema.bookingRequests).where(eq(schema.bookingRequests.rentalId, r.id)).limit(1);
  const base = req ? prefillOf(req) : await prefillFor(email);
  const cfg = (await configFor("published")).config;
  const active = new Map(optionsOf(cfg).filter((o) => o.active).map((o) => [o.id, o]));
  const options = r.options.filter((o) => o.quantity > 0 && active.has(o.id));
  return {
    modelId: t?.modelId ?? null,
    prefill: { ...(base ?? { firstName: "", lastName: "", phone: "", company: "", street: "", city: "", postalCode: "", province: "QC", country: "Canada" }), ownInsurance: r.hasInsuranceProof, ...(base?.street ? {} : { street: r.deliveryAddress }) },
    options,
    days: Math.max(1, Math.round((r.endAt.getTime() - r.startAt.getTime()) / 86_400_000)),
  };
}
