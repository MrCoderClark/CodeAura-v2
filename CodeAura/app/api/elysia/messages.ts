import { inngest } from "@/inngest/client"
import { db } from "@/lib/db."
import { Elysia } from "elysia"
import z from "zod"

export const messages = new Elysia({ prefix: "/messages" })
  .get(
    "/",
    async ({ query }) => {
      const messages = await db.message.findMany({
        where: { projectId: query.projectId },
        orderBy: { createdAt: "asc" },
        include: { codeFragments: true },
      })
      return messages
    },
    {
      query: z.object({
        projectId: z.string().min(3, "Project ID is required"),
      }),
    }
  )
  .post(
    "/",
    async ({ body }) => {
      const createdMessage = await db.message.create({
        data: {
          content: body.message,
          role: "USER",
          type: "RESULT",
          projectId: body.projectId,
        },
      })
      await inngest.send({
        name: "code-agent/codeAgent.run",
        data: {
          message: createdMessage.content,
          projectId: body.projectId,
        },
      })

      return createdMessage
    },
    {
      body: z.object({
        message: z
          .string()
          .min(3, "Message is required")
          .max(1000, "Message must be less than 1000 characters"),
        projectId: z.string().min(3, "Project ID is required"),
      }),
    }
  )
