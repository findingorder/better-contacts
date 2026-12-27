import type { Contact } from "./api";

/** The name the AI agent is asked to find an image for: the contact's name, or else its company's. */
export function avatarSearchName(contact: Contact) {
  return contact.displayName?.trim() || [contact.givenName?.trim(), contact.surname?.trim()].filter(Boolean).join(" ")
    || contact.companyName?.trim() || "this contact";
}

/** What the AI agent is asked to find an avatar image for a contact: from the avatar menu and the Ask panel. */
export function findAvatarImageQuestion(contact: Contact) {
  return `Please find a suitable avatar image for ${avatarSearchName(contact)}. If you can't find a picture of the person, find a picture of the company logo. `
    + "If you are using the company logo, before you look anywhere else, look in this contacts database to see if there are other contacts "
    + "with the same (or similar) company names, and offer those images.";
}
