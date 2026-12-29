# Kars_Bot — Vue d'ensemble

## Mission
Bot WhatsApp double-fonction : bot vendeur (seller_bot) + bot intel qui surveille des groupes WhatsApp, extrait des annonces de voitures via LLM (Gemini) et les expose via un dashboard web.

## Architecture
- `src/intel_bot/whatsapp_bot/` : client WhatsApp (Baileys), ingestion messages, worker
- `src/intel_bot/services/` : extraction LLM, file de messages, validation, envoi, notifications
- `src/intel_bot/website/backend/` : API Express + contrôleurs
- `src/shared/` : DB, auth Baileys, utils (Gemini, Zhipu, image, calendar)
- `src/seller_bot/` : bot vendeur legacy + worker BullMQ

## Flux intel principal
1. Ingestion WhatsApp → messageQueue
2. Extraction LLM (extractor.js) → JSON d'annonces
3. Persistance DB → API REST → dashboard frontend

## Composants documentés
Voir `documentation/components/`.
