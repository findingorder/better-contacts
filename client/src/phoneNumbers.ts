import { parsePhoneNumberFromString, type PhoneNumber } from "libphonenumber-js/min";

/** How U.S. numbers are shown. "stored" shows a number exactly as Outlook has it. */
export type UsPhoneFormat = "stored" | "parentheses" | "dashes" | "dots" | "spaces" | "plusDashes" | "plusSpaces";
/** How numbers from outside the +1 countries are shown. */
export type InternationalPhoneFormat = "stored" | "spaces" | "dashes" | "dots" | "compact";
export interface PhoneFormats { us: UsPhoneFormat; international: InternationalPhoneFormat }

export const defaultPhoneFormats: PhoneFormats = { us: "stored", international: "stored" };

export const usPhoneFormats: { value: UsPhoneFormat; label: string }[] = [
  { value: "stored", label: "As stored in Outlook" },
  { value: "parentheses", label: "(202) 555-0123" },
  { value: "dashes", label: "202-555-0123" },
  { value: "dots", label: "202.555.0123" },
  { value: "spaces", label: "202 555 0123" },
  { value: "plusDashes", label: "+1 202-555-0123" },
  { value: "plusSpaces", label: "+1 202 555 0123" },
];

export const internationalPhoneFormats: { value: InternationalPhoneFormat; label: string }[] = [
  { value: "stored", label: "As stored in Outlook" },
  { value: "spaces", label: "+44 20 7946 0123" },
  { value: "dashes", label: "+44-20-7946-0123" },
  { value: "dots", label: "+44.20.7946.0123" },
  { value: "compact", label: "+442079460123" },
];

const parsed = new Map<string, PhoneNumber | undefined>();

/**
 * The number, or undefined for text that is not wholly one phone number ("555-0123", "ask for Ann"). A number without a
 * country code is taken as a U.S. one, which it has to look like: ten digits, or eleven starting with 1.
 */
function parsePhone(text: string): PhoneNumber | undefined {
  if (!parsed.has(text)) {
    const number = parsePhoneNumberFromString(text, { defaultCountry: "US", extract: false });
    const valid = number && (number.countryCallingCode === "1"
      ? /^[2-9]\d{2}[2-9]\d{6}$/.test(number.nationalNumber)
      : number.isPossible());
    parsed.set(text, valid ? number : undefined);
  }
  return parsed.get(text);
}

/** A stored number in the formats chosen in Settings. Text that is not a complete phone number is left as it is. */
export function formatPhone(stored: string, formats: PhoneFormats): string {
  const text = stored.trim();
  const number = parsePhone(text);
  if (!number) return text;
  const isUs = number.countryCallingCode === "1";
  if ((isUs ? formats.us : formats.international) === "stored") return text;
  const extension = number.ext ? ` ext. ${number.ext}` : "";
  if (isUs) {
    const [area, exchange, line] = [number.nationalNumber.slice(0, 3), number.nationalNumber.slice(3, 6), number.nationalNumber.slice(6)];
    const shown = {
      stored: text,
      parentheses: `(${area}) ${exchange}-${line}`,
      dashes: `${area}-${exchange}-${line}`,
      dots: `${area}.${exchange}.${line}`,
      spaces: `${area} ${exchange} ${line}`,
      plusDashes: `+1 ${area}-${exchange}-${line}`,
      plusSpaces: `+1 ${area} ${exchange} ${line}`,
    }[formats.us];
    return shown + extension;
  }
  // The groups are the country's own, such as +44 20 7946 0123 and +33 1 99 00 12 34.
  const groups = (parsePhone(number.number) ?? number).formatInternational().replaceAll("-", " ");
  const shown = {
    stored: text,
    spaces: groups,
    dashes: groups.replaceAll(" ", "-"),
    dots: groups.replaceAll(" ", "."),
    compact: number.number,
  }[formats.international];
  return shown + extension;
}

/**
 * The digits a phone number can be searched by, however it is stored: as they are, with the country code, and as dialed
 * within the country (020 7946 0123 for +44 20 7946 0123).
 */
export function phoneSearchDigits(stored: string): string[] {
  const number = parsePhone(stored.trim());
  // Parsed again from the number alone, to leave out any extension.
  const national = number && parsePhone(number.number)?.formatNational();
  return [stored, number?.number, national].map((text) => (text ?? "").replace(/\D/g, "")).filter(Boolean);
}
