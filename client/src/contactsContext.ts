import { createContext } from "react";
import type { Contact } from "./api";

/** Every contact, for looking up others at the same company (whose company logo a contact can reuse). */
export const ContactsContext = createContext<readonly Contact[]>([]);
