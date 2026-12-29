const { askAI } = require('../../shared/utils/gemini');
const { SCHEMA_INSTRUCTION } = require('./prompts');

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
        // Clean the response if it has markdown ticks
        let cleanJson = resultText.trim();
        if (cleanJson.startsWith('```json')) {
            cleanJson = cleanJson.replace(/^```json\n?/, '').replace(/\n?```$/, '');
        } else if (cleanJson.startsWith('```')) {
            cleanJson = cleanJson.replace(/^```\n?/, '').replace(/\n?```$/, '');
        }
        
        const data = JSON.parse(cleanJson);
        
        // Log the new metadata
        if (data.start_time && data.end_time) {
            console.log(`📊 [Batch Meta] Plage couverte: ${data.start_time} - ${data.end_time}`);
        }
        if (data.irrelevant_conversations && data.irrelevant_conversations.length > 0) {
            console.log(`🧹 [Batch Meta] ${data.irrelevant_conversations.length} messages ignorés (chitchat).`);
        }

        // Return the extracted cars array
        if (data.extracted_cars && Array.isArray(data.extracted_cars)) {
            return data.extracted_cars;
        } else {
            console.warn("⚠️ 'extracted_cars' manquant dans l'objet JSON.");
            return [];
        }
    } catch (e) {
        console.error("❌ Erreur de parsing JSON depuis l'IA :", e.message);
        console.log("Texte brut généré:", resultText);
        return [];
    }
}

module.exports = {
    extractCarData
};
