# Arctic-Cargo

Gestion de flotte de remorques réfrigérées : inventaire, modèles, entretien, calendrier de location, livraisons et récupérations, clients, utilisateurs et rôles, journal d'audit.

Pile : React 19, Vite, Tailwind v4, shadcn/ui, react-router, TanStack Query, i18next (FR par défaut, EN) ; API Hono + PGlite (dev) / PostgreSQL (prod).

## Prérequis

- Node 22

## Développement

```bash
npm install
cp .env.example .env     # le premier administrateur est créé à partir de ce fichier
npm run dev              # API http://127.0.0.1:3001 + Vite http://localhost:5173
```

En dev, la base PGlite est stockée dans `.data/`. Vite proxie `/api` vers l'API.

```bash
npm test                 # tests (vitest)
npm run build            # tsc + vite build
```

## Docker

```bash
cp .env.example .env     # définir APP_SECRET, mots de passe, ADMIN_*
docker compose up -d --build
```

Healthcheck : `GET /api/health`.

## Structure

```
server/            API (Hono), base de données, routes
shared/            permissions partagées API + UI (@shared/permissions)
src/
  App.tsx          routeur : /login public, layout protégé, routes des features
  layouts/         AppLayout (sidebar marine, en-tête, menu utilisateur, FR/EN)
  pages/           login, compte, pages forcées (mot de passe / 2FA), 404
  components/      Can, RequirePermission, PagePlaceholder, ui/ (shadcn)
  features/
    inventory/routes.tsx   tableau de bord, inventaire, modèles, entretien, clients, admin
    calendar/routes.tsx    calendrier, agenda, locations
  lib/             api.ts (client typé), types.ts, auth.tsx, format.ts, errors.ts
  i18n/            index.ts, fr.ts, en.ts
```

## Contrat pour les features

- **Routes** : `src/features/inventory/routes.tsx` et `src/features/calendar/routes.tsx` font chacun un `export default` d'un tableau de `RouteObject` (imports paresseux possibles). `App.tsx` les importe tous les deux et les place dans le layout protégé. Les routes actuelles sont des placeholders (`PagePlaceholder`) à remplacer.
- **Permissions** : `useCan()` retourne `can(module, action)` ; `can.flag("rentals.force_conflict")` (ou `canFlag`) pour les drapeaux. `<Can module="trailers" action="edit">…</Can>` masque son contenu sans permission. `<RequirePermission module="trailers" action="view">` enveloppe un élément de route et affiche « Accès refusé ».
- **API** : `import { api, ApiError, fileUrl } from "@/lib/api"` ; ex. `api.trailers.list(filters)`, `api.rentals.setStatus(id, status, force)`. Types dans `@/lib/types`. Les erreurs sont des `ApiError { status, code, message, body, conflicts }` ; un 401 renvoie à la page de connexion. `errorMessage(e, t)` (`@/lib/errors`) donne un message affichable.
- **Traductions** : les textes du shell sont dans `src/i18n/fr.ts` / `en.ts`. Une feature enregistre les siens avec `addTranslations("fr", "translation", { ma: { cle: "…" } })` (et `"en"`), à l'import du module, puis `t("ma.cle")`.
- **Dates** : `@/lib/format` (`formatDate`, `formatDateTime`, `toLocalInput`, `fromLocalInput`…), locale et fuseau America/Toronto.
- **Thème** : marine `#0D1C2C`, bleu glace `#67B1E2`, bleu pâle `#C0DFF3`, fond `#EEF6FC`, texte `#333333` ; utiliser les variables shadcn (`bg-primary`, `bg-card`, `text-muted-foreground`, `bg-navy`…).
