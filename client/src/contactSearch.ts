import type { Contact } from "./api";
import { phoneSearchDigits } from "./phoneNumbers";

interface SearchText { text: string; phoneDigits: string[] }

/** Contacts are replaced, never changed in place, so what is searched in each is worked out once. */
const searchTexts = new WeakMap<Contact, SearchText>();

function searchText(contact: Contact): SearchText {
  let found = searchTexts.get(contact);
  if (!found) {
    const phones = [contact.mobilePhone, ...contact.businessPhones, ...contact.homePhones].filter((phone) => phone != null);
    const text = [
      contact.displayName, contact.givenName, contact.surname, contact.companyName, contact.jobTitle,
      ...contact.emailAddresses.map(({ address }) => address), ...phones,
      ...[contact.businessAddress, contact.homeAddress, contact.otherAddress].flatMap((address) =>
        [address?.street, address?.city, address?.state, address?.postalCode, address?.countryOrRegion]),
      contact.personalNotes,
    ].join(" ").toLocaleLowerCase();
    found = { text, phoneDigits: phones.flatMap(phoneSearchDigits) };
    searchTexts.set(contact, found);
  }
  return found;
}

/**
 * Whether every word typed is somewhere in the contact. A word made of digits and phone punctuation, such as "(202)",
 * "555-0123" or "2025550123", also matches a phone number with those digits, however the number is written.
 */
export function matchesContactSearch(contact: Contact, query: string) {
  const { text, phoneDigits } = searchText(contact);
  return query.trim().toLocaleLowerCase().split(/\s+/).every((term) => {
    if (text.includes(term)) return true;
    if (!/^[\d()+./\u2010-\u2015-]+$/.test(term)) return false;
    const digits = term.replace(/\D/g, "");
    return digits !== "" && phoneDigits.some((phone) => phone.includes(digits));
  });
}
