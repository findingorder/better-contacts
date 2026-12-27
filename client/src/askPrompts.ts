import type { Contact } from "./api";

/** The name the AI agent is asked to find an image for: the contact's name, or else its company's. */
export function avatarSearchName(contact: Contact) {
  return contact.displayName?.trim() || [contact.givenName?.trim(), contact.surname?.trim()].filter(Boolean).join(" ")
    || contact.companyName?.trim() || "this contact";
}

/** What the AI agent is asked to find an avatar image for a contact, unless Settings has the user's own wording. */
export const defaultFindImagePrompt = "Please find a suitable avatar image for {contact-name}. If you can't find a picture of the person, find a picture of the company logo. "
  + "If you are using the company logo, before you look anywhere else, look in this contacts database to see if there are other contacts "
  + "with the same (or similar) company names, and offer those images.";

/** The longest prompt kept in Settings, which are stored with the Microsoft account. */
export const maxFindImagePromptLength = 2000;

/** The placeholders a Find Image prompt may use, each replaced with the open contact's details. */
export const findImagePlaceholders: { token: string; description: string; value: (contact: Contact) => string }[] = [
  { token: "{contact-name}", description: "The contact's name, or its company's name when it has none", value: avatarSearchName },
  { token: "{first-name}", description: "The contact's first name", value: (contact) => contact.givenName?.trim() ?? "" },
  { token: "{last-name}", description: "The contact's last name", value: (contact) => contact.surname?.trim() ?? "" },
  { token: "{company}", description: "The contact's company", value: (contact) => contact.companyName?.trim() ?? "" },
  { token: "{job-title}", description: "The contact's job title", value: (contact) => contact.jobTitle?.trim() ?? "" },
];

/** What the AI agent is asked to find an avatar image for a contact: from the avatar menu and the Ask panel. */
export function findAvatarImageQuestion(contact: Contact, prompt = "") {
  const template = prompt.trim() || defaultFindImagePrompt;
  return findImagePlaceholders.reduce((text, { token, value }) => text.replaceAll(token, value(contact)), template);
}
