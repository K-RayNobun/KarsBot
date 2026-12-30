# Kars — intelligence véhicules pour démarcheurs

Plateforme centralisée où chaque démarcheur automobile relie son compte WhatsApp, retrouve
organisées et cherchables toutes les offres et demandes qui passent dans ses groupes, et
transmet ses recherches ou ses promotions à la plateforme, qui les met en relation avec les
autres membres.

## Architecture

| Processus | Commande | Rôle |
| --- | --- | --- |
| Adaptateur WhatsApp (Karnas) | `cd ../Karnas/whatsapp_ai_business/src/bailey_whatsapp && npm start` | Detient les connexions Baileys (sessions de type `kars`), publie chaque message reçu dans `wa:kars:inbound`, envoie les messages (`/send-message`), sert les codes d'appairage et QR |
| Bridge Kars | `npm run kars:bridge` | Consomme `wa:kars:inbound` (groupe `kars_group`, XACK, reclaim, DLQ), écrit `raw_messages`, lance l'extraction IA, distribue la file sortante, synchronise l'état des sessions |
| API web | `npm start` (port 3000) | REST `/api/intel`, WebSocket, médias, authentification JWT |
| Interface web | `npm run web:install && npm run web:dev` | React + Vite (port 5173) |

KarsBot n'ouvre aucune socket WhatsApp : la connexion appartient à l'adaptateur Karnas
(`KARNAS_ADAPTER_URL`, secret `KARNAS_ADAPTER_SECRET` = `BAILEYS_COMMAND_SECRET` côté adaptateur).
Le contrat de flux est `WA_KARS_STREAM` (`wa:kars:inbound`), champ unique `payload` en JSON
(voir `karnas/.../src/kars_bridge.js`). Il est distinct de `wa:inbound`, lu par le backend Python
Karnas, qui ne doit jamais répondre aux messages de groupes des démarcheurs.

### Données et isolation

- `raw_messages.source_user_id` : le compte dont le WhatsApp a reçu le message ; `cars.source_user_id`
  en dérive. Un compte ne lit que ses propres données (`/ads`), un visiteur (compte démo, lecture seule)
  ne voit que ce que des membres ont accepté de partager.
- `car_leads` : statut de prospect **par compte** ; `inventories`, `wanted_cars`, `alerts`,
  `notifications`, `user_selected_groups` : portée au compte.
- Place centrale : `platform_posts` (DEMAND | PROMOTION), `platform_matches`, `platform_interests`.
  Poster = consentement explicite (`share_consent`) ; les coordonnées des propositions suivent le palier
  (`user_tier_limits.details_scope`) ou l'appartenance des données.
- Schéma et migrations idempotentes au démarrage (`schema_migrations`), compatibles avec une base existante.

## Démarrage

Prérequis : Node.js ≥ 20, PostgreSQL, Redis (partagés avec l'adaptateur Karnas), `GEMINI_API_KEY`
(extraction), adaptateur Karnas lancé.

```bash
cp .env.example .env            # JWT_SECRET ≥ 32 caractères obligatoire en production
npm ci && npm test              # 36 tests (unitaires + intégration sur PostgreSQL embarqué)
npm start                       # API http://localhost:3000
npm run kars:bridge             # dans un second terminal
npm run web:install && npm run web:dev
```

Flux : inscription (email ou téléphone + mot de passe) → liaison WhatsApp (numéro → code
d'appairage à saisir dans WhatsApp, ou QR) → choix des groupes de publication → espace personnel.

## Commandes WhatsApp du compte lié

Tapez-les dans votre propre discussion (« message à soi-même ») : seul le compte lié peut les exécuter.
`/help`, `/stock`, `/demandes`, `/check [modèle]`, `/alerte [modèle]`, `/alertes`, `/alerte_off [n°]`,
`/recherche [véhicule] | [budget max] | [ville]`, `/promo [texte]`, `/partage on|off`, `/post [texte]`,
`/groupes`, `/sold [ID]`, `/statut`, `/details [ID]`, `/cancel`. Limites par palier dans `user_tier_limits`.

## Le hub — « En direct » et la place de marché

Chaque action datée (annonce repérée, demande, vente déclarée, vente flash, départ imminent,
diffusion, membre rejoint…) alimente un fil public « En direct » (`/hub`), replié au-delà de trois
événements de marché par minute. Un membre peut à tout moment cacher son nom du fil (prénom +
initiale, jamais le numéro). Vue « Mon matin » : ce que la nuit a apporté à ses groupes.

- Types d'annonces : neuf (2 h), vente flash (24–72 h, prix optionnel), départ imminent (date
  limite), sous la cote (− `OPPORTUNITY_PCT` % sur la médiane du modèle/ville), vendu, demande.
- Cote Kars : médiane, borne basse et haute par modèle/année/ville (`QUOTE_MIN_SAMPLE` annonces
  minimum), recalculée toutes les 15 min.
- Recherche tolérante : fautes de frappe et prix (« 8M », « 8 millions »).
- Essai gratuit 30 j, +15 j par vente déclarée (plafond 45 j) ; stock limité à 2 voitures ensuite.
- Commission `COMMISSION_RATE` de la marge déclarée, présentée avant confirmation.
- Palier : OBSERVER reçoit les demandes ACHAT avec 24 h de délai, ASSOCIATE 6 h, BROKER 1 h,
  PREMIUM immédiatement.
- Hub : le bot promeut les voitures des membres (quota par palier : ASSOCIATE 2, BROKER 5, PREMIUM 10 ;
  rotation équitable, une passe par voiture et par jour), résumé matinal envoyé à `DIGEST_HOUR`.
- « Diffuser » : la plateforme compose un message original (prix et commission facultatifs),
  envoi immédiat ou programmé, annulable depuis la file ; puis avis après acceptation.

Routes `/api/intel/hub/*` : `feed`, `stats`, `night`, `matches`, `promotions`, `settings`,
`market/quotes`, `market/quote`, `ads/:id/flash|urgent|sold`, `broadcast/preview|compose`,
`sales`, `subscription`.

## Sécurité

- Mots de passe hachés (bcrypt), connexion limitée en débit, JWT 7 j (2 h visiteur), CORS par liste,
  en-têtes de sécurité, corps JSON borné à 1 Mo, messages d'erreur génériques.
- Les rooms WebSocket sont dérivées d'un jeton vérifié ; le compte visiteur ne peut pas écrire.
- Limites de débit lecture/écriture par IP (`RATE_LIMIT_PER_MIN`, `MUTATION_LIMIT_PER_MIN`).
- Les envois WhatsApp passent par `outbound_queue` (espacement 60–105 s entre deux groupes,
  reprise avec backoff, abandon après 5 échecs).

## Tests

`npm test` : tests unitaires (parseur, consommateur de stream avec Redis simulé, chemins de
`require`) et tests d'intégration sur PGlite (PostgreSQL WASM) couvrant migrations, auth,
extraction, isolation, inventaires, place centrale, liaison WhatsApp, file sortante, fil d'activité,
cotes, ventes flash/imminentes, ventes déclarées, latence par palier, publication composée, promotion.
