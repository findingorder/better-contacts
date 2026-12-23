import type { Contact } from "./api";

/** The letter an avatar shows without a photo: the person's, else the company's first letter. */
export function avatarInitial(contact: Contact) {
  const personName = contact.displayName?.trim() || contact.givenName?.trim() || contact.surname?.trim();
  const companyName = contact.companyName?.trim();
  const [initial] = personName || companyName?.match(/\p{L}/u)?.[0] || companyName || "?";
  return initial;
}
