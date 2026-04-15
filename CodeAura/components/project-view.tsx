"use client"

import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable"
import { CodeFragment, Message } from "@/generated/prisma/client";
import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { IconCode, IconWorld } from "@tabler/icons-react";
import { MessagesContainer } from "./messages-container";


interface Props {
  projectId: string;
  initialMessage: (Message & { codeFragments: CodeFragment | null })[] | null;
}

export function ProjectView({ projectId, initialMessage }: Props) {
  const [activeCodeFragment, setActiveCodeFragment] = useState<CodeFragment | null>(null)
  const [tabState, setTabState] = useState<"preview" | "code">("preview")
  return (
    <ResizablePanelGroup orientation="horizontal" className="h-dvh w-dvw overflow-hidden">
      <ResizablePanel defaultSize={20} minSize={20}>
        <MessagesContainer
          projectId={projectId}
          initialMessage={initialMessage}
          activeCodeFragment={activeCodeFragment}
          setActiveCodeFragment={setActiveCodeFragment}
        />
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel defaultSize={80} minSize={50}>
        <Tabs
          className="h-full"
          defaultValue="preview"
          value={tabState}
          onValueChange={(value) => setTabState(value)}
        >
          <div className="w-full flex items-center p-2 border-b gap-x-2">
            <TabsList className="h-8 p-0 border min-w-48">
              <TabsTrigger value="preview">
                <IconWorld />
              </TabsTrigger>
              <TabsTrigger value="code">
                <IconCode />
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="preview">
            Project preview
          </TabsContent>
          <TabsContent value="code">
            Project code
          </TabsContent>
        </Tabs>
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}