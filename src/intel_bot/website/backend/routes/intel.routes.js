const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const intelController = require('../controllers/intel.controller');
const authController = require('../controllers/auth.controller');
const { getTierLimits, TIERS: TIER_NAMES, publicTierConfig } = require('../../../services/tierManager');
const hubRoutes = require('./hub.routes');

const heavy = rateLimit({ windowMs: 60 * 1000, max: parseInt(process.env.RATE_LIMIT_PER_MIN || '120', 10), standardHeaders: 'draft-7', legacyHeaders: false });

// Account
router.get('/me', authController.me);
router.patch('/me', authController.updateMe);
router.get('/me/stats', intelController.getMeStats);
router.get('/tiers', async (_req, res) => {
    const out = {};
    // The exact delays are internal (brief §9.3): the outside never sees them.
    for (const tier of TIER_NAMES) out[tier] = publicTierConfig(await getTierLimits(tier));
    res.json(out);
});

// WhatsApp link (through the Karnas adapter)
router.post('/whatsapp/link', rateLimit({ windowMs: 60 * 1000, max: parseInt(process.env.RATE_LIMIT_LINK_PER_MIN || '5', 10), standardHeaders: 'draft-7', legacyHeaders: false }), authController.linkWhatsApp);
router.post('/whatsapp/link/qr', rateLimit({ windowMs: 60 * 1000, max: parseInt(process.env.RATE_LIMIT_LINK_PER_MIN || '5', 10), standardHeaders: 'draft-7', legacyHeaders: false }), authController.linkWhatsAppQr);
router.get('/whatsapp/status', authController.whatsappStatus);
router.post('/whatsapp/unlink', authController.unlinkWhatsApp);
router.get('/whatsapp/groups', authController.getGroups);
router.put('/whatsapp/groups', authController.selectGroups);
router.get('/status', intelController.getStatus);

// Listings (own data, or the shared pool for visitors)
router.get('/ads', intelController.getAds);
router.get('/ads/facets', intelController.getAdFacets);
router.get('/ads/export', intelController.exportAds);
router.get('/ads/:id', intelController.getAdById);
router.post('/ads/manual', intelController.registerManualAd);
router.patch('/ads/:id/status', intelController.updateAdStatus);
router.post('/ads/:id/sold', require('../controllers/hub.controller').markSold);

// Inventories
router.post('/inventories', intelController.createInventory);
router.get('/inventories', intelController.getInventories);
router.delete('/inventories/:id', intelController.deleteInventory);
router.post('/inventories/add', intelController.addToInventory);
router.get('/inventories/:id/items', intelController.getInventoryItems);
router.delete('/inventories/:id/items', intelController.removeFromInventory);

// Alerts & notifications
router.get('/alerts', intelController.getAlerts);
router.post('/notifications/read', intelController.markNotificationsRead);
router.get('/notifications/unread-count', intelController.getUnreadCount);
router.post('/wanted-cars', intelController.createWantedCar);
router.delete('/wanted-cars/:id', intelController.deleteWantedCar);

// Central platform
router.post('/platform/posts', intelController.createPlatformPost);
router.get('/platform/feed', intelController.getPlatformFeed);
router.get('/platform/mine', intelController.getMyPlatformPosts);
router.get('/platform/posts/:id', intelController.getPlatformPost);
router.get('/platform/posts/:id/proposals', intelController.getPlatformProposals);
router.post('/platform/posts/:id/close', intelController.closePlatformPost);
router.post('/platform/posts/:id/interest', intelController.createPlatformInterest);
router.post('/platform/posts/:id/interests/:interestId/accept', intelController.acceptInterest);

// Messaging & feedback
router.post('/broadcast', intelController.broadcastToGroup);
router.post('/feedback', intelController.submitFeedback);

router.use('/', hubRoutes);

module.exports = router;
