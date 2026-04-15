import { treaty } from "@elysiajs/eden"
import type { App } from "@/app/api/[[...slugs]]/route"

export const apiClient = treaty<App>("localhost:4000").api
