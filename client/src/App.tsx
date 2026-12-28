import { createContext, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type Ref, type RefObject } from "react";
import { Check, ChevronDown, ClipboardCopy, Contact as ContactIcon, Copy, EllipsisVertical, Funnel, LayoutGrid, Link2, List, Palette, Plus, RotateCcw, IdCard, Search, Settings, Sparkles, SquarePen, Star, Sun, Moon, Trash2, UserRound, X } from "lucide-react";
import { AllCommunityModule, ModuleRegistry, type ColDef, type GridApi } from "ag-grid-community";
import { AgGridReact, type CustomCellRendererProps } from "ag-grid-react";
import { Sidebar, StandardLayout, resolveTheme, themeForMode, useThemeFamilyPreference, useThemePreference, type ThemeFamily, type ThemeMode, type WorkbenchTab } from "./standard-layout/lib";
import { AuthGate, AuthProvider, useAuth } from "./standard-layout/auth/client";
import "./standard-layout/lib/styles.css";
import { cardScanThumbnailUrl, copyImageToClipboard, type PhotoSource, type UserSettings, deleteContact, duplicateContact, fetchAppInfo, fetchContact, fetchContacts, fetchFilePickerUpload, fetchLanguageModelSettings, fetchSettings, filePickerWindowUrl, openLocalFile, reportFilePicker, saveSettings, startFilePickerWindow, waitForFilePicker, updateContactFavorite, type CardFileDialog, type Contact, type ContactDetails } from "./api";
import { assignAvatarColors, createAvatarPalette, requestAvatarPalette, type AvatarColor } from "./avatarPalette";
import { cardRowGap, updateCardSnapPadding, useCardDrawerLayout } from "./cardDrawerLayout";
import { ContactAvatar } from "./ContactAvatar";
import { AccountSettings } from "./AccountSettings";
import { AiSettings } from "./AiSettings";
import { AskPanel } from "./AskPanel";
import { CardSettings } from "./CardSettings";
import { CardFieldSettings } from "./CardFieldSettings";
import { cardBlocks, contactEmail, contactPhone, defaultCardFields, parseCardFields } from "./cardFields";
import { PhotoSettings } from "./PhotoSettings";
import { findImageEnabled } from "./features";
import { matchesContactSearch } from "./contactSearch";
import { PhoneSettings } from "./PhoneSettings";
import { DataSettings } from "./DataSettings";
import { AboutSettings } from "./AboutSettings";
import { FindImagePromptSettings } from "./FindImagePromptSettings";
import { defaultPhoneFormats, internationalPhoneFormats, usPhoneFormats, type PhoneFormats } from "./phoneNumbers";
import { ContactDrawer } from "./ContactDrawer";
import { ContactsContext, PhoneFormatsContext } from "./contactsContext";
import { FilePicker } from "./FilePicker";
import { newContact, type CardImport } from "./newContact";
import { ConfirmDialog, ContextMenu, type ContextMenuItem } from "./ContactMenus";
import { betterContactsThemeFamilies, createTableLinkedThemeFamily, isTableLinkedTheme, tableLinkedThemeIds } from "./themes";
import { blendHex, defaultTablePreferences, resolveTablePalette, resolveTableTheme, tableThemeFamilies, type FOTableOverrides, type FOTablePreferences } from "./tableThemes";

ModuleRegistry.registerModules([AllCommunityModule]);

type View = "list" | "cards";
type SettingsPage = "appearance" | "cardFields" | "cards" | "phones" | "photos" | "ai" | "data" | "account" | "about";
type ContactIndexField = "firstName" | "lastName" | "company";
type IndexedCard = { contact: Contact; letter: string };
type ContactScrollAnchor = { firstContactId: string; visibleSelectedId?: string };
/** Asks the contact view to select and scroll to a contact; a new object each time, even for the same contact. */
type RevealRequest = { id: string };
/** A right-click on a contact; `imageUrl` when it was on a card's avatar showing the contact's image. */
type ContactMenuRequest = { x: number; y: number; contactId: string | null; imageUrl?: string };
type ContactViewHandle = {
  getViewState: () => { selectedId: string | null; anchor?: ContactScrollAnchor };
  clearSelection: () => void;
  scrollToTop: () => void;
};

const macAccentColors = [
  { name: "Blue", value: "#0078d4" }, { name: "Purple", value: "#af52de" }, { name: "Pink", value: "#ff2d55" },
  { name: "Red", value: "#ff3b30" }, { name: "Orange", value: "#ff9500" }, { name: "Yellow", value: "#ffcc00" },
  { name: "Green", value: "#34c759" }, { name: "Graphite", value: "#8e8e93" },
];

const windowsAccentColors = [
  { name: "Blue", value: "#0078d4" }, { name: "Steel blue", value: "#106ebe" }, { name: "Cobalt", value: "#005a9e" },
  { name: "Teal", value: "#00b7c3" }, { name: "Seafoam", value: "#00b294" }, { name: "Green", value: "#107c10" },
  { name: "Lime", value: "#7fba00" }, { name: "Yellow", value: "#ffb900" }, { name: "Gold", value: "#ff8c00" },
  { name: "Orange", value: "#d83b01" }, { name: "Rust", value: "#ca5010" }, { name: "Red", value: "#e81123" },
  { name: "Crimson", value: "#a4262c" }, { name: "Magenta", value: "#c239b3" }, { name: "Purple", value: "#8764b8" },
  { name: "Dark purple", value: "#5c2d91" }, { name: "Slate", value: "#69797e" }, { name: "Charcoal", value: "#4c4a48" },
];

function contactName(contact: Contact) {
  return contact.displayName?.trim() || [contact.givenName?.trim(), contact.surname?.trim()].filter(Boolean).join(" ")
    || contact.companyName?.trim() || "Unnamed contact";
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message !== "Failed to fetch" ? error.message : fallback;
}

function displayValue(value: unknown) { return typeof value === "string" ? value.trim() : value == null ? "" : String(value); }
function contactIndexValue(contact: Contact, field: ContactIndexField) {
  const displayNameParts = displayValue(contact.displayName).split(/\s+/).filter(Boolean);
  return displayValue(field === "firstName" ? contact.givenName || displayNameParts[0]
    : field === "lastName" ? contact.surname || displayNameParts.at(-1)
    : contact.companyName);
}

function contactIndexLetter(value: string) {
  const firstCharacter = value.charAt(0).toUpperCase();
  return /^[A-Z]$/.test(firstCharacter) ? firstCharacter : "#";
}

const avatarColumnWidth = 40;
const favoriteAvatarColumnWidth = 64;
const ContactAvatarContext = createContext({
  colors: new Map() as ReadonlyMap<string, AvatarColor>,
  showFavorites: false,
});

function ContactAvatarCell({ data }: CustomCellRendererProps<Contact, string>) {
  const favorite = data?.favorite === true;
  const { colors, showFavorites } = useContext(ContactAvatarContext);
  const color = data && colors.get(data.id);
  if (!data || !color) return null;
  return <span className="contact-avatar-group">
    {showFavorites && <span className="contact-favorite-slot">
      {favorite && <span role="img" aria-label="Favorite contact"><Star className="contact-favorite-icon" size={13} aria-hidden="true" /></span>}
    </span>}
    <ContactAvatar contact={data} color={color} />
  </span>;
}

function contactColumns(indexField: ContactIndexField, phoneFormats: PhoneFormats): ColDef<Contact>[] { return [
  {
    colId: "avatar", headerName: "", initialWidth: avatarColumnWidth, minWidth: avatarColumnWidth, maxWidth: favoriteAvatarColumnWidth, lockPosition: "left",
    resizable: false, sortable: false, suppressMovable: true, suppressHeaderMenuButton: true,
    headerClass: "contact-avatar-cell", cellClass: "contact-avatar-cell", cellRenderer: ContactAvatarCell,
    // Includes the image version so the grid redraws the cell when an image is saved, not only when the favorite changes.
    valueGetter: ({ data }) => `${data?.favorite === true}:${data?.photoVersion ?? 0}`,
  },
  { field: "displayName", headerName: "Name", width: 220, valueFormatter: ({ value }) => displayValue(value), comparator: (_left, _right, leftNode, rightNode) => contactIndexValue(leftNode.data!, indexField).localeCompare(contactIndexValue(rightNode.data!, indexField), undefined, { sensitivity: "base" }) },
  { field: "companyName", headerName: "Company", width: 190, valueFormatter: ({ value }) => displayValue(value) },
  { field: "jobTitle", headerName: "Title", width: 190, valueFormatter: ({ value }) => displayValue(value) },
  { colId: "email", headerName: "Email", width: 260, valueGetter: ({ data }) => data ? contactEmail(data) : "" },
  { colId: "phone", headerName: "Phone", width: 165, valueGetter: ({ data }) => data ? contactPhone(data, phoneFormats) : "" },
]; }

const tablePreviewColumns: ColDef[] = [
  { field: "name", headerName: "Name", flex: 1.2, minWidth: 90 },
  { field: "company", headerName: "Company", flex: 1, minWidth: 80 },
  { field: "email", headerName: "Email", flex: 1.4, minWidth: 130 },
];

const tablePreviewRows = [
  { name: "Grace Hopper", company: "Navy", email: "grace@debugging.moth" },
  { name: "Donald Knuth", company: "Stanford", email: "donald@artof.programming" },
  { name: "Ada Lovelace", company: "Analytical", email: "ada@poetical.science" },
  { name: "Alan Turing", company: "Bletchley", email: "alan@enigma.codes" },
];

const contactIndexLetters = ["#", ...Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index))];
const contactIndexFields: readonly { id: ContactIndexField; label: string }[] = [
  { id: "firstName", label: "First Name" }, { id: "lastName", label: "Last Name" }, { id: "company", label: "Company" },
];

function ContactsApp({ mode, themeFamily, onModeChange, onThemeFamilyChange }: {
  mode: ThemeMode;
  themeFamily: ThemeFamily;
  onModeChange: (mode: ThemeMode) => void;
  onThemeFamilyChange: (familyId: string) => void;
}) {
  const { markUnauthenticated } = useAuth();
  const [contacts, setContacts] = useState<Contact[]>([]);
  // Kept for the window's session, so a page refresh shows the same search.
  const [search, setSearch] = useState(() => { try { return sessionStorage.getItem(searchStorageKey) ?? ""; } catch { return ""; } });
  useEffect(() => {
    try {
      if (search) sessionStorage.setItem(searchStorageKey, search);
      else sessionStorage.removeItem(searchStorageKey);
    } catch { /* Not kept; the search still works. */ }
  }, [search]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const query = search.trim().toLocaleLowerCase();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeView, setActiveView] = useState<View | "settings">("list");
  const [settingsPage, setSettingsPage] = useState<SettingsPage>("appearance");
  // The Ask panel: whether it is open, whether it has been opened (it is kept once it has), and the AI agent it asks.
  const [askOpen, setAskOpen] = useState(false);
  const [askStarted, setAskStarted] = useState(false);
  // A question for the AI agent asked from elsewhere, such as the avatar menu's Ask Claude to Find Image.
  const [askRequest, setAskRequest] = useState<{ text: string; count: number }>();
  /** A contact to open for editing, raised when the AI agent creates one. */
  const [editRequest, setEditRequest] = useState<{ contactId: string }>();
  // Paste Image from an image search in the Ask panel, passed to the contact details panel to crop and save.
  const [pasteImageRequest, setPasteImageRequest] = useState<{ contactId: string; count: number; found?: { image: Blob; page: string } }>();
  const [agent, setAgent] = useState<{ name: string; configured: boolean }>({ name: "AI Agent", configured: false });
  const lastContactView = useRef<View>("list");
  const logoRef = useRef<SVGSVGElement>(null);
  const contactViewRef = useRef<ContactViewHandle>(null);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [lastSelectedContactId, setLastSelectedContactId] = useState<string | null>(null);
  const [scrollAnchor, setScrollAnchor] = useState<ContactScrollAnchor>();
  const [indexField, setIndexField] = useState<ContactIndexField>("lastName");
  const [accentColor, setAccentColor] = useState("#8f8f8f");
  const [sidebarWidth, setSidebarWidth] = useState(228);
  const [tablePreferences, setTablePreferences] = useState<FOTablePreferences>(defaultTablePreferences);
  const [settingsReady, setSettingsReady] = useState(false);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [creatingContact, setCreatingContact] = useState(false);
  const [cardImport, setCardImport] = useState<CardImport>();
  const cardImportCount = useRef(0);
  const cardInputRef = useRef<HTMLInputElement>(null);
  const [cardPickerOpen, setCardPickerOpen] = useState(false);
  const [cardFileDialog, setCardFileDialog] = useState<CardFileDialog>("app");
  const [phoneFormats, setPhoneFormats] = useState<PhoneFormats>(defaultPhoneFormats);
  /** The fields shown on each card in the card view, by their ids in cardFields.ts. */
  const [shownCardFields, setShownCardFields] = useState<readonly string[]>(defaultCardFields);
  /** The user's own wording of Ask {agent} to Find Image; empty for the default. */
  const [findImagePrompt, setFindImagePrompt] = useState("");
  const [fontSize, setFontSize] = useState(defaultFontSize);
  const [photoSources, setPhotoSources] = useState<PhotoSource[]>(["gravatar", "github", "wikipedia", "logo", "ai"]);
  /** Whether this is the desktop app, which opens the file picker's window itself. Unknown until asked. */
  const desktop = useRef<boolean>(undefined);
  /** The app's version, shown at the right of the status bar once known. */
  const [appVersion, setAppVersion] = useState<string>();
  const [contactMenu, setContactMenu] = useState<{ x: number; y: number; contact?: Contact; imageUrl?: string }>();
  const [pendingDelete, setPendingDelete] = useState<{ contact: Contact; busy: boolean; error?: string }>();
  const [actionError, setActionError] = useState<string>();
  const [revealRequest, setRevealRequest] = useState<RevealRequest>();
  const duplicating = useRef(false);
  const contactGridTheme = useMemo(() => resolveTableTheme(tablePreferences, mode, accentColor, fontSize), [accentColor, fontSize, mode, tablePreferences]);
  // On the page's root, so menus, dialogs, and the file picker window, which sit outside the layout, follow it too.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty(fontScaleProperty, String(fontSize / defaultFontSize));
  }, [fontSize]);
  const contactTablePalette = useMemo(() => resolveTablePalette(tablePreferences, mode, accentColor), [accentColor, mode, tablePreferences]);
  const effectiveThemeFamily = useMemo(() => isTableLinkedTheme(themeFamily.id)
    ? createTableLinkedThemeFamily(themeFamily.id, tablePreferences, accentColor)
    : themeFamily, [accentColor, tablePreferences, themeFamily]);
  const effectiveTheme = themeForMode(effectiveThemeFamily, mode);
  const avatarSeed = blendHex(effectiveTheme.colors?.focusBorder?.slice(0, 7) ?? accentColor, accentColor, 0.15);
  const needsAvatarColors = !settingsLoading && activeView !== "settings";
  const [loadedAvatarPalette, setLoadedAvatarPalette] = useState<{ seed: string; colors: AvatarColor[] }>();
  const fallbackAvatarPalette = useMemo(() => createAvatarPalette(avatarSeed), [avatarSeed]);
  const avatarPalette = loadedAvatarPalette?.seed === avatarSeed ? loadedAvatarPalette.colors : fallbackAvatarPalette;
  const indexedCards = useMemo(() => {
    if (!needsAvatarColors) return [];
    return contacts.map((contact) => {
      const value = contactIndexValue(contact, indexField);
      return { contact, value, letter: contactIndexLetter(value) };
    }).sort((left, right) =>
      left.letter.localeCompare(right.letter) || left.value.localeCompare(right.value, undefined, { sensitivity: "base" })
    );
  }, [contacts, indexField, needsAvatarColors]);
  const avatarColors = useMemo(() => {
    const contactIds = indexedCards.map(({ contact }) => contact.id);
    const colors = assignAvatarColors(contactIds, avatarPalette);
    return new Map(contactIds.map((id, index) => [id, colors[index]]));
  }, [indexedCards, avatarPalette]);
  const matchingContacts = useMemo(
    () => query || favoritesOnly ? contacts.filter((contact) =>
      (!favoritesOnly || contact.favorite) && (!query || matchesContactSearch(contact, query))) : contacts,
    [contacts, favoritesOnly, query],
  );
  const matchingCards = useMemo(() => {
    if (matchingContacts === contacts) return indexedCards;
    const matchingIds = new Set(matchingContacts.map(({ id }) => id));
    return indexedCards.filter(({ contact }) => matchingIds.has(contact.id));
  }, [contacts, indexedCards, matchingContacts]);
  const selectedContact = needsAvatarColors && selectedContactId != null
    ? matchingContacts.find(({ id }) => id === selectedContactId)
    : undefined;

  useEffect(() => {
    if (needsAvatarColors && (query || favoritesOnly) && selectedContactId != null && !selectedContact) {
      contactViewRef.current?.clearSelection();
      setSelectedContactId(null);
    }
  }, [favoritesOnly, needsAvatarColors, query, selectedContact, selectedContactId]);

  useEffect(() => {
    const logo = logoRef.current;
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (settingsLoading || !logo || !favicon) return;

    const icon = logo.cloneNode(true) as SVGSVGElement;
    icon.setAttribute("width", "32");
    icon.setAttribute("height", "32");
    icon.setAttribute("stroke", accentColor);
    const svg = new XMLSerializer().serializeToString(icon);
    favicon.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }, [accentColor, settingsLoading]);

  useEffect(() => {
    if (!needsAvatarColors) return;
    let active = true;
    void requestAvatarPalette(avatarSeed).then((colors) => {
      if (active && colors) setLoadedAvatarPalette({ seed: avatarSeed, colors });
    });
    return () => { active = false; };
  }, [needsAvatarColors, avatarSeed]);

  useEffect(() => {
    const linkedTableFamilyId = tableLinkedThemeIds[themeFamily.id];
    if (!linkedTableFamilyId) return;
    setTablePreferences((current) => {
      if (current.themeFamilyId === linkedTableFamilyId) return current;
      const linkedTableFamily = tableThemeFamilies.find((family) => family.id === linkedTableFamilyId);
      return {
        ...current,
        themeFamilyId: linkedTableFamilyId,
        overrides: { ...current.overrides, customColor: linkedTableFamily?.defaultColor ?? current.overrides.customColor, temperature: linkedTableFamily?.defaultTemperature ?? current.overrides.temperature },
      };
    });
  }, [themeFamily.id]);

  function changeThemeFamily(themeFamilyId: string) {
    const linkedTableFamilyId = tableLinkedThemeIds[themeFamilyId];
    if (linkedTableFamilyId && tablePreferences.themeFamilyId !== linkedTableFamilyId) {
      const linkedTableFamily = tableThemeFamilies.find((family) => family.id === linkedTableFamilyId);
      setTablePreferences((current) => ({
        ...current,
        themeFamilyId: linkedTableFamilyId,
        overrides: { ...current.overrides, customColor: linkedTableFamily?.defaultColor ?? current.overrides.customColor, temperature: linkedTableFamily?.defaultTemperature ?? current.overrides.temperature },
      }));
    }
    onThemeFamilyChange(themeFamilyId);
  }

  function selectContact(id: string | null) {
    setSelectedContactId(id);
    if (id !== null) {
      setLastSelectedContactId(id);
      setCreatingContact(false);
    }
  }

  function closeDrawer() {
    if (creatingContact) setCreatingContact(false);
    else { contactViewRef.current?.clearSelection(); selectContact(null); }
  }

  function revealContact(id: string) {
    selectContact(id);
    setRevealRequest({ id });
  }

  function reportActionError(error: unknown, fallback: string) {
    if (error instanceof Error && error.message === "UNAUTHENTICATED") markUnauthenticated();
    else setActionError(errorMessage(error, fallback));
  }

  function openNewContact() {
    contactViewRef.current?.clearSelection();
    setSelectedContactId(null);
    setActionError(undefined);
    setCreatingContact(true);
    setCardImport(undefined);
  }

  /** Asks for a business card scan, in the file dialog chosen in Settings → Business cards. */
  function chooseCardFile() {
    if (cardFileDialog === "system") cardInputRef.current?.click();
    else void openCardPickerWindow();
  }

  /**
   * Opens the file picker in a window of its own and waits for the card chosen there. Falls back to the picker as a
   * dialog in this window when no window can be opened, such as when a browser blocks the popup.
   */
  async function openCardPickerWindow() {
    // A browser allows a popup only straight from the click, so it is opened before the server is asked.
    const popup = desktop.current === false ? window.open("", "better-contacts-file-picker", "popup,width=1040,height=720") : null;
    let session;
    try {
      session = await startFilePickerWindow(filePickerTheme());
    } catch {
      popup?.close();
      setCardPickerOpen(true);
      return;
    }
    if (!session.opened) {
      if (!popup) {
        void reportFilePicker(session.id, null).catch(() => undefined);
        setCardPickerOpen(true);
        return;
      }
      popup.location.href = filePickerWindowUrl(session.id);
      popup.focus();
    }
    try {
      const outcome = await waitForFilePicker(session.id);
      if (outcome.status === "picked") openNewContactFromCard(await openLocalFile(outcome.entry));
      else if (outcome.status === "uploaded") openNewContactFromCard(await fetchFilePickerUpload(session.id, outcome.name));
    } catch (caughtError) {
      reportActionError(caughtError, "Could not open the business card. Try again.");
    }
  }

  /** Opens the new contact form filled in from a scanned business card. */
  function openNewContactFromCard(file: File) {
    openNewContact();
    cardImportCount.current += 1;
    setCardImport({ id: cardImportCount.current, file });
  }

  /** Adds a contact the server just created and opens it, making sure the current filters show it. */
  function showAddedContact(contact: ContactDetails) {
    setContacts((current) => [...current, contact]);
    if (query && !matchesContactSearch(contact, query)) setSearch("");
    if (favoritesOnly && !contact.favorite) setFavoritesOnly(false);
    revealContact(contact.id);
  }

  /** Keeps the card view's thumbnail in step with scans added or deleted in the drawer. */
  function changeCardScan(id: string, cardScanId: string | null) {
    setContacts((current) => current.some((contact) => contact.id === id && (contact.cardScanId ?? null) !== cardScanId)
      ? current.map((contact) => contact.id === id ? { ...contact, cardScanId } : contact)
      : current);
  }

  async function duplicate(contact: Contact) {
    if (duplicating.current) return;
    duplicating.current = true;
    setActionError(undefined);
    try {
      showAddedContact(await duplicateContact(contact.id));
    } catch (caughtError) {
      reportActionError(caughtError, "Could not duplicate the contact. Try again.");
    } finally {
      duplicating.current = false;
    }
  }

  async function toggleFavorite(contact: Contact) {
    setActionError(undefined);
    try {
      const { favorite } = await updateContactFavorite(contact.id, !contact.favorite);
      setContacts((current) => current.map((entry) => entry.id === contact.id ? { ...entry, favorite } : entry));
    } catch (caughtError) {
      reportActionError(caughtError, "Could not update the favorite. Try again.");
    }
  }

  function requestDelete(contact: Contact) {
    setActionError(undefined);
    setPendingDelete({ contact, busy: false });
  }

  async function confirmDelete() {
    if (!pendingDelete || pendingDelete.busy) return;
    const { contact } = pendingDelete;
    setPendingDelete({ contact, busy: true });
    try {
      await deleteContact(contact.id);
      setContacts((current) => current.filter((entry) => entry.id !== contact.id));
      if (selectedContactId === contact.id) { contactViewRef.current?.clearSelection(); selectContact(null); }
      if (lastSelectedContactId === contact.id) setLastSelectedContactId(null);
      setPendingDelete(undefined);
    } catch (caughtError) {
      if (caughtError instanceof Error && caughtError.message === "UNAUTHENTICATED") {
        setPendingDelete(undefined);
        markUnauthenticated();
      } else setPendingDelete({ contact, busy: false, error: errorMessage(caughtError, "Could not delete the contact. Try again.") });
    }
  }

  function openContactMenu({ x, y, contactId, imageUrl }: ContactMenuRequest) {
    const contact = contactId == null ? undefined : contacts.find(({ id }) => id === contactId);
    setContactMenu({ x, y, contact, imageUrl: contact ? imageUrl : undefined });
  }

  /** Copies the contact's image, as shown on its card, to the system clipboard. */
  async function copyContactImage(imageUrl: string) {
    setActionError(undefined);
    try {
      const image = await (await fetch(imageUrl)).blob();
      await copyImageToClipboard(image);
    } catch (error) {
      reportActionError(error, "Could not copy the image to the clipboard.");
    }
  }

  function contactMenuItems(contact?: Contact, imageUrl?: string): ContextMenuItem[] {
    if (!contact) return [
      { id: "new", label: "New Contact", icon: <Plus size={14} />, onSelect: openNewContact },
      { id: "new-from-card", label: "New Contact from Card…", icon: <IdCard size={14} />, onSelect: chooseCardFile },
    ];
    return [
      ...(imageUrl ? [{ id: "copy-image", label: "Copy Image", icon: <ClipboardCopy size={14} />, onSelect: () => void copyContactImage(imageUrl) }, "separator" as const] : []),
      { id: "open", label: "Open", icon: <SquarePen size={14} />, onSelect: () => revealContact(contact.id) },
      { id: "favorite", label: contact.favorite ? "Remove from favorites" : "Add to favorites", icon: <Star size={14} />, onSelect: () => void toggleFavorite(contact) },
      "separator",
      { id: "duplicate", label: "Duplicate", icon: <Copy size={14} />, onSelect: () => void duplicate(contact) },
      { id: "delete", label: "Delete…", icon: <Trash2 size={14} />, danger: true, onSelect: () => requestDelete(contact) },
    ];
  }

  /** Shows a contact the AI agent changed as it now is: in the list and cards, and in the drawer if it is open. */
  async function showChangedContact(id: string) {
    try {
      const changed = await fetchContact(id, new AbortController().signal);
      setContacts((current) => current.map((contact) => contact.id === id ? { ...contact, ...changed } : contact));
    } catch (error) {
      if (error instanceof Error && error.message === "UNAUTHENTICATED") markUnauthenticated();
    }
  }

  function changeSearch(value: string) {
    setSearch(value);
    if (value.trim().toLocaleLowerCase() !== query) {
      contactViewRef.current?.scrollToTop();
      setScrollAnchor(undefined);
    }
  }

  function toggleFavorites() {
    setFavoritesOnly((current) => !current);
    contactViewRef.current?.scrollToTop();
    setScrollAnchor(undefined);
  }

  function selectActivity(id: string) {
    if ((id !== "list" && id !== "cards" && id !== "settings") || id === activeView) return;
    const viewState = contactViewRef.current?.getViewState();
    if (viewState) {
      selectContact(viewState.selectedId);
      if (viewState.anchor) setScrollAnchor(viewState.anchor);
    }
    if (activeView !== "settings") lastContactView.current = activeView;
    setActiveView(id);
  }

  /** The Settings button opens settings, and from settings goes back to the view that was open before. */
  /** Ask Claude: opens or closes the chat panel. */
  function toggleAsk() {
    setAskStarted(true);
    setAskOpen((open) => !open);
  }

  function openAiSettings() {
    setSettingsPage("ai");
    if (activeView !== "settings") selectActivity("settings");
  }

  useEffect(() => {
    if (activeView === "settings") return;
    // Asked again on leaving Settings, where the AI agent may have been changed.
    let current = true;
    void fetchLanguageModelSettings().then((settings) => {
      if (!current) return;
      const provider = settings.provider;
      setAgent(provider ? { name: provider === "anthropic" ? "Claude" : "ChatGPT", configured: settings[provider].configured } : { name: "AI Agent", configured: false });
    }).catch(() => undefined);
    return () => { current = false; };
  }, [activeView]);

  function toggleSettings() {
    selectActivity(activeView === "settings" ? lastContactView.current : "settings");
  }

  useEffect(() => {
    if (!selectedContact || pendingDelete || contactMenu) return;
    const contact = selectedContact;
    function deleteSelected(event: KeyboardEvent) {
      if (event.key !== "Delete" || event.defaultPrevented) return;
      if ((event.target as HTMLElement).closest?.("input, textarea, select, [contenteditable], dialog")) return;
      event.preventDefault();
      setActionError(undefined);
      setPendingDelete({ contact, busy: false });
    }
    window.addEventListener("keydown", deleteSelected);
    return () => window.removeEventListener("keydown", deleteSelected);
  }, [contactMenu, pendingDelete, selectedContact]);

  useEffect(() => {
    setLoading(true);
    fetchContacts().then((loadedContacts) => {
      setContacts(loadedContacts);
      setSelectedContactId((id) => loadedContacts.some((contact) => contact.id === id) ? id : null);
    }).catch((caughtError) => {
      if (caughtError.message === "UNAUTHENTICATED") markUnauthenticated();
      else setError(caughtError.message);
    }).finally(() => setLoading(false));
  }, [markUnauthenticated]);

  useEffect(() => {
    fetchAppInfo().then((info) => { desktop.current = info.desktop; setAppVersion(info.version); }).catch(() => undefined);
  }, []);

  useEffect(() => {
    fetchSettings().then((settings) => {
      setAccentColor(settings.accentColor); setSidebarWidth(settings.leftSidebarWidth);
      setCardFileDialog(settings.cardFileDialog === "system" ? "system" : "app");
      setPhoneFormats({
        us: usPhoneFormats.find(({ value }) => value === settings.phoneFormatUs)?.value ?? defaultPhoneFormats.us,
        international: internationalPhoneFormats.find(({ value }) => value === settings.phoneFormatInternational)?.value ?? defaultPhoneFormats.international,
      });
      setFontSize(clampFontSize(settings.fontSize));
      if (settings.contactView === "list" || settings.contactView === "cards") setActiveView(settings.contactView);
      setFindImagePrompt(typeof settings.findImagePrompt === "string" ? settings.findImagePrompt : "");
      setShownCardFields(parseCardFields(settings.cardFields));
      setPhotoSources(allPhotoSources.filter((source) => settings[photoSourceSettings[source]] !== false));
      setTablePreferences({
        themeFamilyId: settings.tableThemeFamilyId,
        overrides: {
          density: settings.tableDensity, rowHeight: settings.tableRowHeight, headerHeight: settings.tableHeaderHeight,
          showRowBorders: settings.tableShowRowBorders,
          showColumnBorders: settings.tableShowColumnBorders, stripedRows: settings.tableStripedRows,
          useAccentColor: settings.tableUseAccentColor, customColor: settings.tableCustomColor, temperature: settings.tableTemperature,
        },
      });
      setSettingsReady(true);
    }).catch((caughtError) => console.error("Unable to load user settings", caughtError))
      .finally(() => setSettingsLoading(false));
  }, []);

  useEffect(() => {
    if (!settingsReady) return;
    const timeout = window.setTimeout(() => {
      saveSettings({
        accentColor, leftSidebarWidth: sidebarWidth, tableThemeFamilyId: tablePreferences.themeFamilyId,
        tableDensity: tablePreferences.overrides.density, tableRowHeight: tablePreferences.overrides.rowHeight,
        tableHeaderHeight: tablePreferences.overrides.headerHeight, fontSize,
        tableShowRowBorders: tablePreferences.overrides.showRowBorders,
        tableShowColumnBorders: tablePreferences.overrides.showColumnBorders,
        tableStripedRows: tablePreferences.overrides.stripedRows,
        tableUseAccentColor: tablePreferences.overrides.useAccentColor,
        tableCustomColor: tablePreferences.overrides.customColor,
        tableTemperature: tablePreferences.overrides.temperature,
        cardFileDialog,
        phoneFormatUs: phoneFormats.us, phoneFormatInternational: phoneFormats.international,
        photoLookupGravatar: photoSources.includes("gravatar"),
        photoLookupGitHub: photoSources.includes("github"),
        photoLookupWikipedia: photoSources.includes("wikipedia"),
        photoLookupLogo: photoSources.includes("logo"),
        photoLookupAi: photoSources.includes("ai"),
        contactView: activeView === "settings" ? lastContactView.current : activeView,
        findImagePrompt,
        cardFields: shownCardFields.join(","),
      })
        .catch((caughtError) => console.error("Unable to save user settings", caughtError));
    }, 400);
    return () => window.clearTimeout(timeout);
  }, [accentColor, activeView, cardFileDialog, findImagePrompt, fontSize, phoneFormats, photoSources, settingsReady, shownCardFields, sidebarWidth, tablePreferences]);

  if (settingsLoading) return <div className={`contacts-startup ${mode}`} role="status" aria-label="Loading contacts"><span className="contacts-spinner" aria-hidden="true" /></div>;

  const isSettings = activeView === "settings";
  const panel: WorkbenchTab = {
    id: activeView,
    label: isSettings ? "Settings" : activeView === "list" ? "List view" : "Cards view",
    content: <div className="contacts-editor-row"><div className="contacts-workspace">
      {isSettings
        ? <div className="settings-layout">
          {/* In the page rather than the layout's side panel, so it sits below the toolbar like the contacts do. */}
          <aside className="settings-layout-navigation" style={{ width: sidebarWidth }}>
            <SettingsNavigation page={settingsPage} onPageChange={setSettingsPage} onClose={toggleSettings} />
          </aside>
          <div className="settings-layout-page">{settingsPage === "account"
          ? <AccountSettings />
          : settingsPage === "ai"
          ? <AiSettings><FindImagePromptSettings agentName={agent.name} prompt={findImagePrompt} onChange={setFindImagePrompt} /></AiSettings>
          : settingsPage === "photos"
          ? <PhotoSettings enabled={photoSources} onChange={(source, on) => setPhotoSources((current) =>
            allPhotoSources.filter((name) => name === source ? on : current.includes(name)))} />
          : settingsPage === "cards"
          ? <CardSettings fileDialog={cardFileDialog} onFileDialogChange={setCardFileDialog} />
          : settingsPage === "cardFields"
          ? <CardFieldSettings shown={shownCardFields} onChange={setShownCardFields} />
          : settingsPage === "about"
          ? <AboutSettings />
          : settingsPage === "data"
          ? <DataSettings />
          : settingsPage === "phones"
          ? <PhoneSettings formats={phoneFormats} onChange={setPhoneFormats} />
          : <SettingsView mode={mode} onModeChange={onModeChange} fontSize={fontSize} onFontSizeChange={setFontSize} accentColor={accentColor} onAccentColorChange={setAccentColor} themeFamilies={betterContactsThemeFamilies} selectedThemeFamilyId={themeFamily.id} onThemeFamilyChange={changeThemeFamily} tablePreferences={tablePreferences} onTablePreferencesChange={setTablePreferences} />}</div>
        </div>
        : <PhoneFormatsContext.Provider value={phoneFormats}><ContactView ref={contactViewRef} view={activeView} contacts={matchingContacts} loading={loading} error={error}
          indexedCards={matchingCards} shownCardFields={shownCardFields} avatarColors={avatarColors} showFavorites={contacts.some((contact) => contact.favorite)}
          gridTheme={contactGridTheme} tableBackground={contactTablePalette.background} selectedBackground={contactTablePalette.selectedBackground}
          indexField={indexField} onIndexFieldChange={setIndexField} scrollAnchor={scrollAnchor}
          selectedContactId={selectedContact?.id ?? null} lastSelectedContactId={lastSelectedContactId} onSelectedContactChange={selectContact}
          revealRequest={revealRequest} onContactMenu={openContactMenu} onDuplicate={(contact) => void duplicate(contact)} onDelete={requestDelete} /></PhoneFormatsContext.Provider>}
      {actionError && !isSettings && <div className="contacts-action-error" role="alert">
        <span>{actionError}</span>
        <button type="button" aria-label="Dismiss" onClick={() => setActionError(undefined)}><X size={14} /></button>
      </div>}
      {contactMenu && <ContextMenu x={contactMenu.x} y={contactMenu.y} items={contactMenuItems(contactMenu.contact, contactMenu.imageUrl)}
        label={contactMenu.contact ? `Actions for ${contactName(contactMenu.contact)}` : "Contacts"} onClose={() => setContactMenu(undefined)} />}
      {pendingDelete && <ConfirmDialog title={`Delete ${contactName(pendingDelete.contact)}?`}
        message="This deletes the contact from your Microsoft account." confirmLabel="Delete" busyLabel="Deleting…"
        busy={pendingDelete.busy} error={pendingDelete.error} onConfirm={() => void confirmDelete()} onCancel={() => setPendingDelete(undefined)} />}
      <input ref={cardInputRef} type="file" accept="application/pdf,.pdf,image/jpeg,image/png,image/webp" hidden onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) openNewContactFromCard(file);
      }} />
      {cardPickerOpen && <FilePicker onClose={() => setCardPickerOpen(false)}
        onPick={(file) => { setCardPickerOpen(false); openNewContactFromCard(file); }}
        onSystemDialog={() => { setCardPickerOpen(false); cardInputRef.current?.click(); }} />}
      <PhoneFormatsContext.Provider value={phoneFormats}><ContactsContext.Provider value={contacts}><ContactDrawer contact={isSettings ? undefined : creatingContact ? newContact : selectedContact} cardImport={creatingContact ? cardImport : undefined} avatarColor={selectedContact && avatarColors.get(selectedContact.id)} pasteImageRequest={pasteImageRequest} editRequest={editRequest} onUnauthenticated={markUnauthenticated}
        agentName={agent.name} findImagePrompt={findImagePrompt} onAskAgent={(text) => { setAskStarted(true); setAskOpen(true); setAskRequest((current) => ({ text, count: (current?.count ?? 0) + 1 })); }}
        onClose={closeDrawer} onCreated={showAddedContact} onCardScanChange={changeCardScan}
        photoSources={photoSources} onPhotoSaved={(id) => setContacts((current) => current.map((contact) => contact.id === id ? { ...contact, photoVersion: Date.now() } : contact))} onDuplicate={(contact) => void duplicate(contact)} onDelete={requestDelete}
        onFavoriteSaved={(id, favorite) => setContacts((current) => current.map((contact) => contact.id === id ? { ...contact, favorite } : contact))}
        onSaved={(updated) => setContacts((current) => current.map((contact) => contact.id === updated.id ? { ...contact, ...updated } : contact))} /></ContactsContext.Provider></PhoneFormatsContext.Provider>
    </div>
    {/* Beside the contacts, so the contact details panel stays open to its left. Kept when closed, with its chat. */}
    {askStarted && <AskPanel agentName={agent.name} configured={agent.configured} hidden={!askOpen} request={askRequest} findImagePrompt={findImagePrompt}
      contact={isSettings || creatingContact ? undefined : selectedContact ?? undefined}
      onClose={() => setAskOpen(false)} onOpenSettings={openAiSettings} onContactChanged={(id) => void showChangedContact(id)}
      onContactCreated={(created) => { showAddedContact(created); setEditRequest({ contactId: created.id }); }}
      onPasteImage={(found) => { if (selectedContact) setPasteImageRequest((current) => ({ contactId: selectedContact.id, count: (current?.count ?? 0) + 1, found })); }} />}
    </div>,
  };

  return (
    <StandardLayout
      className="better-contacts-layout" ariaLabel="Better Contacts" logo={<ContactIcon ref={logoRef} />} logoLabel="Better Contacts home"
      activities={[]} activeActivityId={activeView}
      onActivityChange={selectActivity} leftSidebar={<ContactsSidebar contactCount={contacts.length} />}
      leftSidebarOpen={false}
      leftSidebarWidth={sidebarWidth} onLeftSidebarWidthChange={setSidebarWidth}
      tabs={[panel]} activeTabId={activeView} onTabChange={selectActivity}
      editorToolbar={<ContactsToolbar activeView={activeView} onViewChange={selectActivity} selectedRowColor={contactTablePalette.selectedBackground} search={search} onNewContact={openNewContact}
        onNewContactFromCard={chooseCardFile} onOpenSettings={toggleSettings} agentName={agent.name} askOpen={askOpen} onToggleAsk={toggleAsk}
        onSearchChange={changeSearch} favoritesOnly={favoritesOnly} onToggleFavorites={toggleFavorites} />}
      accentColor={accentColor} theme={effectiveTheme} minSidebarWidth={180} maxSidebarWidth={440}
      style={isTableLinkedTheme(themeFamily.id) ? { "--fo-canvas": effectiveTheme.colors?.["activityBar.background"] } as CSSProperties : undefined}
      statusLeftAlignment="editor"
      statusLeft={[
        { id: "contacts", content: loading ? <span className="contacts-status-spinner" role="status" aria-label="Loading contacts" /> : `${contacts.length} contacts` },
      ]}
      statusRight={appVersion ? [{ id: "version", content: `Version ${appVersion}` }] : []}
    />
  );
}

function ContactsToolbar({ activeView, onViewChange, selectedRowColor, search, onNewContact, onNewContactFromCard, onOpenSettings, agentName, askOpen, onToggleAsk, onSearchChange, favoritesOnly, onToggleFavorites }: {
  activeView: View | "settings";
  agentName: string;
  askOpen: boolean;
  onToggleAsk: () => void;
  onViewChange: (view: View) => void;
  selectedRowColor: string;
  onOpenSettings: () => void;
  onNewContact: () => void;
  onNewContactFromCard: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  favoritesOnly: boolean;
  onToggleFavorites: () => void;
}) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  useToolbarLabelFitting(toolbarRef);
  return <div className="contacts-toolbar" ref={toolbarRef}>
    <span className="contacts-toolbar-logo" role="img" aria-label="Better Contacts"><ContactIcon size={22} aria-hidden="true" /></span>
    <div className="contacts-view-buttons" role="group" aria-label="View">
      <button className="contacts-icon-button contacts-labeled-button toolbar-collapse-4" type="button" title="List view" aria-label="List view"
        aria-pressed={activeView === "list"} onClick={() => onViewChange("list")}><List size={17} aria-hidden="true" /><span className="toolbar-label">List</span></button>
      <button className="contacts-icon-button contacts-labeled-button toolbar-collapse-4" type="button" title="Cards view" aria-label="Cards view"
        aria-pressed={activeView === "cards"} onClick={() => onViewChange("cards")}><LayoutGrid size={17} aria-hidden="true" /><span className="toolbar-label">Cards</span></button>
    </div>
    {/* Settings has no contacts to add, search, or filter: only the view buttons, to go back, and the gear. */}
    {activeView !== "settings" && <>
    <button className="contacts-new-button toolbar-collapse-2" style={{ "--contacts-selected-row": selectedRowColor } as CSSProperties} type="button" title="New contact" aria-label="New contact" onClick={onNewContact}><span className="contacts-new-icon"><ContactIcon size={17} /><span className="contacts-new-badge"><Plus size={8} strokeWidth={2.5} /></span></span><span className="toolbar-label">New contact</span></button>
    <button className="contacts-icon-button contacts-labeled-button toolbar-collapse-1" type="button" title="New contact from a scanned business card (PDF or image)"
      aria-label="New Contact from Card" onClick={onNewContactFromCard}><span className="contacts-new-icon" aria-hidden="true"><IdCard size={17} /><span className="contacts-new-badge"><Plus size={8} strokeWidth={2.5} /></span></span><span className="toolbar-label" aria-hidden="true">From card</span></button>
    <ContactsSearch value={search} onChange={onSearchChange} />
    <button className="contacts-icon-button contacts-labeled-button contacts-favorites-button toolbar-collapse-3" type="button" title="Show only favorites"
      aria-label="Favorites" aria-pressed={favoritesOnly} onClick={onToggleFavorites}>
      <span className="contacts-favorites-icon" aria-hidden="true"><Funnel size={17} /><Star size={13} className="contacts-favorites-star" /></span><span className="toolbar-label">Favorites</span>
    </button>
    </>}
    <button className="contacts-icon-button contacts-labeled-button contacts-ask-button toolbar-collapse-3" type="button" title={askOpen ? `Close the chat with ${agentName}` : `Chat with ${agentName}`}
      aria-label={`Ask ${agentName}`} aria-pressed={askOpen} onClick={onToggleAsk}><Sparkles size={17} aria-hidden="true" /><span className="toolbar-label">Ask {agentName}</span></button>
    <button className="contacts-icon-button contacts-settings-button" type="button" title={activeView === "settings" ? "Close settings" : "Settings"} aria-label="Settings"
      aria-pressed={activeView === "settings"} onClick={onOpenSettings}>
      <Settings size={17} aria-hidden="true" />
    </button>
  </div>;
}

/** How many groups of toolbar labels can be hidden, in order: From card, New contact, Favorites, then List and Cards. */
const toolbarCollapseLevels = 4;

/**
 * Hides toolbar labels, a group at a time, when the toolbar is too narrow for them: when its buttons would overflow,
 * or squeeze the search box below its smallest width. The fit depends on the window, the font size, and the width the
 * search box was dragged to, so it is measured rather than set by window width. The level is set on the element
 * directly, so measuring does not re-render.
 */
function useToolbarLabelFitting(toolbarRef: RefObject<HTMLDivElement | null>) {
  const fit = useCallback(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    const search = toolbar.querySelector<HTMLElement>(".contacts-search");
    const fits = () => toolbar.scrollWidth <= toolbar.clientWidth
      && (!search || search.offsetWidth >= Math.min(searchMinimumWidth, parseFloat(search.style.width) || searchMinimumWidth) - 1);
    for (let level = 0; level <= toolbarCollapseLevels; level += 1) {
      toolbar.dataset.collapse = String(level);
      if (fits()) return;
    }
  }, [toolbarRef]);

  // After every render: the buttons shown, and their text size, can change with it.
  useLayoutEffect(fit);

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    const observer = new ResizeObserver(fit);
    observer.observe(toolbar);
    const search = toolbar.querySelector(".contacts-search");
    if (search) observer.observe(search);
    return () => observer.disconnect();
  }, [fit, toolbarRef]);
}

const searchMinimumWidth = 220;

function ContactsSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const minimumWidth = searchMinimumWidth;
  const maximumWidth = 720;
  const [width, setWidth] = useState(360);
  const inputRef = useRef<HTMLInputElement>(null);
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "f" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      event.preventDefault();
      inputRef.current?.focus();
    }
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  return <div className="contacts-search" style={{ width, maxWidth: "100%" }}>
    <label className="contacts-search-label">
      <Search size={15} aria-hidden="true" />
      <input ref={inputRef} type="search" aria-label="Search contacts" placeholder="Search contacts" value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            onChange("");
          }
        }} />
    </label>
    {/* Always shown, so how to clear the search is plain to see; dimmed while there is nothing to clear. */}
    <button type="button" className="contacts-search-clear" aria-label="Clear search" title="Clear search" disabled={!value}
      onClick={() => { onChange(""); inputRef.current?.focus(); }}>
      <X size={14} aria-hidden="true" />
    </button>
    <span className="contacts-search-resizer" role="separator" aria-label="Resize contact search" aria-orientation="vertical" aria-valuemin={minimumWidth} aria-valuemax={maximumWidth} aria-valuenow={width} tabIndex={0}
      onPointerDown={(event) => { drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width }; event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={(event) => { if (drag.current?.pointerId === event.pointerId) setWidth(Math.max(minimumWidth, Math.min(maximumWidth, drag.current.startWidth + (event.clientX - drag.current.startX)))); }}
      onPointerUp={(event) => { if (drag.current?.pointerId === event.pointerId) drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); setWidth((current) => Math.max(minimumWidth, Math.min(maximumWidth, current + (event.key === "ArrowRight" ? 20 : -20)))); } }} />
  </div>;
}

function ContactsSidebar({ contactCount }: { contactCount: number }) {
  return <Sidebar title="Contacts"><div className="contacts-sidebar-list">
    <button className="contacts-side-item selected" type="button"><UserRound size={16} /> All contacts <span>{contactCount}</span></button>
    <div className="contacts-side-section">Filters</div>
    <button className="contacts-side-item" type="button">Recently added</button>
    <button className="contacts-side-item" type="button">Has email</button>
    <button className="contacts-side-item" type="button">Has phone</button>
  </div></Sidebar>;
}

function SettingsNavigation({ page, onPageChange, onClose }: { page: SettingsPage; onPageChange: (page: SettingsPage) => void; onClose: () => void }) {
  return <Sidebar title="Settings" actions={<button className="contacts-icon-button settings-close-button" type="button" title="Close settings"
    aria-label="Close settings" onClick={onClose}><X size={16} aria-hidden="true" /></button>}><nav className="settings-navigation" aria-label="Settings groups">
    <button className="settings-navigation-link" type="button" aria-current={page === "appearance" ? "page" : undefined} onClick={() => onPageChange("appearance")}>Appearance</button>
    <button className="settings-navigation-link" type="button" aria-current={page === "cardFields" ? "page" : undefined} onClick={() => onPageChange("cardFields")}>Contact cards</button>
    <button className="settings-navigation-link" type="button" aria-current={page === "cards" ? "page" : undefined} onClick={() => onPageChange("cards")}>Business cards</button>
    <button className="settings-navigation-link" type="button" aria-current={page === "phones" ? "page" : undefined} onClick={() => onPageChange("phones")}>Phone numbers</button>
    {findImageEnabled && <button className="settings-navigation-link" type="button" aria-current={page === "photos" ? "page" : undefined} onClick={() => onPageChange("photos")}>Contact images</button>}
    <button className="settings-navigation-link" type="button" aria-current={page === "ai" ? "page" : undefined} onClick={() => onPageChange("ai")}>AI agent</button>
    <button className="settings-navigation-link" type="button" aria-current={page === "data" ? "page" : undefined} onClick={() => onPageChange("data")}>Where your data is kept</button>
    <button className="settings-navigation-link" type="button" aria-current={page === "account" ? "page" : undefined} onClick={() => onPageChange("account")}>Account</button>
    <button className="settings-navigation-link" type="button" aria-current={page === "about" ? "page" : undefined} onClick={() => onPageChange("about")}>About Better Contacts</button>
  </nav></Sidebar>;
}

/**
 * The scroll position that puts a card as near the middle of the card view as it can be while a row of cards still
 * sits at the top, where the view snaps to when scrolling stops.
 */
function centeredCardRowTop(scrollport: HTMLElement, card: HTMLElement) {
  const centered = card.offsetTop + card.offsetHeight / 2 - scrollport.clientHeight / 2;
  const gap = cardRowGap(scrollport);
  let nearest = 0;
  for (const other of scrollport.querySelectorAll<HTMLElement>(".contact-card")) {
    const rowTop = other.offsetTop - gap;
    if (Math.abs(rowTop - centered) < Math.abs(nearest - centered)) nearest = rowTop;
  }
  return Math.max(0, Math.min(nearest, scrollport.scrollHeight - scrollport.clientHeight));
}

/** The contact's business card in the corner of its card. Hidden if it cannot be loaded. */
function CardScanThumbnail({ contactId, scanId }: { contactId: string; scanId: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img className="contact-card-scan" src={cardScanThumbnailUrl(contactId, scanId)} alt="" title="Business card"
    loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />;
}

function findContactCard(scrollport: HTMLElement, id: string) {
  return scrollport.querySelector<HTMLElement>(`[data-contact-id="${CSS.escape(id)}"]`);
}

function ContactView({ ref, view, contacts, loading, error, indexedCards, shownCardFields, avatarColors, showFavorites, gridTheme, tableBackground, selectedBackground, indexField, onIndexFieldChange, scrollAnchor, selectedContactId, lastSelectedContactId, onSelectedContactChange, revealRequest, onContactMenu, onDuplicate, onDelete }: {
  ref: Ref<ContactViewHandle>;
  view: View;
  contacts: Contact[];
  loading: boolean;
  error: string | null;
  indexedCards: readonly IndexedCard[];
  /** The ids of the fields each card shows, from Settings → Contact cards. */
  shownCardFields: readonly string[];
  avatarColors: ReadonlyMap<string, AvatarColor>;
  showFavorites: boolean;
  gridTheme: ReturnType<typeof resolveTableTheme>;
  tableBackground: string;
  selectedBackground: string;
  indexField: ContactIndexField;
  onIndexFieldChange: (field: ContactIndexField) => void;
  scrollAnchor?: ContactScrollAnchor;
  selectedContactId: string | null;
  lastSelectedContactId: string | null;
  onSelectedContactChange: (id: string | null) => void;
  revealRequest?: RevealRequest;
  onContactMenu: (request: ContactMenuRequest) => void;
  onDuplicate: (contact: Contact) => void;
  onDelete: (contact: Contact) => void;
}) {
  const phoneFormats = useContext(PhoneFormatsContext);
  const gridRef = useRef<AgGridReact<Contact>>(null);
  const readyGridRef = useRef<GridApi<Contact>>(null);
  const cardsScrollRef = useRef<HTMLDivElement>(null);
  const previousIndexField = useRef(indexField);
  const restoredScroll = useRef<{ view: View; top: number } | undefined>(undefined);
  const scrollTimeout = useRef<number | undefined>(undefined);
  const cardSnap = useRef<{ frame: number; top: number } | undefined>(undefined);
  const [isScrolling, setIsScrolling] = useState(false);
  const indexedContactColumns = useMemo(() => contactColumns(indexField, phoneFormats), [indexField, phoneFormats]);
  const avatarContext = useMemo(() => ({ colors: avatarColors, showFavorites }), [avatarColors, showFavorites]);
  const listAvatarWidth = showFavorites ? favoriteAvatarColumnWidth : avatarColumnWidth;

  useLayoutEffect(() => {
    const api = gridRef.current?.api;
    if (api && !api.isDestroyed()) api.setColumnWidths([{ key: "avatar", newWidth: listAvatarWidth }]);
  }, [listAvatarWidth]);

  useEffect(() => () => {
    window.clearTimeout(scrollTimeout.current);
    cancelCardSnap();
  }, []);

  function getScrollAnchor(selectedId: string | null) {
    const savedPosition = restoredScroll.current;
    function restoredContactId(top: number) {
      // Keep the original contact when the card grid aligns it with neighboring cards or clamps at the bottom.
      if (savedPosition?.view === view && Math.abs(savedPosition.top - top) < 1) return scrollAnchor?.firstContactId;
    }

    const scrollport = cardsScrollRef.current;
    if (scrollport) {
      const top = scrollport.scrollTop;
      const firstCard = Array.from(scrollport.querySelectorAll<HTMLElement>("[data-contact-id]"))
        .find((card) => card.offsetTop + card.offsetHeight > top);
      const firstContactId = restoredContactId(top) ?? firstCard?.dataset.contactId;
      const selectedCard = selectedId == null ? null : findContactCard(scrollport, selectedId);
      const visibleSelectedId = selectedCard && selectedCard.offsetTop < top + scrollport.clientHeight
        && selectedCard.offsetTop + selectedCard.offsetHeight > top ? selectedId ?? undefined : undefined;
      return firstContactId == null ? undefined : { firstContactId, visibleSelectedId };
    }

    const api = gridRef.current?.api;
    if (!api || api.isDestroyed()) return;
    const { top, bottom } = api.getVerticalPixelRange();
    let firstContactId = restoredContactId(top);
    // AG Grid's first rendered row can be above the viewport in the row buffer.
    for (let index = api.getFirstDisplayedRowIndex(); firstContactId == null && index <= api.getLastDisplayedRowIndex(); index++) {
      const row = api.getDisplayedRowAtIndex(index);
      if (row?.rowTop != null && row.rowTop + (row.rowHeight ?? 0) > top) firstContactId = row.data?.id;
    }
    const selectedRow = selectedId == null ? undefined : api.getRowNode(selectedId);
    const visibleSelectedId = selectedRow?.rowTop != null && selectedRow.rowTop < bottom
      && selectedRow.rowTop + (selectedRow.rowHeight ?? 0) > top ? selectedId ?? undefined : undefined;
    return firstContactId == null ? undefined : { firstContactId, visibleSelectedId };
  }

  useImperativeHandle(ref, () => ({
    clearSelection() {
      gridRef.current?.api?.deselectAll();
    },
    scrollToTop() {
      cancelCardSnap();
      restoredScroll.current = undefined;
      cardsScrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
      gridRef.current?.api?.ensureIndexVisible(0, "top");
    },
    getViewState() {
      const api = gridRef.current?.api;
      const selectedId = api && readyGridRef.current === api && !api.isDestroyed()
        ? api.getSelectedRows()[0]?.id ?? null
        : selectedContactId;
      return { selectedId, anchor: getScrollAnchor(selectedId) };
    },
  }));

  useLayoutEffect(() => {
    const scrollport = cardsScrollRef.current;
    const grid = scrollport?.querySelector<HTMLElement>(".contact-card-grid");
    if (!scrollport || !grid) return;

    const updateBottomPadding = () => updateCardSnapPadding(scrollport, grid);
    updateBottomPadding();
    const observer = new ResizeObserver(updateBottomPadding);
    observer.observe(scrollport, { box: "border-box" });
    observer.observe(grid);
    return () => {
      observer.disconnect();
      scrollport.style.removeProperty("--card-snap-padding");
    };
  }, [view, loading, error, indexedCards]);

  useLayoutEffect(() => {
    const scrollport = cardsScrollRef.current;
    if (view !== "cards" || !scrollport || !scrollAnchor) return;
    const gap = cardRowGap(scrollport);
    const firstCard = findContactCard(scrollport, scrollAnchor.firstContactId);
    if (firstCard) scrollport.scrollTop = firstCard.offsetTop - gap;
    if (scrollAnchor.visibleSelectedId != null) {
      const selectedCard = findContactCard(scrollport, scrollAnchor.visibleSelectedId);
      if (selectedCard) {
        const top = selectedCard.offsetTop;
        const bottom = top + selectedCard.offsetHeight;
        if (top < scrollport.scrollTop || bottom > scrollport.scrollTop + scrollport.clientHeight) {
          scrollport.scrollTop = top - gap;
        }
      }
    }
    restoredScroll.current = { view, top: scrollport.scrollTop };
  }, [view, loading, error, scrollAnchor]);

  const selectedIndex = indexedCards.findIndex(({ contact }) => contact.id === selectedContactId);
  const leadingPlaceholders = useCardDrawerLayout(cardsScrollRef, view === "cards" && !loading && !error, selectedIndex);

  function cancelCardSnap() {
    if (!cardSnap.current) return;
    window.cancelAnimationFrame(cardSnap.current.frame);
    cardSnap.current = undefined;
  }

  function settleCards(scrollport: HTMLElement) {
    const top = scrollport.scrollTop;
    if (cardSnap.current && Math.abs(cardSnap.current.top - top) < 1) return;
    cancelCardSnap();

    const gap = cardRowGap(scrollport);
    let nearest = 0;
    for (const card of scrollport.querySelectorAll<HTMLElement>(".contact-card")) {
      const cardTop = card.offsetTop - gap;
      if (Math.abs(cardTop - top) < Math.abs(nearest - top)) nearest = cardTop;
      if (cardTop >= top) break;
    }
    const target = Math.min(nearest, scrollport.scrollHeight - scrollport.clientHeight);
    if (Math.abs(target - top) < 1) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      scrollport.scrollTo({ top: target, behavior: "instant" });
      return;
    }

    let startTime: number | undefined;
    const snap = { frame: 0, top };
    function animate(time: number) {
      if (cardsScrollRef.current !== scrollport || Math.abs(scrollport.scrollTop - snap.top) >= 1) {
        cardSnap.current = undefined;
        return;
      }

      startTime ??= time;
      const progress = Math.min((time - startTime) / 220, 1);
      const easedProgress = 1 - (1 - progress) ** 3;
      scrollport.scrollTo({ top: top + (target - top) * easedProgress, behavior: "instant" });
      snap.top = scrollport.scrollTop;
      if (progress < 1) snap.frame = window.requestAnimationFrame(animate);
      else cardSnap.current = undefined;
    }

    snap.frame = window.requestAnimationFrame(animate);
    cardSnap.current = snap;
  }

  function showScrollbar(onIdle?: () => void) {
    setIsScrolling(true);
    window.clearTimeout(scrollTimeout.current);
    scrollTimeout.current = window.setTimeout(() => {
      setIsScrolling(false);
      onIdle?.();
    }, 200);
  }

  function applyIndexSort(api: GridApi<Contact>, field: ContactIndexField, scrollToCompany = true) {
    api.applyColumnState({
      defaultState: { sort: null },
      state: [{ colId: field === "company" ? "companyName" : "displayName", hide: false, sort: "asc" }],
    });
    if (field === "company" && scrollToCompany) window.requestAnimationFrame(() => {
      if (api.isDestroyed()) return;
      let firstCompanyRow: number | null = null;
      api.forEachNodeAfterFilterAndSort((node) => {
        if (firstCompanyRow == null && displayValue(node.data?.companyName)) firstCompanyRow = node.rowIndex;
      });
      if (firstCompanyRow != null) api.ensureIndexVisible(firstCompanyRow, "top");
    });
  }
  useEffect(() => {
    if (previousIndexField.current === indexField) return;
    previousIndexField.current = indexField;
    if (gridRef.current?.api) applyIndexSort(gridRef.current.api, indexField);
  }, [indexField]);

  function restoreList(api: GridApi<Contact>) {
    readyGridRef.current = api;
    if (selectedContactId != null) api.getRowNode(selectedContactId)?.setSelected(true, true);
    if (!scrollAnchor) return;
    const firstIndex = api.getRowNode(scrollAnchor.firstContactId)?.rowIndex;
    if (firstIndex != null) api.ensureIndexVisible(firstIndex, "top");
    if (scrollAnchor.visibleSelectedId != null) {
      const selectedIndex = api.getRowNode(scrollAnchor.visibleSelectedId)?.rowIndex;
      if (selectedIndex != null) api.ensureIndexVisible(selectedIndex);
    }
    restoredScroll.current = { view: "list", top: api.getVerticalPixelRange().top };
  }

  function changeIndexField(field: ContactIndexField) {
    if (field !== indexField) {
      cancelCardSnap();
      restoredScroll.current = undefined;
      cardsScrollRef.current?.scrollTo({ top: 0 });
      onIndexFieldChange(field);
    }
  }

  function scrollToSection(letter: string) {
    const cardsScroll = cardsScrollRef.current;
    if (cardsScroll) {
      cancelCardSnap();
      const card = cardsScroll.querySelector<HTMLElement>(`[data-index-letter="${letter}"]`);
      if (card) cardsScroll.scrollTo({ top: card.offsetTop - cardRowGap(cardsScroll) });
      return;
    }

    const api = gridRef.current?.api;
    if (!api) return;
    let targetRowIndex: number | null = null;
    api.forEachNodeAfterFilterAndSort((node) => {
      if (targetRowIndex == null && node.data && contactIndexLetter(contactIndexValue(node.data, indexField)) === letter) {
        targetRowIndex = node.rowIndex;
      }
    });
    if (targetRowIndex != null) api.ensureIndexVisible(targetRowIndex, "top");
  }

  useEffect(() => {
    if (!revealRequest) return;
    // A contact just added is not in the grid's rows or drawn as a card straight away: the grid takes in new row data,
    // and a cleared search or filter applies, over the next few frames. Keep trying until it is there.
    const maxAttempts = 120;
    let attempts = 0;
    let frame = 0;
    const reveal = () => {
      const api = gridRef.current?.api;
      if (api && !api.isDestroyed()) {
        const node = api.getRowNode(revealRequest.id);
        if (node?.rowIndex != null) {
          node.setSelected(true, true);
          api.ensureNodeVisible(node, "middle");
          return true;
        }
      }
      const scrollport = cardsScrollRef.current;
      const card = scrollport && findContactCard(scrollport, revealRequest.id);
      if (card) {
        cancelCardSnap();
        scrollport.scrollTo({ top: centeredCardRowTop(scrollport, card), behavior: "instant" });
        return true;
      }
      return false;
    };
    const attempt = () => {
      if (!reveal() && ++attempts < maxAttempts) frame = window.requestAnimationFrame(attempt);
    };
    frame = window.requestAnimationFrame(attempt);
    return () => window.cancelAnimationFrame(frame);
  }, [revealRequest]);

  function requestContactMenu(event: ReactMouseEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    // Text fields keep the browser's own menu for copy and paste.
    if (target.closest("input, textarea")) return;
    event.preventDefault();
    if (target.closest(".contacts-letter-index, .ag-header")) return;
    const contactId = target.closest<HTMLElement>("[data-contact-id]")?.dataset.contactId
      ?? target.closest("[row-id]")?.getAttribute("row-id") ?? null;
    // The keyboard's menu key reports no pointer position, so open the menu beside the focused contact.
    const bounds = target.getBoundingClientRect();
    const fromKeyboard = event.clientX === 0 && event.clientY === 0;
    // On a card's avatar showing the contact's image, rather than its initial: the menu offers to copy the image.
    const image = target.closest(".contact-card .contact-avatar.has-photo")?.querySelector("img");
    onContactMenu({
      imageUrl: image?.currentSrc || image?.src || undefined,
      x: fromKeyboard ? bounds.left + Math.min(24, bounds.width / 2) : event.clientX,
      y: fromKeyboard ? bounds.top + Math.min(24, bounds.height / 2) : event.clientY,
      contactId,
    });
  }

  return <section className="contacts-view" onContextMenu={requestContactMenu}>
    {loading ? <div className="contacts-loading" role="status" aria-label="Loading contacts"><span className="contacts-spinner" aria-hidden="true" /></div> : error ? <div className="contacts-notice error">{error}</div> : <>
      {view === "list" ? <div className="contacts-grid-shell" data-scrolling={isScrolling}>
        <ContactAvatarContext.Provider value={avatarContext}>
          <AgGridReact ref={gridRef} className="contact-grid" columnDefs={indexedContactColumns} defaultColDef={{ resizable: true, sortable: true, minWidth: 100 }} rowData={contacts} theme={gridTheme} cellSelection={false} suppressCellFocus rowSelection={{ mode: "singleRow", checkboxes: false, enableClickSelection: true }}
            overlayNoRowsTemplate="No contacts found."
            getRowId={({ data }) => data.id}
            onBodyScroll={() => showScrollbar()}
            onGridReady={({ api }) => {
              api.setColumnWidths([{ key: "avatar", newWidth: listAvatarWidth }]);
              applyIndexSort(api, indexField, !scrollAnchor);
            }}
            onFirstDataRendered={({ api }) => restoreList(api)}
            onSortChanged={({ source }) => {
              if (source === "uiColumnSorted") restoredScroll.current = undefined;
            }}
            onSelectionChanged={({ api, source, selectedNodes }) => {
              if (gridRef.current?.api === api && (source === "rowClicked" || source === "spaceKey")) {
                onSelectedContactChange(selectedNodes?.[0]?.data?.id ?? null);
              }
            }} />
        </ContactAvatarContext.Provider>
      </div> : <div className="contacts-cards-scroll" ref={cardsScrollRef} data-scrolling={isScrolling}
        onScroll={({ currentTarget }) => showScrollbar("onscrollend" in currentTarget ? undefined : () => settleCards(currentTarget))}
        onScrollEnd={({ currentTarget }) => settleCards(currentTarget)}
        onWheel={cancelCardSnap} onPointerDown={cancelCardSnap} onKeyDown={cancelCardSnap}
        style={{ "--contacts-selected-row": selectedBackground } as CSSProperties}>
        <div className="contact-card-grid">
          {Array.from({ length: leadingPlaceholders }, (_, index) => <span className="contact-card-placeholder" aria-hidden="true" key={index} />)}
          {indexedCards.map(({ contact, letter }) => {
            const name = contact.displayName ?? "Unnamed contact";
            const selected = selectedContactId === contact.id;
            const color = avatarColors.get(contact.id);
            return <div role="button" tabIndex={0} className="contact-card" key={contact.id} data-contact-id={contact.id} data-index-letter={letter}
              data-last-selected={!selected && contact.id === lastSelectedContactId ? true : undefined}
              aria-label={name} aria-description={contact.favorite ? "Favorite contact" : undefined} aria-pressed={selected}
              onClick={(event) => onSelectedContactChange(selected && (event.ctrlKey || event.metaKey) ? null : contact.id)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                event.preventDefault();
                onSelectedContactChange(selected ? null : contact.id);
              }}>
              {color && <ContactAvatar contact={contact} color={color} />}
              {contact.cardScanId && <CardScanThumbnail key={contact.cardScanId} contactId={contact.id} scanId={contact.cardScanId} />}
              <span className="contact-card-main">
                <span className="contact-card-heading">
                  <span className="contact-card-name">{name}</span>
                  {contact.favorite && <Star className="contact-favorite-icon" size={13} aria-hidden="true" />}
                </span>
                {cardBlocks(contact, shownCardFields, phoneFormats).map((block, index) => <span className={`contact-card-${block.look}`} key={index}>
                  {block.lines.map((line, number) => <span key={number} title={line}>{line}</span>)}
                </span>)}
              </span>
              <span className="contact-card-actions">
                <button type="button" title="Duplicate" aria-label={`Duplicate ${name}`}
                  onClick={(event) => { event.stopPropagation(); onDuplicate(contact); }}><Copy size={14} aria-hidden="true" /></button>
                <button type="button" className="danger" title="Delete" aria-label={`Delete ${name}`}
                  onClick={(event) => { event.stopPropagation(); onDelete(contact); }}><Trash2 size={14} aria-hidden="true" /></button>
              </span>
            </div>;
          })}
          {!contacts.length && <div className="contacts-notice">No contacts found.</div>}
        </div>
      </div>}
      <ContactAlphabetIndex field={indexField} onFieldChange={changeIndexField} onLetterSelect={scrollToSection} background={tableBackground} />
    </>}
  </section>;
}

function ContactAlphabetIndex({ field, onFieldChange, onLetterSelect, background }: {
  field: ContactIndexField;
  onFieldChange: (field: ContactIndexField) => void;
  onLetterSelect: (letter: string) => void;
  background: string;
}) {
  const indexMenuRef = useRef<HTMLDivElement>(null);
  const [indexMenuOpen, setIndexMenuOpen] = useState(false);
  useEffect(() => {
    if (!indexMenuOpen) return;
    function closeIndexMenu(event: PointerEvent) {
      if (!indexMenuRef.current?.contains(event.target as Node)) setIndexMenuOpen(false);
    }
    document.addEventListener("pointerdown", closeIndexMenu);
    return () => document.removeEventListener("pointerdown", closeIndexMenu);
  }, [indexMenuOpen]);

  return <nav className="contacts-letter-index" style={{ "--contacts-table-background": background } as CSSProperties} aria-label="Contact alphabet index">
    <div className="contacts-index-menu" ref={indexMenuRef}>
      <button className="contacts-index-menu-trigger" type="button" title="Choose index field" aria-label="Choose alphabet index field" aria-haspopup="menu" aria-expanded={indexMenuOpen} onClick={() => setIndexMenuOpen((current) => !current)}><EllipsisVertical size={15} /></button>
      {indexMenuOpen && <div className="contacts-index-menu-popup" role="menu">
        {contactIndexFields.map(({ id, label }) => <button type="button" role="menuitemradio" aria-checked={id === field} key={id} onClick={() => { onFieldChange(id); setIndexMenuOpen(false); }}>
          <span>{id === field && <Check size={12} />}</span>{label}
        </button>)}
      </div>}
    </div>
    <div className="contacts-letter-buttons">
      {contactIndexLetters.map((letter) => <button type="button" key={letter} onClick={() => onLetterSelect(letter)} aria-label={`Scroll to contacts beginning with ${letter}`}>{letter}</button>)}
    </div>
  </nav>;
}

function ThemeFamilySelect({ families, value, onChange }: { families: readonly ThemeFamily[]; value: string; onChange: (familyId: string) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = families.find((family) => family.id === value) ?? families[0];
  const sortedFamilies = useMemo(() => [...families].sort((left, right) => {
    const leftStartsWithNumber = /^\d/.test(left.name);
    const rightStartsWithNumber = /^\d/.test(right.name);
    if (leftStartsWithNumber !== rightStartsWithNumber) return leftStartsWithNumber ? -1 : 1;
    return left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" });
  }), [families]);
  useEffect(() => {
    if (!open) return;
    function closeOnOutsideClick(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);
  return <div className="theme-family-select" ref={rootRef}>
    <button className="theme-family-select-trigger" type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
      <span>{selected.name}{isTableLinkedTheme(selected.id) && <Link2 size={13} aria-hidden="true" />}</span><ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div className="theme-family-select-menu" role="listbox" aria-label="Color theme">
      {sortedFamilies.map((family) => <button key={family.id} type="button" role="option" aria-selected={family.id === selected.id} onClick={() => { onChange(family.id); setOpen(false); }}>
        <span className="theme-family-select-check">{family.id === selected.id && <Check size={13} aria-hidden="true" />}</span>
        <span className="theme-family-select-name">{family.name}{isTableLinkedTheme(family.id) && <Link2 size={13} aria-hidden="true" />}</span>
      </button>)}
    </div>}
  </div>;
}

function SettingsView({ mode, onModeChange, fontSize, onFontSizeChange, accentColor, onAccentColorChange, themeFamilies, selectedThemeFamilyId, onThemeFamilyChange, tablePreferences, onTablePreferencesChange }: {
  mode: ThemeMode;
  onModeChange: (mode: ThemeMode) => void;
  fontSize: number;
  onFontSizeChange: (size: number) => void;
  accentColor: string;
  onAccentColorChange: (color: string) => void;
  themeFamilies: readonly ThemeFamily[];
  selectedThemeFamilyId: string;
  onThemeFamilyChange: (familyId: string) => void;
  tablePreferences: FOTablePreferences;
  onTablePreferencesChange: (preferences: FOTablePreferences) => void;
}) {
  const tablePreviewTheme = useMemo(() => resolveTableTheme(tablePreferences, mode, accentColor, fontSize), [accentColor, fontSize, mode, tablePreferences]);
  function updateTableOverrides(overrides: Partial<FOTableOverrides>) {
    onTablePreferencesChange({ ...tablePreferences, overrides: { ...tablePreferences.overrides, ...overrides } });
  }
  const selectedTableFamily = tableThemeFamilies.find((family) => family.id === tablePreferences.themeFamilyId) ?? tableThemeFamilies[0];
  function selectTableFamily(family: (typeof tableThemeFamilies)[number]) {
    if (family.id === tablePreferences.themeFamilyId) return;
    onTablePreferencesChange({
      themeFamilyId: family.id,
      overrides: {
        ...tablePreferences.overrides,
        customColor: family.defaultColor ?? tablePreferences.overrides.customColor,
        temperature: family.defaultTemperature ?? tablePreferences.overrides.temperature,
      },
    });
    if (isTableLinkedTheme(selectedThemeFamilyId) && family.defaultColor) onThemeFamilyChange(`table-${family.id}`);
  }
  function swatches(colors: typeof macAccentColors, platform: "apple" | "windows") {
    return colors.map((color) => <button className={accentColor.toLowerCase() === color.value ? "accent-swatch selected" : "accent-swatch"} key={color.value} type="button"
      style={{ "--swatch-color": color.value } as CSSProperties} onClick={() => onAccentColorChange(color.value)} aria-label={`${color.name} accent`} aria-pressed={accentColor.toLowerCase() === color.value} title={color.name}>
      <img className="swatch-platform-icon" src={`/${platform}-icon.svg`} alt="" /></button>);
  }
  return <section className="contacts-settings-page"><div className="contacts-settings"><section className="settings-group" id="appearance-settings" aria-labelledby="appearance-settings-heading">
    <h2 id="appearance-settings-heading">Appearance</h2>
    <div className="contacts-theme-setting"><span>Color theme</span><div className="contacts-theme-setting-row"><ThemeFamilySelect families={themeFamilies} value={selectedThemeFamilyId} onChange={onThemeFamilyChange} />{isTableLinkedTheme(selectedThemeFamilyId) && <span className="table-linked-theme-message">Application color theme is linked to table color selected below</span>}</div></div>
    <div className="contacts-theme-setting">
      <span id="color-mode-label">Mode</span>
      <div className="table-temperature-toggle color-mode-toggle" role="group" aria-labelledby="color-mode-label">
        <button type="button" aria-pressed={mode === "light"} onClick={() => onModeChange("light")}><Sun size={13} aria-hidden="true" /> Light</button>
        <button type="button" aria-pressed={mode === "dark"} onClick={() => onModeChange("dark")}><Moon size={13} aria-hidden="true" /> Dark</button>
      </div>
    </div>
    <div className="contacts-theme-setting">
      <label htmlFor="font-size-setting">Font size</label>
      <div className="font-size-setting">
        <span className="font-size-sample small" aria-hidden="true">A</span>
        <input id="font-size-setting" type="range" min={minFontSize} max={maxFontSize} step={1} value={fontSize}
          aria-valuetext={`${fontSize} pixels`} onChange={(event) => onFontSizeChange(clampFontSize(Number(event.target.value)))} />
        <span className="font-size-sample large" aria-hidden="true">A</span>
        <output htmlFor="font-size-setting">{fontSize} px</output>
        <button type="button" className="table-color-revert" title="Restore the default font size" aria-label="Restore the default font size"
          disabled={fontSize === defaultFontSize} onClick={() => onFontSizeChange(defaultFontSize)}><RotateCcw size={14} aria-hidden="true" /></button>
      </div>
    </div>
    <div className="contacts-setting-label">Accent color</div>
    <div className="accent-picker" role="group" aria-label="Accent color"><div className="accent-group" aria-label="macOS colors">{swatches(macAccentColors, "apple")}</div>
      <div className="accent-group" aria-label="Windows colors">{swatches(windowsAccentColors, "windows")}</div>
      <label className="accent-swatch custom-swatch" title="Custom accent color" aria-label="Custom accent color"><span style={{ backgroundColor: accentColor }} /><input type="color" value={accentColor} onChange={(event) => onAccentColorChange(event.target.value)} /></label>
    </div>
    <section className="table-settings" aria-labelledby="table-style-label">
      <div className="contacts-setting-label" id="table-style-label">Table style</div>
      <div className="table-style-layout">
        <div className="table-theme-palette" role="radiogroup" aria-labelledby="table-style-label">{tableThemeFamilies.map((family) => <button key={family.id} type="button" role="radio" aria-checked={tablePreferences.themeFamilyId === family.id} className={tablePreferences.themeFamilyId === family.id ? "selected" : ""} onClick={() => selectTableFamily(family)}>{family.defaultColor && <Palette className="table-theme-color-icon" size={14} aria-hidden="true" />}<strong>{family.name}</strong><span>{family.description}</span></button>)}</div>
        <div className="table-theme-preview-column">
          <div className="table-theme-preview" aria-label="Table style preview"><AgGridReact columnDefs={tablePreviewColumns} defaultColDef={{ sortable: false, resizable: false }} rowData={tablePreviewRows} suppressCellFocus theme={tablePreviewTheme} /></div>
          {selectedTableFamily.defaultColor && <div className="table-color-controls"><label><input type="checkbox" checked={tablePreferences.overrides.useAccentColor} onChange={(event) => updateTableOverrides({ useAccentColor: event.target.checked })} /> Use accent color</label><label className="accent-swatch custom-swatch" title="Custom table color" aria-label="Custom table color"><span style={{ backgroundColor: tablePreferences.overrides.customColor }} /><input type="color" value={tablePreferences.overrides.customColor} onClick={() => updateTableOverrides({ useAccentColor: false })} onChange={(event) => updateTableOverrides({ customColor: event.target.value, useAccentColor: false })} /></label><button className="table-color-revert" type="button" title="Restore default table color" aria-label="Restore default table color" onClick={() => updateTableOverrides({ customColor: selectedTableFamily.defaultColor, useAccentColor: false })}><RotateCcw size={14} aria-hidden="true" /></button><div className="table-temperature-toggle" role="group" aria-label="Table color temperature"><button type="button" aria-pressed={tablePreferences.overrides.temperature === "warm"} onClick={() => updateTableOverrides({ temperature: "warm" })}>Warm</button><button type="button" aria-pressed={tablePreferences.overrides.temperature === "cool"} onClick={() => updateTableOverrides({ temperature: "cool" })}>Cool</button></div></div>}
        </div>
      </div>
      <div className="table-overrides">
        <label><span>Density</span><select value={tablePreferences.overrides.density} onChange={(event) => updateTableOverrides({ density: event.target.value as FOTableOverrides["density"] })}><option value="compact">Compact</option><option value="comfortable">Comfortable</option><option value="spacious">Spacious</option></select></label>
        <label><span>Row height</span><input type="number" min="24" max="64" value={tablePreferences.overrides.rowHeight} onChange={(event) => updateTableOverrides({ rowHeight: Number(event.target.value) })} /></label>
        <label><span>Header height</span><input type="number" min="24" max="64" value={tablePreferences.overrides.headerHeight} onChange={(event) => updateTableOverrides({ headerHeight: Number(event.target.value) })} /></label>
      </div>
      <div className="table-options">
        <label><input type="checkbox" checked={tablePreferences.overrides.showRowBorders} onChange={(event) => updateTableOverrides({ showRowBorders: event.target.checked })} /> Row borders</label>
        <label><input type="checkbox" checked={tablePreferences.overrides.showColumnBorders} onChange={(event) => updateTableOverrides({ showColumnBorders: event.target.checked })} /> Column borders</label>
        <label><input type="checkbox" checked={tablePreferences.overrides.stripedRows} onChange={(event) => updateTableOverrides({ stripedRows: event.target.checked })} /> Striped rows</label>
      </div>
    </section>
  </section></div></section>;
}

/** Where the contact search is kept across page refreshes. */
const searchStorageKey = "better-contacts.search";
const allPhotoSources: readonly PhotoSource[] = ["gravatar", "github", "wikipedia", "logo", "ai"];
/** The setting each image source is saved as. */
const photoSourceSettings = {
  gravatar: "photoLookupGravatar", github: "photoLookupGitHub", wikipedia: "photoLookupWikipedia", logo: "photoLookupLogo", ai: "photoLookupAi",
} as const satisfies Record<PhotoSource, keyof UserSettings>;

/** The font size the app was designed at, which every size in its styles is relative to. */
const defaultFontSize = 13;
const minFontSize = 10;
const maxFontSize = 20;
/** The CSS custom property every font size in index.css is multiplied by. */
const fontScaleProperty = "--contacts-font-scale";

function clampFontSize(size: number) {
  return Number.isFinite(size) ? Math.min(maxFontSize, Math.max(minFontSize, Math.round(size))) : defaultFontSize;
}

function ContactsSession(props: Parameters<typeof ContactsApp>[0]) {
  const auth = useAuth();
  const theme = themeForMode(props.themeFamily, props.mode);
  const logo = <ContactIcon size={30} strokeWidth={1.6} />;
  const [signInError] = useState(() => new URLSearchParams(window.location.search).get("signInError"));

  useEffect(() => {
    if (signInError) window.history.replaceState(null, "", window.location.pathname);
  }, [signInError]);

  if (auth.status === "unauthenticated") {
    const { className, style } = resolveTheme(theme);
    return <div className={`fo-auth-screen contacts-auth-screen ${className}`} style={style}>
      <main className="fo-auth-panel">
        <div className="fo-auth-logo">{logo}</div>
        <div><p className="fo-auth-app-name">Better Contacts</p><h1>People, organized.</h1></div>
        {(signInError ?? auth.error) && <p className="fo-auth-error" role="alert">{signInError ?? auth.error}</p>}
        <a className="fo-auth-button" href={auth.loginUrl}>Sign in with Microsoft</a>
        <p className="contacts-auth-hint">Use the email address and password for your Microsoft 365, Outlook.com, or Exchange account. Microsoft may also ask for a verification code.</p>
        <p className="contacts-auth-hint">Better Contacts reads and edits your Outlook contacts, and keeps business card scans and original images in a Better Contacts folder in your OneDrive.</p>
      </main>
    </div>;
  }

  return <AuthGate appName="Better Contacts" headline="People, organized." loadingLabel="" logo={logo} theme={theme}><ContactsApp {...props} /></AuthGate>;
}

function App() {
  const [mode, setMode] = useThemePreference("better-contacts-theme-mode");
  const [themeFamily, setThemeFamilyId] = useThemeFamilyPreference(betterContactsThemeFamilies, "better-contacts-theme-family");
  return <AuthProvider><ContactsSession mode={mode} themeFamily={themeFamily} onModeChange={setMode} onThemeFamilyChange={setThemeFamilyId} /></AuthProvider>;
}

export default App;

/** The theme values the file picker's styles use, read from this window so its own window looks the same. */
const filePickerThemeVariables = [
  fontScaleProperty, "--fo-accent", "--fo-border", "--fo-editor", "--fo-hover", "--fo-muted", "--fo-tabbar", "--fo-text", "--fo-text-strong", "--contacts-danger",
];

function filePickerTheme(): Record<string, string> {
  const root = document.querySelector(".better-contacts-layout") ?? document.documentElement;
  const style = getComputedStyle(root);
  const theme: Record<string, string> = { "font-family": style.fontFamily, "color-scheme": style.colorScheme };
  for (const name of filePickerThemeVariables) {
    const value = style.getPropertyValue(name).trim();
    if (value) theme[name] = value;
  }
  return theme;
}
