require('dotenv').config();
const express = require('express');
const cors = require('cors');
const intelRoutes = require('./routes/intel.routes');
const { pool } = require('../../../shared/database/main_db');
// ...
const { countUnprocessedMessages } = require('../../../shared/database/main_db');
const { Server } = require('socket.io');

const pino = require('pino');
const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

const app = express();
const PORT = process.env.INTEL_BACKEND_PORT || 3000;
const API_KEY = process.env.INTEL_API_KEY;

const jwt = require('jsonwebtoken');

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use((req, res, next) => {
    logger.info({ method: req.method, url: req.url }, 'Incoming request');
    next();
});

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_kars';

// Auth Middleware (JWT)
const authMiddleware = (req, res, next) => {
    // 1. Allow background bot tasks if they have the master INTEL_API_KEY
    const apiKey = req.headers['x-api-key'];
    if (apiKey && apiKey === process.env.INTEL_API_KEY) {
        return next();
    }

    // 2. Otherwise check for JWT (User Frontend)
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ error: 'Access denied: No token provided' });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        req.user = decoded; // Contains userId
        next();
    } catch (err) {
        res.status(403).json({ error: 'Invalid or expired token' });
    }
};

// Public Routes (No Auth Needed)
const authController = require('./controllers/auth.controller');
const path = require('path');
app.post('/api/intel/login', authController.login);
app.post('/api/intel/register', authController.register);
app.post('/api/intel/visitor-login', authController.visitorLogin);

// Serve Media Assets (Publicly for Ads)
app.use('/api/intel/media', express.static(path.join(process.cwd(), 'data/media')));

// Health check (Public)
app.get('/api/intel/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Protected Routes
app.use('/api/intel', authMiddleware, intelRoutes);


// Keep process alive and handle errors
const server = app.listen(PORT, () => {
    logger.info(`🚀 Intel Backend Server running on http://localhost:${PORT}`);
    logger.info(`🔐 API Security active (JWT & X-API-KEY supported)`);
});

// Initialize WebSockets
const socketService = require('../../../shared/socket/socket_service');
socketService.init(server);

server.on('error', (err) => {
    logger.error({ err }, '💥 Server Error');
    process.exit(1);
});

// --- QUEUE SENTINEL (Catch-up mechanism) ---
const axios = require('axios');

setInterval(async () => {
    try {
        const count = await countUnprocessedMessages();
        if (count > 0) {
            // Self-trigger the process flow using the internal API key
            await axios.post(`http://localhost:${PORT}/api/intel/process?limit=40`, {}, {
                headers: { 'x-api-key': process.env.INTEL_API_KEY }
            });
        }
    } catch (err) {
        // If already locked, the request will return 200 with "Processing already in progress"
        // No need for noisy error logging here
    }
}, 60000); // Check every 60 seconds

// Explicitly keep the event loop busy
setInterval(() => {}, 1000000);
