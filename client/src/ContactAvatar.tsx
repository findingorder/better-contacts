import { useState } from "react";
import { contactPhotoUrl, type Contact } from "./api";
import type { AvatarColor } from "./avatarPalette";
import { avatarInitial } from "./avatarInitial";

/**
 * The contact's Outlook photo, or its initial on its color while the photo loads or when it has none. `onPhotoStatus`
 * says which, once known.
 */
export function ContactAvatar({ contact, color, onPhotoStatus }: {
  contact: Contact;
  color: AvatarColor;
  onPhotoStatus?: (hasPhoto: boolean) => void;
}) {
  const initial = avatarInitial(contact);
  const url = contactPhotoUrl(contact.id, contact.photoVersion);
  const [photo, setPhoto] = useState<{ url: string; loaded: boolean }>();
  const known = photo?.url === url ? photo : undefined;

  return <span className={known?.loaded ? "contact-avatar has-photo" : "contact-avatar"} aria-hidden="true"
    style={{ backgroundColor: color.background, color: color.foreground }}>
    {initial}
    {known?.loaded !== false && <img src={url} alt="" loading="lazy" decoding="async" draggable={false}
      onLoad={() => { setPhoto({ url, loaded: true }); onPhotoStatus?.(true); }}
      onError={() => { setPhoto({ url, loaded: false }); onPhotoStatus?.(false); }} />}
  </span>;
}
