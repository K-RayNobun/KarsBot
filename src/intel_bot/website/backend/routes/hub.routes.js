/**
 * Routes of the "hub" strategy: live activity, market quotes, listing types,
 * freemium and sales, composed publishing, then the community layer of the
 * UI/UX brief (swipe cards, comparables, comments / replies, reports,
 * templates, profiles, notifications, support, undo).
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const hub = require('../controllers/hub.controller');
const community = require('../controllers/community.controller');
const trust = require('../../../services/trust');

const router = express.Router();
// Mutations (settings, listing types, publishing, replies, reports): per IP and minute.
const write = rateLimit({ windowMs: 60 * 1000, max: parseInt(process.env.MUTATION_LIMIT_PER_MIN || '60', 10), standardHeaders: 'draft-7', legacyHeaders: false });

// Live hub
router.get('/hub/feed', hub.getHubFeed);
router.get('/hub/stats', hub.getHubStats);
router.get('/hub/night', hub.getHubNight);
router.get('/hub/matches', hub.getHubMatches);
router.get('/hub/promotions', hub.getHubPromotions);
router.get('/hub/settings', hub.getHubSettings);
router.put('/hub/settings', write, hub.putHubSettings);

// The swipe feed of the Hub, the closed deals and the evening recap
router.get('/hub/cards', community.getCards);
router.get('/hub/closed', community.getClosedDeals);
router.get('/hub/recap', community.getRecap);
router.get('/prospects', community.listProspects);

// Market quotes ("cote Kars", 15 / 5 rule)
router.get('/market/quotes', hub.listQuotes);
router.get('/market/quote', hub.getQuote);
router.post('/market/quotes/run', write, hub.runQuotes);
router.get('/ads/:id/comparables', community.getComparables);

// Freemium, sales
router.get('/subscription', hub.getSubscription);
router.get('/sales', hub.listSales);

// The double channel: internal comments, WhatsApp answers
router.get('/ads/:id/comments', community.listComments);
router.post('/ads/:id/comments', write, community.createComment);
router.delete('/comments/:id', write, community.deleteComment);
router.post('/ads/:id/reply', write, community.replyToAd);
router.put('/ads/:id/favorite', write, community.setFavorite);

// Quick switches on my own fiches, undo of a declared sale
router.patch('/ads/:id/price', write, community.updatePrice);
router.put('/ads/:id/commission', write, community.setCommission);
router.post('/ads/:id/unsold', write, community.unsold);
router.put('/ads/:id/sale-margin', write, community.setSaleMargin);

// Reports (one mandatory reason) and their undo
router.post('/ads/:id/reports', write, (req, res) => reportRoute(req, res));
router.delete('/reports/:id', write, async (req, res) => {
    const { status, body } = await trust.cancelReport(parseInt(req.params.id, 10), req.user.userId);
    res.status(status || 200).json(body);
});

async function reportRoute(req, res) {
    const car = await community.readableCar(req, req.params.id);
    if (!car) return res.status(404).json({ error: 'Annonce introuvable' });
    const { status, body } = await trust.reportListing({ userId: req.user.userId, car, reason: String(req.body?.reason || '') });
    res.status(status).json(body);
}

// Message templates (wording of my diffusions)
router.get('/message-templates', community.listTemplates);
router.post('/message-templates', write, community.createTemplate);
router.put('/message-templates/:id', write, community.updateTemplate);
router.delete('/message-templates/:id', write, community.deleteTemplate);

// Profiles: mine, a public one, what I share
router.get('/profile', community.getMyProfile);
router.get('/members/:id', community.getMemberProfile);
router.put('/profile/mode', write, community.setProfileMode);

// Notifications and support
router.get('/notifications', community.listNotifications);
router.post('/support/alerts', write, community.createSupportAlert);

// Publishing from a saved fiche
router.get('/my/cars', hub.listMyCars);
router.get('/broadcast/preview', hub.getBroadcastPreview);
router.post('/broadcast/compose', write, hub.broadcastComposed);
router.post('/broadcast/undo', write, community.undoBroadcast);
router.get('/outbound', hub.listOutbound);
router.delete('/outbound/:id', write, hub.cancelOutbound);

// Listing types (owner only)
router.post('/ads/:id/flash', write, hub.setFlash);
router.delete('/ads/:id/flash', write, hub.clearFlash);
router.post('/ads/:id/urgent', write, hub.setUrgent);
router.delete('/ads/:id/urgent', write, hub.clearUrgent);

module.exports = router;
