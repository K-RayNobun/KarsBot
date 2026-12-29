const express = require('express');
const router = express.Router();
const intelController = require('../controllers/intel.controller');
const authController = require('../controllers/auth.controller');

// QR Connection Endpoints
router.post('/qr', authController.setQr);
router.get('/qr', authController.getQr);
router.post('/status', authController.setStatus);
router.get('/status', authController.getStatus);
router.post('/register-bot', authController.registerBot);
router.post('/language', authController.updateLanguage);
router.post('/whatsapp/disconnect', authController.disconnectWhatsApp);

// Group Synchronization Endpoints
router.post('/groups', authController.setGroups);
router.get('/groups', authController.getGroups);

// Ingest raw messages
router.post('/messages', intelController.ingestMessages);

// Register media
router.post('/media', intelController.registerMedia);

// Trigger AI Flow
router.post('/process', intelController.processAIFlow);

// Retrieve extracted ads
router.get('/ads/:id', intelController.getAdById);
router.get('/ads', intelController.getAds);
router.post('/ads/manual', intelController.registerManualAd);

// Inventory Management
router.post('/inventories', intelController.createInventory);
router.get('/inventories', intelController.getInventories);
router.post('/inventories/add', intelController.addToInventory);
router.get('/inventories/:id/items', intelController.getInventoryItems);

// Feedback & Customization Requests
router.post('/feedback', intelController.submitFeedback);
router.post('/broadcast', intelController.broadcastToGroup);

// Alerts & Automation
router.get('/alerts', intelController.getAlerts);
router.post('/wanted-cars', intelController.createWantedCar);
router.patch('/ads/:id/status', intelController.updateAdStatus);

module.exports = router;
