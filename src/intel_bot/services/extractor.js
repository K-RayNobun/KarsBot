const { SCHEMA_INSTRUCTION } = require('./prompts');
const { askAI, validateAiJson } = require('../../shared/utils/gemini');
const { parseCarLine } = require('../../shared/database/main_db');

async function extractCarData(messagesChunk) {
    // Input validation: ensure messagesChunk is a non-empty array
    if (!messagesChunk || !Array.isArray(messagesChunk)) {
        console.warn("⚠️ [Extractor] messagesChunk is not a valid array:", messagesChunk);
        return [];
    }
    
    if (messagesChunk.length === 0) {
        console.warn("⚠️ [Extractor] messagesChunk is an empty array.");
        return [];
    }
    
    // Warning if chunk size exceeds reasonable limit
    const MAX_REASONABLE_CHUNK_SIZE = 100;
    if (messagesChunk.length > MAX_REASONABLE_CHUNK_SIZE) {
        console.warn(`⚠️ [Extractor] WARNING: Chunk size ${messagesChunk.length} exceeds reasonable limit of ${MAX_REASONABLE_CHUNK_SIZE}. This may impact performance.`);
    }

    // Format the messages for the AI : [MSG_001] (+2376XX, 14:30) : Texte
    let index = 1;
    const formattedMessages = messagesChunk.map(msg => {
        const msgId = `MSG_${String(index).padStart(3, '0')}`;
        index++;
        return `[${msgId}] (${msg.sender}, ${msg.time}) : ${msg.text}`;
    }).join('\n');

    const prompt = `Voici le lot de messages à analyser:\n\n${formattedMessages}`;

    console.log(`🧠 [IA] Envoi d'un lot de ${messagesChunk.length} messages (≈${formattedMessages.length} chars) pour extraction...`);
    
    // Call the model demanding a JSON output
    const resultText = await askAI(SCHEMA_INSTRUCTION, prompt, true);

    if (!resultText) {
        console.error("⚠️ [IA] L'IA n'a retourné aucune réponse (null).");
        return [];
    }

    try {
        const { cars, meta } = validateAiJson(resultText);
        if (meta.start_time && meta.end_time) {
            console.log(`📊 [Batch Meta] Plage couverte: ${meta.start_time} - ${meta.end_time}`);
        }
        if (Array.isArray(meta.irrelevant_conversations) && meta.irrelevant_conversations.length > 0) {
            console.log(`🧹 [Batch Meta] ${meta.irrelevant_conversations.length} messages ignorés (chitchat).`);
        }
        // Drop here what could never be persisted (malformed lines) so the
        // count logged is the count that reaches the database.
        return cars.filter((line) => parseCarLine(line));
    } catch (e) {
        console.error("❌ Erreur de parsing JSON depuis l'IA :", e.message);
        return [];
    }
}

module.exports = {
    extractCarData,
    validateAiJson
};
