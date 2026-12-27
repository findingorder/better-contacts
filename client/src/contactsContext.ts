import { createContext } from "react";
import type { Contact } from "./api";
import { defaultPhoneFormats, type PhoneFormats } from "./phoneNumbers";

/** Every contact, for looking up others at the same company (whose company logo a contact can reuse). */
export const ContactsContext = createContext<readonly Contact[]>([]);

/** How phone numbers are shown, chosen in Settings. */
export const PhoneFormatsContext = createContext<PhoneFormats>(defaultPhoneFormats);
