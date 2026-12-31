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
npm ci && npm test              # 44 tests d'intégration (+ tests unitaires) sur PostgreSQL embarqué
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
- Cote Kars : médiane et bornes par modèle / origine / année, règle 15 / 5 (au moins
  `QUOTE_MIN_ADS` annonces du modèle, `QUOTE_MIN_QUALIFIED` comparables à ± 2 ans et origine
  explicite ; une origine non précisée n'entre jamais dans la cote), recalculée toutes les 15 min.
  Sans origine, la fiche montre les voitures similaires plutôt qu'une cote.
- Recherche tolérante : fautes de frappe et prix (« 8M », « 8 millions »).
- Essai gratuit 30 j, +15 j par vente déclarée (plafond 45 j) ; stock limité à 2 voitures ensuite.
- Commission `COMMISSION_RATE` de la marge déclarée, présentée avant confirmation.
- Palier : OBSERVER reçoit les demandes ACHAT avec 24 h de délai, ASSOCIATE 6 h, BROKER 1 h,
  PREMIUM immédiatement.
- Hub : le bot promeut les voitures des membres (quota par palier : ASSOCIATE 2, BROKER 5, PREMIUM 10 ;
  rotation équitable, une passe par voiture et par jour), résumé matinal envoyé à `DIGEST_HOUR`.
- « Diffuser » : la plateforme compose un message original (prix et commission facultatifs,
  envoyés dans des options repliées), envoi immédiat (« Pris en charge ») ou programmé ;
  annulation dans les `UNDO_GRACE_MS` par la bannière « Annuler », puis depuis Activité pour
  un envoi programmé. Aucune file d'envoi ni délai n'est montré au membre.

### Couche communautaire (cahier UI/UX)

- **Hub En Direct** : cartes plein écran (`GET /hub/cards?type=VENTE|ACHAT&scope=mine|community`),
  au plus 2 badges (FLASH, OPPORTUNITY, NEW, RECHERCHE), rail d'actions, « déjà vue » par les
  autres comptes (`ad_views`), lead partagé. Les ventes conclues vivent dans `GET /hub/closed`,
  jamais dans le flux ; le « Bilan du soir » (`GET /hub/recap`) n'apparaît qu'une fois par jour.
  Le flux communautaire exige un compte public (`PUT /profile/mode`) : 403 `PERSONAL_ACCOUNT` sinon.
- **Double canal** : commentaire interne (`/ads/:id/comments`, sous la fiche, 30 s entre deux) et
  réponse WhatsApp (`/ads/:id/reply`, file sortante enrichie « — via Kars », protection anti-spam
  3 min `429 COOLDOWN`, `message_replies`), sans redirection vers WhatsApp.
- **Cote & comparables** : `GET /ads/:id/comparables` rend les comparables (même modèle, ± 2 ans,
  même origine explicite) ou, sans origine, les similaires seulement.
- **Signalements** : `POST /ads/:id/reports` avec un motif obligatoire (`WRONG_INFO`,
  `UNAVAILABLE`, `SUSPICIOUS`) ; 3 comptes distincts masquent une annonce, un expéditeur
  signalé sur 2 annonces masquées est bloqué ; `DELETE /reports/:id` annule.
- **Interrupteurs rapides** : `PATCH /ads/:id/price`, `PUT /ads/:id/commission`,
  `POST /ads/:id/unsold` (annulation dans la minute), `PUT /ads/:id/sale-margin` (marge après
  la vente, commission 15 %), `PUT /ads/:id/favorite`.
- **Modèles de message** : `/message-templates` (1 en gratuit, 3–5 selon palier, variable
  `message_templates` de `user_tier_limits`), choisis dans « Diffuser ».
- **Profils** : `GET /profile`, `GET /members/:id` (404 pour un compte personnel), faits seulement
  (ventes déclarées, portée, volume estimé) : jamais de note.
- **Notifications & support** : `GET /notifications`, `POST /notifications/read`,
  `POST /support/alerts` (une demande ouverte par type) ; rappel de fin d'essai à 15 jours
  (`trialReminders`, tâche toutes les 6 h). Délais et compte à rebours retirés de `/tiers` et
  `/subscription`.

Routes `/api/intel/hub/*` : `feed`, `stats`, `night`, `matches`, `promotions`, `settings`,
`market/quotes`, `market/quote`, `cards`, `closed`, `recap`, `broadcast/preview|compose|undo`,
`sales`, `subscription`, `prospects`.

## Application installable (PWA)

- Manifeste `manifest.webmanifest` : `display: standalone`, `start_url: /hub`, rouge de marque
  `#a31f1f` sur blanc, 15 icônes (16 → 512 px, dont 4 `maskable`), raccourcis « Publier » et
  « Notifications ». Toutes les icônes, l'écran de démarrage et les écrans de lancement iOS sont
  des recadrages du logo d'origine (`scripts` du dépôt : `pwa_assets.py`).
- Service worker `sw.js`, écrit au build par `build/pwa.js` : précache de la coquille (page,
  manifeste, icônes, bundles hachés) ; bundles en cache d'abord ; navigation réseau d'abord puis
  page en cache hors ligne ; l'API et le socket ne sont jamais mis en cache ; une nouvelle version
  attend l'accord du membre (« Actualiser »), puis remplace le cache.
- Système visuel (`src/design.css`) : gris charbon par défaut en trois surfaces étagées (`surface-1/2/3`),
  accents ciblés (FLASH ambre, NOUVEAU vert, RECHERCHE violet, OPPORTUNITY bleu), rouge de marque
  `#a31f1f` pour les actions ; le thème rouge et blanc reste une option ( Profil > Réglages ou le
  bouton lune / soleil de la barre du haut). Manrope (SIL OFL) embarquée : Display / Titre serré et
  gras, Corps 400, Légende désaturée, chiffres à chasse fixe sur tous les montants.
  Rayons en jetons (12 / 18 / 26 / 34 / 999 px, coins concentriques, squircle quand le navigateur
  le sait). Sur téléphone : barre du haut compacte (avatar, « Bonjour », pastille de statut,
  actions rondes) et dock flottant en pilule à onglet actif en capsule. Grilles bento (jeton
  `--gap`), tuiles teintées, facepile des comptes publics actifs (`faces` de `/hub/recap`).
- Mobile : zones tactiles de 48 px, `viewport-fit=cover`, champs à 16 px (pas de zoom de mise au
  point), `touch-action: manipulation`, rebond de page désactivé ; transitions de 110–200 ms
  respectant `prefers-reduced-motion`.
- Vérification : `pwa_check.cjs` (manifeste, icônes, worker, précache, hors ligne, mise à jour).

## Sécurité

- Mots de passe hachés (bcrypt), connexion limitée en débit, JWT 7 j (2 h visiteur), CORS par liste,
  en-têtes de sécurité, corps JSON borné à 1 Mo, messages d'erreur génériques.
- Les rooms WebSocket sont dérivées d'un jeton vérifié ; le compte visiteur ne peut pas écrire.
- Limites de débit lecture/écriture par IP (`RATE_LIMIT_PER_MIN`, `MUTATION_LIMIT_PER_MIN`),
  connexion et appairage (`RATE_LIMIT_LOGIN_PER_MIN`, `RATE_LIMIT_LINK_PER_MIN`) ; un compte
  confirmé comme expéditeur douteux est bloqué à l'ingest (`blocked_senders`).
- Les envois WhatsApp passent par `outbound_queue` (espacement 60–105 s entre deux groupes,
  reprise avec backoff, abandon après 5 échecs).

## Tests

`npm test` : tests unitaires (parseur, consommateur de stream avec Redis simulé, chemins de
`require`) et tests d'intégration sur PGlite (PostgreSQL WASM) couvrant migrations, auth,
extraction, isolation, inventaires, place centrale, liaison WhatsApp, file sortante, fil d'activité,
cotes (règle 15 / 5), ventes flash/imminentes, ventes déclarées et leur annulation, latence par
palier, publication composée, promotion, double canal commentaire/réponse, signalements et
expéditeurs bloqués, modèles de message, profils public/personnel et cartes du Hub, interrupteurs
rapides, notifications/support/rappel d'essai, absence de données (`NULL`, jamais « N/A ») et
détection de l'origine.
