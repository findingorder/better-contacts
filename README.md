# Better Contacts

The React client and Express API remain separate source modules, but run as one application process.

The application shell is provided by the private `@finding-order/standard-layout` package. Better Contacts supplies its activity items, contact/filter sidebars, controlled editor tabs, settings content, and status items without maintaining a second workbench implementation.

## Development

Install dependencies in `client/` and `server/`, then run from the repository root:

```sh
npm run dev
```

Open <http://localhost:3000>. Express hosts Vite in middleware mode, including hot module replacement.

When a sibling `../fo-standard-layout` checkout is present, development mode resolves the layout and browser-auth modules directly from that source tree. Changes to the shared component and its CSS then update through Vite HMR without reinstalling the Git dependency or restarting Better Contacts. Production builds continue to use the Git-hosted package revision.

On a fresh install, the app opens a first-run Microsoft Entra setup wizard. It explains the required app registration, permissions, redirect URI, and public-client-flow setting, then stores the supplied tenant and client IDs locally under `server/data/`. A `server/.env` file can still preconfigure these values for unattended environments.

## Production

Build both modules and launch the combined server from the repository root:

```sh
npm run build
npm start
```

The production server exposes the API and serves the compiled client from the same process and origin.
