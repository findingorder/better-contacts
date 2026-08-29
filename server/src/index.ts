import express from "express";
import cors from "cors";
import { config } from "./config.js";
import { authRouter } from "./routes/auth.js";
import { meRouter } from "./routes/me.js";
import { contactsRouter } from "./routes/contacts.js";
import { settingsRouter } from "./routes/settings.js";

const app = express();
app.use(cors({ origin: config.clientAppUrl }));
app.use(express.json());

app.use("/auth", authRouter);
app.use("/api/me", meRouter);
app.use("/api/contacts", contactsRouter);
app.use("/api/settings", settingsRouter);

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof Error && err.name === "AuthRequiredError") {
    res.status(401).json({ error: "Not signed in" });
    return;
  }
  console.error(err);
  res.status(500).json({ error: err instanceof Error ? err.message : "Internal server error" });
});

app.listen(config.port, () => {
  console.log(`Server listening on http://localhost:${config.port}`);
});
