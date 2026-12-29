const axios = require('axios');
const { 
    saveRawMessages, 
    saveMediaAsset,
    saveFormulatedMessages,
    getUnprocessedMessages,
    countUnprocessedMessages,
    saveToMediaQueue,
    markMessagesAsProcessed,
    pool
} = require('../../../../shared/database/main_db');
// ...
const { acquireLock, releaseLock } = require('../../../../shared/database/main_db');
const { extractCarData } = require('../../../services/extractor');

exports.ingestMessages = async (req, res) => {
    try {
        const { messages } = req.body;
        if (!messages || !Array.isArray(messages)) {
            return res.status(400).json({ error: 'Missing or invalid messages array' });
        }
        console.log(`[LIFECYCLE] 📥 Step 3b: Backend ingesting ${messages.length} raw messages into DB.`);

        saveRawMessages(messages);
        
        const unprocessedCount = await countUnprocessedMessages();
        console.log(`🟡 [BACKEND INGEST] Total messages non processés en DB: ${unprocessedCount}`);
        
        res.status(201).json({ 
            success: true, 
            ingestedCount: messages.length, 
            totalUnprocessed: unprocessedCount
        });
    } catch (error) {
        console.error('❌ Error ingesting messages:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.registerMedia = async (req, res) => {
    try {
        let { filePath, fileType, sender, groupId, timestamp, failed, whatsapp_msg_id } = req.body;
        
        if (failed) {
            saveToMediaQueue(req.body.msg, fileType);
            return res.json({ success: true, status: 'QUEUED' });
        }

        if (fileType === 'image') {
            const { optimizeImage } = require('../../../../shared/utils/image');
            filePath = await optimizeImage(filePath);
        }

        const mediaId = await saveMediaAsset(filePath, fileType, sender, groupId, timestamp, whatsapp_msg_id);
        res.json({ success: true, mediaId });
    } catch (error) {
        console.error('❌ Error registering media:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.processAIFlow = async (req, res) => {
    const { acquireLock, releaseLock } = require('../../../../shared/database/main_db');
    
    const lockAcquired = await acquireLock('AI_EXTRACTION');
    if (!lockAcquired) {
        console.log("🟣 [AI EXTRACT] Skip: Un process est déjà en cours (Database Lock active).");
        return res.json({ success: true, message: 'Processing already in progress.' });
    }

    try {
        const { limit = 40 } = req.query;
        const unprocessedCount = await countUnprocessedMessages();
        
        console.log(`[LIFECYCLE] 🧠 Step 4: AI Flow starting. Processing queue size: ${unprocessedCount}`);

        if (unprocessedCount < 1) {
            console.log(`🟣 [AI EXTRACT] Annulation: Rien à traiter.`);
            return res.json({ message: 'No unprocessed messages available.' });
        }

        console.log(`🟣 [AI EXTRACT] Fetching des ${limit} plus anciens messages bruts...`);
        
        const rawMessagesToProcess = await getUnprocessedMessages(limit);
        console.log(`🟣 [AI EXTRACT] ${rawMessagesToProcess.length} messages chargés de la DB pour deduplication.`);
        
        const uniqueMessages = [];
        const duplicateMessageIds = [];
        
        const normalizedBatch = rawMessagesToProcess.map(m => ({
            ...m,
            normText: (m.text_content || '').replace(/\s+/g, ' ').trim().toLowerCase()
        }));

        const batchSeen = new Set();
        const batchFiltered = [];
        for (const m of normalizedBatch) {
            if (batchSeen.has(m.normText)) {
                duplicateMessageIds.push(m.id);
            } else {
                batchSeen.add(m.normText);
                batchFiltered.push(m);
            }
        }

        const textsToCheck = batchFiltered.map(m => m.normText);
        const existingTexts = new Set();
        
        if (textsToCheck.length > 0) {
            const placeholders = textsToCheck.map((_, i) => `$${i + 1}`).join(', ');
            const existingRows = await pool.query(`
                SELECT LOWER(TRIM(REPLACE(text_content, '\n', ' '))) as norm 
                FROM raw_messages 
                WHERE processed = TRUE 
                AND LOWER(TRIM(REPLACE(text_content, '\n', ' '))) IN (${placeholders})
            `, textsToCheck);
            existingRows.rows.forEach(row => existingTexts.add(row.norm));
        }

        for (const m of batchFiltered) {
            if (existingTexts.has(m.normText)) {
                duplicateMessageIds.push(m.id);
            } else {
                uniqueMessages.push(m);
            }
        }
        
        if (duplicateMessageIds.length > 0) {
            await markMessagesAsProcessed(duplicateMessageIds);
            console.log(`🟣 [AI EXTRACT] ♻️ Silently dropped ${duplicateMessageIds.length} exact copy-paste duplicates.`);
        }
        
        if (uniqueMessages.length === 0) {
             console.log(`🟣 [AI EXTRACT] 🏁 Tous les messages étaient des duplicatas. Fin du process.`);
             return res.json({ 
                 success: true, 
                 message: 'All messages were duplicates. Handled instantly without calling AI.',
                 droppedDuplicates: duplicateMessageIds.length
             });
        }

        const userId = req.user?.userId || req.body?.userId || 1;

        const formattedMessages = uniqueMessages.map(m => ({
            id: m.id,
            sender: m.sender,
            time: m.time,
            group: m.group_id,
            text: m.text_content,
            media_ids: m.media_ids
        }));
        
        console.log(`[LIFECYCLE] 🚀 Step 5: Sending ${uniqueMessages.length} unique messages to Gemini AI...`);
        const extractedCarsList = await extractCarData(formattedMessages);
        console.log(`[LIFECYCLE] ✨ Step 6: Gemini returned ${extractedCarsList ? extractedCarsList.length : 0} extracted ads.`);

        if (extractedCarsList && extractedCarsList.length > 0) {
            saveFormulatedMessages(extractedCarsList, uniqueMessages, userId);
        } else {
            saveFormulatedMessages([], uniqueMessages, userId);
        }

        res.json({ 
            success: true, 
            deduplicatedCount: duplicateMessageIds.length,
            processedCount: uniqueMessages.length, 
            extractedCount: extractedCarsList ? extractedCarsList.length : 0 
        });
    } catch (error) {
        console.error('❌ Error in AI Flow:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    } finally {
        await releaseLock('AI_EXTRACTION');
    }
};

exports.getAds = async (req, res) => {
    try {
        const { limit = 50, filter } = req.query;
        
        let query = `SELECT * FROM cars`;
        let params = [];

        if (filter === 'direct') {
            query += ` WHERE is_direct = 1`;
        }

        if (filter === 'most_expensive') {
            query += ` ORDER BY price DESC`;
        } else if (filter === 'highest_commission') {
            query += ` ORDER BY commission DESC`;
        } else {
            query += ` ORDER BY created_at DESC`;
        }

        query += ` LIMIT $1`;
        params.push(parseInt(limit));
        
        const result = await pool.query(query, params);
        const rows = result.rows;

        const enrichedRows = await Promise.all(rows.map(async (car) => {
            let mediaUrls = [];
            if (car.media_ids) {
                try {
                    const ids = JSON.parse(car.media_ids);
                    if (ids.length > 0) {
                        const placeholders = ids.map((_, i) => `$${i + 1}`).join(', ');
                        const mediaRows = await pool.query(
                            `SELECT file_path FROM media_assets WHERE id IN (${placeholders})`,
                            ids
                        );
                        const path = require('path');
                        mediaUrls = mediaRows.rows.map(m => `/api/intel/media/${path.basename(m.file_path)}`);
                    }
                } catch (e) {
                    console.error("Error parsing media_ids:", e);
                }
            }
            return { ...car, media_urls: mediaUrls };
        }));

        res.json(enrichedRows);
    } catch (error) {
        console.error('❌ Error retrieving ads:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.getAdById = async (req, res) => {
    try {
        const { id } = req.params;
        
        const result = await pool.query(`
            SELECT C.*, G.subject as group_name 
            FROM cars C 
            LEFT JOIN whatsapp_groups G ON C.group_id = G.id 
            WHERE C.id = $1
        `, [id]);
        const row = result.rows[0];
        
        if (!row) return res.status(404).json({ error: 'Car not found' });
        
        let mediaUrls = [];
        if (row.media_ids) {
            try {
                const ids = JSON.parse(row.media_ids);
                if (ids.length > 0) {
                    const placeholders = ids.map((_, i) => `$${i + 1}`).join(', ');
                    const mediaRows = await pool.query(
                        `SELECT file_path FROM media_assets WHERE id IN (${placeholders})`,
                        ids
                    );
                    const path = require('path');
                    mediaUrls = mediaRows.rows.map(m => `/api/intel/media/${path.basename(m.file_path)}`);
                }
            } catch(e) {}
        }

        let rawMessages = [];
        if (row.raw_message_ids) {
            try {
                const ids = JSON.parse(row.raw_message_ids);
                if (ids.length > 0) {
                    const placeholders = ids.map((_, i) => `$${i + 1}`).join(', ');
                    const msgRows = await pool.query(
                        `SELECT * FROM raw_messages WHERE id IN (${placeholders})`,
                        ids
                    );
                    rawMessages = msgRows.rows;
                }
            } catch(e) {}
        }

        res.json({ ...row, media_urls: mediaUrls, source_messages: rawMessages });
    } catch (error) {
        console.error('❌ Error retrieving single ad:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.createInventory = async (req, res) => {
    const user_id = req.user.userId;
    const { name, description } = req.body;
    if (!name) return res.status(400).json({ error: 'Name is required' });
    
    try {
        const result = await pool.query(
            `INSERT INTO inventories (user_id, name, description) VALUES ($1, $2, $3) RETURNING id`,
            [user_id, name, description]
        );
        res.status(201).json({ success: true, id: result.rows[0].id });
    } catch (error) {
        console.error('❌ Error creating inventory:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.getInventories = async (req, res) => {
    const user_id = req.user.userId;
    try {
        const result = await pool.query(`SELECT * FROM inventories WHERE user_id = $1`, [user_id]);
        res.json(result.rows);
    } catch (error) {
        console.error('❌ Error getting inventories:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.addToInventory = async (req, res) => {
    const { inventory_id, car_id } = req.body;
    const user_id = req.user.userId;

    try {
        const invResult = await pool.query(`SELECT id FROM inventories WHERE id = $1 AND user_id = $2`, [inventory_id, user_id]);
        if (invResult.rows.length === 0) {
            return res.status(403).json({ error: 'Access denied: You do not own this inventory' });
        }

        await pool.query(`INSERT INTO inventory_items (inventory_id, car_id) VALUES ($1, $2)`, [inventory_id, car_id]);
        res.status(201).json({ success: true });
    } catch (error) {
        console.error('❌ Error adding to inventory:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.getInventoryItems = async (req, res) => {
    const { id } = req.params;
    const user_id = req.user.userId;

    try {
        const invResult = await pool.query(`SELECT id FROM inventories WHERE id = $1 AND user_id = $2`, [id, user_id]);
        if (invResult.rows.length === 0) {
            return res.status(403).json({ error: 'Access denied: You do not own this inventory' });
        }

        const result = await pool.query(
            `SELECT C.* FROM cars C JOIN inventory_items II ON C.id = II.car_id WHERE II.inventory_id = $1`,
            [id]
        );
        res.json(result.rows);
    } catch (error) {
        console.error('❌ Error getting inventory items:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.submitFeedback = async (req, res) => {
    const user_id = req.user.userId;
    const { subject, message } = req.body;
    
    try {
        const result = await pool.query(
            `INSERT INTO feedback (user_id, subject, message) VALUES ($1, $2, $3) RETURNING id`,
            [user_id, subject, message]
        );
        res.json({ success: true, id: result.rows[0].id });
    } catch (error) {
        console.error('❌ Error submitting feedback:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.broadcastToGroup = async (req, res) => {
    const { jid, message } = req.body;
    const botUrl = authController.getBotUrl();
    try {
        await axios.post(`${botUrl}/send-message`, { jid, text: message });
        res.json({ success: true });
    } catch (err) {
        res.status(503).json({ error: 'Bot offline' });
    }
};

exports.getAlerts = async (req, res) => {
    const user_id = req.user.userId;
    try {
        const result = await pool.query(
            `SELECT ALERTS.*, CARS.model, CARS.price_text, CARS.city 
             FROM alerts 
             JOIN cars ON alerts.car_id = cars.id 
             WHERE alerts.user_id = $1 
             ORDER BY alerts.created_at DESC`,
            [user_id]
        );
        res.json(result.rows);
    } catch (error) {
        console.error('❌ Error getting alerts:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.createWantedCar = async (req, res) => {
    const user_id = req.user.userId;
    const { model, min_year, max_year, max_price } = req.body;
    if (!model) return res.status(400).json({ error: 'Model is required' });
    
    try {
        const result = await pool.query(
            `INSERT INTO wanted_cars (user_id, model, min_year, max_year, max_price) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [user_id, model, min_year, max_year, max_price]
        );
        res.status(201).json({ success: true, id: result.rows[0].id });
    } catch (error) {
        console.error('❌ Error creating wanted car:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.updateAdStatus = async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;
    const validStatuses = ['NEW', 'INTERESTED', 'CONTACTED', 'IGNORED'];
    
    if (!validStatuses.includes(status)) {
        return res.status(400).json({ error: 'Invalid status' });
    }

    try {
        await pool.query(`UPDATE cars SET lead_status = $1 WHERE id = $2`, [status, id]);
        res.json({ success: true, status });
    } catch (error) {
        console.error('❌ Error updating ad status:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.registerManualAd = async (req, res) => {
    const userId = req.user.userId;
    const { model, year, price, city, fuel, transmission, condition, characteristics, inventoryId } = req.body;

    if (!model) return res.status(400).json({ error: 'Model is required' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        
        const priceNumeric = parseInt(price) || 0;
        const brand = model.split(' ')[0] || 'N/A';
        const priceText = priceNumeric.toLocaleString() + ' FCFA';
        const fullCharacteristics = `Manual Entry | Fuel: ${fuel} | Trans: ${transmission} | ${characteristics}`;

        const result = await client.query(
            `INSERT INTO cars (type, model, year, price, price_text, city, characteristics, condition, user_id, sender_jid)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
            ['VENTE', model, year, priceNumeric, priceText, city, fullCharacteristics, condition, userId, 'MANUAL_ENTRY']
        );
        const newCarId = result.rows[0].id;

        if (inventoryId) {
            await client.query(`INSERT INTO inventory_items (inventory_id, car_id) VALUES ($1, $2)`, [inventoryId, newCarId]);
        }

        await client.query('COMMIT');
        res.status(201).json({ success: true, id: newCarId });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('❌ Error registering manual ad:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    } finally {
        client.release();
    }
};
