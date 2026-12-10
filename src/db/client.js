const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const config = require('../config');

let db = null;

function hashPin(pin) {
  return crypto.createHash('sha256').update(String(pin)).digest('hex');
}

function ensureDirectories() {
  const dataDir = path.dirname(config.dbPath);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(config.soundsDir, { recursive: true });
  fs.mkdirSync(config.uploadsSoundsDir, { recursive: true });
}

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) {
    return null;
  }
  return row.value;
}

function setSetting(key, value) {
  db.prepare(
    `
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `,
  ).run(key, String(value));
}

function seedDefaults() {
  if (!getSetting('cms_pin_hash')) {
    setSetting('cms_pin_hash', hashPin(config.defaultCmsPin));
  }

  if (!getSetting('pour_idle_ms')) {
    setSetting('pour_idle_ms', String(config.defaultPourIdleMs));
  }

  if (!getSetting('min_pour_ml')) {
    setSetting('min_pour_ml', String(config.defaultMinPourMl));
  }

  if (!getSetting('default_sound_file')) {
    setSetting('default_sound_file', 'default.wav');
  }

  if (!getSetting('display_units')) {
    setSetting('display_units', 'liters');
  }

  if (!getSetting('ui_theme')) {
    setSetting('ui_theme', 'amber');
  }

  const tapCount = db.prepare('SELECT COUNT(*) AS count FROM taps').get().count;
  if (tapCount > 0) {
    return;
  }

  const insertTap = db.prepare(`
    INSERT INTO taps (id, name, gpio_pin, pulses_per_liter, sound_file, keg_id)
    VALUES (@id, @name, @gpio_pin, @pulses_per_liter, @sound_file, @keg_id)
  `);

  const now = new Date().toISOString();
  const insertKeg = db.prepare(`
    INSERT INTO kegs (name, brewery, beer_type, abv, notes, capacity_ml, remaining_ml, status, tapped_at, created_at, updated_at)
    VALUES (@name, @brewery, @beer_type, @abv, @notes, @capacity_ml, @remaining_ml, @status, @tapped_at, @created_at, @updated_at)
  `);

  const assignKeg = db.prepare('UPDATE taps SET keg_id = ? WHERE id = ?');

  for (const tap of config.defaultTaps) {
    insertTap.run({
      id: tap.id,
      name: tap.name,
      gpio_pin: tap.gpioPin,
      pulses_per_liter: config.defaultPulsesPerLiter,
      sound_file: null,
      keg_id: null,
    });

    const result = insertKeg.run({
      name: `Öl ${tap.id}`,
      brewery: null,
      beer_type: null,
      abv: null,
      notes: null,
      capacity_ml: config.defaultKegCapacityMl,
      remaining_ml: config.defaultKegCapacityMl,
      status: 'on_tap',
      tapped_at: now,
      created_at: now,
      updated_at: now,
    });

    assignKeg.run(result.lastInsertRowid, tap.id);
  }
}

function openDatabase() {
  if (db) {
    return db;
  }

  ensureDirectories();
  db = new Database(config.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const schemaPath = path.join(__dirname, 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8');
  db.exec(schema);
  migrateSchema();
  seedDefaults();

  return db;
}

function tableHasColumn(tableName, columnName) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return columns.some((column) => column.name === columnName);
}

function migrateSchema() {
  if (!tableHasColumn('kegs', 'beer_type')) {
    db.exec('ALTER TABLE kegs ADD COLUMN beer_type TEXT');
  }
  if (!tableHasColumn('kegs', 'abv')) {
    db.exec('ALTER TABLE kegs ADD COLUMN abv REAL');
  }
  if (!tableHasColumn('kegs', 'tapped_at')) {
    db.exec('ALTER TABLE kegs ADD COLUMN tapped_at TEXT');
    // Best-effort backfill for kegs already on tap.
    db.exec(`
      UPDATE kegs
      SET tapped_at = COALESCE(
        (SELECT MIN(started_at) FROM pours WHERE pours.keg_id = kegs.id),
        created_at
      )
      WHERE status = 'on_tap' AND tapped_at IS NULL
    `);
  }
}

function getDb() {
  if (!db) {
    return openDatabase();
  }
  return db;
}

module.exports = {
  openDatabase,
  getDb,
  getSetting,
  setSetting,
  hashPin,
};
