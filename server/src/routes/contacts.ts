import { Router } from "express";
import { graphGet } from "../graph.js";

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
}

interface GraphContactsPage {
  value: GraphContact[];
  "@odata.nextLink"?: string;
}

contactsRouter.get("/", async (_req, res, next) => {
  try {
    const contacts: GraphContact[] = [];
    let path:
      | string
      | undefined = "/me/contacts?$top=200&$select=id,displayName,givenName,surname,companyName,jobTitle,emailAddresses,businessPhones,homePhones,mobilePhone&$orderby=displayName";
    while (path) {
      const page: GraphContactsPage = await graphGet(path);
      contacts.push(...page.value);
      path = page["@odata.nextLink"]?.replace("https://graph.microsoft.com/v1.0", "");
    }
    res.json(contacts);
  } catch (err) {
    next(err);
  }
});
