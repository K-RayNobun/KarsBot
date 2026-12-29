# Composant : commands.js (commandes WhatsApp exécutables)

## Section 1: PRESENTATION
### Point 1: 🎯 Rôle Fonctionnel
Expose des commandes slash (/stock, /check, /alerte, /post, /groupes, /sold, /statut, /details, /demandes, /help) dans WhatsApp qui interrogent/modifient la base de données (PostgreSQL) et déclenchent des broadcasts via BullMQ.

### Point 2: 🛠️ Technologies & Fichiers Clés
- **Technologies & Libs :** Node.js, Baileys, pg (PostgreSQL), BullMQ/Redis, ioredis
- **Fichiers Clés :**
  - `src/intel_bot/whatsapp_bot/commands.js` - handlePrivateCommand
  - `src/shared/database/main_db.js` - pool PostgreSQL
  - `src/intel_bot/services/tierManager.js` - limites par tier

## Section 2: Logique Interne & Flux de Traitement
### Point 1: Explication de la logique
Le message privé WhatsApp est parsé ; si commande slash, on charge la config tier de l'utilisateur, exécute la requête SQL correspondante, répond via sock.sendMessage. Les commandes interactives (/groupes) passent par un état temporaire userStates.

### Étape 1 : Parsing
- **Entrée :** texte brut + senderJid
- **Sortie :** commande + args

### Étape 2 : Exécution SQL
- **Entrée :** commande + phone
- **Sortie :** rows PostgreSQL

### Étape 3 : Réponse
- **Entrée :** données formatées
- **Sortie :** message WhatsApp envoyé

### Point 3: Simulation
Scénario : utilisateur envoie `/stock`.
- À l'entrée : text="/stock", senderJid="237...@s.whatsapp.net"
- Après SQL : rows de cars actifs
- En sortie finale : message "📦 Stock (n/∞): ..."

## Section 3: Étude de Fiabilité
1. **Robustesse :** try/catch par commande, fallback messages d'erreur.
2. **Échecs :** DB inaccessible → log + message générique.
3. **Cas limites :** utilisateur inconnu → "Aucun compte"; limite tier dépassée → refus.
