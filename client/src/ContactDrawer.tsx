import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, Star, Trash2, X } from "lucide-react";
import { addCardScan, createContact, fetchContact, readBusinessCard, updateContact, updateContactFavorite, type Contact, type ContactAddress, type ContactChanges, type ContactDetails, type ContactEmailAddress } from "./api";
import type { AvatarColor } from "./avatarPalette";
import { CardScans, ScanViewer } from "./CardScans";
import { ContactAvatar } from "./ContactAvatar";
import { emptyDetails, newContactId, type CardImport } from "./newContact";
import { cardPages } from "./scanImages";

type TextField = {
  [Key in keyof ContactChanges]-?: ContactChanges[Key] extends string | null | undefined ? Key : never;
}[keyof ContactChanges];

const nameFields = [
  ["displayName", "Display name"], ["givenName", "First name"], ["surname", "Last name"], ["middleName", "Middle name"],
  ["title", "Prefix"], ["generation", "Suffix"], ["initials", "Initials"], ["nickName", "Nickname"], ["fileAs", "File as"],
] as const;
const workFields = [
  ["companyName", "Company"], ["jobTitle", "Job title"], ["department", "Department"], ["profession", "Profession"],
  ["officeLocation", "Office location"], ["businessHomePage", "Website"], ["assistantName", "Assistant"], ["manager", "Manager"],
] as const;
const addressFields = [["homeAddress", "Home address"], ["businessAddress", "Work address"], ["otherAddress", "Other address"]] as const;
const postalFields = [["street", "Street"], ["city", "City"], ["state", "State or province"], ["postalCode", "Postal code"], ["countryOrRegion", "Country or region"]] as const;
const emailSlots = [["primaryEmailAddress", "Primary email"], ["secondaryEmailAddress", "Secondary email"], ["tertiaryEmailAddress", "Tertiary email"]] as const;
const emptyChanges: ContactChanges = {};


/** Outlook lists contacts by display name, so a new contact gets one from its name, company, or email. */
function withDisplayName(contact: ContactChanges): ContactChanges {
  if (contact.displayName?.trim()) return contact;
  const name = [contact.givenName, contact.middleName, contact.surname].map((part) => part?.trim()).filter(Boolean).join(" ");
  const displayName = name || contact.companyName?.trim() || contact.emailAddresses?.[0]?.address || null;
  return displayName ? { ...contact, displayName } : contact;
}
const emptyEmail: ContactEmailAddress = { name: "", address: "" };

function completeAddress(address?: ContactAddress | null): ContactAddress {
  return {
    street: address?.street ?? "", city: address?.city ?? "", state: address?.state ?? "",
    postalCode: address?.postalCode ?? "", countryOrRegion: address?.countryOrRegion ?? "",
  };
}

function contactUpdate(details: ContactDetails, changes: ContactChanges): ContactChanges {
  const update = { ...changes };
  const normalizeLines = (entries: string[]) => entries.map((entry) => entry.trim()).filter(Boolean);
  const normalizeEmail = (email?: ContactEmailAddress | null) => {
    const address = email?.address?.trim();
    return address ? { name: email?.name || null, address } : null;
  };
  const normalizeEmails = (emails: ContactEmailAddress[]) => emails.map(normalizeEmail).filter((email) => email !== null);

  for (const key of ["businessPhones", "homePhones", "imAddresses", "categories", "children"] as const) {
    if (update[key] === undefined) continue;
    update[key] = normalizeLines(update[key]);
    if (JSON.stringify(update[key]) === JSON.stringify(normalizeLines(details[key] ?? []))) delete update[key];
  }
  if (update.emailAddresses !== undefined) {
    update.emailAddresses = normalizeEmails(update.emailAddresses);
    if (JSON.stringify(update.emailAddresses) === JSON.stringify(normalizeEmails(details.emailAddresses ?? []))) delete update.emailAddresses;
  }
  for (const [key] of emailSlots) {
    if (update[key] === undefined) continue;
    update[key] = normalizeEmail(update[key]);
    if (JSON.stringify(update[key]) === JSON.stringify(normalizeEmail(details[key]))) delete update[key];
  }
  return update;
}

function isUnauthorized(error: unknown) {
  return error instanceof Error && error.message === "UNAUTHENTICATED";
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message !== "Failed to fetch" ? error.message : fallback;
}

export function ContactDrawer({ contact, cardImport, avatarColor, onClose, onSaved, onCreated, onFavoriteSaved, onUnauthenticated }: {
  contact?: Contact;
  /** With a new contact: the scanned card to fill it in from. */
  cardImport?: CardImport;
  avatarColor?: AvatarColor;
  onClose: () => void;
  onSaved: (contact: ContactDetails) => void;
  onCreated: (contact: ContactDetails) => void;
  onFavoriteSaved: (id: string, favorite: boolean) => void;
  onUnauthenticated: () => void;
}) {
  const [drafts, setDrafts] = useState(() => new Map<string, ContactChanges>());
  const [savingId, setSavingId] = useState<string>();
  const saving = useRef(false);
  const savingFavorite = useRef(false);
  const [pendingFavorite, setPendingFavorite] = useState<{ id: string; favorite: boolean }>();
  const [notice, setNotice] = useState<{ id: string; message: string }>();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const originRef = useRef<HTMLElement | null>(null);
  const isOpen = contact != null;

  useEffect(() => {
    if (!isOpen) return;
    originRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    headingRef.current?.focus({ preventScroll: true });
  }, [isOpen]);

  function closeDrawer() {
    if (originRef.current?.isConnected) originRef.current.focus({ preventScroll: true });
    onClose();
  }

  function changeDraft(id: string, draft: ContactChanges) {
    setDrafts((current) => {
      const next = new Map(current);
      if (Object.keys(draft).length) next.set(id, draft);
      else next.delete(id);
      return next;
    });
  }

  async function save(draftKey: string, details: ContactDetails, draft: ContactChanges, scans: readonly Blob[]) {
    if (saving.current) return;
    saving.current = true;
    setSavingId(details.id);
    try {
      if (details.id === newContactId) {
        const created = await createContact(withDisplayName(draft));
        // One at a time: the server keeps the contact's list of scans in a single record.
        let scanError: unknown;
        for (const scan of scans) {
          try { await addCardScan(created.id, scan); } catch (error) { scanError = error; break; }
        }
        changeDraft(draftKey, emptyChanges);
        onCreated(created);
        if (scanError) {
          if (isUnauthorized(scanError)) onUnauthenticated();
          else setNotice({ id: created.id, message: "The contact was created, but its card scan could not be saved. Add it again under Business card." });
        }
        return undefined;
      }
      // Outlook can regenerate the display name when another property changes.
      const updated = await updateContact(details.id, {
        ...(details.displayName != null ? { displayName: details.displayName } : {}),
        ...draft,
      });
      changeDraft(draftKey, emptyChanges);
      onSaved(updated);
      return updated;
    } finally {
      saving.current = false;
      setSavingId(undefined);
    }
  }

  if (!contact) return null;

  const personName = contact.displayName?.trim()
    || [contact.givenName?.trim(), contact.surname?.trim()].filter(Boolean).join(" ");
  const isNew = contact.id === newContactId;
  const drawerTitle = isNew ? "New contact" : personName || contact.companyName?.trim() || "Unnamed contact";
  const favorite = pendingFavorite?.id === contact.id ? pendingFavorite.favorite : contact.favorite === true;
  // Each card import gets its own form and draft, so a second card never mixes with the first.
  const editorKey = isNew && cardImport ? `${newContactId}:${cardImport.id}` : contact.id;

  async function toggleFavorite(id: string, nextFavorite: boolean) {
    if (savingFavorite.current) return;
    savingFavorite.current = true;
    setPendingFavorite({ id, favorite: nextFavorite });
    setNotice(undefined);
    try {
      const updated = await updateContactFavorite(id, nextFavorite);
      onFavoriteSaved(id, updated.favorite);
    } catch (error) {
      if (isUnauthorized(error)) onUnauthenticated();
      else setNotice({ id, message: errorMessage(error, "Could not update the favorite. Try again.") });
    } finally {
      savingFavorite.current = false;
      setPendingFavorite(undefined);
    }
  }

  return <aside className="contact-drawer" aria-labelledby="contact-drawer-title" onKeyDown={(event) => {
    if (event.key === "Escape") { event.stopPropagation(); closeDrawer(); }
  }}>
    <div className="contact-drawer-header">
      <div className="contact-drawer-heading">
        {avatarColor && !isNew && <ContactAvatar contact={contact} color={avatarColor} />}
        <h2 id="contact-drawer-title" tabIndex={-1} ref={headingRef}>{drawerTitle}</h2>
        {!isNew && <button type="button" className="contact-drawer-favorite" aria-label="Favorite contact" aria-pressed={favorite}
          title={favorite ? "Remove from favorites" : "Add to favorites"} aria-disabled={pendingFavorite != null}
          onClick={() => void toggleFavorite(contact.id, !favorite)}><Star size={17} aria-hidden="true" /></button>}
      </div>
      <button type="button" className="contact-drawer-close" aria-label="Close contact details" onClick={closeDrawer}><X size={19} /></button>
    </div>
    {notice?.id === contact.id && <div className="contact-editor-save-status" role="alert">{notice.message}</div>}
    <ContactEditor key={editorKey} contact={contact} cardImport={isNew ? cardImport : undefined} changes={drafts.get(editorKey) ?? emptyChanges}
      saving={savingId === contact.id} canSave={savingId == null} onChange={(draft) => changeDraft(editorKey, draft)}
      onSave={(details, draft, scans) => save(editorKey, details, draft, scans)} onUnauthenticated={onUnauthenticated} />
  </aside>;
}

function ContactEditor({ contact, cardImport, changes, saving, canSave, onChange, onSave, onUnauthenticated }: {
  contact: Contact;
  cardImport?: CardImport;
  changes: ContactChanges;
  saving: boolean;
  canSave: boolean;
  onChange: (draft: ContactChanges) => void;
  onSave: (details: ContactDetails, draft: ContactChanges, scans: readonly Blob[]) => Promise<ContactDetails | undefined>;
  onUnauthenticated: () => void;
}) {
  const isNew = contact.id === newContactId;
  const card = useCardImport(cardImport, onChange, onUnauthenticated);
  const [details, setDetails] = useState<ContactDetails | undefined>(isNew ? emptyDetails : undefined);
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [saveError, setSaveError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const fieldsRef = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    if (isNew) return;
    const controller = new AbortController();
    setLoadError(undefined);
    fetchContact(contact.id, controller.signal).then((result) => {
      if (!controller.signal.aborted) setDetails(result);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (isUnauthorized(error)) onUnauthenticated();
      else setLoadError(errorMessage(error, "Could not load the contact details."));
    });
    return () => controller.abort();
  }, [contact, attempt, isNew, onUnauthenticated]);

  if (!details) return <div className="contact-drawer-message">
    {loadError ? <><p role="alert">{loadError}</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></>
      : <p role="status">Loading contact details…</p>}
  </div>;

  const values = { ...details, ...changes };
  const update = contactUpdate(details, changes);
  const dirty = Object.keys(update).length > 0;
  const emails = values.emailAddresses ?? [];
  const namedEmails = emailSlots.filter(([field]) => {
    const original = details[field];
    return original?.address && !details.emailAddresses?.some((email) => email.address === original.address && email.name === original.name);
  });

  function change<Key extends keyof ContactChanges>(key: Key, value: ContactChanges[Key], original: ContactChanges[Key]) {
    const draft = { ...changes };
    if (JSON.stringify(value) === JSON.stringify(original)) delete draft[key];
    else draft[key] = value;
    onChange(draft);
    setSaved(false);
    setSaveError(undefined);
  }

  function textField(key: TextField, label: string, type = "text") {
    return <label key={key}>{label}<input type={type === "tel" ? "tel" : "text"} inputMode={type === "url" ? "url" : undefined}
      value={values[key] ?? ""} onChange={(event) => change(key, event.target.value, details?.[key] ?? "")} /></label>;
  }

  function linesField(key: "businessPhones" | "homePhones" | "imAddresses" | "categories" | "children", label: string) {
    return <label>{label}<textarea rows={2} value={values[key]?.join("\n") ?? ""} onChange={(event) => {
      const value = event.target.value;
      change(key, value ? value.split("\n") : [], details?.[key] ?? []);
    }} /></label>;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!details || !canSave || !dirty) return;
    setSaveError(undefined);
    try {
      const updated = await onSave(details, update, card.state?.pages.map((page) => page.scan) ?? []);
      if (updated) { setDetails(updated); setSaved(true); }
    } catch (error) {
      if (isUnauthorized(error)) onUnauthenticated();
      else setSaveError(errorMessage(error, "Could not save the contact. Try again."));
    }
  }

  return <form className="contact-editor" onSubmit={submit}>
    <fieldset className="contact-editor-body" disabled={saving || card.busy} tabIndex={-1} ref={fieldsRef}>
      <legend className="contact-editor-legend">Contact details</legend>
      {card.state && <ImportedCard state={card.state} onRemove={card.removePage} />}
      {!isNew && <CardScans contactId={contact.id} contactName={details.displayName?.trim() || "this contact"} onUnauthenticated={onUnauthenticated} />}
      <section className="contact-editor-group">
        <h3>Name</h3>
        <div className="contact-editor-fields">{nameFields.map(([key, label]) => textField(key, label))}</div>
      </section>
      <section className="contact-editor-group">
        <h3>Email and phone</h3>
        {emails.map((email, index) => <EmailFields key={index} label={`Email ${index + 1}`} email={email}
          onChange={(value) => change("emailAddresses", emails.map((entry, position) => position === index ? value : entry), details.emailAddresses ?? [])}
          onRemove={() => change("emailAddresses", emails.filter((_, position) => position !== index), details.emailAddresses ?? [])} />)}
        {namedEmails.map(([key, label]) => <EmailFields key={key} label={label} email={values[key] ?? emptyEmail}
          onChange={(value) => change(key, value.address || value.name ? value : null, details[key] ?? null)}
          onRemove={() => change(key, null, details[key] ?? null)} />)}
        <button type="button" className="contact-editor-add" onClick={() => change("emailAddresses", [...emails, emptyEmail], details.emailAddresses ?? [])}>
          <Plus size={14} /> Add email
        </button>
        <div className="contact-editor-fields">
          {textField("mobilePhone", "Mobile phone", "tel")}
          {linesField("businessPhones", "Work phones (one per line)")}
          {linesField("homePhones", "Home phones (one per line)")}
          {linesField("imAddresses", "Instant messaging (one per line)")}
        </div>
      </section>
      <section className="contact-editor-group">
        <h3>Work</h3>
        <div className="contact-editor-fields">{workFields.map(([key, label]) => textField(key, label, key === "businessHomePage" ? "url" : "text"))}</div>
      </section>
      <section className="contact-editor-group">
        <h3>Addresses</h3>
        {addressFields.map(([key, label]) => {
          const original = completeAddress(details[key]);
          const address = completeAddress(values[key]);
          return <details key={key} className="contact-editor-address" open={Object.values(original).some(Boolean) || Boolean(card.state?.fields?.[key]) || undefined}>
            <summary>{label}</summary>
            <div className="contact-editor-fields">{postalFields.map(([field, fieldLabel]) => {
              const update = (value: string) => change(key, { ...address, [field]: value }, original);
              return <label key={field} className={field === "street" ? "contact-editor-wide" : undefined}>{fieldLabel}
                {field === "street" ? <textarea rows={2} value={address[field] ?? ""} onChange={(event) => update(event.target.value)} />
                  : <input value={address[field] ?? ""} onChange={(event) => update(event.target.value)} />}
              </label>;
            })}</div>
          </details>;
        })}
      </section>
      <section className="contact-editor-group">
        <h3>Personal</h3>
        <div className="contact-editor-fields">
          <label>Birthday<input type="date" value={values.birthday?.slice(0, 10) ?? ""} onChange={(event) => {
            const date = event.target.value;
            change("birthday", date ? `${date}T00:00:00.000Z` : null, details.birthday ? `${details.birthday.slice(0, 10)}T00:00:00.000Z` : null);
          }} /></label>
          {textField("spouseName", "Partner or spouse")}
          {linesField("children", "Children (one per line)")}
          {linesField("categories", "Categories (one per line)")}
          <label className="contact-editor-wide">Notes<textarea rows={5} value={values.personalNotes ?? ""} onChange={(event) => change("personalNotes", event.target.value, details.personalNotes ?? "")} /></label>
        </div>
      </section>
      <details className="contact-editor-group contact-editor-address" open={Boolean(details.yomiGivenName || details.yomiSurname || details.yomiCompanyName) || undefined}>
        <summary>Phonetic names</summary>
        <div className="contact-editor-fields">
          {textField("yomiGivenName", "Phonetic first name")}{textField("yomiSurname", "Phonetic last name")}{textField("yomiCompanyName", "Phonetic company name")}
        </div>
      </details>
    </fieldset>
    <span className="contact-editor-save-status" role="status">{saved ? "Saved" : ""}</span>
    {dirty && <div className="contact-editor-actions">
      <div className="contact-editor-actions-clip">
        <footer className="contact-editor-footer">
          {saveError && <p role="alert" className="contact-editor-error">{saveError}</p>}
          <button type="button" disabled={saving} onClick={() => {
            onChange(emptyChanges);
            setSaveError(undefined);
            fieldsRef.current?.focus({ preventScroll: true });
          }}>Undo Changes</button>
          <button type="submit" disabled={!canSave}>{saving ? "Saving…" : isNew ? "Create contact" : "Save changes"}</button>
        </footer>
      </div>
    </div>}
  </form>;
}

function EmailFields({ label, email, onChange, onRemove }: {
  label: string;
  email: ContactEmailAddress;
  onChange: (email: ContactEmailAddress) => void;
  onRemove: () => void;
}) {
  return <div className="contact-editor-email">
    <label>{label}<input inputMode="email" value={email.address ?? ""} onChange={(event) => onChange({ name: email.name, address: event.target.value })} /></label>
    <label>Email display name<input value={email.name ?? ""} onChange={(event) => onChange({ name: event.target.value, address: email.address })} /></label>
    <button type="button" aria-label={`Remove ${label.toLowerCase()}`} onClick={onRemove}><X size={16} /></button>
  </div>;
}

interface ImportedPage {
  scan: Blob;
  /** An object URL for showing the scan before it is saved. */
  url: string;
}

interface CardImportState {
  status: "opening" | "reading" | "read" | "failed";
  fileName: string;
  pages: ImportedPage[];
  /** The fields read from the card. */
  fields?: ContactChanges;
  message?: string;
}

/** Opens a scanned card, has the AI model read it, and fills in the new contact's form with what it found. */
function useCardImport(cardImport: CardImport | undefined, onChange: (draft: ContactChanges) => void, onUnauthenticated: () => void) {
  const [state, setState] = useState<CardImportState | undefined>(() => cardImport && { status: "opening", fileName: cardImport.file.name, pages: [] });
  const callbacks = useRef({ onChange, onUnauthenticated });
  useEffect(() => { callbacks.current = { onChange, onUnauthenticated }; });

  useEffect(() => {
    if (!cardImport) return;
    const controller = new AbortController();
    const urls: string[] = [];
    const fileName = cardImport.file.name;
    const fillInYourself = "Fill in the details yourself.";
    void (async () => {
      let pages;
      try {
        pages = await cardPages(cardImport.file);
      } catch (error) {
        if (!controller.signal.aborted) setState({ status: "failed", fileName, pages: [], message: `${errorMessage(error, `Could not open ${fileName}.`)} ${fillInYourself}` });
        return;
      }
      if (controller.signal.aborted) return;
      const kept = pages.map(({ scan }) => {
        const url = URL.createObjectURL(scan);
        urls.push(url);
        return { scan, url };
      });
      setState({ status: "reading", fileName, pages: kept });
      try {
        const reading = await readBusinessCard(pages.map((page) => page.reading), controller.signal);
        if (controller.signal.aborted) return;
        const found = Object.keys(reading.contact).length > 0;
        if (found) callbacks.current.onChange(reading.contact);
        setState({
          status: found ? "read" : "failed", fileName, pages: kept, fields: reading.contact,
          message: !found ? `No contact details were found on the card. ${fillInYourself}`
            : reading.isBusinessCard ? "Check the details read from the card, then create the contact."
            : "This may not be a business card. Check the details read from it, then create the contact.",
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isUnauthorized(error)) { callbacks.current.onUnauthenticated(); return; }
        setState({ status: "failed", fileName, pages: kept, message: `${errorMessage(error, "The AI model could not read the card.")} ${fillInYourself}` });
      }
    })();
    return () => {
      controller.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [cardImport]);

  return {
    state,
    busy: state?.status === "opening" || state?.status === "reading",
    removePage: (url: string) => setState((current) => current && { ...current, pages: current.pages.filter((page) => page.url !== url) }),
  };
}

/** The scanned card a new contact is being made from. Its pages are saved with the contact when it is created. */
function ImportedCard({ state, onRemove }: { state: CardImportState; onRemove: (url: string) => void }) {
  const [viewing, setViewing] = useState<string>();
  const label = (index: number) => state.pages.length === 2 ? `${index ? "back" : "front"} of the business card` : "business card scan";
  const viewingIndex = state.pages.findIndex((page) => page.url === viewing);

  return <section className="contact-editor-group card-scans" aria-labelledby="card-import-title">
    <h3 id="card-import-title">Business card</h3>
    {(state.pages.length > 0 || state.status === "opening") && <div className="card-scans-grid">
      {state.pages.map((page, index) => <div className="card-scan" key={page.url}>
        <button type="button" className="card-scan-image" aria-label={`View ${label(index)}`} onClick={() => setViewing(page.url)}>
          <img src={page.url} alt="" />
        </button>
        <button type="button" className="card-scan-delete" aria-label={`Don't save the ${label(index)}`} title="Don't save this scan"
          onClick={() => onRemove(page.url)}><Trash2 size={14} /></button>
      </div>)}
      {state.status === "opening" && <div className="card-scan card-scan-uploading" role="status" aria-label={`Opening ${state.fileName}`}>
        <span className="contacts-spinner" aria-hidden="true" />
      </div>}
    </div>}
    {state.status === "reading" && <p className="card-scans-message card-import-reading" role="status">
      <span className="contacts-spinner" aria-hidden="true" />Reading the card…
    </p>}
    {state.message && <p className={`card-scans-message${state.status === "failed" ? " contact-editor-error" : ""}`}
      role={state.status === "failed" ? "alert" : "status"}>{state.message}</p>}
    {viewing && viewingIndex >= 0 && <ScanViewer src={viewing} label={label(viewingIndex)} onClose={() => setViewing(undefined)} />}
  </section>;
}
