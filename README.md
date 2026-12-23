# health-mcp

Serveur [MCP](https://modelcontextprotocol.io) distant qui donne à Claude accès à
mes données de santé : montre Garmin, balance Withings, passages en salle et
séances de musculation de mon app [Muscu](https://github.com/itzsparta/muscu).
Il tourne sur Cloudflare Workers et s'utilise depuis l'app mobile Claude.

Le serveur ne renvoie pas des données brutes à interpréter : il calcule lui-même
les moyennes de référence, les tendances et les signaux d'alerte. Le modèle
reçoit des chiffres déjà calculés, et une donnée absente est affichée `n/d`
plutôt que devinée.

Ce dépôt ne contient ni historique de santé ni identifiants.

## Architecture

```mermaid
flowchart LR
  G[Garmin] --> S[Synchro cron<br/>5 h et 10 h]
  W[Withings] --> S
  B[Passages en salle] --> A[API HTTP]
  M[App Muscu] <--> A
  S --> D[(D1 / SQLite)]
  A <--> D
  D --> T[Outils MCP]
  T <--> C[Claude]
```

| Dossier | Rôle |
|---|---|
| `src/sources/` | Clients Garmin (OAuth 1 signé à la main) et Withings (OAuth 2), analyse des réponses |
| `src/metrics/` | Calculs purs : lissage, tendances, ratio de charge aiguë/chronique, signaux |
| `src/store/` | Accès à la base D1 et synchronisation du carnet de musculation |
| `src/tools/` | Un fichier par famille d'outils MCP |
| `src/routes.ts` | Pages OAuth, API de l'app et du widget, administration |

## Outils exposés

| Outil | Réponse |
|---|---|
| `daily_briefing` | Nuit, veille et dernière pesée comparées aux 28 derniers jours |
| `body_composition` | Poids, masse grasse et musculaire lissés, verdict de recomposition |
| `sleep_recovery` | Sommeil, régularité du coucher, HRV, FC de repos |
| `training_load` | Activités, charge aiguë/chronique, VO2 max |
| `workouts`, `strength_progress` | Séances série par série, progression des charges |
| `gym_visits` | Passages en salle par semaine |
| `health_flags` | Signaux actifs et valeurs qui les déclenchent |
| `get_metric_series` | Séries par jour ou par semaine |
| `get_profile`, `update_profile` | Objectifs et cibles |
| `data_status`, `sync_now` | Fraîcheur des données, synchro à la demande |

Un prompt `weekly_review` enchaîne ces outils pour un bilan hebdomadaire.

## Sécurité

- Connexion de Claude par OAuth, limitée aux redirections vers `claude.ai` et
  `claude.com` (et `localhost` en développement).
- Trois secrets séparés : mot de passe MCP, jeton de l'app, jeton du widget. Ce
  dernier ne lit qu'une seule route.
- Essais de mot de passe limités à 10 par minute et par adresse IP (préfixe /64 en
  IPv6), avec un compteur strict dans un Durable Object.
- Secrets comparés en temps constant, entrées validées avec Zod, taille des
  envois bornée.

## Installer

Prérequis : Node.js, un compte Cloudflare et une application développeur Withings.

```bash
npm ci
npx wrangler d1 create health-mcp
npx wrangler kv namespace create OAUTH_KV
npx wrangler kv namespace create TOKENS
```

Reporter les trois identifiants dans `wrangler.jsonc`, puis :

```bash
npx wrangler d1 migrations apply health-mcp --remote
npx wrangler secret put MCP_PASSWORD   # idem : APP_TOKEN, WIDGET_TOKEN, WITHINGS_CLIENT_ID, WITHINGS_CLIENT_SECRET
npx wrangler deploy
```

- **Withings** : ouvrir `/withings/start` sur le Worker.
- **Garmin** : `pip install -r scripts/requirements.txt`, puis
  `python scripts/garmin_login.py`, et envoyer le fichier obtenu avec
  `npx wrangler kv key put --binding=TOKENS garmin_tokens --path garmin_tokens.json --remote`.
  Le mot de passe Garmin ne quitte pas la machine.
- **Claude** : ajouter `https://<worker>/mcp` comme connecteur personnalisé.

## Tests

```bash
npm test
npm run typecheck
```

159 tests, exécutés dans le moteur de Workers avec une base D1 locale.

## Limites

- L'accès Garmin passe par le protocole non officiel de la bibliothèque `garth` :
  il peut cesser de fonctionner sans préavis.
- Le script qui envoie les passages en salle n'est pas publié ; seule la route
  qui les reçoit l'est.
- Ce n'est pas un dispositif médical.
