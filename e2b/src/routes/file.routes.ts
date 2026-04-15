import { Router, type Request, type Response } from "express";
import multer from "multer";
import {
  SandboxManager,
  SandboxNotFoundError,
} from "../services/sandbox.manager.js";
import { FileService, FileNotFoundError } from "../services/file.service.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB
  },
});

export function createFileRouter(
  manager: SandboxManager,
  fileService: FileService,
): Router {
  const router = Router({ mergeParams: true });

  router.post(
    "/upload",
    upload.single("file"),
    async (req: Request, res: Response) => {
      try {
        if (!req.file) {
          res.status(400).json({
            error: "No file uploaded",
            code: "NO_FILE",
            statusCode: 400,
          });
          return;
        }

        const record = manager.get(req.params.id as string);
        const destPath =
          (req.body.path as string) || `/tmp/${req.file.originalname}`;

        await fileService.writeFile(
          record.containerId,
          destPath,
          req.file.buffer,
        );

        res.status(200).json({
          success: true,
          path: destPath,
          size: req.file.size,
        });
      } catch (err) {
        handleFileError(err, res);
      }
    },
  );
  router.get("/download", async (req: Request, res: Response) => {
    try {
      const filePath = req.query.path as string;
      if (!filePath) {
        res.status(400).json({
          error: "Missing query param: path",
          code: "MISSING_PATH",
          statusCode: 400,
        });
        return;
      }

      const record = manager.get(req.params.id as string);
      const content = await fileService.readFile(record.containerId, filePath);

      // Set Content-Disposition so the browser downloads it as a file
      const filename = filePath.split("/").pop() ?? "download";
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filename}"`,
      );
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Length", content.length);
      res.send(content);
    } catch (err) {
      handleFileError(err, res);
    }
  });

  router.get("/read", async (req: Request, res: Response) => {
    try {
      const filePath = req.query.path as string;
      if (!filePath) {
        res.status(400).json({
          error: "Missing query param: path",
          code: "MISSING_PATH",
          statusCode: 400,
        });
        return;
      }

      const record = manager.get(req.params.id as string);
      const content = await fileService.readFile(record.containerId, filePath);
      res.status(200).json({
        path: filePath,
        content: content.toString("utf8"),
        size: content.length,
      });
    } catch (err) {
      handleFileError(err, res);
    }
  });

  router.delete("/", async (req: Request, res: Response) => {
    try {
      const filePath = req.query.path as string;
      if (!filePath) {
        res.status(400).json({
          error: "Missing query param: path",
          code: "MISSING_PATH",
          statusCode: 400,
        });
        return;
      }

      const record = manager.get(req.params.id as string);
      await fileService.deleteFile(record.containerId, filePath);

      res.status(200).json({
        success: true,
        path: filePath,
      });
    } catch (err) {
      handleFileError(err, res);
    }
  });

  router.get("/list", async (req: Request, res: Response) => {
    try {
      const dirPath = (req.query.path as string) || "/tmp";
      const record = manager.get(req.params.id as string);
      const files = await fileService.listFiles(record.containerId, dirPath);

      res.status(200).json({
        path: dirPath,
        files,
      });
    } catch (err) {
      handleFileError(err, res);
    }
  });

  return router;
}

function handleFileError(err: unknown, res: Response): void {
  if (err instanceof SandboxNotFoundError) {
    res.status(404).json({
      error: err.message,
      code: "SANDBOX_NOT_FOUND",
      statusCode: 404,
    });
  } else if (err instanceof FileNotFoundError) {
    res.status(404).json({
      error: err.message,
      code: "FILE_NOT_FOUND",
      statusCode: 404,
    });
  } else {
    console.log(`[FileRouter] Unexpected error:`, err);
    res.status(500).json({
      error: "Internal server error",
      code: "INTERNAL_ERROR",
      statusCode: 500,
    });
  }
}
