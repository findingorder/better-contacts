import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { accountChooser, applicationAuth, signInFailure } from "./applicationAuth.js";
import { meRouter } from "./routes/me.js";
import { contactsRouter } from "./routes/contacts.js";
import { settingsRouter } from "./routes/settings.js";

const app = express();
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const clientRoot = path.join(projectRoot, "client");

app.use(express.json());

app.get("/auth/login", accountChooser);
app.get("/auth/callback", signInFailure);
app.use("/auth", applicationAuth.router);
app.use("/api/me", meRouter);
app.use("/api/contacts", contactsRouter);
app.use("/api/settings", settingsRouter);

if (process.env.NODE_ENV === "production") {
  const clientDist = process.env.BETTER_CONTACTS_CLIENT_DIR ?? path.join(clientRoot, "dist");
  app.use(express.static(clientDist));
  app.use((req, res, next) => {
    if (req.method === "GET" && req.accepts("html")) {
      res.sendFile(path.join(clientDist, "index.html"));
      return;
    }
    next();
  });
} else {
  // Loaded lazily (no top-level await) so the bundled desktop build can be a CommonJS single executable.
  const vite = import("vite").then(({ createServer }) => createServer({
    root: clientRoot,
    configFile: path.join(clientRoot, "vite.config.ts"),
    server: { middlewareMode: true },
    appType: "spa",
  }));
  app.use((req, res, next) => {
    vite.then((server) => server.middlewares(req, res, next), next);
  });
}

app.use(applicationAuth.errorHandler);
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: err instanceof Error ? err.message : "Internal server error" });
});

/** Loopback only: the server holds the user's Microsoft sign-in, so nothing else on the network may reach it. */
export const listening = new Promise<void>((resolve, reject) => {
  app.listen(config.port, "127.0.0.1", (error) => {
    if (error) return reject(error);
    console.log(`Better Contacts listening on http://localhost:${config.port}`);
    resolve();
  });
});
