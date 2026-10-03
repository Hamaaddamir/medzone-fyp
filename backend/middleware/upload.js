import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';

const uploadsRoot = path.resolve('uploads');

const ensureDir = (dirPath) => {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
};

const imageFileFilter = (req, file, cb) => {
    const allowedExts = /\.(jpg|jpeg|png|webp|gif)$/i;
    if (file.originalname && allowedExts.test(file.originalname)) {
        return cb(null, true);
    }
    return cb(new Error('Only image files are allowed'));
};

const documentFileFilter = (req, file, cb) => {
    const allowedExts = /\.(jpg|jpeg|png|pdf)$/i;
    if (file.originalname && allowedExts.test(file.originalname)) {
        return cb(null, true);
    }
    return cb(new Error('Only image (jpg/jpeg/png) or PDF files are allowed'));
};

const buildStorage = (subDir) =>
    multer.diskStorage({
        destination: (req, file, cb) => {
            const targetDir = path.join(uploadsRoot, subDir);
            ensureDir(targetDir);
            cb(null, targetDir);
        },
        filename: (req, file, cb) => {
            const ext = path.extname(file.originalname) || '.jpg';
            const safeBase = path
                .basename(file.originalname, ext)
                .replace(/[^a-zA-Z0-9_-]/g, '-')
                .slice(0, 50);
            // The random suffix is not decoration. A `<base>-<timestamp>` name
            // collides whenever one multipart request carries two files with the
            // same original name, because every field is written in the same
            // millisecond — and the second silently overwrites the first. That is
            // easy to hit from a phone, where a gallery hands back six files all
            // called `image.jpg`; a rider's CNIC front and back would end up as
            // one image with no error anywhere.
            //
            // Stays within SAFE_UPLOAD_FILENAME's [a-zA-Z0-9_-] character class
            // (see server.js) so the guarded upload routes still serve these.
            const unique = crypto.randomBytes(4).toString('hex');
            cb(null, `${safeBase}-${Date.now()}-${unique}${ext.toLowerCase()}`);
        },
    });

const commonOptions = {
    fileFilter: imageFileFilter,
    limits: {
        fileSize: 5 * 1024 * 1024, // 5MB
    },
};

export const uploadChatImage = multer({
    storage: buildStorage('chat'),
    ...commonOptions,
});

export const uploadMedicineImage = multer({
    storage: buildStorage('medicines'),
    ...commonOptions,
});

export const uploadPharmacyPhotos = multer({
    storage: buildStorage('pharmacy'),
    ...commonOptions,
});

// ─── Document uploads (pharmacist verification) ────────────────────────────
// dest: uploads/documents/
// filename: userId_timestamp_originalname
// fileFilter: only jpg/jpeg/png/pdf
// limits: 5MB
export const uploadDocuments = multer({
    storage: buildStorage('documents'),
    fileFilter: documentFileFilter,
    limits: {
        fileSize: 5 * 1024 * 1024, // 5MB
    },
});

// ─── Prescription uploads (customer order verification) ───────────────────
// dest: uploads/prescriptions/
// fileFilter: only jpg/jpeg/png/pdf
// limits: 5MB
export const uploadPrescription = multer({
    storage: buildStorage('prescriptions'),
    fileFilter: documentFileFilter,
    limits: {
        fileSize: 5 * 1024 * 1024, // 5MB
    },
});

// ─── Weekly settlement proof (admin confirming a rider/pharmacy payout) ────
// dest: uploads/settlements/
// fileFilter: image only — it's a payment-app screenshot, never a PDF
// limits: 5MB
export const uploadSettlementProof = multer({
    storage: buildStorage('settlements'),
    ...commonOptions,
});

// ─── Bulk import file (Batch G1) ────────────────────────────────────────────
// Memory storage, not disk: routes/bulkImport.js parses the buffer straight
// into an ImportSession document and has no further use for the raw file, so
// there is nothing worth persisting to uploads/ the way an image or a
// prescription is.
const importFileFilter = (req, file, cb) => {
    const allowedExts = /\.(csv|xlsx|xls)$/i;
    if (file.originalname && allowedExts.test(file.originalname)) {
        return cb(null, true);
    }
    return cb(new Error('Only .csv, .xlsx, or .xls files are allowed'));
};

export const uploadImportFile = multer({
    storage: multer.memoryStorage(),
    fileFilter: importFileFilter,
    limits: {
        fileSize: 10 * 1024 * 1024, // 10MB
    },
});

