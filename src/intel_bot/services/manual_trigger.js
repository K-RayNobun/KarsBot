require('dotenv').config();
const { 
    getUnprocessedMessages, 
    saveFormulatedMessages,
} = require('./services/local_db');
const { extractCarData } = require('./services/data_extractor');

async function triggerManualAI() {
    console.log("🚀 Lancement manuel de l'IA sur les messages collectés...");
    
    try {
        const messagesToProcess = await getUnprocessedMessages(200);
        
        if (messagesToProcess.length === 0) {
            console.log("ℹ️ Aucun message à traiter.");
            return;
        }

        console.log(`📊 Traitement de ${messagesToProcess.length} messages...`);
        
        const formattedMessages = messagesToProcess.map(m => ({
            id: m.id,
            sender: m.sender,
            time: m.time,
            group: m.group_id,
            text: m.text_content,
            media_ids: m.media_ids
        }));
        
        const extractedCarsList = await extractCarData(formattedMessages);

        if (extractedCarsList && extractedCarsList.length > 0) {
            saveFormulatedMessages(extractedCarsList, formattedMessages);
            console.log(`✅ Succès ! ${extractedCarsList.length} annonces formulées.`);
        } else {
            console.log("ℹ️ L'IA n'a retourné aucune annonce valide.");
            saveFormulatedMessages([], formattedMessages);
        }
    } catch (e) {
        console.error("❌ Erreur dans le Flow IA manuel :", e);
    }
}

triggerManualAI().then(() => {
    console.log("🏁 Fin du traitement manuel.");
    process.exit(0);
});
