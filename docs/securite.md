# Sécurité : liste de contrôle de production

## Variables d'environnement

| Variable | Valeur attendue en production |
|---|---|
| `NODE_ENV` | `production` |
| `APP_URL` | URL publique en **https** (émetteur OAuth, origine CSRF autorisée) |
| `APP_SECRET` | 32 caractères ou plus (`openssl rand -hex 32`) |
| `APP_ENCRYPTION_KEY` | 32 octets en base64 (`openssl rand -base64 32`), chiffre les secrets des intégrations |
| `COOKIE_SECURE` | `true` (défaut en production) |
| `TRUST_PROXY` | `cloudflare` derrière Cloudflare (utilise `CF-Connecting-IP`). Un nombre N prend la Nième entrée de `X-Forwarded-For` en partant de la droite (N = nombre de proxys de confiance). `false` (défaut) : adresse du socket. Ne jamais laisser `false` derrière un proxy : toutes les limites de débit partageraient l'IP du proxy. |
| `PUBLIC_EMBED_ORIGINS` | Origines autorisées à intégrer `/reserver` en iframe, séparées par des espaces. Défaut : `https://arctic-cargo.com https://www.arctic-cargo.com` |

Réglages (page Paramètres) : `public_max_window_days` (défaut 120) est le délai maximal avant la date de début pour qu'une demande publique retienne une remorque. Au-delà, la demande devient une demande de rappel.

Le port de l'application est publié sur `0.0.0.0` par défaut (`APP_BIND`). Avec un proxy sur le même hôte, mettre `APP_BIND=127.0.0.1`. Avec un proxy distant (cas d'arctic.akab.ca : openresty sur une autre machine), le port 3000 doit être filtré pour n'accepter que l'IP du proxy (voir « Durcissement du serveur »). Docker contourne `ufw` : les règles vont dans la chaîne `DOCKER-USER`.

## Cloudflare Turnstile (CAPTCHA)

1. Cloudflare > Turnstile > Add widget, domaine de production, mode Managed.
2. Dans le portail : Intégrations > Cloudflare Turnstile : clé du site, clé secrète, activer, tester.
3. Sans clés (ou désactivé), la vérification est ignorée (le développement fonctionne sans clés). En production un avertissement est journalisé au démarrage.

Le jeton est exigé sur le premier devis (un cookie signé de 15 minutes évite de redemander à chaque recalcul), sur l'envoi de la demande de réservation et sur l'envoi du devis par courriel.

## Configuration Cloudflare

- DNS avec proxy activé (nuage orange) **ou** tunnel `cloudflared` vers `http://127.0.0.1:3000`.
- SSL/TLS : mode **Full (strict)** (certificat d'origine valide) ; avec un tunnel, le chiffrement est géré par le tunnel.
- Sécurité : activer Bot Fight Mode et un jeu de règles WAF géré.
- Règle de limitation de débit (Rate limiting rule) sur `/api/public` : par exemple 60 requêtes par minute et par IP, action Block ou Managed Challenge.
- `TRUST_PROXY=cloudflare`. Bloquer l'accès direct à l'origine (pare-feu, ou tunnel seulement) pour que `CF-Connecting-IP` ne puisse pas être forgé.

## Protections intégrées

- Cartes (zones de tarification et carte de la flotte) : Leaflet + OpenStreetMap, sans clé. La CSP n'autorise que les tuiles dans `img-src` (`https://tile.openstreetmap.org` et `https://*.tile.openstreetmap.org`) ; `connect-src` et `script-src` ne bougent pas. Le géocodage Nominatim se fait côté serveur (aucune requête du navigateur vers Nominatim).
- En-têtes : CSP stricte, HSTS (production), `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options: DENY` partout sauf `/reserver`, `/book` et les pages de résultat de paiement, qui utilisent `frame-ancestors` selon `PUBLIC_EMBED_ORIGINS`.
- CSRF : les requêtes `POST/PUT/PATCH/DELETE` sur `/api/*` doivent être same-origin (`Sec-Fetch-Site` ou `Origin`), sauf le webhook Stripe et les requêtes avec clé API (Bearer). Les corps JSON exigent `Content-Type: application/json`.
- Retenues : au plus 2 retenues ouvertes par courriel et par téléphone, au plus 50 % des remorques actives d'un modèle, fenêtre maximale configurable. Quand une limite est atteinte, le visiteur reçoit une demande de rappel (jamais « indisponible »).
- Courriels publics : 3 par jour par destinataire et 200 par jour au total (journal `email_log`). Au-delà, le client n'est pas écrit, le personnel est toujours notifié.
- OAuth/MCP : 200 clients enregistrés au plus (les clients sans jeton depuis 30 jours sont purgés), paramètre `resource` validé, hôte de redirection affiché sur la page de consentement.
- 2FA obligatoire pour le rôle Administrateur (inscription forcée à la prochaine connexion). Le code TOTP est limité à 5 essais par session et 10 par utilisateur / 15 min.
- Signature électronique : jeton de 256 bits (seul son hash est stocké), code à 6 chiffres limité à 5 essais, usage unique, PDF signé avec empreinte SHA-256 vérifiée à chaque téléchargement, et trigger SQL (migration 0020) qui interdit de modifier un contrat signé ou le journal d'événements. Une location avec un contrat signé ne peut pas être supprimée.
- Test `tests/authCoverage.test.ts` : toute nouvelle route `/api` sans garde d'authentification fait échouer la suite.
- En production, sans fournisseur de courriel, le corps des courriels (codes, liens) n'est plus écrit dans les journaux.

## Intégrer la réservation dans WordPress

1. Ajouter `https://arctic-cargo.com` (et `www`) à `PUBLIC_EMBED_ORIGINS` si le site WordPress est sur un autre domaine, puis redémarrer.
2. Dans la page WordPress, bloc « HTML personnalisé » :

```html
<iframe src="https://app.arctic-cargo.com/reserver?embed=1"
        title="Réserver une remorque réfrigérée"
        style="width:100%;min-height:900px;border:0"
        loading="lazy"
        allow="payment"></iframe>
```

Version anglaise : `/book?embed=1`. Remplacer `app.arctic-cargo.com` par l'URL du portail (`APP_URL`). Toute autre origine est refusée par `frame-ancestors`.

## Durcissement du serveur (VPS Docker)

Constats (audit du 2026-12) : `ufw` inactif, port 3000 joignable depuis Internet (contourne le proxy et TLS), SSH par mot de passe activé, pas de fail2ban, `TRUST_PROXY` non défini. Le proxy (openresty, DNS `arctic.akab.ca`) est sur une autre machine : `TRUST_PROXY=1` (si le proxy ajoute `X-Forwarded-For`), **jamais** `cloudflare` tant que le proxy n'est pas Cloudflare.

```bash
# 1. Filtrer le port 3000 (chaîne DOCKER-USER, évaluée avant les règles Docker) : seul le proxy passe
PROXY_IP=70.28.89.250
sudo iptables -I DOCKER-USER -p tcp -m conntrack --ctorigdstport 3000 --ctdir ORIGINAL ! -s $PROXY_IP -j DROP
sudo apt-get install -y iptables-persistent && sudo netfilter-persistent save

# 2. ufw pour le reste (SSH d'abord pour ne pas se verrouiller)
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow 22/tcp && sudo ufw enable

# 3. SSH par clé seulement
echo -e "PasswordAuthentication no
PermitRootLogin no" | sudo tee /etc/ssh/sshd_config.d/00-hardening.conf
sudo sshd -t && sudo systemctl reload ssh

# 4. fail2ban
sudo apt-get install -y fail2ban && sudo systemctl enable --now fail2ban
```

Ensuite, dans `.env` : `TRUST_PROXY=1`, puis `docker compose up -d`.
