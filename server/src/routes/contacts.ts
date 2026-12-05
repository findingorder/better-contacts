import { Router } from "express";
import { z } from "zod";
import { GraphApiError, graphFetch, graphGet } from "../graph.js";

export const contactsRouter = Router();

interface GraphContact {
  id: string;
  displayName: string | null;
  givenName: string | null;
  surname: string | null;
  companyName: string | null;
  jobTitle: string | null;
  emailAddresses: { name: string | null; address: string | null }[];
  businessPhones: string[];
  homePhones: string[];
  mobilePhone: string | null;
  extensions?: { favorite?: boolean }[];
}

interface GraphContactsPage {
  value: GraphContact[];
  "@odata.nextLink"?: string;
}

const contactId = z.string().min(1).refine((id) => id !== "." && id !== "..");
const favoriteChange = z.strictObject({ favorite: z.boolean() });
const favoriteExtension = "com.bettercontacts.favorite";
const favoriteExtensionId = `Microsoft.OutlookServices.OpenTypeExtension.${favoriteExtension}`;
const textFields = [
  "displayName", "title", "givenName", "middleName", "surname", "generation", "initials", "nickName", "fileAs",
  "yomiGivenName", "yomiSurname", "yomiCompanyName", "companyName", "jobTitle", "department", "profession",
  "officeLocation", "businessHomePage", "assistantName", "manager", "spouseName", "personalNotes", "mobilePhone",
];
const address = z.strictObject({
  street: z.string(), city: z.string(), state: z.string(), postalCode: z.string(), countryOrRegion: z.string(),
});
const email = z.strictObject({ name: z.string().nullable(), address: z.string().trim().min(1) });
const contactChanges = z.strictObject({
  ...Object.fromEntries(textFields.map((field) => [field, z.string().nullable().optional()])),
  birthday: z.iso.datetime({ offset: true }).nullable().optional(),
  homeAddress: address.optional(), businessAddress: address.optional(), otherAddress: address.optional(),
  emailAddresses: z.array(email).optional(),
  primaryEmailAddress: email.nullable().optional(), secondaryEmailAddress: email.nullable().optional(), tertiaryEmailAddress: email.nullable().optional(),
  businessPhones: z.array(z.string()).optional(), homePhones: z.array(z.string()).optional(),
  imAddresses: z.array(z.string()).optional(), categories: z.array(z.string()).optional(), children: z.array(z.string()).optional(),
});

contactsRouter.get("/", async (_req, res, next) => {
  try {
    const contacts: (Omit<GraphContact, "extensions"> & { favorite: boolean })[] = [];
    const expand = encodeURIComponent(`extensions($filter=id eq '${favoriteExtensionId}')`);
    let path: string | undefined = `/me/contacts?$top=200&$select=id,displayName,givenName,surname,companyName,jobTitle,emailAddresses,businessPhones,homePhones,mobilePhone&$orderby=displayName&$expand=${expand}`;
    while (path) {
      const page: GraphContactsPage = await graphGet(path);
      contacts.push(...page.value.map(({ extensions, ...contact }) => ({
        ...contact,
        favorite: extensions?.some((extension) => extension.favorite === true) ?? false,
      })));
      path = page["@odata.nextLink"]?.replace("https://graph.microsoft.com/v1.0", "");
    }
    res.json(contacts);
  } catch (err) {
    next(err);
  }
});

contactsRouter.put("/:id/favorite", async (req, res, next) => {
  const id = contactId.safeParse(req.params.id);
  const change = favoriteChange.safeParse(req.body);
  if (!id.success || !change.success) return res.status(400).json({ error: "Invalid favorite update." });

  const extensionsPath = `/me/contacts/${encodeURIComponent(id.data)}/extensions`;
  const extensionPath = `${extensionsPath}/${favoriteExtensionId}`;
  const body = JSON.stringify({
    "@odata.type": "#microsoft.graph.openTypeExtension",
    extensionName: favoriteExtension,
    favorite: change.data.favorite,
  });

  try {
    try {
      await graphFetch(extensionPath, { method: "PATCH", body });
    } catch (error) {
      if (!(error instanceof GraphApiError) || error.status !== 404) throw error;
      try {
        await graphFetch(extensionsPath, { method: "POST", body });
      } catch (createError) {
        if (!(createError instanceof GraphApiError) || createError.status !== 409) throw createError;
        await graphFetch(extensionPath, { method: "PATCH", body });
      }
    }
    res.set("Cache-Control", "no-store").json(change.data);
  } catch (error) {
    if (error instanceof GraphApiError) return res.status(error.status).json({ error: "Could not update the favorite." });
    next(error);
  }
});

contactsRouter.get("/:id", async (req, res, next) => {
  const id = contactId.safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: "Invalid contact ID." });

  try {
    const contact = await graphGet(`/me/contacts/${encodeURIComponent(id.data)}`);
    res.set("Cache-Control", "no-store").json(contact);
  } catch (err) {
    if (err instanceof GraphApiError) return res.status(err.status).json({ error: "Could not load the contact details." });
    next(err);
  }
});

contactsRouter.patch("/:id", async (req, res, next) => {
  const id = contactId.safeParse(req.params.id);
  const changes = contactChanges.safeParse(req.body);
  if (!id.success || !changes.success || !Object.keys(changes.data).length) {
    return res.status(400).json({ error: "Invalid contact update." });
  }

  try {
    const response = await graphFetch(`/me/contacts/${encodeURIComponent(id.data)}`, {
      method: "PATCH",
      body: JSON.stringify(changes.data),
    });
    res.set("Cache-Control", "no-store").json(await response.json());
  } catch (err) {
    if (err instanceof GraphApiError) return res.status(err.status).json({ error: "Could not save the contact." });
    next(err);
  }
});
