# Commandes du compte lié

Uniquement depuis la discussion de l'appareil lié avec lui-même (« message à soi-même ») :
un tiers qui écrit `/stock` en privé est traité comme une donnée, jamais comme une commande.

| Commande | Effet |
| --- | --- |
| `/help` | Liste des commandes |
| `/stock` | Vos annonces saisies (`/ads/manual`), limitées par `maxStock` |
| `/demandes` | Recherches d'achat (`ACHAT`) de vos groupes, sur `demandeHistoryDays` |
| `/check [modèle]` | Recherche dans vos offres, quota `maxCheckWeek` |
| `/alerte [modèle]` | Alerte sur un modèle (`maxAlertSlots`) |
| `/alertes`, `/alerte_off [n°]` | Gérer les alertes |
| `/recherche [véhicule] \| [budget] \| [ville]` | Publie une recherche sur la Place |
| `/promo [texte]` | Met un véhicule en avant sur la Place |
| `/partage on\|off` | Consentement à la retransmission |
| `/post [texte]` | Publication espacée dans les groupes sélectionnés (`maxPostDay`) |
| `/groupes` | Choix des groupes de publication (5 max sauf palier dynamique) |
| `/sold [ID]` | Marque vendu un véhicule que vous avez saisi |
| `/statut`, `/details [ID]`, `/cancel` | Divers |
