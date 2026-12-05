'use strict';

// Every statement is idempotent so the schema can be applied on each boot.
// Timestamps for readings are stored as UNIX epoch seconds (UTC).
module.exports = [
  `CREATE TABLE IF NOT EXISTS users (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    username VARCHAR(64) NOT NULL,
    password_hash VARCHAR(100) NOT NULL,
    is_admin TINYINT(1) NOT NULL DEFAULT 1,
    must_change_password TINYINT(1) NOT NULL DEFAULT 0,
    prefs MEDIUMTEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_login_at DATETIME NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_users_username (username)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS settings (
    name VARCHAR(64) NOT NULL,
    value MEDIUMTEXT NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS stations (
    id BIGINT UNSIGNED NOT NULL,
    name VARCHAR(255) NULL,
    address VARCHAR(512) NULL,
    lat DOUBLE NULL,
    lng DOUBLE NULL,
    timezone VARCHAR(64) NULL,
    installed_capacity DOUBLE NULL,
    grid_type VARCHAR(64) NULL,
    connection_status VARCHAR(32) NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    last_ts INT UNSIGNED NULL,
    raw MEDIUMTEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS devices (
    sn VARCHAR(64) NOT NULL,
    station_id BIGINT UNSIGNED NULL,
    device_id BIGINT NULL,
    device_type VARCHAR(32) NULL,
    product_id VARCHAR(64) NULL,
    connect_status VARCHAR(32) NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    last_ts INT UNSIGNED NULL,
    raw MEDIUMTEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (sn),
    KEY idx_devices_station (station_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // One row per (source, measure point). "source" is a station or a device.
  `CREATE TABLE IF NOT EXISTS metrics (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    source_type VARCHAR(16) NOT NULL,
    source_id VARCHAR(64) NOT NULL,
    mkey VARCHAR(128) NOT NULL,
    name VARCHAR(191) NULL,
    unit VARCHAR(32) NULL,
    value_kind VARCHAR(8) NOT NULL DEFAULT 'number',
    first_ts INT UNSIGNED NULL,
    last_ts INT UNSIGNED NULL,
    last_value_num DOUBLE NULL,
    last_value_text VARCHAR(255) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_metrics_source_key (source_type, source_id, mkey)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Numeric time series. Primary key doubles as the query index and de-duplicates samples.
  `CREATE TABLE IF NOT EXISTS readings (
    metric_id INT UNSIGNED NOT NULL,
    ts INT UNSIGNED NOT NULL,
    value DOUBLE NOT NULL,
    PRIMARY KEY (metric_id, ts)
  ) ENGINE=InnoDB`,

  // Text values (states, modes, fault codes) are stored only when they change.
  `CREATE TABLE IF NOT EXISTS text_readings (
    metric_id INT UNSIGNED NOT NULL,
    ts INT UNSIGNED NOT NULL,
    value VARCHAR(255) NOT NULL,
    PRIMARY KEY (metric_id, ts)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Daily energy totals per station (kWh), from /station/history granularity=2.
  `CREATE TABLE IF NOT EXISTS daily_energy (
    station_id BIGINT UNSIGNED NOT NULL,
    day DATE NOT NULL,
    mkey VARCHAR(64) NOT NULL,
    value DOUBLE NULL,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (station_id, day, mkey)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Resumable work queue for importing history from DeyeCloud (survives restarts).
  `CREATE TABLE IF NOT EXISTS backfill_queue (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    kind VARCHAR(24) NOT NULL,
    target VARCHAR(64) NOT NULL,
    day DATE NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'pending',
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    rows_added INT UNSIGNED NOT NULL DEFAULT 0,
    message VARCHAR(512) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_backfill (kind, target, day),
    KEY idx_backfill_status (status, day)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Changes to inverter settings sent from the Inverter page, in order, with their outcome.
  // Times are epoch seconds. status: pending → sent (order_id set) → succeeded | failed.
  `CREATE TABLE IF NOT EXISTS inverter_commands (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    device_sn VARCHAR(64) NOT NULL,
    field VARCHAR(32) NOT NULL,
    old_value TEXT NULL,
    new_value TEXT NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'pending',
    order_id BIGINT NULL,
    message VARCHAR(512) NULL,
    user_id INT UNSIGNED NULL,
    username VARCHAR(64) NULL,
    created_ts INT UNSIGNED NOT NULL,
    sent_ts INT UNSIGNED NULL,
    done_ts INT UNSIGNED NULL,
    PRIMARY KEY (id),
    KEY idx_inverter_commands_device (device_sn, id),
    KEY idx_inverter_commands_status (status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Smart devices from eWeLink (Sonoff and others). params is the device's last known state as
  // eWeLink reports it (JSON); its readings and on/off changes are also stored as metrics with
  // source_type 'ewelink', so they get history and charts like the inverter's readings.
  `CREATE TABLE IF NOT EXISTS ewelink_devices (
    deviceid VARCHAR(64) NOT NULL,
    name VARCHAR(191) NULL,
    uiid INT NULL,
    model VARCHAR(128) NULL,
    brand VARCHAR(128) NULL,
    item_type TINYINT NOT NULL DEFAULT 1,
    apikey VARCHAR(128) NULL,
    family_id VARCHAR(64) NULL,
    room_id VARCHAR(64) NULL,
    room_name VARCHAR(191) NULL,
    online TINYINT(1) NULL,
    params MEDIUMTEXT NULL,
    raw MEDIUMTEXT NULL,
    hidden TINYINT(1) NOT NULL DEFAULT 0,
    sort_index INT NOT NULL DEFAULT 0,
    seen_ts INT UNSIGNED NULL,
    updated_ts INT UNSIGNED NULL,
    PRIMARY KEY (deviceid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Every command sent to a smart device: by a person or a rule (automation_id is the rule's id),
  // and how it went.
  `CREATE TABLE IF NOT EXISTS ewelink_actions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    deviceid VARCHAR(64) NOT NULL,
    params TEXT NOT NULL,
    summary VARCHAR(255) NULL,
    source VARCHAR(16) NOT NULL,
    user_id INT UNSIGNED NULL,
    username VARCHAR(64) NULL,
    automation_id INT UNSIGNED NULL,
    status VARCHAR(12) NOT NULL,
    message VARCHAR(512) NULL,
    created_ts INT UNSIGNED NOT NULL,
    PRIMARY KEY (id),
    KEY idx_ewelink_actions_device (deviceid, created_ts),
    KEY idx_ewelink_actions_ts (created_ts)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Rules: "when this happens, do that" (src/rules.js). rule is JSON { stationId, when, then, end,
  // enforce }; state (JSON) and the other columns are the engine's memory between runs.
  `CREATE TABLE IF NOT EXISTS rules (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(191) NOT NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    rule MEDIUMTEXT NOT NULL,
    state MEDIUMTEXT NULL,
    sort_index INT NOT NULL DEFAULT 0,
    active TINYINT(1) NULL,
    active_since INT UNSIGNED NULL,
    checked_ts INT UNSIGNED NULL,
    ran_ts INT UNSIGNED NULL,
    last_note VARCHAR(512) NULL,
    created_by VARCHAR(64) NULL,
    created_ts INT UNSIGNED NOT NULL,
    updated_ts INT UNSIGNED NOT NULL,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // What each rule did and why. phase: start | end | enforce (put devices back) | test (run by hand).
  `CREATE TABLE IF NOT EXISTS rule_runs (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    rule_id INT UNSIGNED NOT NULL,
    ts INT UNSIGNED NOT NULL,
    phase VARCHAR(8) NOT NULL,
    status VARCHAR(12) NOT NULL,
    reason TEXT NULL,
    message TEXT NULL,
    PRIMARY KEY (id),
    KEY idx_rule_runs (rule_id, ts),
    KEY idx_rule_runs_ts (ts)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // The five tables below held automations, charging rules, custom events and notifications before
  // they became rules. They are no longer written; they stay so that an installation coming from
  // an earlier version can have them carried over (rules.migrateLegacy).
  `CREATE TABLE IF NOT EXISTS automations (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(191) NOT NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    rule MEDIUMTEXT NOT NULL,
    sort_index INT NOT NULL DEFAULT 0,
    matching TINYINT(1) NULL,
    matching_since INT UNSIGNED NULL,
    fired VARCHAR(8) NULL,
    fired_ts INT UNSIGNED NULL,
    checked_ts INT UNSIGNED NULL,
    last_note VARCHAR(512) NULL,
    created_by VARCHAR(64) NULL,
    created_ts INT UNSIGNED NOT NULL,
    updated_ts INT UNSIGNED NOT NULL,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS automation_runs (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    automation_id INT UNSIGNED NOT NULL,
    ts INT UNSIGNED NOT NULL,
    branch VARCHAR(8) NOT NULL,
    status VARCHAR(12) NOT NULL,
    reason TEXT NULL,
    message TEXT NULL,
    PRIMARY KEY (id),
    KEY idx_automation_runs (automation_id, ts),
    KEY idx_automation_runs_ts (ts)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS charging_rules (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    rule MEDIUMTEXT NOT NULL,
    sort_index INT NOT NULL DEFAULT 0,
    active TINYINT(1) NULL,
    active_since INT UNSIGNED NULL,
    checked_ts INT UNSIGNED NULL,
    last_note VARCHAR(512) NULL,
    created_by VARCHAR(64) NULL,
    created_ts INT UNSIGNED NOT NULL,
    updated_ts INT UNSIGNED NOT NULL,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // What charging the battery did to the inverter: its time of use set, put back, or refused.
  `CREATE TABLE IF NOT EXISTS charging_log (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    ts INT UNSIGNED NOT NULL,
    rule_id INT UNSIGNED NULL,
    device_sn VARCHAR(64) NULL,
    kind VARCHAR(16) NOT NULL,
    message TEXT NOT NULL,
    PRIMARY KEY (id),
    KEY idx_charging_log_ts (ts)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS event_rules (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(191) NOT NULL,
    rule MEDIUMTEXT NOT NULL,
    created_by VARCHAR(64) NULL,
    created_ts INT UNSIGNED NOT NULL,
    updated_ts INT UNSIGNED NOT NULL,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS notification_rules (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(191) NOT NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    rule MEDIUMTEXT NOT NULL,
    state MEDIUMTEXT NULL,
    sort_index INT NOT NULL DEFAULT 0,
    checked_ts INT UNSIGNED NULL,
    sent_ts INT UNSIGNED NULL,
    last_note VARCHAR(512) NULL,
    created_by VARCHAR(64) NULL,
    created_ts INT UNSIGNED NOT NULL,
    updated_ts INT UNSIGNED NOT NULL,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // Every WhatsApp message a rule sent and how it went. status: pending (to send, or to retry while WAHA can't be
  // reached) → sent | partial | failed; held (quiet hours, sent together when they end); skipped.
  // recipients is JSON [{ name, chatId }].
  `CREATE TABLE IF NOT EXISTS notification_log (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    rule_id INT UNSIGNED NULL,
    rule_name VARCHAR(191) NULL,
    kind VARCHAR(12) NOT NULL DEFAULT 'event',
    ts INT UNSIGNED NOT NULL,
    recipients TEXT NULL,
    text TEXT NOT NULL,
    status VARCHAR(12) NOT NULL,
    message VARCHAR(1024) NULL,
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    sent_ts INT UNSIGNED NULL,
    PRIMARY KEY (id),
    KEY idx_notification_log_ts (ts),
    KEY idx_notification_log_status (status, ts)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS collector_runs (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    kind VARCHAR(24) NOT NULL,
    trigger_source VARCHAR(24) NULL,
    started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    finished_at DATETIME(3) NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'running',
    readings_added INT UNSIGNED NOT NULL DEFAULT 0,
    message TEXT NULL,
    PRIMARY KEY (id),
    KEY idx_runs_started (started_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];
