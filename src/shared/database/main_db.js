require('dotenv').config();

const { Pool } = require('pg');

const DB_HOST = process.env.DB_HOST || 'localhost';
const DB_PORT = process.env.DB_PORT || 5432;
const DB_NAME = process.env.DB_NAME || 'karcenter';
const DB_USER = process.env.DB_USER || 'postgres';
const DB_PASSWORD = process.env.DB_PASSWORD || 'postgres';

const pool = new Pool({
    host: DB_HOST,
    port: DB_PORT,
    database: DB_NAME,
    user: DB_USER,
    password: DB_PASSWORD,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
});

pool.on('connect', () => {
    console.log('✅ [DB] PostgreSQL connected');
});

pool.on('error', (err) => {
    console.error('❌ [DB] PostgreSQL connection error:', err.message);
});

const createTablesSQL = `
    CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        phone_number VARCHAR(20) UNIQUE NOT NULL,
        tier VARCHAR(20) DEFAULT 'ASSOCIATE',
        language VARCHAR(5) DEFAULT 'fr',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_tier_limits (
        id SERIAL PRIMARY KEY,
        tier VARCHAR(20) UNIQUE NOT NULL,
        max_stock INTEGER,
        max_check_week INTEGER,
        max_alert_slots INTEGER,
        alert_delay_minutes INTEGER,
        max_post_day INTEGER,
        groupe_dynamic BOOLEAN DEFAULT FALSE,
        demande_history_days INTEGER,
        details_scope VARCHAR(20) DEFAULT 'own'
    );

    INSERT INTO user_tier_limits (tier, max_stock, max_check_week, max_alert_slots, alert_delay_minutes, max_post_day, groupe_dynamic, demande_history_days, details_scope)
    VALUES
        ('OBSERVER', 0, 3, 1, 180, 0, FALSE, 1, 'none'),
        ('ASSOCIATE', 10, 10, 2, 60, 3, FALSE, 3, 'own'),
        ('SYNDICATE', NULL, 200, 5, 0, NULL, TRUE, 30, 'global')
    ON CONFLICT (tier) DO NOTHING;

    CREATE TABLE IF NOT EXISTS user_usage (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        check_count INTEGER DEFAULT 0,
        check_week_start DATE DEFAULT CURRENT_DATE,
        post_count INTEGER DEFAULT 0,
        post_day DATE DEFAULT CURRENT_DATE,
        UNIQUE(user_id)
    );

    CREATE TABLE IF NOT EXISTS alerts_v2 (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        make TEXT,
        model TEXT,
        is_active BOOLEAN DEFAULT TRUE,
        delay_minutes INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS alert_deliveries (
        id SERIAL PRIMARY KEY,
        alert_id INTEGER NOT NULL REFERENCES alerts_v2(id) ON DELETE CASCADE,
        car_id INTEGER,
        delivered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        car_make TEXT,
        car_model TEXT
    );

    CREATE TABLE IF NOT EXISTS whatsapp_groups (
        id TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        participants_count INTEGER DEFAULT 0,
        last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS cars (
        id SERIAL PRIMARY KEY,
        type VARCHAR(10) NOT NULL,
        model TEXT NOT NULL,
        year VARCHAR(10),
        price INTEGER,
        price_text TEXT NOT NULL,
        city TEXT,
        characteristics TEXT,
        condition TEXT,
        user_id INTEGER,
        sender_jid TEXT,
        lead_status VARCHAR(20) DEFAULT 'NEW',
        is_sold BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_selected_groups (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        group_id TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS raw_messages (
        id SERIAL PRIMARY KEY,
        whatsapp_msg_id TEXT UNIQUE NOT NULL,
        sender TEXT NOT NULL,
        time TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        group_id TEXT,
        text_content TEXT NOT NULL,
        media_ids TEXT,
        text_hash TEXT,
        processed BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS media_assets (
        id SERIAL PRIMARY KEY,
        file_path TEXT NOT NULL,
        file_type TEXT NOT NULL,
        sender TEXT,
        group_id TEXT,
        timestamp INTEGER,
        whatsapp_msg_id TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS inventories (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS inventory_items (
        id SERIAL PRIMARY KEY,
        inventory_id INTEGER NOT NULL,
        car_id INTEGER NOT NULL,
        FOREIGN KEY (inventory_id) REFERENCES inventories(id) ON DELETE CASCADE,
        FOREIGN KEY (car_id) REFERENCES cars(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wanted_cars (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        model TEXT NOT NULL,
        min_year INTEGER,
        max_year INTEGER,
        max_price INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS alerts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        car_id INTEGER NOT NULL,
        alert_type TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (car_id) REFERENCES cars(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS feedback (
        id SERIAL PRIMARY KEY,
        user_id INTEGER,
        subject TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS message_queue (
        id SERIAL PRIMARY KEY,
        message_id TEXT NOT NULL,
        jid TEXT NOT NULL,
        content TEXT NOT NULL,
        media_path TEXT,
        media_type TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        attempts INTEGER DEFAULT 0,
        error_message TEXT
    );

    CREATE TABLE IF NOT EXISTS authentication (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_cars_type ON cars(type);
    CREATE INDEX IF NOT EXISTS idx_cars_is_sold ON cars(is_sold);
    CREATE INDEX IF NOT EXISTS idx_cars_user ON cars(user_id);
    CREATE INDEX IF NOT EXISTS idx_raw_messages_processed ON raw_messages(processed);
    CREATE INDEX IF NOT EXISTS idx_raw_messages_text ON raw_messages(text_content);
    CREATE INDEX IF NOT EXISTS idx_raw_messages_text_hash ON raw_messages(text_hash);
`;

async function initDatabase() {
    try {
        await pool.query(createTablesSQL);
        console.log('✅ [DB] PostgreSQL tables initialized');
        return pool;
    } catch (err) {
        console.error('❌ [DB] Failed to initialize tables:', err.message);
        throw err;
    }
}

initDatabase().catch(err => {
    console.error('❌ [DB] Fatal initialization error:', err);
    process.exit(1);
});

function generateTextHash(text) {
    const crypto = require('crypto');
    return crypto.createHash('sha256').update(text.normalize('NFC').toLowerCase().trim()).digest('hex');
}

async function saveRawMessages(messages) {
    if (!messages || messages.length === 0) return;
    
    const values = messages.map(msg => [
        msg.whatsapp_msg_id,
        msg.sender,
        msg.time,
        msg.timestamp,
        msg.group,
        msg.text,
        JSON.stringify(msg.media_ids || []),
        generateTextHash(msg.text),
        false
    ]);
    
    const placeholders = values.map((_, i) => 
        `($${i * 9 + 1}, $${i * 9 + 2}, $${i * 9 + 3}, $${i * 9 + 4}, $${i * 9 + 5}, $${i * 9 + 6}, $${i * 9 + 7}, $${i * 9 + 8}, $${i * 9 + 9})`
    ).join(', ');
    
    const flatParams = values.flat();
    
    await pool.query(`
        INSERT INTO raw_messages (whatsapp_msg_id, sender, time, timestamp, group_id, text_content, media_ids, text_hash, processed)
        VALUES ${placeholders}
        ON CONFLICT (whatsapp_msg_id) DO NOTHING
    `, flatParams);
}

async function getUnprocessedMessages(limit = 40) {
    const res = await pool.query(
        `SELECT * FROM raw_messages WHERE processed = FALSE ORDER BY timestamp ASC LIMIT $1`,
        [limit]
    );
    return res.rows;
}

async function countUnprocessedMessages() {
    const res = await pool.query(`SELECT COUNT(*) as count FROM raw_messages WHERE processed = FALSE`);
    return parseInt(res.rows[0].count);
}

async function markMessagesAsProcessed(messageIds) {
    if (!Array.isArray(messageIds) || messageIds.length === 0) return;
    
    const placeholders = messageIds.map((_, i) => `$${i + 1}`).join(', ');
    await pool.query(
        `UPDATE raw_messages SET processed = TRUE WHERE id IN (${placeholders})`,
        messageIds
    );
}

async function saveMediaAsset(filePath, fileType, sender, groupId, timestamp, whatsappMsgId) {
    const res = await pool.query(
        `INSERT INTO media_assets (file_path, file_type, sender, group_id, timestamp, whatsapp_msg_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [filePath, fileType, sender, groupId, timestamp, whatsappMsgId]
    );
    return res.rows[0].id;
}

async function saveToMediaQueue(msg, fileType) {
    console.log(`[Media Queue] Queued for retry: ${fileType}`);
}

async function saveFormulatedMessages(extractedCars, rawMessages, userId = 1) {
    if (!extractedCars || extractedCars.length === 0) return;
    
    for (const car of extractedCars) {
        const parts = car.split('|');
        const type = parts[1]?.trim() || 'VENTE';
        const model = parts[2]?.trim() || 'Unknown';
        const phone = parts[3]?.trim() || 'Unknown';
        const year = parts[4]?.trim() || null;
        const priceText = parts[5]?.trim() || 'N/A';
        const city = parts[6]?.trim() || 'N/A';
        const characteristics = parts[7]?.trim() || 'N/A';
        
        const priceMatch = priceText.replace(/\s/g, '').match(/(\d+)/);
        const price = priceMatch ? parseInt(priceMatch[1]) : null;
        
        await pool.query(
            `INSERT INTO cars 
            (type, model, year, price, price_text, city, characteristics, condition, user_id, sender_jid)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [type, model, year, price, priceText, city, characteristics, 'O.C', userId, phone]
        );
    }
}

async function acquireLock(lockName) {
    return true;
}

async function releaseLock(lockName) {}

module.exports = {
    pool,
    saveRawMessages,
    getUnprocessedMessages,
    countUnprocessedMessages,
    markMessagesAsProcessed,
    saveMediaAsset,
    saveToMediaQueue,
    saveFormulatedMessages,
    acquireLock,
    releaseLock,
    generateTextHash
};
