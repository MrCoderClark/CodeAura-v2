import { Router, type Request, type Response } from "express";
import {
  SandboxManager,
  SandboxNotFoundError,
  SandboxLimitError,
} from "../services/sandbox.manager.js";
import type {
  CreateSandboxRequest,
  ExecRequest,
  ExtendTimeoutRequest,
} from "../types/sandbox.types.js";
import { ExecError, ExecService } from "../services/exec.service.js";

export function createSandboxRouter(
  manager: SandboxManager,
  execService: ExecService,
): Router {
  const router = Router();

  // POST /sandbox - create a mew sandbox
  router.post("/", async (req: Request, res: Response) => {
    try {
      const body = req.body as CreateSandboxRequest;
      const result = await manager.create(body);
      res.status(201).json(result);
    } catch (err) {
      handleError(err, res);
    }
  });

  // DELETE /sandbox/:id - kill asandbox
  router.delete("/:id", async (req: Request, res: Response) => {
    try {
      await manager.kill(req.params.id as string);
      res.status(200).json({ success: true, message: "Sandbox killed" });
    } catch (err) {
      handleError(err, res);
    }
  });

  // GET /sandbox/:id - get sandbox info (useful for polling status)
  router.get("/:id", async (req: Request, res: Response) => {
    try {
      const record = manager.get(req.params.id as string);
      res.status(200).json({
        sandboxId: record.id,
        language: record.language,
        status: record.status,
        createdAt: record.createdAt.toISOString(),
        timeoutAt: record.timeoutAt.toISOString(),
      });
    } catch (err) {
      handleError(err, res);
    }
  });

  // POST /sandbox/:id/extend - extend sandbox timeout (heartbeat)
  router.post("/:id/extend", async (req: Request, res: Response) => {
    try {
      const body = req.body as ExtendTimeoutRequest;
      const result = manager.extendTimeout(req.params.id as string, body.timeoutMs);
      res.status(200).json(result);
    } catch (err) {
      handleError(err, res);
    }
  });

  router.post("/:id/exec", async (req: Request, res: Response) => {
    try {
      const body = req.body as ExecRequest;
      console.log(`[Exec] Received body:`, JSON.stringify(body).substring(0, 200))

      // Validate - code is required
      if (!body.code || typeof body.code !== "string") {
        console.log(`[Exec] Validation failed - body.code:`, body.code)
        res.status(400).json({
          error: "Missing required field: code",
          code: "VALIDATION_ERROR",
          statusCode: 400,
        });
        return;
      }

      if (body.code.length > 50_000) {
        res.status(400).json({
          error: "Code too large (max 50,000 characters)",
          code: "CODE_TOO_LARGE",
          statusCode: 400,
        });
        return;
      }

      const record = manager.get(req.params.id as string);

      const result = await execService.exec(
        record.containerId,
        record.language,
        body,
      );
      res.status(200).json(result);
    } catch (error) {
      handleError(error, res);
    }
  });

  return router;
}

function handleError(err: unknown, res: Response): void {
  if (err instanceof SandboxNotFoundError) {
    res
      .status(404)
      .json({ error: err.message, code: "SANDBOX_NOT_FOUND", statusCode: 404 });
  } else if (err instanceof SandboxLimitError) {
    res
      .status(429)
      .json({
        error: err.message,
        code: "SANDBOX_LIMIT_REACHED",
        statusCode: 429,
      });
  } else if (err instanceof ExecError) {
    res
      .status(400)
      .json({ error: err.message, code: "EXEC_ERROR", statusCode: 400 });
  } else {
    console.error(`[Route] Unexpected error:`, err);
    res
      .status(500)
      .json({
        error: "Internal server error",
        code: "INTERNAL_ERROR",
        statusCode: 500,
      });
  }
}
