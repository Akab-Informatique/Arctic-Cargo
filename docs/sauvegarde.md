# Sauvegarde : exporter / importer les données

Page : **Paramètres > Sauvegarde** (`/admin/backup`). Réservée à l'**Administrateur** (module de permission `backup`, accordé automatiquement au rôle Administrateur au démarrage du serveur ; aucun autre rôle ne l'a). Les clés d'API et connexions Claude n'y ont jamais accès.

## Procédure : du local vers la production

1. **Version identique** : les deux instances doivent avoir le même dernier fichier de migration (`drizzle/`). Sinon l'import est refusé (409). Déployez d'abord le même code en production.
2. Sur le **local** : Sauvegarde > « Exporter les données ». Un fichier `arctic-cargo-AAAA-MM-JJ.json` est téléchargé.
3. Sur la **production** : Sauvegarde > « Importer » > choisir le fichier. L'aperçu affiche la date d'export et le nombre de lignes par table.
4. Lire l'avertissement, taper `REMPLACER`, cliquer « Importer et remplacer ».
5. Le résultat indique le nombre de lignes importées et le nom de la copie de sécurité.

## Ce qui est inclus

Modèles de remorque, remorques, clients, locations, périodes (locations, entretien, blocs, retenues), paiements, demandes de réservation, soumissions (et leur compteur de numérotation `quote_number_seq`), versions de tarification, zones, paramètres, cache de géocodage, documents, historique et échéances d'entretien, journal d'audit, journal des courriels, et les **fichiers téléversés** (preuves d'assurance, photos, documents), encodés en base64 dans le JSON.

## Ce qui est exclu (propre à chaque serveur)

Utilisateurs, rôles, permissions par utilisateur, sessions, mots de passe et MFA, intégrations (secrets chiffrés avec la clé du serveur), clés d'API et leur journal, clients/codes/jetons OAuth. La production garde ses propres utilisateurs et intégrations. Toute référence vers un utilisateur (`created_by`, `handled_by`, `recorded_by`, `uploaded_by`...) dont l'utilisateur n'existe pas sur le serveur cible est mise à `null`.

## Sécurité de l'import

- Confirmation obligatoire (`REMPLACER`), format/version/schéma validés avant toute écriture.
- **Copie de sécurité automatique** de l'état actuel du serveur cible, écrite *avant* l'import dans `BACKUP_DIR` (défaut : `<DATA_DIR>/backups`, soit `.data/backups/` en local et `/data/backups/` dans Docker, donc sur le volume persistant). Elle est listée et téléchargeable depuis la page. Pour revenir en arrière : importez-la.
- Suppression et insertion dans **une seule transaction** : en cas d'erreur, tout est annulé (données inchangées).
- Une entrée est ajoutée au journal d'audit (action `import`, entité `backup`, `source: "import"`, nombre de lignes par table).
- Les fichiers téléversés sont restaurés après la réussite de la transaction ; les fichiers déjà présents sur le serveur et absents du fichier d'import ne sont pas supprimés.

## Configuration (variables d'environnement)

| Variable | Défaut | Rôle |
|---|---|---|
| `BACKUP_DIR` | `<DATA_DIR>/backups` | Dossier des copies de sécurité automatiques |
| `BACKUP_MAX_MB` | `100` | Taille maximale du fichier d'import (Mo) |

Si un proxy inverse (nginx...) est devant l'application, relevez aussi sa limite de corps de requête (`client_max_body_size`) au-dessus de `BACKUP_MAX_MB`.

## API

- `GET /api/admin/backup/export` : fichier JSON `{ format: "arctic-cargo-backup", version: 1, schemaVersion, exportedAt, tables, sequences, uploads }`.
- `POST /api/admin/backup/import` : multipart (`file`, `confirm`) ou JSON (`{ confirm, backup }`).
- `GET /api/admin/backup/info` et `GET /api/admin/backup/backups/:nom` : liste et téléchargement des copies automatiques.
