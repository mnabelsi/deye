'use strict';

// The history: what happened (grid and generator on/off, battery levels, rules marked in it) and
// the patterns in it. Everyone signed in can look; admins choose the battery levels.
const express = require('express');
const auth = require('../auth');
const events = require('../events');
const conditions = require('../conditions');

const router = express.Router();

router.get('/', async (req, res) => {
  const data = await events.build({ stationId: req.query.station, from: parseInt(req.query.from, 10), to: parseInt(req.query.to, 10) });
  res.json({ ...data, powerNodes: conditions.POWER_NODES.map((k) => ({ key: k, label: conditions.NODE_LABELS[k] })), canEdit: Boolean(req.user.is_admin) });
});

router.get('/forecast', async (req, res) => {
  res.json(await events.forecasts(req.query.station));
});

router.get('/timetable', async (req, res) => {
  res.json(await events.timetable(req.query.station, req.query.days));
});

router.use(auth.requireAdmin);

router.put('/levels', async (req, res) => {
  res.json({ levels: await events.setLevels(req.body && req.body.levels) });
});

module.exports = router;
