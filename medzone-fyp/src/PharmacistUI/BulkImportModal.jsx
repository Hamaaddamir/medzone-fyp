import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import bulkImportService from '../services/bulkImport.service';
import masterMedicineService from '../services/masterMedicine.service';
import './BulkImportModal.css';

const TEMPLATE_HEADERS = ['Medicine Name', 'Price', 'Stock', 'Batch Number', 'Expiry Date'];
const FIELD_LABELS = { name: 'Medicine Name', price: 'Price', stock: 'Stock', batch: 'Batch Number', expiry: 'Expiry Date' };
const FIELDS = ['name', 'price', 'stock', 'batch', 'expiry'];

const DUPLICATE_LABELS = {
  probable: 'Possible duplicate — same batch & expiry already in stock',
  new_batch: 'New batch of a medicine you already stock',
  possible: 'Possible duplicate — no batch given to compare',
};

// Batch G1 — normalized matches have no Levenshtein score to grade, so they
// read as Medium; a fuzzy match within 1 edit reads High, 2 edits Medium.
// Never High for anything that wasn't a plain string match, since a wrong
// "High" here is exactly the failure mode this whole feature exists to avoid.
const confidenceOf = (row) => {
  if (row.matchTier === 'fuzzy') return row.matchScore <= 1 ? 'High' : 'Medium';
  if (row.matchTier === 'normalized') return 'Medium';
  return '';
};

function BulkImportModal({ onClose, onCommitted }) {
  const navigate = useNavigate();
  const [step, setStep] = useState('pick'); // pick | mapping | review | done
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sessionId, setSessionId] = useState(null);
  const [summary, setSummary] = useState(null);
  const [columnMap, setColumnMap] = useState(null);
  const [editingMap, setEditingMap] = useState(false);
  const [session, setSession] = useState(null);
  const [searchRowIndex, setSearchRowIndex] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [commitResult, setCommitResult] = useState(null); // { created, skipped, expiresAt }
  const [undoResult, setUndoResult] = useState(null); // { undone, skipped_sold }
  const [nowMs, setNowMs] = useState(() => Date.now());
  const fileInputRef = useRef(null);

  // Drives the "available for N more minutes" countdown and makes the Undo
  // button disappear on its own once expiresAt passes — no server poll
  // needed, the deadline is a plain timestamp already in hand.
  useEffect(() => {
    if (step !== 'done' || !commitResult?.expiresAt || undoResult) return undefined;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [step, commitResult, undoResult]);

  const downloadTemplate = () => {
    const csv = `${TEMPLATE_HEADERS.join(',')}\n`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'medzone-import-template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const doUpload = async (f, map) => {
    setBusy(true);
    setError('');
    try {
      const res = await bulkImportService.upload(f, map);
      setSessionId(res.data.sessionId);
      setSummary(res.data);
      setColumnMap(res.data.columnMap);
      setStep('mapping');
    } catch (err) {
      setError(err.message || 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    doUpload(f, null);
  };

  const reRunWithMap = async () => {
    // The auto-detected session is discarded rather than left as an orphan
    // 'pending_review' row nobody will ever open again.
    if (sessionId) await bulkImportService.cancel(sessionId).catch(() => {});
    setEditingMap(false);
    await doUpload(file, columnMap);
  };

  const loadReview = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await bulkImportService.getSession(sessionId);
      setSession(res.data);
      setStep('review');
    } catch (err) {
      setError(err.message || 'Failed to load the review.');
    } finally {
      setBusy(false);
    }
  };

  const applyUpdates = async (updates) => {
    setBusy(true);
    setError('');
    try {
      const res = await bulkImportService.updateRows(sessionId, updates);
      setSession(res.data);
    } catch (err) {
      setError(err.message || 'Failed to save your decision.');
    } finally {
      setBusy(false);
    }
  };

  const rows = session?.rows || [];
  const needsReviewRows = rows.filter((r) => r.reviewStatus === 'pending');
  const notFoundRows = rows.filter((r) => r.reviewStatus === 'custom' || r.reviewStatus === 'rejected');
  const willImportCount = rows.filter((r) => r.reviewStatus === 'auto' || r.reviewStatus === 'approved' || r.reviewStatus === 'custom').length;

  const acceptRow = (row) => applyUpdates([{ rowIndex: row.rowIndex, reviewStatus: 'approved', matchedMasterId: row.matchedMasterId }]);
  const rejectRow = (row) => applyUpdates([{ rowIndex: row.rowIndex, reviewStatus: 'rejected' }]);
  const acceptAll = () => needsReviewRows.length && applyUpdates(
    needsReviewRows.map((r) => ({ rowIndex: r.rowIndex, reviewStatus: 'approved', matchedMasterId: r.matchedMasterId }))
  );
  const rejectAll = () => needsReviewRows.length && applyUpdates(
    needsReviewRows.map((r) => ({ rowIndex: r.rowIndex, reviewStatus: 'rejected' }))
  );
  const createAsCustom = (row) => applyUpdates([{ rowIndex: row.rowIndex, reviewStatus: 'custom' }]);
  const skipRow = (row) => applyUpdates([{ rowIndex: row.rowIndex, reviewStatus: 'rejected' }]);

  const runSearch = async (q) => {
    setSearchQuery(q);
    if (!q || q.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    try {
      const res = await masterMedicineService.search({ q: q.trim(), limit: 8 });
      setSearchResults(res.data || []);
    } catch {
      setSearchResults([]);
    }
  };

  const pickSearchResult = (row, master) => {
    setSearchRowIndex(null);
    setSearchQuery('');
    setSearchResults([]);
    applyUpdates([{ rowIndex: row.rowIndex, reviewStatus: 'approved', matchedMasterId: master._id }]);
  };

  const cancelImport = async () => {
    if (sessionId) await bulkImportService.cancel(sessionId).catch(() => {});
    onClose();
  };

  const confirmImport = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await bulkImportService.commit(sessionId);
      setCommitResult(res.data);
      setNowMs(Date.now());
      setStep('done');
      onCommitted?.(sessionId);
    } catch (err) {
      // Atomic on the server — a failure here means NOTHING was written, so
      // staying on the review screen (rather than a fake "done") is accurate.
      setError(err.message || 'Import failed. Nothing was changed — fix the issue and try again.');
    } finally {
      setBusy(false);
    }
  };

  const minutesLeft = commitResult?.expiresAt
    ? Math.max(0, Math.ceil((new Date(commitResult.expiresAt).getTime() - nowMs) / 60000))
    : 0;
  const undoAvailable = step === 'done' && commitResult && !undoResult && minutesLeft > 0;

  const undoImport = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await bulkImportService.undo(sessionId);
      setUndoResult(res.data);
    } catch (err) {
      setError(err.message || 'Failed to undo the import.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={(step === 'review' || step === 'done') ? undefined : onClose}>
      <div className="modal-content bulk-import-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Bulk Import</h2>
          <button onClick={step === 'done' ? onClose : cancelImport} className="modal-close" aria-label="Close">&times;</button>
        </div>

        {error && <div className="error-message">{error}</div>}

        {step === 'pick' && (
          <div className="bulk-import-pick">
            <p className="bulk-import-lead">
              Upload a CSV or Excel export from your old system. MedZone matches every row against
              our 18,706-medicine catalogue and shows you exactly what it found before anything is imported.
            </p>
            <div className="bulk-import-actions">
              <button className="btn-secondary" onClick={downloadTemplate}>
                Download Template CSV
              </button>
              <button className="btn-primary" onClick={() => fileInputRef.current?.click()} disabled={busy}>
                {busy ? 'Uploading…' : 'Choose File to Upload'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls"
                style={{ display: 'none' }}
                onChange={handleFileChange}
              />
            </div>
            <p className="bulk-import-hint">.csv, .xlsx, or .xls — up to 10MB, up to 20,000 rows.</p>
          </div>
        )}

        {step === 'mapping' && summary && (
          <div className="bulk-import-mapping">
            <div className="bulk-import-summary-bar">
              {summary.totalRows.toLocaleString()} rows processed · {summary.exactMatches.toLocaleString()} exact matches ·{' '}
              {summary.fuzzyMatches.toLocaleString()} need review · {summary.noMatches.toLocaleString()} not found
            </div>

            {!editingMap ? (
              <>
                <h3>Column mapping</h3>
                <ul className="bulk-import-map-list">
                  {FIELDS.map((f) => (
                    <li key={f}>
                      <span className="field-label">{FIELD_LABELS[f]}</span>
                      <span className="field-arrow">←</span>
                      <span className="field-value">{columnMap?.[f] || <em>not detected</em>}</span>
                    </li>
                  ))}
                </ul>
                <button className="bulk-import-link-btn" onClick={() => setEditingMap(true)}>
                  Fix column mapping
                </button>
              </>
            ) : (
              <>
                <h3>Correct the column mapping</h3>
                <ul className="bulk-import-map-list">
                  {FIELDS.map((f) => (
                    <li key={f}>
                      <span className="field-label">{FIELD_LABELS[f]}</span>
                      <select
                        value={columnMap?.[f] || ''}
                        onChange={(e) => setColumnMap((m) => ({ ...m, [f]: e.target.value || null }))}
                      >
                        <option value="">— none —</option>
                        {summary.headers.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </li>
                  ))}
                </ul>
                <div className="bulk-import-actions">
                  <button className="btn-secondary" onClick={() => setEditingMap(false)}>Cancel</button>
                  <button className="btn-primary" onClick={reRunWithMap} disabled={busy || !columnMap?.name}>
                    {busy ? 'Re-matching…' : 'Re-run Matching'}
                  </button>
                </div>
              </>
            )}

            {!editingMap && (
              <div className="bulk-import-actions" style={{ marginTop: 20 }}>
                <button className="btn-secondary" onClick={cancelImport}>Start Over</button>
                <button className="btn-primary" onClick={loadReview} disabled={busy}>
                  {busy ? 'Loading…' : 'Continue to Review →'}
                </button>
              </div>
            )}
          </div>
        )}

        {step === 'review' && session && (
          <div className="bulk-import-review">
            <div className="bulk-import-summary-bar">
              {rows.length.toLocaleString()} rows processed · {rows.filter((r) => r.reviewStatus === 'auto').length.toLocaleString()} exact matches ·{' '}
              {needsReviewRows.length.toLocaleString()} need review · {notFoundRows.length.toLocaleString()} not found
            </div>

            <section className="bulk-import-section">
              <div className="bulk-import-section-header">
                <h3>Needs Review ({needsReviewRows.length})</h3>
                {needsReviewRows.length > 0 && (
                  <div className="bulk-import-bulk-actions">
                    <button className="btn-secondary btn-xs" onClick={acceptAll} disabled={busy}>Accept All</button>
                    <button className="btn-secondary btn-xs" onClick={rejectAll} disabled={busy}>Reject All</button>
                  </div>
                )}
              </div>
              {needsReviewRows.length === 0 ? (
                <p className="bulk-import-empty">Nothing left to review.</p>
              ) : (
                <div className="bulk-import-table-wrap">
                  <table className="bulk-import-table">
                    <thead>
                      <tr>
                        <th>Their name</th>
                        <th></th>
                        <th>Our match</th>
                        <th>Confidence</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {needsReviewRows.map((row) => (
                        <tr key={row.rowIndex}>
                          <td>
                            {row.rawName}
                            {row.duplicateFlag && (
                              <span className="bulk-import-dup-badge">{DUPLICATE_LABELS[row.duplicateFlag]}</span>
                            )}
                          </td>
                          <td className="bulk-import-arrow-cell">→</td>
                          <td>{row.matchedName}</td>
                          <td>
                            <span className={`bulk-import-confidence ${confidenceOf(row).toLowerCase()}`}>
                              {confidenceOf(row)}
                            </span>
                          </td>
                          <td>
                            <div className="bulk-import-row-actions">
                              <button className="btn-xs bulk-import-accept" onClick={() => acceptRow(row)} disabled={busy}>✓ Accept</button>
                              <button className="btn-xs bulk-import-reject" onClick={() => rejectRow(row)} disabled={busy}>✗ Reject</button>
                              <button
                                className="btn-xs btn-secondary"
                                onClick={() => { setSearchRowIndex(row.rowIndex); setSearchQuery(row.rawName); runSearch(row.rawName); }}
                                disabled={busy}
                              >
                                Search…
                              </button>
                            </div>
                            {searchRowIndex === row.rowIndex && (
                              <div className="bulk-import-search-box">
                                <input
                                  autoFocus
                                  value={searchQuery}
                                  onChange={(e) => runSearch(e.target.value)}
                                  placeholder="Search the catalogue…"
                                />
                                <ul>
                                  {searchResults.map((m) => (
                                    <li key={m._id}>
                                      <button onClick={() => pickSearchResult(row, m)}>{m.name}</button>
                                    </li>
                                  ))}
                                  {searchQuery.trim().length >= 2 && searchResults.length === 0 && (
                                    <li className="bulk-import-search-empty">No matches</li>
                                  )}
                                </ul>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="bulk-import-section">
              <h3>Not Found ({notFoundRows.length})</h3>
              {notFoundRows.length === 0 ? (
                <p className="bulk-import-empty">Nothing here.</p>
              ) : (
                <div className="bulk-import-table-wrap">
                  <table className="bulk-import-table">
                    <thead>
                      <tr>
                        <th>Their name</th>
                        <th>Decision</th>
                      </tr>
                    </thead>
                    <tbody>
                      {notFoundRows.map((row) => (
                        <tr key={row.rowIndex}>
                          <td>
                            {row.rawName}
                            {row.duplicateFlag && (
                              <span className="bulk-import-dup-badge">{DUPLICATE_LABELS[row.duplicateFlag]}</span>
                            )}
                          </td>
                          <td>
                            <div className="bulk-import-row-actions">
                              <button
                                className={`btn-xs ${row.reviewStatus === 'custom' ? 'bulk-import-accept' : 'btn-secondary'}`}
                                onClick={() => createAsCustom(row)}
                                disabled={busy}
                              >
                                Create as Custom
                              </button>
                              <button
                                className={`btn-xs ${row.reviewStatus === 'rejected' ? 'bulk-import-reject' : 'btn-secondary'}`}
                                onClick={() => skipRow(row)}
                                disabled={busy}
                              >
                                Skip
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {step === 'review' && (
          <div className="bulk-import-footer">
            <div className="bulk-import-footer-text">
              Importing {willImportCount.toLocaleString()} medicines
              {needsReviewRows.length > 0 && ` · ${needsReviewRows.length.toLocaleString()} need your review first`}
            </div>
            <div className="bulk-import-actions">
              <button className="btn-secondary" onClick={cancelImport} disabled={busy}>Cancel Import</button>
              <button className="btn-primary" onClick={confirmImport} disabled={busy || needsReviewRows.length > 0}>
                {busy ? 'Importing…' : 'Confirm & Import →'}
              </button>
            </div>
          </div>
        )}

        {step === 'done' && commitResult && (
          <div className="bulk-import-done">
            <h3>Import complete.</h3>
            <ul className="bulk-import-done-list">
              {commitResult.breakdown?.exact > 0 && (
                <li>✅ {commitResult.breakdown.exact.toLocaleString()} medicines added and live for customers</li>
              )}
              {commitResult.breakdown?.approved > 0 && (
                <li>⚠️ {commitResult.breakdown.approved.toLocaleString()} added, pending your review (customers can&apos;t see these yet)</li>
              )}
              {commitResult.breakdown?.custom > 0 && (
                <li>✳️ {commitResult.breakdown.custom.toLocaleString()} added as custom — complete their details when ready</li>
              )}
              <li>⏭ {commitResult.skipped.toLocaleString()} skipped</li>
            </ul>
            <p className="bulk-import-done-note">
              Anything added from an uncertain match, or as a custom medicine, is visible to you
              but hidden from customers until you open and save it in Edit Medicine.
            </p>

            <div className="bulk-import-actions" style={{ marginTop: 16 }}>
              {((commitResult.breakdown?.approved || 0) + (commitResult.breakdown?.custom || 0)) > 0 && (
                <button
                  className="btn-secondary"
                  onClick={() => { onClose(); navigate('/pharmacist/medicines?filter=needsReview'); }}
                >
                  Review Pending Medicines
                </button>
              )}
              <button className="btn-primary" onClick={onClose}>Go to Inventory</button>
            </div>

            <div className="bulk-import-undo-bar">
              {undoResult ? (
                <p className="bulk-import-undo-done">
                  Undone: {undoResult.undone.toLocaleString()} medicine{undoResult.undone === 1 ? '' : 's'} removed
                  {undoResult.skipped_sold > 0 && ` · ${undoResult.skipped_sold.toLocaleString()} kept (already sold)`}.
                </p>
              ) : undoAvailable ? (
                <>
                  <p>Changed your mind? Undo this import — available for {minutesLeft} more minute{minutesLeft === 1 ? '' : 's'}.</p>
                  <button className="btn-secondary" onClick={undoImport} disabled={busy}>
                    {busy ? 'Undoing…' : 'Undo Import'}
                  </button>
                </>
              ) : (
                <p className="bulk-import-undo-expired">The undo window for this import has passed.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default BulkImportModal;
