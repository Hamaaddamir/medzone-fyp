/**
 * The one description block every medicine detail page uses.
 *
 * How much is known varies a lot — a verified salt entry, a general note about
 * the drug class, or nothing but what the pharmacist typed — but the way it
 * looks should not. A customer moving between two medicines in the same
 * catalogue should see the same visual language, with more or less detail in
 * it, rather than what feels like two different products.
 *
 * Three renders, and nothing is ever invented to fill a gap:
 *
 *   salt-exact   the full entry: description, ticked uses, side effects, the
 *                amber pregnancy box and the red warnings box.
 *   class-level  a general statement about the drug class. No uses, no side
 *                effects, no warning boxes, because none of that is known for
 *                this specific medicine. Labelled as general information.
 *   none         the pharmacist's own description in the same card, or a
 *                short note when there is not even that.
 *
 * An empty section is never rendered, even in the salt-exact case: a salt with
 * no recorded warnings shows no warnings box rather than an empty one.
 */
import './MedicineInfo.css';

function MedicineInfo({ salt, description }) {
  const isSaltExact = salt && salt.infoSource !== 'class-level';
  const isClassLevel = salt && salt.infoSource === 'class-level';

  if (isSaltExact) {
    return (
      <section className="mi">
        <p className="mi-description">{salt.description}</p>

        {salt.uses?.length > 0 && (
          <div className="mi-block">
            <h2>Uses</h2>
            <ul className="mi-uses">
              {salt.uses.map((u) => (
                <li key={u}><span className="mi-tick" aria-hidden="true">✓</span>{u}</li>
              ))}
            </ul>
          </div>
        )}

        {salt.sideEffects?.length > 0 && (
          <div className="mi-block">
            <h2>Side effects</h2>
            <ul className="mi-list">
              {salt.sideEffects.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </div>
        )}

        {salt.pregnancyWarning && (
          <div className="mi-box mi-box-amber" role="note">
            <h2>Pregnancy</h2>
            <p>{salt.pregnancyWarning}</p>
          </div>
        )}

        {salt.warnings?.length > 0 && (
          <div className="mi-box mi-box-red" role="note">
            <h2>Warnings</h2>
            <ul>{salt.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          </div>
        )}

        <p className="mi-footnote">
          General information only — always follow your doctor or pharmacist&apos;s advice.
        </p>
      </section>
    );
  }

  if (isClassLevel) {
    return (
      <section className="mi">
        <div className="mi-card">
          <p className="mi-description">{salt.description}</p>
        </div>
        <p className="mi-footnote">
          General information about this type of medicine, not about this
          product specifically. Ask your pharmacist for details.
        </p>
      </section>
    );
  }

  const written = String(description || '').trim();
  return (
    <section className="mi">
      <div className="mi-card">
        {written ? (
          <p className="mi-description">{written}</p>
        ) : (
          <p className="mi-description mi-muted">
            Detailed information for this medicine hasn&apos;t been added yet.
            Ask your pharmacist for details.
          </p>
        )}
      </div>
    </section>
  );
}


export default MedicineInfo;
