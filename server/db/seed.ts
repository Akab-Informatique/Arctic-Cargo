import { eq, sql } from "drizzle-orm";
import { COMPANY_DEFAULTS } from "../lib/company.ts";
import { db, schema } from "./index.ts";
import { config } from "../config.ts";
import { hashPassword } from "../lib/crypto.ts";
import { ALL_PERMISSIONS, SEED_ROLES } from "../../shared/permissions.ts";

export async function seedRoles() {
  for (const r of SEED_ROLES) {
    const system = r.name === "Administrateur";
    const [cur] = await db().select().from(schema.roles).where(eq(schema.roles.name, r.name));
    if (!cur) {
      await db().insert(schema.roles).values({ name: r.name, description: r.description, permissions: r.permissions, requireTotp: r.requireTotp ?? false, system });
    } else if (system) {
      await db().update(schema.roles).set({ permissions: [...ALL_PERMISSIONS], system: true, requireTotp: true }).where(eq(schema.roles.id, cur.id));
    }
  }
}

/** One-time: roles created before the pricing module existed (Répartiteur) get pricing.view. */
async function grantPricingView() {
  const [flag] = await db().select().from(schema.settings).where(eq(schema.settings.key, "seeded_pricing_view"));
  if (flag) return;
  const [r] = await db().select().from(schema.roles).where(eq(schema.roles.name, "Répartiteur"));
  if (r && !r.permissions.includes("pricing.view")) {
    await db().update(schema.roles).set({ permissions: [...r.permissions, "pricing.view"] }).where(eq(schema.roles.id, r.id));
  }
  await db().insert(schema.settings).values({ key: "seeded_pricing_view", value: "1" }).onConflictDoNothing();
}

/** One-time: the default roles that already exist get fleet_map.view (the Carte page). The Administrateur role has everything already. */
async function grantFleetMapView() {
  const [flag] = await db().select().from(schema.settings).where(eq(schema.settings.key, "seeded_fleet_map_view"));
  if (flag) return;
  for (const name of ["Répartiteur", "Mécanicien", "Lecture seule"]) {
    const [r] = await db().select().from(schema.roles).where(eq(schema.roles.name, name));
    if (r && !r.permissions.includes("fleet_map.view")) await db().update(schema.roles).set({ permissions: [...r.permissions, "fleet_map.view"] }).where(eq(schema.roles.id, r.id));
  }
  await db().insert(schema.settings).values({ key: "seeded_fleet_map_view", value: "1" }).onConflictDoNothing();
}

export async function seedSettings() {
  const defaults: Record<string, string> = {
    turnaround_hours: "24",
    price_weekly_min: "700", price_extra_day: "100", price_month: "1700", price_extra_month: "1500", price_cleaning: "60",
    price_insurance_pct: "16", price_deposit_pct: "25", balance_hours_before_start: "48",
    taxes_enabled: "true", tax_tps_pct: "5", tax_tvq_pct: "9.975",
    notify_new_rental_emails: "",
    calendar_invite_email: "", // .ics fallback off until configured
    ...COMPANY_DEFAULTS,
    booking_request_emails: "info@arctic-cargo.com", public_show_prices: "true", public_show_few_left: "false", booking_hold_hours: "24", public_max_window_days: "120",
  };
  for (const [key, value] of Object.entries(defaults)) await db().insert(schema.settings).values({ key, value }).onConflictDoNothing();
}

export async function seedAdmin() {
  const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.users);
  if (n > 0) return;
  const { email, name, password } = config.admin;
  if (!email || !password) {
    console.warn("[seed] ADMIN_EMAIL / ADMIN_PASSWORD absents : aucun administrateur créé.");
    return;
  }
  const [role] = await db().select().from(schema.roles).where(eq(schema.roles.name, "Administrateur"));
  await db().insert(schema.users).values({
    email: email.toLowerCase(), name, roleId: role.id, passwordHash: await hashPassword(password), mustChangePassword: false,
  });
  console.log(`[seed] Administrateur créé : ${email.toLowerCase()}`);
}

/** A few models, trailers and customers for development (SEED_DEMO=true). Idempotent. */
export async function seedDemo() {
  const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.trailers);
  if (n > 0) return;
  const models = await db().insert(schema.trailerModels).values([
    { name: "Frigorifique 53 pi", description: "Remorque réfrigérée standard", lengthFt: 53, widthFt: 8.5, tempMinC: -25, tempMaxC: 25 },
    { name: "Frigorifique 48 pi", description: "Remorque réfrigérée compacte", lengthFt: 48, widthFt: 8.5, tempMinC: -25, tempMaxC: 25 },
  ]).returning();
  await db().insert(schema.trailers).values([
    { unitNumber: "AC-101", modelId: models[0].id, plate: "ZX1 101", year: 2021, reeferBrand: "Thermo King", reeferEngineHours: 3200, homeLocation: "Montréal" },
    { unitNumber: "AC-102", modelId: models[0].id, plate: "ZX1 102", year: 2022, reeferBrand: "Carrier", reeferEngineHours: 1800, homeLocation: "Montréal" },
    { unitNumber: "AC-201", modelId: models[1].id, plate: "ZX1 201", year: 2019, reeferBrand: "Thermo King", reeferEngineHours: 5400, homeLocation: "Québec" },
  ]);
  await db().insert(schema.customers).values([
    { company: "Aliments Boréal", contactName: "Marie Tremblay", phone: "514-555-0101", email: "marie@boreal.example", address: "100 rue du Port, Montréal" },
    { company: "Poissonnerie du Fjord", contactName: "Luc Gagnon", phone: "418-555-0102", email: "luc@fjord.example", address: "22 chemin des Pêcheurs, Saguenay" },
  ]);
}

export async function runSeed(opts: { demo?: boolean } = {}) {
  await seedRoles();
  await grantPricingView();
  await grantFleetMapView();
  await seedSettings();
  await seedAdmin();
  if (opts.demo ?? process.env.SEED_DEMO === "true") await seedDemo();
}
