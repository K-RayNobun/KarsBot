// src/brain/gemini.js
const axios = require('axios');

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite-preview';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

async function askAI(context, prompt, isJson = false) {
    try {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) throw new Error("GEMINI_API_KEY manquante");

        const startTime = Date.now();
        // The key travels in a header, never in the URL (URLs end up in logs
        // and proxies).
        const response = await axios.post(
            GEMINI_URL,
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
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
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
 * LLM output validation: the model answers with a JSON object whose
 * `extracted_cars` must be an array of strings. Anything else is a
 * model error and yields no listing rather than garbage rows.
 */
function validateAiJson(text) {
    let clean = String(text || '').trim();
    if (clean.startsWith('```')) clean = clean.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    const data = JSON.parse(clean);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('IA: objet JSON attendu');
    const cars = data.extracted_cars;
    if (cars !== undefined && !Array.isArray(cars)) throw new Error('IA: extracted_cars doit être un tableau');
    return { cars: Array.isArray(cars) ? cars.filter((c) => typeof c === 'string') : [], meta: data };
}

module.exports = { askAI, validateAiJson, GEMINI_MODEL };
