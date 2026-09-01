/**
 * Append-only enforcement for the money ledgers.
 *
 * The rider and pharmacy ledgers are audit records: a balance is always derived
 * by summing rows, so a row that can be edited after the fact makes every
 * derived figure unprovable. Correcting a mistake means writing an offsetting
 * row, which leaves the original visible.
 *
 * Enforced at the schema level rather than by simply not writing update routes —
 * a future route, a migration script or a console session would otherwise be one
 * `updateOne` away from silently rewriting history.
 *
 * Note this guards the QUERY middleware. Field-level `immutable: true` covers the
 * document path (`doc.amount = x; doc.save()`), so the ledgers use both.
 */

const MUTATING_QUERY_HOOKS = [
    'updateOne',
    'updateMany',
    'replaceOne',
    'findOneAndUpdate',
    'findOneAndReplace',
];

const DELETING_QUERY_HOOKS = [
    'deleteOne',
    'deleteMany',
    'findOneAndDelete',
    'findOneAndRemove',
];

/**
 * Refuse writes that would rewrite or remove existing ledger rows.
 *
 * @param {import('mongoose').Schema} schema
 * @param {string} label human-readable name for the error message
 * @param {object} [options]
 * @param {string[]} [options.allowedUpdatePaths] paths that MAY be updated after
 *   insert. Used only for workflow flags that carry no money — an update touching
 *   anything outside this list is still refused. Defaults to none.
 */
export function applyAppendOnly(schema, label, options = {}) {
    const allowed = new Set(options.allowedUpdatePaths || []);

    const refuseUpdate = function (next) {
        if (allowed.size > 0) {
            const update = this.getUpdate() || {};
            // Collect every path the update touches, across both the bare form
            // ({ field: value }) and every operator form ({ $set: { field } }).
            const touched = [];
            for (const [key, value] of Object.entries(update)) {
                if (key.startsWith('$')) {
                    touched.push(...Object.keys(value || {}));
                } else {
                    touched.push(key);
                }
            }
            if (touched.length > 0 && touched.every((path) => allowed.has(path))) {
                return next();
            }
        }

        return next(
            new Error(
                `${label} rows are append-only${allowed.size > 0
                    ? ` — only ${[...allowed].join(', ')} may be updated`
                    : ' and cannot be modified'}`
            )
        );
    };

    const refuseDelete = function (next) {
        return next(new Error(`${label} rows are append-only and cannot be deleted`));
    };

    MUTATING_QUERY_HOOKS.forEach((hook) => schema.pre(hook, refuseUpdate));
    DELETING_QUERY_HOOKS.forEach((hook) => schema.pre(hook, refuseDelete));

    // `Model.save()` on an already-persisted document.
    schema.pre('save', function (next) {
        if (this.isNew) return next();

        const modified = this.modifiedPaths();
        if (modified.length > 0 && modified.every((path) => allowed.has(path))) {
            return next();
        }

        return next(new Error(`${label} rows are append-only and cannot be modified`));
    });
}
