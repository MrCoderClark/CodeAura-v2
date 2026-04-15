import { CodeFragment, Message } from "@/generated/prisma/client";
import { MessagesCard } from "./message-card";

interface Props {
    projectId: string;
    initialMessage: (Message & { codeFragments: CodeFragment | null })[] | null;
    activeCodeFragment: CodeFragment | null
    setActiveCodeFragment: (activeCodeFragment: CodeFragment | null) => void
}

export function MessagesContainer({ projectId, initialMessage, activeCodeFragment, setActiveCodeFragment }: Props) {
    return <div className="flex flex-1 flex-col justify-between overflow-hidden min-h-0 h-full">
        <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin scrollbar-thumb-muted-foreground/20 scrollbar-track-transparent">
            <div className="pt-2 pr-1 w-full">
                {initialMessage?.map((message, index) => (
                    <MessagesCard
                        key={message.id}
                        content={message.content}
                        createdAt={message.createdAt}
                        role={message.role}
                        type={message.type}
                        codeFragment={message.codeFragments}
                        isActiveCodeFragment={activeCodeFragment?.id === message.codeFragments?.id}
                        onCodeFragmentClick={(codeFragment) => setActiveCodeFragment(codeFragment)}
                    />
                ))}
            </div>
        </div>
    </div>
}