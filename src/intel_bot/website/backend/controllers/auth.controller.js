const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { pool } = require('../../../../shared/database/main_db');

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_kars';

let activeQr = null;
let activeGroups = [];
let botConnected = false;
let activeBotUrl = 'http://localhost:3001';

const seedTestAccount = async () => {
    const email = process.env.TEST_USER_EMAIL;
    const password = process.env.TEST_USER_PASSWORD;
    const name = process.env.TEST_USER_NAME;

    if (!email || !password) return;

    const result = await pool.query('SELECT id FROM users WHERE phone_number = $1', [email]);
    const row = result.rows[0];

    if (!row) {
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);
        await pool.query(
            'INSERT INTO users (phone_number, tier, language) VALUES ($1, $2, $3)',
            [email, 'ASSOCIATE', 'fr']
        );
        console.log(`🎁 Test account seeded: ${email}`);
    } else {
        console.log(`🔄 Test account exists: ${email}`);
    }
};
seedTestAccount();

exports.setQr = (req, res) => {
    activeQr = req.body.qr;
    if (activeQr) botConnected = false;
    if (req.body.qr === null) botConnected = true;
    res.json({ success: true });
};

exports.setGroups = async (req, res) => {
    activeGroups = req.body.groups || [];
    
    if (activeGroups.length > 0) {
        for (const g of activeGroups) {
            await pool.query(
                `INSERT INTO whatsapp_groups (id, subject, participants_count, last_updated) 
                 VALUES ($1, $2, $3, CURRENT_TIMESTAMP) 
                 ON CONFLICT (id) DO UPDATE SET subject = $2, participants_count = $3, last_updated = CURRENT_TIMESTAMP`,
                [g.id, g.subject, g.participantsCount || 0]
            );
        }
    }
    
    res.json({ success: true });
};

exports.getGroups = async (req, res) => {
    try {
        const result = await pool.query(`SELECT * FROM whatsapp_groups ORDER BY participants_count DESC`);
        res.json({ groups: result.rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.registerBot = (req, res) => {
    const { url } = req.body;
    if (url) activeBotUrl = url;
    res.json({ success: true });
};

exports.getBotUrl = () => activeBotUrl;

exports.register = async (req, res) => {
    const { phone_number, tier, language } = req.body;
    if (!phone_number) return res.status(400).json({ error: 'Missing fields' });

    try {
        const result = await pool.query(
            `INSERT INTO users (phone_number, tier, language) VALUES ($1, $2, $3) RETURNING id`,
            [phone_number, tier || 'ASSOCIATE', language || 'fr']
        );
        const userId = result.rows[0].id;
        const token = jwt.sign({ userId }, JWT_SECRET, { expiresIn: '7d' });
        res.status(201).json({ success: true, token, user: { id: userId, phone_number, tier, language } });
    } catch (error) {
        res.status(500).json({ error: 'Server error' });
    }
};

exports.login = async (req, res) => {
    const { phone_number, password } = req.body;
    
    if (!phone_number || !password) {
        return res.status(400).json({ error: 'Missing fields' });
    }

    try {
        const result = await pool.query(`SELECT * FROM users WHERE phone_number = $1`, [phone_number]);
        const user = result.rows[0];
        
        if (!user) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '7d' });
        res.json({ 
            success: true, 
            token, 
            user: { id: user.id, phone_number: user.phone_number, tier: user.tier, language: user.language } 
        });
    } catch (bcryptErr) {
        console.error('❌ Auth error:', bcryptErr.message);
        res.status(500).json({ error: 'Server error' });
    }
};

exports.visitorLogin = async (req, res) => {
    const visitorPhone = 'visitor_demo';
    
    try {
        let result = await pool.query('SELECT id FROM users WHERE phone_number = $1', [visitorPhone]);
        let userId = result.rows[0]?.id;

        if (!userId) {
            result = await pool.query(
                `INSERT INTO users (phone_number, tier, language) VALUES ($1, $2, $3) RETURNING id`,
                [visitorPhone, 'OBSERVER', 'fr']
            );
            userId = result.rows[0].id;
        }

        const token = jwt.sign({ userId }, JWT_SECRET, { expiresIn: '2h' });
        res.json({ 
            success: true, 
            token, 
            user: { id: userId, phone_number: visitorPhone, tier: 'OBSERVER', language: 'fr', isVisitor: true } 
        });
    } catch (error) {
        console.error('❌ Visitor login error:', error.message);
        res.status(500).json({ error: 'Failed to create visitor' });
    }
};

exports.updateLanguage = async (req, res) => {
    const { language } = req.body;
    if (!language) return res.status(400).json({ error: 'Language is required' });
    
    try {
        await pool.query(
            `UPDATE users SET language = $1 WHERE id = $2`,
            [language, req.user.userId]
        );
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

let lastBotHeartbeat = null;
let currentBotStatus = 'DISCONNECTED';

exports.setStatus = (req, res) => {
    const { status, lastSeen } = req.body;
    if (status) {
        currentBotStatus = status;
        botConnected = (status === 'CONNECTED');
    }
    if (lastSeen) {
        lastBotHeartbeat = lastSeen;
    }
    res.json({ success: true });
};

const verifyBotHealth = () => {
    if (currentBotStatus === 'CONNECTED' && lastBotHeartbeat) {
        const timeSinceLastHeartbeat = new Date() - new Date(lastBotHeartbeat);
        if (timeSinceLastHeartbeat > 45000) {
            botConnected = false;
            currentBotStatus = 'OFFLINE';
            console.log("⚠️ Bot heartbeat timeout exceeded. Marking as OFFLINE.");
        }
    }
};

exports.getQr = (req, res) => {
    verifyBotHealth();
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.json({ qr: activeQr, connected: botConnected, status: currentBotStatus, lastHeartbeat: lastBotHeartbeat });
};

exports.getStatus = async (req, res) => {
    const { countUnprocessedMessages } = require('../../../../shared/database/main_db');
    const unprocessedCount = await countUnprocessedMessages();
    
    verifyBotHealth();

    res.json({
        isLoggedIn: true,
        hasWhatsApp: botConnected,
        status: currentBotStatus,
        lastHeartbeat: lastBotHeartbeat,
        unprocessedCount: unprocessedCount
    });
};

exports.disconnectWhatsApp = async (req, res) => {
    try {
        console.log(`🔌 Disconnecting WhatsApp for user: ${req.user.userId}`);
        
        await axios.post(`${activeBotUrl}/logout`).catch(e => console.warn("Bot already offline or unreachable"));

        await pool.query('DELETE FROM authentication');
        
        res.json({ success: true, message: 'WhatsApp disconnected successfully' });
    } catch (error) {
        console.error('❌ Error disconnecting WhatsApp:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};
