import Papa from 'papaparse';
import * as XLSX from 'xlsx';

/**
 * Turns an uploaded CSV or Excel buffer into a uniform shape — a header row
 * plus an array of raw row arrays — so everything downstream (column
 * detection, matching) never has to care which format the pharmacist's old
 * system exported.
 */
export function parseImportFile(buffer, originalname) {
    const ext = String(originalname || '').toLowerCase().split('.').pop();

    if (ext === 'csv') {
        const text = buffer.toString('utf8');
        const parsed = Papa.parse(text, { skipEmptyLines: true });
        if (parsed.errors?.some((e) => e.type === 'Delimiter')) {
            throw new Error('Could not detect a delimiter in this CSV file.');
        }
        const [headers, ...rows] = parsed.data;
        return { headers: (headers || []).map((h) => String(h ?? '').trim()), rows };
    }

    if (ext === 'xlsx' || ext === 'xls') {
        const workbook = XLSX.read(buffer, { type: 'buffer' });
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) throw new Error('The workbook has no sheets.');
        const sheet = workbook.Sheets[firstSheetName];
        // header: 1 → array-of-arrays, matching the CSV shape above exactly.
        // raw: false asks for the display string over the internal serial,
        // but SheetJS only has one to give when the source cell actually
        // carries a cached, date-formatted string — a cell that was ever
        // "General"-formatted (common once a CSV has been round-tripped
        // through Excel) comes back as the bare numeric serial regardless.
        // parseImportDate() below is what actually reconciles this; nothing
        // here can guarantee a date string.
        const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
        const [headers, ...rows] = matrix;
        return { headers: (headers || []).map((h) => String(h ?? '').trim()), rows };
    }

    throw new Error('Unsupported file type. Upload a .csv, .xlsx, or .xls file.');
}

// ── Column auto-detection ───────────────────────────────────────────────────
// Order matters within each list: 'name' is checked before the others so a
// header like "Product Name" resolves to `name`, not by accident matching
// some other field's keyword first.
const FIELD_KEYWORDS = {
    name: ['name', 'medicine', 'drug', 'product'],
    price: ['price', 'rate', 'mrp', 'cost'],
    stock: ['stock', 'qty', 'quantity'],
    batch: ['batch', 'lot'],
    expiry: ['expiry', 'exp', 'expire', 'expiration'],
};

/**
 * { name, price, stock, batch, expiry } → each either the header string that
 * matched, or null if nothing in the file looked like that field. The
 * pharmacist corrects whatever this gets wrong before the match runs.
 */
export function detectColumns(headers) {
    const map = { name: null, price: null, stock: null, batch: null, expiry: null };
    const remaining = headers.map((h, i) => ({ header: h, index: i, lower: h.toLowerCase() }));

    for (const field of Object.keys(FIELD_KEYWORDS)) {
        const keywords = FIELD_KEYWORDS[field];
        const hit = remaining.find((col) => col.assigned !== true
            && keywords.some((kw) => col.lower.includes(kw)));
        if (hit) {
            map[field] = hit.header;
            hit.assigned = true; // a header already claimed by 'name' can't also become 'batch'
        }
    }
    return map;
}

export const TEMPLATE_CSV_HEADERS = ['Medicine Name', 'Price', 'Stock', 'Batch Number', 'Expiry Date'];
export const TEMPLATE_CSV = `${TEMPLATE_CSV_HEADERS.join(',')}\n`;

// ── Expiry date parsing ──────────────────────────────────────────────────────
// Excel hands back an expiry cell as one of three shapes depending on how
// the SOURCE cell happened to be formatted — not something a pharmacist
// chooses, and not something the file's extension predicts. A real export
// commonly mixes formats across rows in the same file:
//   - a bare numeric serial ("47227" — days since the Excel epoch), when the
//     cell was ever "General"-formatted rather than a real Date cell
//   - a date string with a stray midnight time component ("2029-01-16
//     00:00:00"), the single most common real-world artifact
//   - a plain ISO date ("2029-01-16")
// All three must land on the SAME calendar day, stored at UTC midnight — not
// midnight in the server's local timezone, which would shift the date by a
// day in either direction depending on where this process happens to run,
// and corrupt the FEFO expiry sort along with it.

// Days between Excel's day-1900 and the Unix epoch (1970-01-01), already
// correcting for Excel's fictitious 1900-02-29 (the well-known Lotus 1-2-3
// leap-year bug Excel preserved for compatibility) — this is the standard
// constant every serial-date conversion uses, not something derived per file.
const EXCEL_EPOCH_OFFSET_DAYS = 25569;

/**
 * One calendar date, in whichever of the three shapes above it arrives as,
 * normalised to a Date at UTC midnight. Returns null when nothing usable was
 * given — the caller decides what a missing expiry means, this only decides
 * what a PRESENT one means.
 */
export function parseImportDate(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return null;

    // Excel serial: a bare number (SheetJS can emit a fractional serial for
    // a cell that also carries a time of day, though an expiry never should).
    if (/^\d+(\.\d+)?$/.test(s)) {
        const serial = Number(s);
        if (Number.isFinite(serial) && serial > 0) {
            return new Date(Math.round((serial - EXCEL_EPOCH_OFFSET_DAYS) * 86400 * 1000));
        }
    }

    // A leading ISO date, with or without a trailing time component ("
    // 00:00:00" or a "T..." suffix). Reconstructed explicitly as UTC
    // midnight rather than passed to `new Date()` whole — "2029-01-16" alone
    // is UTC by the ECMAScript Date Time String Format, but "2029-01-16
    // 00:00:00" (a space, not a "T") is NOT a spec-conformant form and V8
    // parses it as LOCAL midnight, which is exactly the artifact this
    // function exists to strip out.
    const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})(?:[ T].*)?$/);
    if (isoMatch) {
        const d = new Date(`${isoMatch[1]}T00:00:00.000Z`);
        if (!Number.isNaN(d.getTime())) return d;
    }

    // Anything else (DD/MM/YYYY, "16 Jan 2029", ...) — read back whatever
    // calendar date the engine's own (locale/timezone-dependent) parser
    // decided on using its LOCAL getters, then re-anchor that same Y/M/D at
    // UTC midnight. Using the UTC getters here instead would be wrong: a
    // string like "01/16/2029" parses as LOCAL midnight, and reading it back
    // with getUTC* can land on the previous day west of UTC.
    const generic = new Date(s);
    if (!Number.isNaN(generic.getTime())) {
        return new Date(Date.UTC(generic.getFullYear(), generic.getMonth(), generic.getDate()));
    }

    return null;
}
