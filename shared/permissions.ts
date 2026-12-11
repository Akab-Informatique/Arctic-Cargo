// Permission model shared by the API and the UI.
// A permission key is "<module>.<action>" or a flag such as "rentals.force_conflict".

export const MODULES = [
  "dashboard", "trailers", "models", "maintenance", "documents",
  "customers", "rentals", "calendar", "agenda", "users", "settings", "booking_requests", "api", "pricing", "backup", "marketing", "fleet_map",
] as const;
export type PermModule = (typeof MODULES)[number];

export const ACTIONS = ["view", "edit", "delete"] as const;
export type PermAction = (typeof ACTIONS)[number];

export const FLAGS = ["rentals.force_conflict", "audit.view"] as const;
export type PermFlag = (typeof FLAGS)[number];

export type PermissionKey = `${PermModule}.${PermAction}` | PermFlag;

export const ALL_PERMISSIONS: PermissionKey[] = [
  ...MODULES.flatMap((m) => ACTIONS.map((a) => `${m}.${a}` as PermissionKey)),
  ...FLAGS,
];

export function isPermissionKey(k: string): k is PermissionKey {
  return (ALL_PERMISSIONS as string[]).includes(k);
}

export type PermissionOverride = { permission: PermissionKey; effect: "grant" | "deny" };

/** role permissions + per-user overrides (deny wins over the role, grant adds). */
export function effectivePermissions(rolePerms: readonly string[], overrides: readonly PermissionOverride[] = []): PermissionKey[] {
  const set = new Set<string>(rolePerms.filter(isPermissionKey));
  for (const o of overrides) {
    if (o.effect === "grant") set.add(o.permission);
    else set.delete(o.permission);
  }
  return ALL_PERMISSIONS.filter((p) => set.has(p));
}

export function can(perms: readonly string[], module: PermModule, action: PermAction): boolean {
  return perms.includes(`${module}.${action}`);
}

const viewAll = (exclude: PermModule[] = []) =>
  MODULES.filter((m) => !exclude.includes(m)).map((m) => `${m}.view` as PermissionKey);
const edit = (...mods: PermModule[]) => mods.map((m) => `${m}.edit` as PermissionKey);

export const SEED_ROLES: { name: string; description: string; permissions: PermissionKey[]; requireTotp?: boolean }[] = [
  { name: "Administrateur", description: "Acces complet", permissions: [...ALL_PERMISSIONS], requireTotp: true },
  {
    name: "Répartiteur",
    description: "Locations, calendrier, livraisons, clients; inventaire en lecture",
    permissions: [...viewAll(["users", "settings", "api", "backup", "marketing"]), ...edit("rentals", "calendar", "agenda", "customers", "booking_requests")],
  },
  {
    name: "Mécanicien",
    description: "Remorques, entretien, documents; calendrier en lecture",
    permissions: [...viewAll(["users", "settings", "booking_requests", "api", "pricing", "backup", "marketing"]), ...edit("trailers", "maintenance", "documents")],
  },
  { name: "Lecture seule", description: "Consultation sans modification", permissions: viewAll(["users", "settings", "booking_requests", "api", "pricing", "backup", "marketing"]) },
];

export const PASSWORD_MIN_LENGTH = 10;
