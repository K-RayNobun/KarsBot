const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const pino = require('pino');

const { initDatabase, pool } = require('../../../shared/database/main_db');
const intelRoutes = require('./routes/intel.routes');
const authController = require('./controllers/auth.controller');
const intelController = require('./controllers/intel.controller');

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

const app = express();
const PORT = parseInt(process.env.INTEL_BACKEND_PORT || '3000', 10);
const JWT_SECRET = process.env.JWT_SECRET;
const MEDIA_ROOT = path.join(process.cwd(), 'data', 'media');
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000')
    .split(',').map((s) => s.trim()).filter(Boolean);

// ----------------------------------------------------------------- hardening
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; media-src 'self'");
    next();
});
app.use(cors({
    origin(origin, cb) {
        if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
        cb(new Error('Origin not allowed'));
    },
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
}));
app.use(express.json({ limit: '1mb' }));

const rateLimit = require('express-rate-limit');
// General limit of the API per IP and minute (default 120).
const heavy = rateLimit({ windowMs: 60 * 1000, max: parseInt(process.env.RATE_LIMIT_PER_MIN || '120', 10), standardHeaders: 'draft-7', legacyHeaders: false });

// --------------------------------------------------------------------- auth
function requireAuth(req, res, next) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Authentification requise' });
    try {
        req.user = jwt.verify(token, JWT_SECRET);
    } catch (_) {
        return res.status(401).json({ error: 'Session expirée ou invalide' });
    }
    next();
}

// Demo visitors browse, they do not write (linking a WhatsApp account is
// the one exception: linking creates data for the visitor's own account).
const VISITOR_WRITES = [/^\/whatsapp\/(link|unlink)/];
function visitorGuard(req, res, next) {
    if (!req.user?.visitor) return next();
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (mutating && !VISITOR_WRITES.some((re) => re.test(req.path))) {
        return res.status(403).json({ error: 'Le compte visiteur est en lecture seule. Créez un compte pour publier.' });
    }
    next();
}

// Public routes
app.post('/api/intel/login', rateLimit({ windowMs: 60000, max: parseInt(process.env.RATE_LIMIT_LOGIN_PER_MIN || '20', 10) }), authController.login);
app.post('/api/intel/register', rateLimit({ windowMs: 3600000, max: 10 }), authController.register);
app.post('/api/intel/visitor-login', rateLimit({ windowMs: 60000, max: parseInt(process.env.RATE_LIMIT_LOGIN_PER_MIN || '20', 10) }), authController.visitorLogin);

// Media: served read-only, immutable, with a strict CSP (images only)
const mediaStatic = express.static(MEDIA_ROOT, { fallthrough: false, maxAge: '7d', immutable: true, index: false, dotfiles: 'deny' });
app.use('/api/intel/media', (req, res, next) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; sandbox");
    mediaStatic(req, res, next);
});

app.get('/api/intel/health', async (req, res) => {
    let db = 'down';
    try { await pool.query('SELECT 1'); db = 'up'; } catch (_) {}
    res.status(db === 'up' ? 200 : 503).json({ status: db, timestamp: new Date().toISOString() });
});

// Protected routes
app.use('/api/intel', heavy, requireAuth, visitorGuard, intelRoutes);

// 404 + error handling: no internals leak to the client.
app.use('/api', (req, res) => res.status(404).json({ error: 'Route inconnue' }));
app.use((err, req, res, next) => {
    if (err.message === 'Origin not allowed') return res.status(403).json({ error: 'Origin not allowed' });
    logger.error({ err, path: req.path }, 'request failed');
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Requête trop volumineuse' });
    res.status(500).json({ error: 'Erreur interne du serveur' });
});

async function main() {
    await initDatabase();
    fs.mkdirSync(MEDIA_ROOT, { recursive: true });

    const server = app.listen(PORT, () => {
        logger.info(`🚀 Intel Backend listening on :${PORT}`);
        logger.info(`🔐 CORS origins: ${ALLOWED_ORIGINS.join(', ')}`);
    });
    server.on('error', (err) => {
        logger.error({ err }, '💥 Server Error');
        process.exit(1);
    });

    // Realtime: the room is derived from a VERIFIED token, never from a
    // client-supplied query parameter.
    const io = new Server(server, {
        cors: { origin: ALLOWED_ORIGINS, methods: ['GET', 'POST'], credentials: false },
        pingTimeout: 60000,
        pingInterval: 25000,
    });
    io.use((socket, next) => {
        const token = socket.handshake.auth?.token || socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');
        try {
            socket.user = jwt.verify(token, JWT_SECRET);
            next();
        } catch (_) {
            next(new Error('unauthorized'));
        }
    });
    io.on('connection', (socket) => {
        socket.join(`user_${socket.user.userId}`);
        // Visitors never receive the collective feed: names are for members.
        if (!socket.user.visitor) socket.join('hub');
        socket.on('disconnect', () => {});
    });
    intelController.initRealtime(io);
    // Live hub jobs (quotes, promotion, digest, feed pruning).
    const { startJobs } = require('../../services/jobs');
    startJobs();

    const shutdown = async () => {
        require('../../services/jobs').stopJobs();
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 5000).unref();
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    process.on('unhandledRejection', (reason) => logger.error({ reason: String(reason) }, 'unhandled rejection'));
}

if (require.main === module) {
    main().catch((err) => {
        logger.error({ err }, 'fatal');
        process.exit(1);
    });
}

module.exports = { app };
