import { internationalPhoneFormats, usPhoneFormats, type InternationalPhoneFormat, type PhoneFormats, type UsPhoneFormat } from "./phoneNumbers";

/** How phone numbers are shown, chosen separately for U.S. and international numbers. */
export function PhoneSettings({ formats, onChange }: { formats: PhoneFormats; onChange: (formats: PhoneFormats) => void }) {
  return <section className="contacts-settings-page" aria-labelledby="phone-settings-heading">
    <div className="contacts-settings">
      <section className="settings-group">
        <h2 id="phone-settings-heading">Phone numbers</h2>
        <div className="phone-settings-formats">
          <label><span>U.S. numbers</span><select value={formats.us} onChange={(event) => onChange({ ...formats, us: event.target.value as UsPhoneFormat })}>
            {usPhoneFormats.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label><span>International numbers</span><select value={formats.international} onChange={(event) => onChange({ ...formats, international: event.target.value as InternationalPhoneFormat })}>
            {internationalPhoneFormats.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
        <p className="card-settings-note">
          Numbers are shown in these formats here, and stored in them in Outlook when you save a contact in Better Contacts. Contacts you don't save here keep their numbers as they are. The U.S. format also applies to Canada and other countries that use +1, and to ten-digit numbers with no country code. International numbers need their country code, such as +44; other numbers are left as they are.
        </p>
      </section>
    </div>
  </section>;
}
