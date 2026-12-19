/**
 * Backfill: fold finished pours below mergeSmallPourMl into the previous
 * finished pour on the same tap + keg (same rules as pourService).
 *
 * Keg remaining_ml is left alone — volume was already subtracted when poured.
 *
 * Usage (on the Pi, from the project root):
 *   node scripts/merge-small-pours.js --dry-run
 *   node scripts/merge-small-pours.js
 *
 * Optional: TAP_CONTROL_DB=/path/to/tap_control.db node scripts/merge-small-pours.js
 */
const config = require('../src/config');
const { getDb, openDatabase } = require('../src/db/client');

const dryRun = process.argv.includes('--dry-run');
const threshold = config.mergeSmallPourMl;

openDatabase();
const db = getDb();

const findPrevious = db.prepare(`
  SELECT id, volume_ml, pulse_count, started_at, ended_at
  FROM pours
  WHERE tap_id = ?
    AND id != ?
    AND ended_at IS NOT NULL
    AND ((keg_id IS NULL AND ? IS NULL) OR keg_id = ?)
    AND started_at < ?
  ORDER BY started_at DESC
  LIMIT 1
`);

const updatePrevious = db.prepare(`
  UPDATE pours
  SET ended_at = ?, volume_ml = ?, pulse_count = ?
  WHERE id = ?
`);

const deletePour = db.prepare('DELETE FROM pours WHERE id = ?');

const smallPours = db
  .prepare(
    `
  SELECT id, tap_id, keg_id, started_at, ended_at, volume_ml, pulse_count
  FROM pours
  WHERE ended_at IS NOT NULL
    AND volume_ml < ?
  ORDER BY started_at ASC, id ASC
`,
  )
  .all(threshold);

console.log(`DB: ${config.dbPath}`);
console.log(`Threshold: < ${threshold} ml`);
console.log(`Candidates: ${smallPours.length}`);
console.log(dryRun ? 'Mode: dry-run (no writes)\n' : 'Mode: apply\n');

let merged = 0;
let skipped = 0;

const apply = db.transaction(() => {
  for (const pour of smallPours) {
    // Re-check: may already have been deleted if we somehow re-read (we don't)
    const stillThere = db.prepare('SELECT id FROM pours WHERE id = ?').get(pour.id);
    if (!stillThere) {
      skipped += 1;
      continue;
    }

    const previous = findPrevious.get(
      pour.tap_id,
      pour.id,
      pour.keg_id,
      pour.keg_id,
      pour.started_at,
    );

    if (!previous) {
      console.log(
        `skip  pour #${pour.id} tap=${pour.tap_id} ${Math.round(pour.volume_ml)}ml — no previous pour`,
      );
      skipped += 1;
      continue;
    }

    const volumeMl = previous.volume_ml + pour.volume_ml;
    const pulseCount = previous.pulse_count + pour.pulse_count;
    const endedAt = pour.ended_at;

    console.log(
      `merge pour #${pour.id} (${Math.round(pour.volume_ml)}ml) → #${previous.id} ` +
        `(${Math.round(previous.volume_ml)} → ${Math.round(volumeMl)}ml) tap=${pour.tap_id}`,
    );

    if (!dryRun) {
      updatePrevious.run(endedAt, volumeMl, pulseCount, previous.id);
      deletePour.run(pour.id);
    }

    merged += 1;
  }
});

apply();

console.log(`\nDone. merged=${merged} skipped=${skipped}${dryRun ? ' (dry-run)' : ''}`);
if (dryRun && merged > 0) {
  console.log('Re-run without --dry-run to apply.');
}
