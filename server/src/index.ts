import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { applicationAuth } from "./applicationAuth.js";
import { meRouter } from "./routes/me.js";
import { contactsRouter } from "./routes/contacts.js";
import { settingsRouter } from "./routes/settings.js";

const app = express();
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const clientRoot = path.join(projectRoot, "client");

app.use(express.json());

app.use("/auth", applicationAuth.router);
app.use("/api/me", meRouter);
app.use("/api/contacts", contactsRouter);
app.use("/api/settings", settingsRouter);

if (process.env.NODE_ENV === "production") {
  const clientDist = path.join(clientRoot, "dist");
  app.use(express.static(clientDist));
  app.use((req, res, next) => {
    if (req.method === "GET" && req.accepts("html")) {
      res.sendFile(path.join(clientDist, "index.html"));
      return;
    }
    next();
  });
} else {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    root: clientRoot,
    configFile: path.join(clientRoot, "vite.config.ts"),
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
}

app.use(applicationAuth.errorHandler);
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: err instanceof Error ? err.message : "Internal server error" });
});

app.listen(config.port, () => {
  console.log(`Better Contacts listening on http://localhost:${config.port}`);
});
