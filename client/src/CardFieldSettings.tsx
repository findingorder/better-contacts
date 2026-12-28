import { cardFields, defaultCardFields } from "./cardFields";

/** Which fields the cards in the card view show: every field, in the order it appears on a card, with a check box. */
export function CardFieldSettings({ shown, onChange }: {
  /** The ids of the fields shown. */
  shown: readonly string[];
  onChange: (shown: readonly string[]) => void;
}) {
  // Kept in card order, whatever order they are checked in.
  const toggle = (field: string, on: boolean) =>
    onChange(cardFields.filter(({ id }) => id === field ? on : shown.includes(id)).map(({ id }) => id));
  return <section className="contacts-settings-page" aria-labelledby="card-field-settings-heading">
    <div className="contacts-settings">
      <section className="settings-group">
        <h2 id="card-field-settings-heading">Contact cards</h2>
        <div className="contacts-setting-label" id="card-fields-label">Show on each card</div>
        <div className="card-settings-choices card-field-choices" role="group" aria-labelledby="card-fields-label">
          <label className="selected">
            <input type="checkbox" checked disabled />
            <span><strong>Display name</strong><span>Always shown.</span></span>
          </label>
          {cardFields.map((field) => <label key={field.id} className={shown.includes(field.id) ? "selected" : undefined}>
            <input type="checkbox" checked={shown.includes(field.id)} onChange={(event) => toggle(field.id, event.target.checked)} />
            <span><strong>{field.label}</strong>{field.description && <span>{field.description}</span>}</span>
          </label>)}
        </div>
        <p className="card-settings-note">Fields are listed in the order they appear on a card. A card leaves out fields the contact has nothing in.</p>
        <p className="card-settings-note"><button type="button" className="ask-suggestion" onClick={() => onChange(defaultCardFields)} disabled={shown.join() === defaultCardFields.join()}>Reset to Default</button></p>
      </section>
    </div>
  </section>;
}
