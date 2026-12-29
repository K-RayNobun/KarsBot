# Composant : extractor.js

## Section 1: PRESENTATION
### Point 1: 🎯 Rôle Fonctionnel
Extrait des annonces de voitures structurées depuis un lot de messages WhatsApp via LLM (Gemini), en imposant un schéma JSON strict.

### Point 2: 🛠️ Technologies & Fichiers Clés
- **Technologies & Libs :** Node.js, Gemini (askAI), JSON
- **Fichiers Clés :**
  - `src/intel_bot/services/extractor.js` - fonction extractCarData
  - `src/intel_bot/services/prompts.js` - SCHEMA_INSTRUCTION
  - `src/shared/utils/gemini.js` - appel LLM

## Section 2: Logique Interne & Flux de Traitement
### Point 1: Explication de la logique
Valide l'entrée, formate les messages en `[MSG_xxx] (sender, time) : text`, appelle le LLM avec le schéma, nettoie la réponse (fences markdown), parse le JSON, renvoie `extracted_cars`.

### Étape 1 : Validation
- **Entrée :** `messagesChunk` (array)
- **Sortie :** `[]` si invalide/vide, sinon poursuite

### Étape 2 : Formatage
- **Entrée :** array de messages
- **Sortie :** chaîne formatée

### Étape 3 : Appel LLM + parsing
- **Entrée :** prompt + SCHEMA_INSTRUCTION
- **Sortie :** `{extracted_cars, start_time, end_time, irrelevant_conversations}`

### Point 3: Simulation
Scénario : message "Toyota Corolla 2018, 4.5M, tel 690...".
- À l'entrée : `[{sender:"+237...", time:"14:30", text:"Toyota..."}]`
- Après formatage : `[MSG_001] (+237..., 14:30) : Toyota...`
- En sortie finale : `{extracted_cars:[{brand:"Toyota", model:"Corolla", year:2018, price:4500000, phone:"690..."}]}`

## Section 3: Étude de Fiabilité
1. **Robustesse :** validation tableau, nettoyage fences, fallback `[]`.
2. **Échecs :** LLM null → `[]`; JSON invalide → log + `[]`.
3. **Cas limites :** chunk >100 → warning; chitchat filtré par LLM.
