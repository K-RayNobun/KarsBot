// src/brain/local_expressions.js

module.exports = [
  {
    "id": "loc_001",
    "expression": "Mon frère",
    "category": "connexion",
    "tone": "familiar",
    "allowed_pipeline_stages": ["qualification", "proposal", "negotiation"],
    "max_emotional_tension": "medium",
    "forbidden_frictions": ["trust"],
    "risk_level": 0.2,
    "notes": "Connexion informelle, homme 25-40"
  },
  {
    "id": "loc_002",
    "expression": "On se voit quand?",
    "category": "projection",
    "tone": "direct",
    "allowed_pipeline_stages": ["proposal", "decision"],
    "max_emotional_tension": "low",
    "forbidden_frictions": ["no_meeting_policy", "price"],
    "risk_level": 0.4,
    "notes": "Call to action, direct"
  },
  {
    "id": "loc_003",
    "expression": "Grand",
    "category": "connexion",
    "tone": "neutral",
    "allowed_pipeline_stages": ["discovery", "qualification", "negotiation", "decision"],
    "max_emotional_tension": "medium",
    "forbidden_frictions": ["high_tension"],
    "risk_level": 0.1,
    "notes": "Respectueux, universel"
  },
  {
    "id": "loc_004",
    "expression": "Je ne discute pas le prix par message",
    "category": "fermeté",
    "tone": "firm",
    "allowed_pipeline_stages": ["qualification", "negotiation"],
    "max_emotional_tension": "high",
    "forbidden_frictions": ["trust", "timing", "product", "none"],
    "risk_level": 0.5,
    "notes": "Micro-obstacle pour préserver investissement progressif"
  },
  {
    "id": "loc_005",
    "expression": "On ne blague pas avec la qualité",
    "category": "fermeté",
    "tone": "neutral",
    "allowed_pipeline_stages": ["proposal", "negotiation"],
    "max_emotional_tension": "high",
    "forbidden_frictions": ["none"],
    "risk_level": 0.3,
    "notes": "Affirmation de valeur"
  },
  {
    "id": "loc_006",
    "expression": "On est ensemble",
    "category": "connexion",
    "tone": "familiar",
    "allowed_pipeline_stages": ["discovery", "qualification", "proposal"],
    "max_emotional_tension": "high",
    "forbidden_frictions": [],
    "risk_level": 0.1,
    "notes": "Solidarité, rassurant"
  },
  {
    "id": "loc_007",
    "expression": "C'est la famille",
    "category": "connexion",
    "tone": "familiar",
    "allowed_pipeline_stages": ["qualification", "proposal"],
    "max_emotional_tension": "medium",
    "forbidden_frictions": ["price"],
    "risk_level": 0.2,
    "notes": "Lien fort, diminue la méfiance"
  }
];
