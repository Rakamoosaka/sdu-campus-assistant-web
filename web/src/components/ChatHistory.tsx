import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquare, Trash2 } from "lucide-react";
import { api, get, localTime, type ChatSummary } from "../lib/api";
import { useToast } from "./Toaster";

export const CHATS_KEY = ["assistant-chats"];
export const fetchChats = () => get<ChatSummary[]>("/assistant/chats");

/** Recent assistant chats, newest first: open one to read it again and carry on, or delete it. */
export function ChatHistory({
  current,
  onOpen,
  onDeleted,
}: {
  current?: string;
  onOpen: (id: string) => void;
  onDeleted: (id: string) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const chats = useQuery({
    queryKey: CHATS_KEY,
    queryFn: fetchChats,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/assistant/chats/${id}`),
    onSuccess: (_, id) => {
      client.setQueryData<ChatSummary[]>(CHATS_KEY, (list) =>
        list?.filter((chat) => chat.id !== id),
      );
      onDeleted(id);
      toast({ message: "Chat deleted", kind: "success" });
    },
    onError: () => toast({ message: "Could not delete the chat. Try again.", kind: "error" }),
  });
  return (
    <nav className="chat-history" aria-label="Recent chats">
      <h2>Recent chats</h2>
      {chats.isPending ? (
        <p className="chat-history-note">Loading…</p>
      ) : chats.isError ? (
        <p className="chat-history-note">Could not load your chats.</p>
      ) : !chats.data.length ? (
        <p className="chat-history-note">Your chats appear here, so you can come back to them for 30 days.</p>
      ) : (
        <ul>
          {chats.data.map((chat) => (
            <li key={chat.id} className={chat.id === current ? "current" : undefined}>
              <button
                className="chat-history-open"
                aria-current={chat.id === current ? "page" : undefined}
                onClick={() => onOpen(chat.id)}
              >
                <MessageSquare size={14} aria-hidden />
                <span>
                  <strong>{chat.title}</strong>
                  <small>
                    {chat.updated_at ? localTime(chat.updated_at) : ""}
                    {chat.questions > 1 ? ` · ${chat.questions} questions` : ""}
                  </small>
                </span>
              </button>
              <button
                className="chat-history-delete"
                aria-label={`Delete chat: ${chat.title}`}
                disabled={remove.isPending}
                onClick={() => remove.mutate(chat.id)}
              >
                <Trash2 size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
