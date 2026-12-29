const { proto, initAuthCreds, BufferJSON } = require('@whiskeysockets/baileys');
const { pool } = require('../database/main_db');
const Redis = require('ioredis');

const redisHost = process.env.REDIS_HOST || 'localhost';
const redisPort = parseInt(process.env.REDIS_PORT) || 6379;
const redisDbAuth = parseInt(process.env.REDIS_DB_AUTH || '1');
const redis = new Redis({ host: redisHost, port: redisPort, db: redisDbAuth });

const REDIS_PREFIX = 'wa_session:';

async function usePostgresAuthState(userJid = 'default') {
    const readData = async (id) => {
        try {
            const cached = await redis.get(`${REDIS_PREFIX}${userJid}:${id}`);
            if (cached) {
                return JSON.parse(cached, BufferJSON.reviver);
            }
        } catch (e) {
            console.error('⚠️ Redis read error:', e.message);
        }

        try {
            const result = await pool.query('SELECT data FROM authentication WHERE id = $1', [`${userJid}:${id}`]);
            const row = result.rows[0];
            if (row) {
                await redis.set(`${REDIS_PREFIX}${userJid}:${id}`, row.data, 'EX', 7776000).catch(() => {});
                return JSON.parse(row.data, BufferJSON.reviver);
            }
        } catch (e) {
            console.error('⚠️ PostgreSQL read error:', e.message);
        }
        return null;
    };

    const writeData = async (id, data) => {
        const content = JSON.stringify(data, BufferJSON.replacer);
        try {
            await redis.set(`${REDIS_PREFIX}${userJid}:${id}`, content, 'EX', 7776000);
        } catch (e) {
            console.error('⚠️ Redis write error:', e.message);
        }
        try {
            await pool.query(
                `INSERT INTO authentication (id, data) VALUES ($1, $2)
                 ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
                [`${userJid}:${id}`, content]
            );
        } catch (e) {
            console.error('❌ DB Sync failed:', e.message);
        }
    };

    const removeData = async (id) => {
        try {
            await redis.del(`${REDIS_PREFIX}${userJid}:${id}`);
        } catch (e) {
            console.error('⚠️ Redis delete error:', e.message);
        }
        try {
            await pool.query('DELETE FROM authentication WHERE id = $1', [`${userJid}:${id}`]);
        } catch (e) {
            console.error('❌ DB Delete failed:', e.message);
        }
    };

    let creds = await readData('creds');
    if (!creds) {
        creds = initAuthCreds();
        await writeData('creds', creds);
    }

    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    const data = {};
                    await Promise.all(
                        ids.map(async (id) => {
                            let value = await readData(`${type}-${id}`);
                            if (type === 'app-state-sync-key' && value) {
                                value = proto.Message.AppStateSyncKeyData.fromObject(value);
                            }
                            data[id] = value;
                        })
                    );
                    return data;
                },
                set: async (data) => {
                    const tasks = [];
                    for (const category in data) {
                        for (const id in data[category]) {
                            const value = data[category][id];
                            const key = `${category}-${id}`;
                            if (value) {
                                tasks.push(writeData(key, value));
                            } else {
                                tasks.push(removeData(key));
                            }
                        }
                    }
                    await Promise.all(tasks);
                }
            }
        },
        saveCreds: () => writeData('creds', creds),
        clear: async () => {
            const keys = await redis.keys(`${REDIS_PREFIX}${userJid}:*`);
            if (keys.length > 0) await redis.del(keys);
            await pool.query('DELETE FROM authentication WHERE id LIKE $1', [`${userJid}:%`]);
        }
    };
}

module.exports = {
    usePostgresAuthState
};
