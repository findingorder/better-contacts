import type { Contact, ContactDetails } from "./api";

/** Stands in for the contact while the drawer shows the empty form for a new one. */
export const newContactId = "new-contact";

export const emptyDetails: ContactDetails = {
  id: newContactId, displayName: null, givenName: null, surname: null, companyName: null, jobTitle: null,
  emailAddresses: [], businessPhones: [], homePhones: [], mobilePhone: null,
};

export const newContact: Contact = emptyDetails;

/** A scanned business card, as a PDF or an image, to fill in a new contact from. */
export interface CardImport {
  /** Tells one import from the next, so picking another card starts a fresh form. */
  id: number;
  file: File;
}
