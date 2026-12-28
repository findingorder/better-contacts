/**
 * The fields a contact's card can show in the card view, in the order they appear on it. Settings → Contact cards
 * lists them in this order with a check box each, and the card draws the ones checked.
 */
import type { Contact, ContactAddress, ContactDetails } from "./api";
import { formatPhone, type PhoneFormats } from "./phoneNumbers";

/** How a field looks on the card. Neighbors with the same look are drawn as one block. */
export type CardFieldLook = "title" | "company" | "details" | "address" | "extra";

interface CardField {
  /** What the setting is saved as; letters only, since the ids are saved joined by commas. */
  id: string;
  label: string;
  /** Shown under the label in Settings, where the label alone does not say what appears. */
  description?: string;
  look: CardFieldLook;
  /** Ahead of the value on the card, for a value that does not say what it is, such as a manager's name. */
  prefix?: string;
  /** The field's lines on the card, blank ones included; none when the contact has nothing in it. */
  lines: (contact: ContactDetails, formats: PhoneFormats) => (string | null | undefined)[];
}

const emailsOf = (contact: Contact) => contact.emailAddresses.map((email) => email.address?.trim() ?? "").filter(Boolean);
const phonesOf = (contact: Contact) =>
  [contact.mobilePhone, ...contact.businessPhones, ...contact.homePhones].map((phone) => phone?.trim() ?? "").filter(Boolean);

/** The contact's main email: the first it has. */
export function contactEmail(contact: Contact) { return emailsOf(contact)[0] ?? ""; }

/** The contact's main phone: the mobile number, else the first work number, else the first home number. */
export function contactPhone(contact: Contact, formats: PhoneFormats) { return formatPhone(phonesOf(contact)[0] ?? "", formats); }

/** An address as its lines: the street (which may be more than one), then city, state and postal code, then country. */
function addressLines(address?: ContactAddress | null): string[] {
  if (!address) return [];
  const cityLine = [[address.city, address.state].map((part) => part?.trim()).filter(Boolean).join(", "), address.postalCode?.trim()]
    .filter(Boolean).join(" ");
  return [...(address.street ?? "").split(/\r?\n/), cityLine, address.countryOrRegion ?? ""].map((line) => line.trim()).filter(Boolean);
}

/** The contact's main address: the first of work, home and other that has a street. */
const mainAddress = (contact: Contact) =>
  [contact.businessAddress, contact.homeAddress, contact.otherAddress].find((address) => address?.street?.trim());

/** Outlook's birthday is a day at some time in UTC, so it is read as UTC to stay on that day everywhere. */
function birthdayText(birthday?: string | null) {
  const day = birthday ? new Date(`${birthday.slice(0, 10)}T00:00:00Z`) : undefined;
  return day && !Number.isNaN(day.getTime())
    ? day.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) : "";
}

const joined = (values?: readonly string[] | null) => (values ?? []).map((value) => value.trim()).filter(Boolean).join(", ");

export const cardFields: readonly CardField[] = [
  { id: "title", label: "Prefix", look: "extra", prefix: "Prefix", lines: (contact) => [contact.title] },
  { id: "givenName", label: "First name", look: "extra", prefix: "First name", lines: (contact) => [contact.givenName] },
  { id: "middleName", label: "Middle name", look: "extra", prefix: "Middle name", lines: (contact) => [contact.middleName] },
  { id: "surname", label: "Last name", look: "extra", prefix: "Last name", lines: (contact) => [contact.surname] },
  { id: "generation", label: "Suffix", look: "extra", prefix: "Suffix", lines: (contact) => [contact.generation] },
  { id: "initials", label: "Initials", look: "extra", prefix: "Initials", lines: (contact) => [contact.initials] },
  { id: "nickName", label: "Nickname", look: "extra", prefix: "Nickname", lines: (contact) => [contact.nickName] },
  { id: "fileAs", label: "File as", look: "extra", prefix: "File as", lines: (contact) => [contact.fileAs] },
  { id: "jobTitle", label: "Job title", look: "title", lines: (contact) => [contact.jobTitle] },
  { id: "company", label: "Company", look: "company", lines: (contact) => [contact.companyName] },
  { id: "department", label: "Department", look: "extra", prefix: "Department", lines: (contact) => [contact.department] },
  { id: "profession", label: "Profession", look: "extra", prefix: "Profession", lines: (contact) => [contact.profession] },
  { id: "officeLocation", label: "Office location", look: "extra", prefix: "Office", lines: (contact) => [contact.officeLocation] },
  { id: "manager", label: "Manager", look: "extra", prefix: "Manager", lines: (contact) => [contact.manager] },
  { id: "assistant", label: "Assistant", look: "extra", prefix: "Assistant", lines: (contact) => [contact.assistantName] },
  { id: "email", label: "Main email", description: "The first email address.", look: "details", lines: (contact) => [contactEmail(contact)] },
  { id: "otherEmails", label: "Other emails", look: "details", lines: (contact) => emailsOf(contact).slice(1) },
  {
    id: "phone", label: "Main phone", description: "The mobile phone, or else a work or home phone.", look: "details",
    lines: (contact, formats) => [contactPhone(contact, formats)],
  },
  { id: "mobilePhone", label: "Mobile phone", look: "details", prefix: "Mobile", lines: (contact, formats) => [formatPhone(contact.mobilePhone?.trim() ?? "", formats)] },
  { id: "businessPhones", label: "Work phones", look: "details", prefix: "Work", lines: (contact, formats) => contact.businessPhones.map((phone) => formatPhone(phone.trim(), formats)) },
  { id: "homePhones", label: "Home phones", look: "details", prefix: "Home", lines: (contact, formats) => contact.homePhones.map((phone) => formatPhone(phone.trim(), formats)) },
  { id: "imAddresses", label: "Instant messaging", look: "extra", prefix: "IM", lines: (contact) => [joined(contact.imAddresses)] },
  { id: "website", label: "Website", look: "extra", lines: (contact) => [contact.businessHomePage] },
  { id: "linkedIn", label: "LinkedIn profile", look: "extra", lines: (contact) => [contact.linkedIn?.trim().replace(/^https?:\/\/(www\.)?/i, "")] },
  {
    id: "address", label: "Main address", description: "The work address, or else the home or other address.", look: "address",
    lines: (contact) => addressLines(mainAddress(contact)),
  },
  { id: "businessAddress", label: "Work address", look: "address", prefix: "Work", lines: (contact) => addressLines(contact.businessAddress) },
  { id: "homeAddress", label: "Home address", look: "address", prefix: "Home", lines: (contact) => addressLines(contact.homeAddress) },
  { id: "otherAddress", label: "Other address", look: "address", prefix: "Other", lines: (contact) => addressLines(contact.otherAddress) },
  { id: "birthday", label: "Birthday", look: "extra", prefix: "Birthday", lines: (contact) => [birthdayText(contact.birthday)] },
  { id: "spouse", label: "Partner or spouse", look: "extra", prefix: "Partner", lines: (contact) => [contact.spouseName] },
  { id: "children", label: "Children", look: "extra", prefix: "Children", lines: (contact) => [joined(contact.children)] },
  { id: "categories", label: "Categories", look: "extra", prefix: "Categories", lines: (contact) => [joined(contact.categories)] },
  { id: "phoneticGivenName", label: "Phonetic first name", look: "extra", prefix: "Phonetic first name", lines: (contact) => [contact.yomiGivenName] },
  { id: "phoneticSurname", label: "Phonetic last name", look: "extra", prefix: "Phonetic last name", lines: (contact) => [contact.yomiSurname] },
  { id: "phoneticCompany", label: "Phonetic company name", look: "extra", prefix: "Phonetic company", lines: (contact) => [contact.yomiCompanyName] },
  { id: "notes", label: "Notes", description: "The first three lines.", look: "extra", lines: (contact) => (contact.personalNotes ?? "").split(/\r?\n/).filter((line) => line.trim()).slice(0, 3) },
];

/** The fields shown until the user chooses, the same as the server's default (src-tauri/src/settings.rs). */
export const defaultCardFields: readonly string[] = ["jobTitle", "company", "email", "phone", "address"];

/** The saved setting as field ids, in card order; ids this version does not know are left out. */
export function parseCardFields(saved: unknown): readonly string[] {
  if (typeof saved !== "string") return defaultCardFields;
  const chosen = saved.split(",");
  return cardFields.filter(({ id }) => chosen.includes(id)).map(({ id }) => id);
}

export interface CardBlock { look: CardFieldLook; lines: string[] }

/**
 * What a contact's card shows under the name: the chosen fields that have something in them. A main phone or
 * address also chosen by its own name (Mobile phone, Work address…) is shown once, under that name.
 */
export function cardBlocks(contact: Contact, chosen: readonly string[], formats: PhoneFormats): CardBlock[] {
  const blocks: CardBlock[] = [];
  const phoneShown = (phone: string) => cardFields.some((field) => ["mobilePhone", "businessPhones", "homePhones"].includes(field.id)
    && chosen.includes(field.id) && field.lines(contact, formats).includes(phone));
  for (const field of cardFields) {
    if (!chosen.includes(field.id)) continue;
    const lines = field.lines(contact, formats).map((line) => line?.trim() ?? "").filter(Boolean);
    if (lines.length === 0) continue;
    if (field.id === "phone" && phoneShown(lines[0])) continue;
    if (field.id === "address") {
      const main = mainAddress(contact);
      if ((["businessAddress", "homeAddress", "otherAddress"] as const).some((id) => chosen.includes(id) && contact[id] === main)) continue;
    }
    // An address has its name ahead of its first line only; each phone number has its own.
    const shown = lines.map((line, index) => field.prefix && (index === 0 || field.look === "details") ? `${field.prefix}: ${line}` : line);
    const last = blocks.at(-1);
    // Each address stays a block of its own, so two do not run together.
    if (last?.look === field.look && field.look !== "address") last.lines.push(...shown);
    else blocks.push({ look: field.look, lines: shown });
  }
  return blocks;
}
