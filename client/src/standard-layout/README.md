# Standard layout

The application shell (workbench layout, sidebars, tabs, themes and the sign-in screens) shared by Finding Order
Software's apps. It is copied here from Finding Order Software's own layout package, so Better Contacts can be built
from this repository alone, and it is covered by the same license as the rest of Better Contacts.

- `lib/`: the layout components, themes and styles (`lib/index.ts` exports them).
- `auth/client.tsx`: the sign-in provider, gate and screens used with the app's `/auth` endpoints.
