# Kars — vue d'ensemble

## Mission
Plateforme de démarcheurs automobiles : chaque membre relie son WhatsApp (via l'adaptateur Karnas),
consulte dans son espace personnel les offres (`VENTE`) et demandes (`ACHAT`) extraites de ses
groupes, et utilise la Place centrale pour transmettre recherches et promotions.

## Composants
- `src/intel_bot/whatsapp_bot/` : `karnasAdapter.js` (plan de contrôle HTTP de l'adaptateur),
  `karsBridge.js` (processus : stream entrant → base → IA → matching), `outbound.js` (file sortante),
  `statusSync.js` (état des sessions, groupes), `commands.js` (commandes du compte lié).
- `src/intel_bot/services/` : `aiFlow.js` (extraction par lot et par propriétaire), `extractor.js`,
  `prompts.js`, `matching.js` (alertes et propositions de la Place), `tierManager.js`.
- `src/intel_bot/website/backend/` : `server.js` (Express 5, sécurité, WebSocket),
  `routes/intel.routes.js`, `controllers/` (`auth`, `intel`).
- `src/shared/` : `database/main_db.js` (schéma + migrations + requêtes), `redis/streams.js`
  (consommateur de stream), `utils/` (Gemini, images).
- `src/intel_bot/website/frontend/` : application React (Vite).

## Flux principal
1. L'adaptateur Karnas publie chaque message d'une session `kars` dans `wa:kars:inbound`.
2. Le bridge l'écrit dans `raw_messages` (propriétaire = compte lié) puis déclenche l'extraction.
3. L'extraction Gemini produit des lignes `|` ; `cars` est alimenté, les alertes (`wanted_cars`) et
   les recherches actives de la Place reçoivent leurs correspondances.
4. L'API expose `/ads`, `/ads/:id`, `/platform/*`, `/whatsapp/*` ; le WebSocket pousse `NEW_AD`,
   `NEW_ALERT`, `NEW_PROPOSAL`, `NEW_NOTIFICATION`.
