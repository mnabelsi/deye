'use strict';

// Battery charging page: everyone signed in sees the rules, what applies now and what they did;
// admins create, change and turn them off, and prepare the inverter for them.
const express = require('express');
const db = require('../db');
const auth = require('../auth');
const settings = require('../settings');
const inverter = require('../inverter');
const charging = require('../charging');

const router = express.Router();
const nowSec = () => Math.floor(Date.now() / 1000);

async function find(id) {
  const row = await db.one('SELECT * FROM charging_rules WHERE id = ?', [parseInt(id, 10) || 0]);
  if (!row) {
    const err = new Error('Charging rule not found');
    err.status = 404;
    throw err;
  }
  return row;
}

// Acts at once instead of waiting for the next minute.
function runSoon() {
  charging.tick().catch((err) => console.error('[charging] tick failed:', err.message));
}

router.get('/', async (req, res) => {
  res.json({ ...(await charging.overview()), canEdit: Boolean(req.user.is_admin) });
});

router.use(auth.requireAdmin);

router.post('/', async (req, res) => {
  const r = charging.cleanRule(req.body);
  const now = nowSec();
  const max = await db.one('SELECT COALESCE(MAX(sort_index), 0) AS n FROM charging_rules');
  await db.query('INSERT INTO charging_rules (enabled, rule, sort_index, created_by, created_ts, updated_ts) VALUES (?, ?, ?, ?, ?, ?)', [
    r.enabled ? 1 : 0,
    JSON.stringify(r.rule),
    Number(max.n) + 1,
    req.user.username,
    now,
    now,
  ]);
  runSoon();
  res.json({ ok: true });
});

// A changed rule starts afresh: it is judged on how things are now.
router.put('/:id', async (req, res) => {
  const row = await find(req.params.id);
  const r = charging.cleanRule(req.body);
  await db.query('UPDATE charging_rules SET enabled = ?, rule = ?, active = NULL, active_since = NULL, last_note = NULL, updated_ts = ? WHERE id = ?', [
    r.enabled ? 1 : 0,
    JSON.stringify(r.rule),
    nowSec(),
    row.id,
  ]);
  runSoon();
  res.json({ ok: true });
});

router.post('/:id/enabled', async (req, res) => {
  const row = await find(req.params.id);
  await db.query('UPDATE charging_rules SET enabled = ?, active = NULL, active_since = NULL, last_note = NULL, updated_ts = ? WHERE id = ?', [
    req.body && req.body.enabled ? 1 : 0,
    nowSec(),
    row.id,
  ]);
  runSoon();
  res.json({ ok: true });
});

router.delete('/:id', async (req, res) => {
  const row = await find(req.params.id);
  await db.query('DELETE FROM charging_rules WHERE id = ?', [row.id]);
  runSoon();
  res.json({ ok: true });
});

// Turns every charging rule on or off. Off puts the time of use back as it was before the rules.
router.post('/enabled', async (req, res) => {
  const on = Boolean(req.body && req.body.enabled);
  await settings.set({ charging_enabled: on ? '1' : '0' });
  await db.query('UPDATE charging_rules SET active = NULL, active_since = NULL, last_note = NULL');
  runSoon();
  res.json({ enabled: on });
});

// Time of use on every day, and charging from the grid and generator allowed.
router.post('/prepare/:sn', async (req, res) => {
  const sn = String(req.params.sn);
  if (!(await inverter.inverters()).some((d) => d.sn === sn)) return res.status(404).json({ error: 'Inverter not found' });
  const queued = await charging.prepare(sn, req.user);
  if (queued) charging.sendQueued().catch(() => {});
  res.json({ queued });
});

module.exports = router;
