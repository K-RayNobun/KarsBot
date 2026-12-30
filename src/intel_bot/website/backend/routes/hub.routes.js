/**
 * Routes of the "hub" strategy: live activity, market quotes, listing types,
 * freemium and sales, reputation, composed publishing.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const hub = require('../controllers/hub.controller');

const router = express.Router();
// Mutations of the hub (settings, flash, reviews, publishing): per IP and minute.
const write = rateLimit({ windowMs: 60 * 1000, max: parseInt(process.env.MUTATION_LIMIT_PER_MIN || '60', 10), standardHeaders: 'draft-7', legacyHeaders: false });

// Live hub
router.get('/hub/feed', hub.getHubFeed);
router.get('/hub/stats', hub.getHubStats);
router.get('/hub/night', hub.getHubNight);
router.get('/hub/matches', hub.getHubMatches);
router.get('/hub/promotions', hub.getHubPromotions);
router.get('/hub/settings', hub.getHubSettings);
router.put('/hub/settings', write, hub.putHubSettings);

// Market quotes ("cote Kars")
router.get('/market/quotes', hub.listQuotes);
router.get('/market/quote', hub.getQuote);
router.post('/market/quotes/run', write, hub.runQuotes);

// Freemium, sales, reputation
router.get('/subscription', hub.getSubscription);
router.get('/sales', hub.listSales);
router.get('/members/:id', hub.getMember);
router.post('/platform/posts/:id/reviews', write, hub.createReview);

// Publishing from a saved fiche
router.get('/my/cars', hub.listMyCars);
router.get('/broadcast/preview', hub.getBroadcastPreview);
router.post('/broadcast/compose', write, hub.broadcastComposed);
router.get('/outbound', hub.listOutbound);
router.delete('/outbound/:id', write, hub.cancelOutbound);

// Listing types (owner only)
router.post('/ads/:id/flash', write, hub.setFlash);
router.delete('/ads/:id/flash', write, hub.clearFlash);
router.post('/ads/:id/urgent', write, hub.setUrgent);
router.delete('/ads/:id/urgent', write, hub.clearUrgent);

module.exports = router;
