// src/brain/zhipu.js
const axios = require('axios');

const ZHIPU_URL = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';

async function askAI(context, prompt) {
    try {
        const startTime = Date.now();
        const response = await axios.post(
            ZHIPU_URL,
            {
                model: "glm-4.7-flash", // Ou le modèle gratuit que vous avez choisi
                messages: [
                    { role: "system", content: context },
                    { role: "user", content: prompt }
                ],
                temperature: 0.7 // Un peu de créativité pour la négociation
            },
            {
                headers: {
                    'Authorization': `Bearer ${process.env.ZHIPU_API_KEY}`,
                    'Content-Type': 'application/json'
                }
            }
        );
        const duration = (Date.now() - startTime) / 1000;
        console.log(`📡 [PERF] Zhipu API Response Time: ${duration.toFixed(2)}s`);

        return response.data.choices[0].message.content;
    } catch (error) {
        console.error('Erreur Zhipu AI:', error.response ? error.response.data : error.message);
        return "Désolé, j'ai un petit souci de connexion à mon cerveau. Pouvez-vous reformuler ?";
    }
}

async function getEmbedding(text) {
    try {
        const response = await axios.post(
            'http://localhost:8001/embed',
            { text }
        );
        return response.data.embedding;
    } catch (error) {
        console.error('Erreur Local Embedding Server (localhost:8001):', error.message);
        console.warn('⚠️ Assurez-vous que "python3 embedding_server.py" est bien lancé.');
        throw error;
    }
}

module.exports = { askAI, getEmbedding };