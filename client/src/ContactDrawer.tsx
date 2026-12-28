import { useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ClipboardPaste, Copy, Crop, ExternalLink, Globe, ImageUp, Pencil, Plus, Sparkles, Star, Trash2, UserRoundSearch, X } from "lucide-react";
import { addCardScan, canLookUpPhoto, clipboardHasImage, clipboardImage, createContact, deleteContactPhoto, fetchContactImage, fetchContactOriginal, fetchPhotoOrigin, type FoundPhoto, type PhotoOrigin, type PhotoSource, applyLinkedInPicture, fetchContact, fetchWebsiteIcon, openWebAddress, readBusinessCard, refreshWebsiteIcon, websiteIconImage, updateContact, updateContactFavorite, type Contact, type CardScan, type ContactAddress, type ContactChanges, type ContactDetails, type ContactEmailAddress } from "./api";
import type { AvatarColor } from "./avatarPalette";
import { CardScans, ScanViewer } from "./CardScans";
import { ContactAvatar } from "./ContactAvatar";
import { avatarInitial } from "./avatarInitial";
import { cropOnThisStage, earlierStageMargin, initialPhoto, saveContactImage, stageMargin, wholeImageCrop, withExtendedBackground, withSuggestedCrop, withTransparentBackground } from "./contactPhoto";
import { ConfirmDialog, ContextMenu, type ContextMenuItem } from "./ContactMenus";
import { FindPhoto, NewContactPhoto } from "./PhotoFinder";
import { findAvatarImageQuestion } from "./askPrompts";
import { findImageEnabled } from "./features";
import { PhoneFormatsContext } from "./contactsContext";
import { formatPhone, type PhoneFormats } from "./phoneNumbers";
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
  ["officeLocation", "Office location"], ["businessHomePage", "Website"], ["assistantName", "Assistant"], ["manager", "Manager"], ["linkedIn", "LinkedIn profile"],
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

/**
 * The contact's phone numbers in the formats chosen in Settings, for those that differ from what will be saved, so a
 * saved contact's numbers are stored in Outlook as they are shown. Text that is not a complete phone number stays as it
 * is, and so do numbers whose format is "As stored in Outlook".
 */
function formattedPhones(details: ContactDetails, draft: ContactChanges, formats: PhoneFormats): ContactChanges {
  const phones: ContactChanges = {};
  const mobile = draft.mobilePhone !== undefined ? draft.mobilePhone : details.mobilePhone;
  if (mobile?.trim()) {
    const formatted = formatPhone(mobile, formats);
    if (formatted !== mobile) phones.mobilePhone = formatted;
  }
  for (const key of ["businessPhones", "homePhones"] as const) {
    const numbers = draft[key] ?? details[key] ?? [];
    const formatted = numbers.map((number) => number.trim()).filter(Boolean).map((number) => formatPhone(number, formats));
    if (JSON.stringify(formatted) !== JSON.stringify(numbers)) phones[key] = formatted;
  }
  return phones;
}

function isUnauthorized(error: unknown) {
  return error instanceof Error && error.message === "UNAUTHENTICATED";
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message !== "Failed to fetch" ? error.message : fallback;
}

export function ContactDrawer({ contact, cardImport, avatarColor, photoSources, pasteImageRequest, editRequest, agentName, findImagePrompt, onAskAgent, onClose, onSaved, onCreated, onFavoriteSaved, onCardScanChange, onPhotoSaved, onDuplicate, onDelete, onUnauthenticated }: {
  contact?: Contact;
  /** Raised to paste the clipboard's image onto the contact, as Paste Image does: from an image search in Ask Claude. */
  pasteImageRequest?: { contactId: string; count: number; found?: { image: Blob; page: string } };
  /** Raised to show this contact's form rather than its details to read: for a contact the AI agent created. */
  editRequest?: { contactId: string };
  /** The AI agent's name, Claude or ChatGPT, for the avatar menu's Ask Claude to Find Image. */
  agentName: string;
  /** The user's own wording of Ask {agent} to Find Image, from Settings; empty for the default. */
  findImagePrompt: string;
  /** Opens the Ask panel and asks the AI agent this question about the open contact. */
  onAskAgent: (question: string) => void;
  /** With a new contact: the scanned card to fill it in from. */
  cardImport?: CardImport;
  avatarColor?: AvatarColor;
  /** Where images are looked up for contacts without one; empty when looking is turned off. */
  photoSources: readonly PhotoSource[];
  onClose: () => void;
  onSaved: (contact: ContactDetails) => void;
  onCreated: (contact: ContactDetails) => void;
  onFavoriteSaved: (id: string, favorite: boolean) => void;
  /** The contact's first card scan, which the card view shows, after it was loaded or changed here. */
  onCardScanChange: (id: string, scanId: string | null) => void;
  /** An image was saved to the contact, so its avatars should load it. */
  onPhotoSaved: (id: string) => void;
  onDuplicate: (contact: Contact) => void;
  /** Asks to delete the contact; the caller confirms first. */
  onDelete: (contact: Contact) => void;
  onUnauthenticated: () => void;
}) {
  const phoneFormats = useContext(PhoneFormatsContext);
  const [drafts, setDrafts] = useState(() => new Map<string, ContactChanges>());
  // The contact being edited; the others open in view mode, with a pencil to edit them.
  const [editingKey, setEditingKey] = useState<string>();
  const [savingId, setSavingId] = useState<string>();
  const saving = useRef(false);
  const savingFavorite = useRef(false);
  const [pendingFavorite, setPendingFavorite] = useState<{ id: string; favorite: boolean }>();
  const [notice, setNotice] = useState<{ id: string; message: string }>();
  // Whether the open contact's avatar found an image, for the version of it shown.
  const [photoStatus, setPhotoStatus] = useState<{ key: string; hasPhoto: boolean }>();
  // Where the shown image came from, so Find a Different Image passes over the same one.
  const [origin, setOrigin] = useState<{ key: string; origin: Partial<PhotoOrigin> }>();
  const [avatarMenu, setAvatarMenu] = useState<{ x: number; y: number }>();
  const avatarMenuWasOpen = useRef(false);
  // Whether the clipboard held an image when the avatar menu opened: Paste Image is enabled only then.
  const [clipboardImageReady, setClipboardImageReady] = useState(false);
  // An image being opened to crop (Paste Image, Adjust Cropping), shown with a spinner until it is ready.
  const [photoOpening, setPhotoOpening] = useState<{ key: string; message: string }>();
  const [photoSearch, setPhotoSearch] = useState<{ id: number; key: string; initial?: FoundPhoto; skip?: Partial<PhotoOrigin> }>();
  const [photoDelete, setPhotoDelete] = useState<{ key: string; busy: boolean; error?: string }>();
  const [photoFileInput, setPhotoFileInput] = useState<HTMLInputElement | null>(null);
  // The icon kept for the open contact's website (its favicon), shown beside the website and offered as its image.
  const [websiteIcon, setWebsiteIcon] = useState<{ id: string; blob: Blob; url: string }>();
  const [websiteIconVersion, setWebsiteIconVersion] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const originRef = useRef<HTMLElement | null>(null);
  const isOpen = contact != null;

  useEffect(() => {
    if (!isOpen) return;
    originRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    headingRef.current?.focus({ preventScroll: true });
  }, [isOpen]);

  const contactId = contact?.id;
  useEffect(() => {
    if (!contactId || contactId === newContactId) return;
    const controller = new AbortController();
    let url: string | undefined;
    fetchWebsiteIcon(contactId, controller.signal).then((blob) => {
      if (controller.signal.aborted) return;
      if (!blob) { setWebsiteIcon((current) => current?.id === contactId ? undefined : current); return; }
      url = URL.createObjectURL(blob);
      setWebsiteIcon({ id: contactId, blob, url });
    }).catch(() => undefined);
    // Made and revoked here, so React's trial unmount in development cannot revoke an address still shown.
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [contactId, websiteIconVersion]);

  /** Fetches and keeps the icon of the website just saved, then shows it. A failure only leaves the icon out. */
  async function updateWebsiteIcon(id: string) {
    try {
      const found = await refreshWebsiteIcon(id);
      if (!found) setWebsiteIcon((current) => current?.id === id ? undefined : current);
      setWebsiteIconVersion((version) => version + 1);
    } catch (error) {
      if (isUnauthorized(error)) onUnauthenticated();
    }
  }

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

  async function save(draftKey: string, details: ContactDetails, edits: ContactChanges, scans: readonly Blob[], photo?: FoundPhoto) {
    if (saving.current) return;
    // Saved with its phone numbers in the formats chosen in Settings, even those that were not edited.
    const draft = { ...edits, ...formattedPhones(details, edits, phoneFormats) };
    saving.current = true;
    setSavingId(details.id);
    try {
      if (details.id === newContactId) {
        const created = await createContact(withDisplayName(draft));
        // One at a time: the server keeps the contact's list of scans in a single record.
        let scanError: unknown;
        let firstScanId: string | null = null;
        for (const scan of scans) {
          try { firstScanId ??= (await addCardScan(created.id, scan)).id; } catch (error) { scanError = error; break; }
        }
        let photoError: unknown;
        let photoVersion: number | undefined;
        if (photo && !scanError) {
          try { await saveContactImage(created.id, photo); photoVersion = Date.now(); } catch (error) { photoError = error; }
        }
        changeDraft(draftKey, emptyChanges);
        if (draft.businessHomePage?.trim()) void updateWebsiteIcon(created.id);
        if (draft.linkedIn?.trim() && photoVersion == null) void applyLinkedInPictureFor(created.id, "saved");
        onCreated({ ...created, cardScanId: firstScanId, photoVersion });
        if (scanError || photoError) {
          if (isUnauthorized(scanError ?? photoError)) onUnauthenticated();
          else setNotice({
            id: created.id,
            message: scanError ? "The contact was created, but its card scan could not be saved. Add it again under Business card."
              : "The contact was created, but its image could not be saved. Try Find Image again.",
          });
        }
        return undefined;
      }
      // Outlook can regenerate the display name when another property changes.
      const updated = await updateContact(details.id, {
        ...(details.displayName != null ? { displayName: details.displayName } : {}),
        ...draft,
      });
      changeDraft(draftKey, emptyChanges);
      setEditingKey((current) => current === draftKey ? undefined : current);
      if ("businessHomePage" in draft) void updateWebsiteIcon(details.id);
      if (draft.linkedIn?.trim()) void applyLinkedInPictureFor(details.id, "saved");
      onSaved(updated);
      return updated;
    } finally {
      saving.current = false;
      setSavingId(undefined);
    }
  }

  // Where the shown image came from, asked once it is known the contact has one (for Find a Different Image).
  const shownPhotoKey = contact && contact.id !== newContactId ? `${contact.id}:${contact.photoVersion ?? 0}` : undefined;
  const photoShown = shownPhotoKey != null && photoStatus?.key === shownPhotoKey && photoStatus.hasPhoto;
  useEffect(() => {
    if (!photoShown || !contact || !shownPhotoKey) return;
    const controller = new AbortController();
    fetchPhotoOrigin(contact.id, controller.signal)
      .then((found) => { if (!controller.signal.aborted) setOrigin({ key: shownPhotoKey, origin: found }); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [contact, photoShown, shownPhotoKey]);

  // A contact opened with a LinkedIn profile and no image of its own gets the profile's picture; the server passes
  // over one whose image the person removed, and asks LinkedIn about each profile once a session.
  const [linkedInOf, setLinkedInOf] = useState<{ id: string; address: string }>();
  const askedLinkedIn = useRef(new Set<string>());
  const openLinkedIn = contact && linkedInOf?.id === contact.id ? linkedInOf.address : "";
  const openPhotoKey = contact ? `${contact.id}:${contact.photoVersion ?? 0}` : "";
  const showsInitialOnly = photoStatus?.key === openPhotoKey && !photoStatus.hasPhoto;
  useEffect(() => {
    if (!contact || !openLinkedIn || !showsInitialOnly) return;
    const asked = `${contact.id} ${openLinkedIn}`;
    if (askedLinkedIn.current.has(asked)) return;
    askedLinkedIn.current.add(asked);
    void applyLinkedInPictureFor(contact.id, "opened");
    // Asks once for each contact and profile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contact?.id, openLinkedIn, showsInitialOnly]);

  async function applyLinkedInPictureFor(id: string, when: "saved" | "opened") {
    try {
      if (await applyLinkedInPicture(id, when)) onPhotoSaved(id);
    } catch { /* The contact keeps its initial. */ }
  }

  // Paste Image asked for from elsewhere (an image search in Ask Claude), for the contact open here.
  const handledPaste = useRef(pasteImageRequest?.count ?? 0);
  useEffect(() => {
    if (!pasteImageRequest || pasteImageRequest.count === handledPaste.current) return;
    handledPaste.current = pasteImageRequest.count;
    if (contact?.id === pasteImageRequest.contactId) void pasteImage(pasteImageRequest.found);
    // Runs for each new request only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pasteImageRequest]);

  useEffect(() => { if (editRequest) setEditingKey(editRequest.contactId); }, [editRequest]);

  if (!contact) return null;

  const personName = contact.displayName?.trim()
    || [contact.givenName?.trim(), contact.surname?.trim()].filter(Boolean).join(" ");
  const isNew = contact.id === newContactId;
  const photoKey = `${contact.id}:${contact.photoVersion ?? 0}`;
  const emailAddresses = contact.emailAddresses?.map((email) => email.address).filter((address): address is string => Boolean(address)) ?? [];
  const photoCompany = { name: contact.companyName, website: contact.businessHomePage };
  // The initial saved in place of a removed image counts as no image, should Outlook have changed it past knowing.
  const isPlaceholder = origin?.key === photoKey && origin.origin.source === "placeholder";
  const hasPhoto = photoStatus?.key === photoKey && photoStatus.hasPhoto && !isPlaceholder;
  const shownOrigin = hasPhoto && origin?.key === photoKey ? origin.origin : {};
  // The name to search for: first and last name when both are known, since a display name may be "Last, First".
  const searchName = [contact.givenName?.trim(), contact.surname?.trim()].filter(Boolean).join(" ") || contact.displayName?.trim() || "";
  const canFindPhoto = findImageEnabled && canLookUpPhoto(emailAddresses, photoSources, photoCompany, searchName);
  const drawerTitle = isNew ? "New contact" : personName || contact.companyName?.trim() || "Unnamed contact";
  const favorite = pendingFavorite?.id === contact.id ? pendingFavorite.favorite : contact.favorite === true;
  // Each card import gets its own form and draft, so a second card never mixes with the first.
  const editorKey = isNew && cardImport ? `${newContactId}:${cardImport.id}` : contact.id;
  const shownWebsiteIcon = websiteIcon?.id === contact.id ? websiteIcon : undefined;
  // A new contact is always being edited, and so is one with unsaved changes, so they are not hidden.
  const hasDraft = drafts.has(editorKey);
  const editing = isNew || editingKey === editorKey || hasDraft;

  function startPhotoSearch(initial?: FoundPhoto, skip?: Partial<PhotoOrigin>) {
    setNotice(undefined);
    // A new id each time, so choosing it again starts a new search.
    setPhotoSearch((current) => ({ id: (current?.id ?? 0) + 1, key: photoKey, initial, skip }));
  }

  /**
   * Opens the contact's image to crop again: the original it was cut from, kept in OneDrive, with the crop and
   * background chosen before; or, for an image saved without one, the saved image itself.
   */
  async function adjustCropping() {
    if (!contact) return;
    setNotice(undefined);
    setPhotoSearch(undefined);
    setPhotoOpening({ key: photoKey, message: "Opening the image…" });
    try {
      const origin = await fetchPhotoOrigin(contact.id);
      const settings = origin.original ? origin.settings ?? {} : {};
      const image = origin.original ? await fetchContactOriginal(contact.id) : await fetchContactImage(contact);
      const source = origin.source && origin.source !== "placeholder" ? origin.source : "file";
      let photo = await withSuggestedCrop({ image, source, page: "", foundFor: origin.domain ?? "the contact’s current image", current: true });
      const margin = stageMargin / (1 + 2 * stageMargin);
      const saved = settings.crop && cropOnThisStage(settings.crop, settings.margin ?? earlierStageMargin);
      photo = { ...photo, crop: saved ?? photo.crop ?? { x: margin, y: margin, size: 1 - 2 * margin },
        background: settings.background ?? photo.background };
      if (settings.transparent) photo = await withTransparentBackground(photo);
      if (settings.extend) photo = await withExtendedBackground(photo);
      startPhotoSearch(photo);
    } catch (error) {
      if (isUnauthorized(error)) onUnauthenticated();
      else setNotice({ id: contact.id, message: errorMessage(error, "Could not load the contact’s image. Try again.") });
    } finally {
      setPhotoOpening(undefined);
    }
  }

  async function applyPhotoFile(file: File) {
    if (!contact) return;
    setNotice(undefined);
    try {
      // A picture that is not square is shown whole to choose the part to use.
      const picture = await withSuggestedCrop({ image: file, source: "file", page: "", foundFor: file.name });
      if (picture.crop) { startPhotoSearch(picture); return; }
      await saveContactImage(contact.id, picture);
      onPhotoSaved(contact.id);
    } catch (error) {
      if (isUnauthorized(error)) onUnauthenticated();
      else setNotice({ id: contact.id, message: errorMessage(error, "Could not use that picture. Choose a JPEG, PNG, or WebP image.") });
    }
  }

  async function confirmPhotoDelete() {
    if (!contact || !photoDelete || photoDelete.busy) return;
    setPhotoDelete({ ...photoDelete, busy: true, error: undefined });
    try {
      const color = avatarColor ?? { background: "#6b7280", foreground: "#ffffff" };
      await deleteContactPhoto(contact.id, () => initialPhoto(avatarInitial(contact), color.background, color.foreground));
      setPhotoDelete(undefined);
      onPhotoSaved(contact.id);
    } catch (error) {
      if (isUnauthorized(error)) { setPhotoDelete(undefined); onUnauthenticated(); return; }
      setPhotoDelete({ key: photoKey, busy: false, error: errorMessage(error, "Could not delete the image. Try again.") });
    }
  }

  /** Paste Image: the image on the clipboard, such as one copied from a web page with Copy Image, opened to crop. */
  /** Opens the image on the clipboard, or one the AI agent found on the web, to crop and save. */
  async function pasteImage(found?: { image: Blob; page: string }) {
    if (!contact) return;
    const id = contact.id;
    setNotice(undefined);
    setPhotoSearch(undefined);
    setPhotoOpening({ key: photoKey, message: found ? "Opening the image…" : "Pasting the image…" });
    try {
      const photo = await withSuggestedCrop(found
        ? { image: found.image, source: "web", kind: "person", page: found.page, foundFor: "an image the AI agent found" }
        : { image: await clipboardImage(), source: "file", page: "", foundFor: "a pasted image" });
      startPhotoSearch({ ...photo, crop: photo.crop ?? wholeImageCrop() });
    } catch (error) {
      setNotice({ id, message: errorMessage(error, "Could not use the image on the clipboard. Copy the image again and try again.") });
    } finally {
      setPhotoOpening(undefined);
    }
  }

  /** Opens the website's icon to crop and save as the contact's image, redrawn larger by the AI agent if it is small. */
  async function applyWebsiteIcon() {
    if (!contact || !shownWebsiteIcon) return;
    const id = contact.id;
    const website = contact.businessHomePage?.trim() ?? "";
    const page = /^https?:\/\//i.test(website) ? website : website ? `https://${website}` : "";
    setNotice(undefined);
    setPhotoSearch(undefined);
    setPhotoOpening({ key: photoKey, message: "Redrawing the website’s icon…" });
    try {
      const image = await websiteIconImage(id);
      const photo = await withSuggestedCrop({ image, source: "logo", kind: "logo", page, foundFor: website || "the website’s icon" });
      startPhotoSearch({ ...photo, crop: photo.crop ?? wholeImageCrop() });
    } catch (error) {
      if (isUnauthorized(error)) onUnauthenticated();
      else setNotice({ id, message: errorMessage(error, "Could not open the website’s icon.") });
    } finally {
      setPhotoOpening(undefined);
    }
  }

  /** Opens the avatar menu, and asks whether the clipboard holds an image, so Paste Image is enabled only then. */
  function openAvatarMenu(x: number, y: number) {
    setAvatarMenu({ x, y });
    setClipboardImageReady(false);
    void clipboardHasImage().then(setClipboardImageReady);
  }

  function avatarMenuItems(): ContextMenuItem[] {
    const items: ContextMenuItem[] = [];
    if (hasPhoto) {
      items.push({ id: "crop", label: "Adjust Cropping", icon: <Crop size={14} />, onSelect: () => void adjustCropping() });
      if (canFindPhoto) {
        items.push({ id: "find", label: "Find a Different Image", icon: <UserRoundSearch size={14} />, onSelect: () => startPhotoSearch(undefined, shownOrigin) });
      }
    } else if (canFindPhoto) {
      items.push({ id: "find", label: "Find Image", icon: <UserRoundSearch size={14} />, onSelect: () => startPhotoSearch() });
    }
    items.push({ id: "file", label: "Choose Image File…", icon: <ImageUp size={14} />, onSelect: () => photoFileInput?.click() });
    items.push({ id: "paste", label: "Paste Image", icon: <ClipboardPaste size={14} />, disabled: !clipboardImageReady, onSelect: () => void pasteImage() });
    items.push({ id: "favicon", label: "Use Website Favicon", icon: <Globe size={14} />, disabled: !shownWebsiteIcon, onSelect: () => void applyWebsiteIcon() });
    items.push({ id: "ask", label: `Ask ${agentName} to Find Image`, icon: <Sparkles size={14} />, onSelect: () => { if (contact) onAskAgent(findAvatarImageQuestion(contact, findImagePrompt)); } });
    if (hasPhoto) {
      items.push("separator", { id: "delete", label: "Delete Avatar Image…", icon: <Trash2 size={14} />, danger: true,
        onSelect: () => setPhotoDelete({ key: photoKey, busy: false }) });
    }
    return items;
  }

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
        {avatarColor && !isNew && <button type="button" className="contact-drawer-avatar" title="Image options"
          aria-label="Contact image options" aria-haspopup="menu" aria-expanded={Boolean(avatarMenu)}
          // A click on the avatar while its menu is open closes it, rather than opening it again.
          onPointerDown={() => { avatarMenuWasOpen.current = Boolean(avatarMenu); }}
          onClick={(event) => {
            if (avatarMenuWasOpen.current) { avatarMenuWasOpen.current = false; return; }
            // A mouse click opens the menu where it was made; Enter or Space, below the avatar.
            const box = event.currentTarget.getBoundingClientRect();
            if (event.detail > 0) openAvatarMenu(event.clientX, event.clientY); else openAvatarMenu(box.left, box.bottom + 4);
          }}
          onContextMenu={(event) => { event.preventDefault(); openAvatarMenu(event.clientX, event.clientY); }}
          onKeyDown={(event) => {
            if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
            event.preventDefault();
            const box = event.currentTarget.getBoundingClientRect();
            openAvatarMenu(box.left, box.bottom + 4);
          }}>
          <ContactAvatar contact={contact} color={avatarColor} onPhotoStatus={(found) => setPhotoStatus({ key: photoKey, hasPhoto: found })} />
        </button>}
        <h2 id="contact-drawer-title" tabIndex={-1} ref={headingRef}>{drawerTitle}</h2>
      </div>
      <div className="contact-drawer-header-actions">
        {!isNew && <button type="button" className="contact-drawer-edit" aria-label="Edit contact" aria-pressed={editing}
          disabled={editing && hasDraft} title={!editing ? "Edit" : hasDraft ? "Save or cancel your changes first" : "Stop editing"}
          onClick={() => setEditingKey(editing ? undefined : editorKey)}><Pencil size={17} /></button>}
        <button type="button" className="contact-drawer-close" aria-label="Close contact details" onClick={closeDrawer}><X size={19} /></button>
      </div>
    </div>
    {notice?.id === contact.id && <div className="contact-editor-save-status" role="alert">{notice.message}</div>}
    {photoOpening?.key === photoKey && <div className="photo-picker" role="status">
      <div className="photo-finder"><span className="photo-picker-looking"><span className="contacts-spinner" aria-hidden="true" />{photoOpening.message}</span></div>
    </div>}
    {photoSearch?.key === photoKey && <FindPhoto key={photoSearch.id} contactId={contact.id} initial={photoSearch.initial} skip={photoSearch.skip} emails={emailAddresses}
      person={{ name: searchName, jobTitle: contact.jobTitle }} company={photoCompany} sources={photoSources} onSaved={() => onPhotoSaved(contact.id)}
      onClose={() => setPhotoSearch(undefined)} onUnauthenticated={onUnauthenticated} />}
    {avatarMenu && <ContextMenu x={avatarMenu.x} y={avatarMenu.y} label="Contact image" items={avatarMenuItems()} onClose={() => setAvatarMenu(undefined)} />}
    {photoDelete?.key === photoKey && <ConfirmDialog title="Delete this contact’s image?"
      message="The contact’s initial is shown instead of the image, here and in Outlook." confirmLabel="Delete" busyLabel="Deleting…"
      busy={photoDelete.busy} error={photoDelete.error} onConfirm={() => void confirmPhotoDelete()} onCancel={() => setPhotoDelete(undefined)} />}
    <input ref={setPhotoFileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void applyPhotoFile(file);
    }} />
    <ContactEditor key={editorKey} contact={contact} onDetails={(loaded) => setLinkedInOf({ id: loaded.id, address: loaded.linkedIn?.trim() ?? "" })} websiteIconUrl={shownWebsiteIcon?.url} editing={editing} onStopEditing={() => setEditingKey(undefined)} cardImport={isNew ? cardImport : undefined} changes={drafts.get(editorKey) ?? emptyChanges}
      saving={savingId === contact.id} canSave={savingId == null} onChange={(draft) => changeDraft(editorKey, draft)}
      photoSources={photoSources} onSave={(details, draft, scans, photo) => save(editorKey, details, draft, scans, photo)} onDuplicate={() => onDuplicate(contact)}
      favorite={isNew ? undefined : { on: favorite, pending: pendingFavorite != null, toggle: () => void toggleFavorite(contact.id, !favorite) }}
      onDelete={() => onDelete(contact)} onCardScansChange={(scans) => onCardScanChange(contact.id, scans[0]?.id ?? null)}
      onUnauthenticated={onUnauthenticated} />
  </aside>;
}

function ContactEditor({ contact, onDetails, websiteIconUrl, editing, onStopEditing, cardImport, changes, saving, canSave, favorite, photoSources, onChange, onSave, onDuplicate, onDelete, onCardScansChange, onUnauthenticated }: {
  contact: Contact;
  /** Called with the contact's details once they are loaded, and again after each save. */
  onDetails: (details: ContactDetails) => void;
  /** The website's icon, shown beside it when the details are read. */
  websiteIconUrl?: string;
  /** Whether the form is shown, or the contact's details to read. */
  editing: boolean;
  onStopEditing: () => void;
  cardImport?: CardImport;
  changes: ContactChanges;
  saving: boolean;
  canSave: boolean;
  /** The favorite star beside the Name heading; left out for a contact not yet created. */
  favorite?: { on: boolean; pending: boolean; toggle: () => void };
  onChange: (draft: ContactChanges) => void;
  photoSources: readonly PhotoSource[];
  onSave: (details: ContactDetails, draft: ContactChanges, scans: readonly Blob[], photo?: FoundPhoto) => Promise<ContactDetails | undefined>;
  onDuplicate: () => void;
  onDelete: () => void;
  onCardScansChange: (scans: readonly CardScan[]) => void;
  onUnauthenticated: () => void;
}) {
  const isNew = contact.id === newContactId;
  const [newPhoto, setNewPhoto] = useState<FoundPhoto>();
  const card = useCardImport(cardImport, onChange, onUnauthenticated);
  const [details, setDetails] = useState<ContactDetails | undefined>(isNew ? emptyDetails : undefined);
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [saveError, setSaveError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const fieldsRef = useRef<HTMLFieldSetElement>(null);
  // The latest onDetails, so loading does not start again each time the parent draws a new one.
  const detailsLoaded = useRef(onDetails);
  useEffect(() => { detailsLoaded.current = onDetails; });

  useEffect(() => {
    if (isNew) return;
    const controller = new AbortController();
    setLoadError(undefined);
    fetchContact(contact.id, controller.signal).then((result) => {
      if (!controller.signal.aborted) { setDetails(result); detailsLoaded.current(result); }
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
      const updated = await onSave(details, update, card.state?.pages.map((page) => page.scan) ?? [], isNew ? newPhoto : undefined);
      if (updated) { setDetails(updated); setSaved(true); onDetails(updated); }
    } catch (error) {
      if (isUnauthorized(error)) onUnauthenticated();
      else setSaveError(errorMessage(error, "Could not save the contact. Try again."));
    }
  }

  const manage = !isNew && <div className="contact-editor-group contact-editor-manage">
    {/* A duplicate copies the saved contact, so unsaved changes would be left out of it. */}
    <button type="button" disabled={dirty} title={dirty ? "Save or undo your changes first" : undefined} onClick={onDuplicate}>
      <Copy size={14} aria-hidden="true" /> Duplicate
    </button>
    <button type="button" className="danger" onClick={onDelete}><Trash2 size={14} aria-hidden="true" /> Delete…</button>
  </div>;
  const favoriteButton = favorite && <button type="button" className="contact-drawer-favorite" aria-label="Favorite contact" aria-pressed={favorite.on}
    title={favorite.on ? "Remove from favorites" : "Add to favorites"} aria-disabled={favorite.pending}
    onClick={() => { if (!favorite.pending) favorite.toggle(); }}><Star size={17} aria-hidden="true" /></button>;

  if (!editing) return <div className="contact-editor contact-view">
    <div className="contact-editor-body">
      <CardScans contactId={contact.id} contactName={details.displayName?.trim() || "this contact"} hasScans={Boolean(contact.cardScanId)} onScansChange={onCardScansChange}
        onUnauthenticated={onUnauthenticated} />
      <ContactView details={details} favoriteButton={favoriteButton} websiteIconUrl={websiteIconUrl} />
      {manage}
    </div>
    <span className="contact-editor-save-status" role="status">{saved ? "Saved" : ""}</span>
  </div>;

  return <form className="contact-editor" onSubmit={submit}>
    <fieldset className="contact-editor-body" disabled={saving || card.busy} tabIndex={-1} ref={fieldsRef}>
      <legend className="contact-editor-legend">Contact details</legend>
      {card.state && <ImportedCard state={card.state} onRemove={card.removePage} />}
      {findImageEnabled && isNew && photoSources.length > 0 && <NewContactPhoto emails={emails.map((email) => email.address ?? "")}
        person={[values.givenName?.trim(), values.surname?.trim()].filter(Boolean).join(" ") || values.displayName?.trim() || ""}
        company={{ name: values.companyName, website: values.businessHomePage }} sources={photoSources} onChange={setNewPhoto} />}
      {!isNew && <CardScans contactId={contact.id} contactName={details.displayName?.trim() || "this contact"} hasScans={Boolean(contact.cardScanId)} onScansChange={onCardScansChange}
        onUnauthenticated={onUnauthenticated} />}
      <section className="contact-editor-group">
        <div className="contact-editor-heading">
          <h3>Name</h3>
          {favoriteButton}
        </div>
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
        <div className="contact-editor-fields">{workFields.map(([key, label]) => textField(key, label, key === "businessHomePage" || key === "linkedIn" ? "url" : "text"))}
          <button type="button" className="contact-editor-linkedin-search" onClick={() => void openWebAddress(linkedInSearch(values))}>
            <ExternalLink size={14} /> Search LinkedIn in Browser
          </button>
        </div>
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
      {manage}
    </fieldset>
    <span className="contact-editor-save-status" role="status">{saved ? "Saved" : ""}</span>
    {(dirty || !isNew) && <div className="contact-editor-actions">
      <div className="contact-editor-actions-clip">
        <footer className="contact-editor-footer">
          {saveError && <p role="alert" className="contact-editor-error">{saveError}</p>}
          <button type="button" disabled={saving} onClick={() => {
            onChange(emptyChanges);
            setSaveError(undefined);
            if (isNew) fieldsRef.current?.focus({ preventScroll: true });
            else onStopEditing();
          }}>{isNew ? "Undo Changes" : "Cancel"}</button>
          <button type="submit" disabled={!canSave || !dirty}>{saving ? "Saving…" : isNew ? "Create Contact" : "Save Changes"}</button>
        </footer>
      </div>
    </div>}
  </form>;
}

/** A contact's details to read: only the fields filled in, grouped as in the form. */
function ContactView({ details, favoriteButton, websiteIconUrl }: { details: ContactDetails; favoriteButton: ReactNode; websiteIconUrl?: string }) {
  const phoneFormats = useContext(PhoneFormatsContext);
  type Row = [label: string, value: ReactNode];
  const text = (value?: string | null) => value?.trim() || undefined;
  const filled = (rows: Array<[string, ReactNode | undefined]>) => rows.filter((row): row is Row => row[1] !== undefined && row[1] !== "");
  const lines = (values?: string[] | null) => values?.map((value) => value.trim()).filter(Boolean) ?? [];

  const emailText = (email?: ContactEmailAddress | null) => {
    const address = email?.address?.trim();
    if (!address) return undefined;
    const name = email?.name?.trim();
    return name && name !== address ? `${name} <${address}>` : address;
  };
  const listed = details.emailAddresses ?? [];
  const emails: Row[] = [
    ...listed.map((email, index): [string, string | undefined] => [listed.length > 1 ? `Email ${index + 1}` : "Email", emailText(email)]),
    ...emailSlots.filter(([key]) => !listed.some((email) => email.address === details[key]?.address))
      .map(([key, label]): [string, string | undefined] => [label, emailText(details[key])]),
  ].filter((row): row is [string, string] => row[1] !== undefined);
  const phones = filled([
    ["Mobile phone", formatPhone(text(details.mobilePhone) ?? "", phoneFormats) || undefined],
    ...lines(details.businessPhones).map((phone): [string, string] => ["Work phone", formatPhone(phone, phoneFormats)]),
    ...lines(details.homePhones).map((phone): [string, string] => ["Home phone", formatPhone(phone, phoneFormats)]),
    ...lines(details.imAddresses).map((address): [string, string] => ["Instant messaging", address]),
  ]);
  const website = text(details.businessHomePage);
  const linkedIn = text(details.linkedIn);
  const work = filled(workFields.map(([key, label]) => [label, key === "businessHomePage" && website
    ? <button key="website" type="button" className="contact-view-link" onClick={() => void openWebAddress(/^https?:\/\//i.test(website) ? website : `https://${website}`)}>
      {websiteIconUrl && <img className="contact-view-favicon" src={websiteIconUrl} alt="" />}{website}<ExternalLink size={11} aria-hidden="true" /></button>
    : key === "linkedIn" && linkedIn
    ? <button key="linkedIn" type="button" className="contact-view-link" onClick={() => void openWebAddress(linkedIn)}>
      {linkedIn.replace(/^https:\/\/(www\.)?/i, "")}<ExternalLink size={11} aria-hidden="true" /></button>
    : text(details[key])]));
  const addresses = filled(addressFields.map(([key, label]) => {
    const address = details[key];
    const cityLine = [[address?.city, address?.state].map(text).filter(Boolean).join(", "), text(address?.postalCode)].filter(Boolean).join(" ");
    const parts = [text(address?.street), cityLine, text(address?.countryOrRegion)].filter(Boolean);
    return [label, parts.length ? parts.join("\n") : undefined];
  }));
  const birthday = details.birthday ? new Date(`${details.birthday.slice(0, 10)}T00:00:00Z`) : undefined;
  const personal = filled([
    ["Birthday", birthday && !Number.isNaN(birthday.getTime()) ? birthday.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) : undefined],
    ["Partner or spouse", text(details.spouseName)],
    ["Children", lines(details.children).join(", ") || undefined],
    ["Categories", lines(details.categories).join(", ") || undefined],
  ]);
  const notes = text(details.personalNotes);
  const names = filled(nameFields.filter(([key]) => key !== "displayName").map(([key, label]) => [label, text(details[key])]));
  const phonetic = filled([["Phonetic first name", text(details.yomiGivenName)], ["Phonetic last name", text(details.yomiSurname)], ["Phonetic company name", text(details.yomiCompanyName)]]);
  const anything = [names, emails, phones, work, addresses, personal, phonetic].some((rows) => rows.length > 0) || Boolean(notes);

  const fields = (rows: Row[]) => <dl className="contact-view-fields">{rows.map(([label, value], index) =>
    <div key={`${label}-${index}`}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
  return <>
    <section className="contact-editor-group">
      <div className="contact-editor-heading"><h3>Name</h3>{favoriteButton}</div>
      {names.length > 0 ? fields(names) : <p className="contact-view-empty">{details.displayName?.trim() || "No name"}</p>}
    </section>
    {(emails.length > 0 || phones.length > 0) && <section className="contact-editor-group"><h3>Email and phone</h3>{fields([...emails, ...phones])}</section>}
    {work.length > 0 && <section className="contact-editor-group"><h3>Work</h3>{fields(work)}</section>}
    {addresses.length > 0 && <section className="contact-editor-group"><h3>Addresses</h3>{fields(addresses)}</section>}
    {(personal.length > 0 || notes) && <section className="contact-editor-group"><h3>Personal</h3>
      {personal.length > 0 && fields(personal)}
      {notes && <div className="contact-view-notes"><span>Notes</span><p>{withLinks(notes)}</p></div>}
    </section>}
    {phonetic.length > 0 && <section className="contact-editor-group"><h3>Phonetic names</h3>{fields(phonetic)}</section>}
    {!anything && <p className="contact-view-empty">No other details. Click the pencil to add some.</p>}
  </>;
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

/** Opens a scanned card, has the AI agent read it, and fills in the new contact's form with what it found. */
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
        setState({ status: "failed", fileName, pages: kept, message: `${errorMessage(error, "The AI agent could not read the card.")} ${fillInYourself}` });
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

  // A new contact's card is what it is being filled in from, so the section starts open; it can still be closed.
  return <details className="contact-editor-group card-scans" open>
    <summary><h3>Business card</h3></summary>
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
  </details>;
}

/** LinkedIn's people search for the contact's name and company, opened in the user's own browser. */
function linkedInSearch(contact: ContactChanges) {
  const name = contact.displayName?.trim() || [contact.givenName, contact.surname].map((part) => part?.trim()).filter(Boolean).join(" ");
  const keywords = [name, contact.companyName?.trim()].filter(Boolean).join(" ");
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(keywords)}`;
}

/** Domain endings a bare web address in text may have ("researchgate.net", "lau.edu.lb"): common ones only, so that
 * file names such as report.pdf or node.js are not taken for web addresses. */
const webDomainEndings = "com|net|org|edu|gov|mil|int|info|biz|name|pro|io|co|ai|app|dev|me|tv|us|uk|ca|au|nz|ie|de|fr|es|it|nl|be|ch|at|se|no|dk|fi|is|pt|pl|cz|sk|hu|ro|bg|gr|ru|ua|tr|il|lb|ae|sa|qa|kw|eg|ma|ng|ke|za|in|pk|cn|jp|kr|tw|hk|sg|my|th|vn|ph|id|br|mx|ar|cl|pe|eu|asia|xyz|online|site|tech|store|shop|blog|news|cloud|email|live|page|art|law|health|bank|global|world|agency|studio|media|digital|network|solutions|company|group|ventures|capital|partners|consulting|finance|foundation|institute|academy|university|events|travel|aero|museum|coop|jobs";

/** Web addresses in text: http(s)://… or www.…, up to a space or a character that cannot be part of one; or a bare
 * domain name with one of those endings, with any path after it. Not the domain of an email address. */
const webAddressPattern = new RegExp(String.raw`(?<![@\w./-])(?:(?:https?:\/\/|www\.)[^\s<>"]+|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:${webDomainEndings})(?![a-z0-9-])(?:\/[^\s<>"]*)?)`, "gi");

/**
 * Text with each web address in it made a link that opens in the user's browser. Punctuation that ends a sentence
 * after an address (a full stop, comma, or closing bracket without its opening one) is left out of the link.
 */
function withLinks(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let shown = 0;
  for (const match of text.matchAll(webAddressPattern)) {
    let address = match[0];
    for (;;) {
      const last = address.at(-1) ?? "";
      const unbalanced = (last === ")" && (address.match(/\(/g)?.length ?? 0) < (address.match(/\)/g)?.length ?? 0))
        || (last === "]" && (address.match(/\[/g)?.length ?? 0) < (address.match(/\]/g)?.length ?? 0));
      if (!/[.,;:!?'’”*_]/.test(last) && !unbalanced) break;
      address = address.slice(0, -1);
    }
    if (address.length < 5) continue;
    const start = match.index;
    if (start > shown) parts.push(text.slice(shown, start));
    const target = /^https?:\/\//i.test(address) ? address : `https://${address}`;
    parts.push(<button key={start} type="button" className="contact-view-link contact-view-inline-link" title={target}
      onClick={() => void openWebAddress(target)}>{address}</button>);
    shown = start + address.length;
  }
  if (shown < text.length) parts.push(text.slice(shown));
  return parts;
}
