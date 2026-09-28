import ImportSession from '../models/ImportSession.js';

/**
 * Sweeps stale bulk-import sessions.
 *
 * Two unrelated kinds of staleness, in the same sweep:
 *   - Batch G1: a pharmacist uploads a file and closes the browser before
 *     finishing review — a 'pending_review' document left behind, gone
 *     after 24 hours (PENDING_STALE_AFTER_MS).
 *   - Post-G2 hardening: a 'committed' session is only ever read again
 *     during its 30-minute undo window (routes/bulkImport.js), and a
 *     'cancelled' one (whether cancelled before commit or undone after) is
 *     never read again at all — both would otherwise accumulate forever.
 *     Kept for 7 days (FINISHED_STALE_AFTER_MS) purely as a short grace
 *     window for support/debugging, not because anything still reads them.
 *     A committed session is aged off committedAt (when its undo window
 *     started); a cancelled one off uploadedAt, since a pre-commit cancel
 *     has no committedAt at all.
 *
 * Same shape as utils/costSnapshotRetry.js: a re-entry guard so an overlap
 * can't run two sweeps at once, a .catch() on every scheduled run so a
 * failure here can never take down the process, and an unref'd timer so it
 * is never the reason a graceful shutdown hangs.
 */
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // every hour
const PENDING_STALE_AFTER_MS = 24 * 60 * 60 * 1000; // 24 hours
const FINISHED_STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

let running = false;
let timer = null;

export async function runImportSessionCleanup() {
    if (running) return { deletedCount: 0, skipped: true };
    running = true;
    try {
        const pendingCutoff = new Date(Date.now() - PENDING_STALE_AFTER_MS);
        const finishedCutoff = new Date(Date.now() - FINISHED_STALE_AFTER_MS);
        const result = await ImportSession.deleteMany({
            $or: [
                { status: 'pending_review', uploadedAt: { $lt: pendingCutoff } },
                { status: 'committed', committedAt: { $lt: finishedCutoff } },
                { status: 'cancelled', uploadedAt: { $lt: finishedCutoff } },
            ],
        });
        if (result.deletedCount > 0) {
            console.log(`[ImportSession] Cleaned up ${result.deletedCount} stale sessions`);
        }
        return { deletedCount: result.deletedCount, skipped: false };
    } finally {
        running = false;
    }
}

/** Run once now, then every hour. Called from server.js once the database
 * connection is up, alongside the other reconciliation sweeps. */
export function startImportSessionCleanup() {
    if (timer) return;
    runImportSessionCleanup().catch(() => { /* never kill the process */ });
    timer = setInterval(() => {
        runImportSessionCleanup().catch(() => { /* never kill the process */ });
    }, CLEANUP_INTERVAL_MS);
    if (typeof timer.unref === 'function') timer.unref();
}
