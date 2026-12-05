'use strict';

// Rules page: everyone signed in can see the rules and what they did; admins create, change, check
// and run them, pause them all, and prepare the inverter for the ones that charge the battery.
const express = require('express');
const auth = require('../auth');
const settings = require('../settings');
const rules = require('../rules');
const conditions = require('../conditions');
const charging = require('../charging');
const messages = require('../messages');
const inverter = require('../inverter');

const router = express.Router();

router.get('/', async (req, res) => {
  const tz = await conditions.timeZone();
  const admin = Boolean(req.user.is_admin);
  const waha = await settings.getWahaConfig();
  const opts = await messages.options();
  // Names only: phone numbers stay on the admins' Settings page.
  const recipients = (await messages.recipients()).map((r) => ({ id: r.id, name: r.name, enabled: r.enabled }));
  res.json({
    rules: await rules.list(),
    runs: await rules.runs(Math.min(500, Math.max(10, parseInt(req.query.runs, 10) || 60))),
    paused: (await settings.get('rules_enabled')) === '0',
    timeZone: tz.timeZone,
    timeZoneChosen: tz.chosen,
    powerNodes: conditions.POWER_NODES.map((k) => ({ key: k, label: conditions.NODE_LABELS[k] })),
    inverters: await charging.status(await rules.charges()),
    chargingLog: await charging.logRows(Math.min(200, Math.max(10, parseInt(req.query.runs, 10) || 60))),
    messaging: { configured: Boolean(waha.url), enabled: opts.enabled, quietFrom: opts.quietFrom, quietTo: opts.quietTo, recipients },
    placeholders: messages.PLACEHOLDERS,
    canEdit: admin,
  });
});

router.use(auth.requireAdmin);

// What each condition sees right now, and what each message would say (for a saved rule or a
// draft in the editor). Never acts and never sends.
router.post('/check', async (req, res) => {
  res.json(await rules.check(req.body || {}));
});

router.post('/', async (req, res) => {
  res.json({ rule: await rules.create(req.body, req.user.username) });
});

router.put('/:id', async (req, res) => {
  res.json({ rule: await rules.update(req.params.id, req.body) });
});

router.post('/:id/enabled', async (req, res) => {
  res.json({ rule: await rules.setEnabled(req.params.id, Boolean(req.body && req.body.enabled)) });
});

router.post('/:id/run', async (req, res) => {
  res.json(await rules.runNow(req.params.id, req.body && req.body.phase === 'end' ? 'end' : 'start'));
});

router.delete('/:id', async (req, res) => {
  await rules.remove(req.params.id);
  res.json({ ok: true });
});

// Pauses or resumes every rule at once. Paused, nothing is switched or sent, and the inverter's
// time of use goes back to how it was before the rules.
router.post('/paused', async (req, res) => {
  await rules.setPaused(Boolean(req.body && req.body.paused));
  res.json({ paused: Boolean(req.body && req.body.paused) });
});

// The time zone "time of day" conditions and timed rules are read in.
router.post('/timezone', async (req, res) => {
  await conditions.setTimeZone(String((req.body && req.body.timeZone) || ''));
  res.json(await conditions.timeZone());
});

// Time of use on every day, and charging from the grid and generator allowed.
router.post('/prepare/:sn', async (req, res) => {
  const sn = String(req.params.sn);
  if (!(await inverter.inverters()).some((d) => d.sn === sn)) return res.status(404).json({ error: 'Inverter not found' });
  const queued = await charging.prepare(sn, req.user, await rules.charges());
  if (queued) charging.sendQueued().catch(() => {});
  res.json({ queued });
});

module.exports = router;
