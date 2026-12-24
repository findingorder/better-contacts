import type { CardFileDialog } from "./api";

const choices: { value: CardFileDialog; label: string; description: string }[] = [
  { value: "app", label: "Better Contacts picker", description: "Shows PDFs and images as large thumbnails, the same on every computer." },
  { value: "system", label: "System file dialog", description: "Your computer’s usual dialog for opening files." },
];

export function CardSettings({ fileDialog, onFileDialogChange }: {
  fileDialog: CardFileDialog;
  onFileDialogChange: (fileDialog: CardFileDialog) => void;
}) {
  return <section className="contacts-settings-page" aria-labelledby="card-settings-heading">
    <div className="contacts-settings">
      <section className="settings-group">
        <h2 id="card-settings-heading">Business cards</h2>
        <div className="contacts-setting-label" id="card-file-dialog-label">Choose card scans with</div>
        <div className="card-settings-choices" role="radiogroup" aria-labelledby="card-file-dialog-label">
          {choices.map((choice) => <label key={choice.value} className={fileDialog === choice.value ? "selected" : undefined}>
            <input type="radio" name="card-file-dialog" value={choice.value} checked={fileDialog === choice.value}
              onChange={() => onFileDialogChange(choice.value)} />
            <span><strong>{choice.label}</strong><span>{choice.description}</span></span>
          </label>)}
        </div>
        <p className="card-settings-note">Used by New Contact from Card. The Better Contacts picker also has a button that opens the system dialog.</p>
      </section>
    </div>
  </section>;
}
