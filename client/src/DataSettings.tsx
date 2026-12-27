/** Where Better Contacts keeps what it saves beyond the contacts' own fields: OneDrive, the mailbox, and this computer. */
export function DataSettings() {
  return <section className="contacts-settings-page" aria-labelledby="data-settings-heading">
    <div className="contacts-settings">
      <section className="settings-group">
        <h2 id="data-settings-heading">Where your data is kept</h2>
        <p className="data-settings-lead">
          Better Contacts has no servers of its own. Your contacts stay in Outlook, and what the app adds is kept in your
          own Microsoft account or on this computer.
        </p>
        <table className="data-settings-table">
          <thead><tr><th scope="col">Where</th><th scope="col">What</th></tr></thead>
          <tbody>
            <tr>
              <th scope="row">Your OneDrive, in the <strong>Apps › Better Contacts</strong> folder</th>
              <td>Business card scans, the original images that contact images were cropped from, and website icons</td>
            </tr>
            <tr>
              <th scope="row">Your mailbox, in a <strong>Better Contacts card scans</strong> folder</th>
              <td>Business card scans, only for accounts without OneDrive</td>
            </tr>
            <tr>
              <th scope="row">Hidden fields on each contact</th>
              <td>The LinkedIn profile, the list of the contact's card scans, and where its image came from</td>
            </tr>
            <tr>
              <th scope="row">Hidden fields on your Microsoft account</th>
              <td>These settings, so they follow you to other computers</td>
            </tr>
            <tr>
              <th scope="row">This computer only</th>
              <td>Your Microsoft sign-in, and your Claude or ChatGPT API key</td>
            </tr>
          </tbody>
        </table>
        <p className="card-settings-note">
          Deleting a contact here also deletes its card scans, its original image and its website icon. You can delete the
          Better Contacts folder in OneDrive at any time: the contacts and their images are not affected, but the card
          scans, the originals used by Adjust Cropping, and the website icons are lost.
        </p>
      </section>
    </div>
  </section>;
}
