# ZoneStore

Boutique en ligne complète (AirPods, bracelets, montres, accessoires) :
front **React + Vite + Tailwind CSS**, API **Express**, base **SQLite** en local
et **PostgreSQL** en production.

## Fonctionnalités

**Boutique**
- Catalogue avec recherche et filtres par catégorie, fiche produit détaillée, images multiples.
- Panier, codes promo, choix de l'adresse sur une carte (Leaflet + OpenStreetMap).
- Commande avec calcul des prix, des remises et du stock **côté serveur**.
- Reçu imprimable dans le navigateur et reçu PDF généré par l'API.

**Suivi de commande**
- Numéro de commande non devinable (`ORD-` + 10 caractères, 50 bits d'entropie).
- Le suivi public n'expose ni l'email ni le téléphone du client.

**Administration** (`/admin` ou `#/admin`)
- Produits : création, modification, activation, suppression, images compressées avant envoi.
- Commandes : statut, recherche, corbeille avec restauration et purge après 30 jours.
- Codes promo, comptes administrateurs, changement de mot de passe.
- Sauvegarde et restauration complètes en un fichier ZIP.

## Prérequis

- Node.js **22.18** ou plus récent
- npm

## Démarrage rapide

```bash
npm install
npm run dev
```

- Boutique : <http://localhost:5173>
- Administration : <http://localhost:5173/#/admin>
- API : <http://localhost:3001> (`/api/health` doit répondre `{"status":"ok",…}`)

Sans fichier `.env`, l'API crée une base SQLite locale (`server/database.db`),
six produits de démonstration et le code promo `ZONE10`. En développement, un
compte `admin@zonestore.com` est créé avec un **mot de passe aléatoire affiché
dans le terminal** : copiez-le pour vous connecter.

Pour choisir vos identifiants, copiez `.env.example` en `.env` et renseignez
`ADMIN_EMAIL` et `ADMIN_PASSWORD`.

## Scripts

| Commande          | Rôle                                                        |
| ----------------- | ----------------------------------------------------------- |
| `npm run dev`     | API (`:3001`) + Vite (`:5173`) avec rechargement à chaud     |
| `npm run server`  | API seule                                                    |
| `npm run client`  | Front seul (le proxy `/api` pointe vers `:3001`)             |
| `npm run build`   | Build de production dans `dist/`                             |
| `npm start`       | API + fichiers statiques de `dist/` (production)             |
| `npm run typecheck` | Vérification TypeScript (`tsc --noEmit`)                   |
| `npm test`        | Tests de l'API et des utilitaires (`node --test`)            |
| `npm run check`   | Typecheck + tests + build                                    |

## Configuration

Toutes les variables sont décrites dans [`.env.example`](.env.example). Les
principales :

| Variable          | Défaut   | Rôle                                                     |
| ----------------- | -------- | -------------------------------------------------------- |
| `PORT`            | `3001`   | Port de l'API                                            |
| `NODE_ENV`        | —        | `production` active les règles de démarrage de production |
| `ADMIN_EMAIL`     | —        | Email du compte administrateur créé au premier démarrage   |
| `ADMIN_PASSWORD`  | —        | Mot de passe de ce compte (8 caractères minimum)           |
| `ADMIN_SESSION_HOURS` | `12` | Durée de vie d'une session administrateur                  |
| `DATABASE_URL`    | —        | URL PostgreSQL ; vide ⇒ SQLite                            |
| `DATABASE_SSL`    | `true`   | TLS pour PostgreSQL (`false` en local / base interne Render) |
| `SQLITE_PATH`     | `server/database.db` | Fichier SQLite                                 |
| `CORS_ORIGIN`     | —        | Origines supplémentaires autorisées à appeler l'API        |
| `SITE_URL`        | —        | URL publique (liens des reçus PDF dans les notifications)  |
| `TRUST_PROXY_HOPS`| `1`      | Nombre de proxys inverses devant l'application             |
| `RATE_LIMIT_*`    | voir `.env.example` | Limitation de débit par IP                       |
| `RESEND_*`, `SMTP_*`, `KAPSO_*`, `WHATSAPP_*` | — | Notifications email / WhatsApp (facultatif) |

## Base de données

- **SQLite** (par défaut) : fichier local, schéma créé automatiquement.
  Un fichier de sauvegarde de démonstration (`server/data.json`) n'est plus utilisé.
- **PostgreSQL** : définir `DATABASE_URL`. Le schéma est créé au démarrage.

Au premier démarrage, la base est initialisée avec quelques produits et le code
promo `ZONE10` (`-10 %`). Les prix, remises et stocks sont toujours recalculés
par le serveur au moment de la commande, dans une transaction : deux commandes
simultanées ne peuvent pas vendre la même dernière unité.

**Sauvegarde** : dans l'administration, « Exporter » produit un ZIP contenant
`zonestore-backup.json` (produits, commandes, lignes, codes promo — jamais les
comptes administrateurs). « Importer » valide l'intégralité du fichier avant de
remplacer les données ; un fichier invalide est refusé sans rien modifier.

## Sécurité

- Mots de passe administrateurs hachés (`scrypt`), sessions à durée limitée,
  déconnexion des autres sessions après un changement de mot de passe.
- En-têtes `helmet` (CSP), limitation de débit par IP, validation stricte de
  toutes les entrées, réponses d'erreur JSON sans détail interne.
- Le reçu imprimable et les emails échappent les données clients.

> **Important.** Les identifiants `admin@zonestore.com` / `ZoneStore2026!`
> étaient écrits en clair dans le code et restent visibles dans l'historique
> Git. Le serveur refuse désormais ce mot de passe et désactive au démarrage
> tout compte qui l'utilise encore. Définissez `ADMIN_EMAIL` et
> `ADMIN_PASSWORD` avant le premier déploiement, et considérez tout secret
> qui a pu être exposé par le passé comme compromis.

## API

Publiques :

| Méthode | Route                         | Rôle                                  |
| ------- | ----------------------------- | ------------------------------------- |
| `GET`   | `/api/health`                 | État de l'API et de la base           |
| `GET`   | `/api/products`               | Produits actifs                       |
| `POST`  | `/api/promos/validate`        | Vérifie un code promo                 |
| `POST`  | `/api/orders`                 | Crée une commande                     |
| `GET`   | `/api/orders/track/:id`       | Suivi public (sans email ni téléphone) |
| `GET`   | `/api/orders/:id/receipt.pdf` | Reçu PDF                              |
| `POST`  | `/api/auth/login`             | Connexion administrateur              |

Administrateur (en-tête `Authorization: Bearer <token>`) :

| Méthode  | Route                          | Rôle                          |
| -------- | ------------------------------ | ----------------------------- |
| `POST`   | `/api/auth/logout`             | Déconnexion                   |
| `GET`    | `/api/products?all=1`          | Tous les produits             |
| `POST`   | `/api/products`                | Créer un produit              |
| `PUT`    | `/api/products/:id`            | Modifier un produit           |
| `DELETE` | `/api/products/:id`            | Supprimer un produit          |
| `GET`    | `/api/promos`                  | Codes promo                   |
| `POST`   | `/api/promos`                  | Créer un code                 |
| `PATCH`  | `/api/promos/:id`              | Activer / désactiver          |
| `DELETE` | `/api/promos/:id`              | Supprimer un code             |
| `GET`    | `/api/orders?limit=&offset=`   | Commandes (pagination)        |
| `PATCH`  | `/api/orders/:id`              | Changer le statut             |
| `DELETE` | `/api/orders/:id`              | Mettre à la corbeille         |
| `POST`   | `/api/orders/:id/restore`      | Restaurer                     |
| `DELETE` | `/api/orders/:id/permanent`    | Supprimer définitivement      |
| `GET`    | `/api/admins`                  | Comptes administrateurs       |
| `POST`   | `/api/admins`                  | Créer un compte               |
| `DELETE` | `/api/admins/:id`              | Supprimer un compte           |
| `POST`   | `/api/admins/me/password`      | Changer son mot de passe      |
| `GET`    | `/api/backup/export`           | Exporter les données (ZIP)    |
| `POST`   | `/api/backup/import`           | Restaurer les données (ZIP)   |

## Tests

```bash
npm test          # API, limitation de débit, démarrage, utilitaires
npm run check     # typecheck + tests + build
```

Les tests démarrent l'API sur un port libre avec une base SQLite temporaire :
aucune donnée de développement n'est touchée. La CI (GitHub Actions) exécute
`npm run check` à chaque push sur `main` et à chaque pull request.

## Déploiement (Render)

Le fichier [`render.yaml`](render.yaml) décrit le service :

1. Créer le service depuis le blueprint (ou laisser Render le synchroniser).
2. Renseigner `ADMIN_EMAIL`, `ADMIN_PASSWORD` et `SITE_URL`.
3. **Créer une base PostgreSQL** et coller son URL dans `DATABASE_URL`
   (`DATABASE_SSL=false` pour la base interne de Render, `true` pour une base
   externe). Sans PostgreSQL, l'application utilise un fichier SQLite sur un
   disque éphémère : les données sont perdues à chaque redéploiement.
4. Le health check pointe sur `/api/health`.

## Structure du projet

```
server/            API Express
  index.js         démarrage, arrêt propre
  app.js           routes, sécurité, fichiers statiques
  db-adapter.js    accès aux données (SQLite et PostgreSQL)
  db.js            schéma SQLite
  auth.js          hachage, sessions, garde d'authentification
  validation.js    validation des entrées
  receipt.js       reçu PDF
  notifications.js email / WhatsApp
shared/            code et données partagés (site.json, escape-html.js)
src/               front React
  components/      boutique, panier, suivi, administration
  utils/           API, images, reçu imprimable
tests/             tests de l'API (node --test)
```

## Dépannage

- **`npm install` échoue sur `better-sqlite3`** : un binaire précompilé est
  utilisé quand il existe ; sinon Python 3 et un compilateur C++ sont
  nécessaires (`npm rebuild better-sqlite3`).
- **`EADDRINUSE`** : le port 3001 est occupé, changez `PORT`.
- **HTTP 429** : la limitation de débit est atteinte ; les en-têtes
  `RateLimit-*` indiquent quand réessayer.
- **Mot de passe administrateur refusé** : `ZoneStore2026!` est interdit ;
  choisissez-en un autre dans `ADMIN_PASSWORD`.
