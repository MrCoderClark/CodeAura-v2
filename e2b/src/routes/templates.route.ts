import { Router } from "express";
import { listTemplates, getTemplate } from "../templates/index.js";

export function createTemplatesRouter(): Router {
  const router = Router();

  // List all available templates
  router.get("/", (_req, res) => {
    const templates = listTemplates();
    res.json({ templates });
  });

  // Get a specific template
  router.get("/:id", (req, res) => {
    const template = getTemplate(req.params.id);
    if (!template) {
      res.status(404).json({
        error: "Template not found",
        code: "TEMPLATE_NOT_FOUND",
        statusCode: 404,
      });
      return;
    }
    res.json(template);
  });

  return router;
}
