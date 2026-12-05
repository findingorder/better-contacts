import type { Contact } from "./api";
import type { AvatarColor } from "./avatarPalette";

export function ContactAvatar({ contact, color }: { contact: Contact; color: AvatarColor }) {
  const personName = contact.displayName?.trim() || contact.givenName?.trim() || contact.surname?.trim();
  const companyName = contact.companyName?.trim();
  const [initial] = personName || companyName?.match(/\p{L}/u)?.[0] || companyName || "?";

  return <span className="contact-avatar" aria-hidden="true" style={{ backgroundColor: color.background, color: color.foreground }}>
    {initial}
  </span>;
}
