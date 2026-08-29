import { Router } from "express";
import { graphGet } from "../graph.js";

export const meRouter = Router();

meRouter.get("/", async (_req, res, next) => {
  try {
    const me = await graphGet<{ displayName: string; mail: string; userPrincipalName: string }>("/me");
    res.json(me);
  } catch (err) {
    next(err);
  }
});
