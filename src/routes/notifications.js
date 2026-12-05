'use strict';

// WhatsApp set-up, on the Settings page: the WAHA server, who gets messages, quiet hours and what
// was sent. Admins only, since it holds phone numbers and the WAHA API key. Which messages are
// sent, and when, is up to the rules (src/rules.js).
const express = require('express');
const db = require('../db');
const auth = require('../auth');
const settings = require('../settings');
const waha = require('../waha');
const notifications = require('../messages');

const router = express.Router();
router.use(auth.requireAdmin);

async function wahaView() {
  const c = await settings.getWahaConfig();
  return { url: c.url, apiKeySet: Boolean(c.apiKey), session: c.session, configured: Boolean(c.url) };
}

/** The form's values merged with what is saved: an empty API key keeps the saved one. */
async function mergeWaha(input) {
  const cur = await settings.getWahaConfig();
  const d = input || {};
  const url = d.url === undefined ? cur.url : String(d.url || '').trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\/[^\s]+$/i.test(url)) {
    const err = new Error('The WAHA address must start with http:// or https://');
    err.status = 400;
    throw err;
  }
  return {
    url,
    apiKey: d.clearApiKey ? '' : d.apiKey ? String(d.apiKey).trim() : cur.apiKey,
    session: String(d.session === undefined ? cur.session : d.session || '').trim().slice(0, 64) || 'default',
  };
}

function logRow(r) {
  let to = [];
  try {
    to = JSON.parse(r.recipients || '[]');
  } catch {
    to = [];
  }
  return { id: r.id, ruleId: r.rule_id, ruleName: r.rule_name, kind: r.kind, ts: r.ts, to: to.map((x) => x.name), text: r.text, status: r.status, message: r.message, sentTs: r.sent_ts };
}

router.get('/', async (req, res) => {
  const log = await db.query('SELECT * FROM notification_log ORDER BY id DESC LIMIT ?', [Math.min(500, Math.max(10, parseInt(req.query.log, 10) || 150))]);
  res.json({
    waha: await wahaView(),
    options: await notifications.options(),
    recipients: await notifications.recipients(),
    log: log.map(logRow),
  });
});

router.put('/waha', async (req, res) => {
  const c = await mergeWaha(req.body);
  await settings.set({ waha_url: c.url, waha_api_key: c.apiKey, waha_session: c.session });
  res.json({ waha: await wahaView() });
});

// Checks the server and the session with the values in the form (saved or not).
router.post('/waha/test', async (req, res) => {
  const c = await mergeWaha(req.body);
  try {
    const session = await waha.sessionStatus(c);
    const version = await waha.version(c);
    res.json({ ok: session.status === 'WORKING', session, version: version && (version.version || null), engine: (version && version.engine) || session.engine });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/waha/groups', async (req, res) => {
  try {
    res.json({ groups: await waha.groups(await settings.getWahaConfig()) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/waha/check', async (req, res) => {
  try {
    res.json(await waha.checkNumber(await settings.getWahaConfig(), req.body && req.body.number));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/options', async (req, res) => {
  res.json({ options: await notifications.saveOptions(req.body) });
});

router.put('/recipients', async (req, res) => {
  res.json({ recipients: await notifications.saveRecipients(req.body && req.body.recipients) });
});

// A plain test message, to check that messages arrive.
router.post('/test', async (req, res) => {
  const b = req.body || {};
  const text = String(b.text || '').trim() || '✅ Test from your Deye Monitor. WhatsApp messages work.';
  try {
    res.json(await notifications.sendTest({ text, recipientIds: Array.isArray(b.recipientIds) ? b.recipientIds.map(String) : null }));
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

router.delete('/log', async (req, res) => {
  await db.query("DELETE FROM notification_log WHERE status NOT IN ('pending', 'held')");
  res.json({ ok: true });
});

module.exports = router;
