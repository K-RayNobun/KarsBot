// src/brain/gemini.js
const axios = require('axios');

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite-preview:generateContent';

async function askAI(context, prompt, isJson = false) {
    try {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) throw new Error("GEMINI_API_KEY manquante");

        const startTime = Date.now();
        const response = await axios.post(
            `${GEMINI_URL}?key=${apiKey}`,
            {
                system_instruction: {
                    parts: [{ text: context }]
                },
                contents: [
                    {
                        role: "user",
                        parts: [{ text: prompt }]
                    }
                ],
                generationConfig: {
                    temperature: isJson ? 0.1 : 0.7,
                    maxOutputTokens: 2048,
                    response_mime_type: isJson ? "application/json" : "text/plain",
                }
            },
            {
                headers: { 'Content-Type': 'application/json' },
                timeout: 120000 // 120 seconds timeout for large batches
            }
        );
        const duration = (Date.now() - startTime) / 1000;
        console.log(`📡 [PERF] Gemini API Response Time: ${duration.toFixed(2)}s`);

        if (response.data && response.data.candidates && response.data.candidates[0].content) {
            return response.data.candidates[0].content.parts[0].text;
        } else {
            throw new Error("Réponse Gemini vide");
        }
    } catch (error) {
        console.error('❌ [GEMINI] Error:', error.response ? JSON.stringify(error.response.data) : error.message);
        return null; // Return null instead of a string to distinguish errors from legitimate "no cars" responses
    }
}

/**
 * On garde la même interface pour les embeddings.
 * Note : Pour la cohérence du RAG, il est CRUCIAL d'utiliser le même modèle d'embedding (local)
 * que celui utilisé pour indexer les techniques dans ChromaDB.
 */
async function getEmbedding(text) {
    try {
        const response = await axios.post(
            'http://localhost:8001/embed',
            { text }
        );
        return response.data.embedding;
    } catch (error) {
        console.error('Erreur Local Embedding Server (localhost:8001):', error.message);
        return Array(384).fill(0); // Fallback zero vector
    }
}

module.exports = { askAI, getEmbedding };
