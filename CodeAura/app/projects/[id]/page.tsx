import { apiClient } from "@/lib/api-client"
import { ProjectView } from "../../../components/project-view"

export default async function ProjectPage({
    params,
}: {
    params: Promise<{ id: string }>
}) {
    const { id } = await params
    const messages = await apiClient.messages.get({ query: { projectId: id } })
    return <ProjectView projectId={id} initialMessage={messages.data ?? null} />
}
