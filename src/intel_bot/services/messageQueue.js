const { pool } = require('../../shared/database/main_db');

class MessageQueue {
    constructor() {
        this.queueTable = 'message_queue';
        this.init();
    }

    async init() {
        const createTableQuery = `
            CREATE TABLE IF NOT EXISTS ${this.queueTable} (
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
        `;
        
        try {
            await pool.query(createTableQuery);
            console.log('✅ [MessageQueue] Table initialized successfully.');
        } catch (err) {
            console.error('❌ [MessageQueue] Critical error during initialization:', err);
        }
    }

    async enqueue(message) {
        const { id, jid, content, mediaPath, mediaType } = message;
        
        try {
            const result = await pool.query(
                `INSERT INTO ${this.queueTable} (message_id, jid, content, media_path, media_type, status)
                 VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
                [id, jid, content, mediaPath, mediaType, 'pending']
            );
            console.log(`✅ [MessageQueue] Message ${id} enqueued successfully.`);
            return result.rows[0].id;
        } catch (err) {
            console.error(`❌ [MessageQueue] Failed to enqueue message ${id}:`, err.message);
            throw err;
        }
    }

    async getPendingMessage(limit = 1) {
        try {
            const result = await pool.query(`
                SELECT * FROM ${this.queueTable}
                WHERE status = 'pending'
                ORDER BY created_at ASC
                LIMIT $1
            `, [limit]);
            return result.rows[0];
        } catch (err) {
            console.error('❌ [MessageQueue] Failed to get pending message:', err.message);
            throw err;
        }
    }

    async updateMessageStatus(messageId, status, errorMessage = null, attempts = null) {
        try {
            await pool.query(`
                UPDATE ${this.queueTable}
                SET status = $1, error_message = $2, attempts = $3, updated_at = CURRENT_TIMESTAMP
                WHERE message_id = $4
            `, [status, errorMessage, attempts || 0, messageId]);
            console.log(`✅ [MessageQueue] Message ${messageId} status updated to ${status}.`);
        } catch (err) {
            console.error(`❌ [MessageQueue] Failed to update message ${messageId}:`, err.message);
            throw err;
        }
    }

    async getQueueDepth() {
        try {
            const result = await pool.query(
                `SELECT COUNT(*) as count FROM ${this.queueTable} WHERE status = 'pending'`
            );
            return result.rows[0].count;
        } catch (err) {
            console.error('❌ [MessageQueue] Failed to get queue depth:', err.message);
            throw err;
        }
    }

    async cleanupOldMessages(days = 7) {
        try {
            const result = await pool.query(`
                DELETE FROM ${this.queueTable}
                WHERE status = 'success' AND updated_at < NOW() - INTERVAL '${days} days'
            `);
            console.log(`✅ [MessageQueue] Cleaned up ${result.rowCount} old messages.`);
            return result.rowCount;
        } catch (err) {
            console.error('❌ [MessageQueue] Failed to cleanup old messages:', err.message);
            throw err;
        }
    }
}

module.exports = new MessageQueue();
