import { useRef, useEffect, type ReactNode } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { api } from "../api";
import { useMe, isStaff } from "../session";
import type {
  SupportQueue,
  MySupport,
  SupportPost,
  StaffPost,
} from "../../../../../lib/api-client-react/src/generated/api.schemas";
export type {
  SupportQueue,
  MySupport,
  SupportRow,
  SupportDetail,
  CustomerThread,
} from "../../../../../lib/api-client-react/src/generated/api.schemas";
export const canAsk = (role: string) =>
  [
    "property_manager",
    "hoa_admin",
    "hoa_member",
    "contractor_manager",
    "contractor",
  ].includes(role);
export const staffPath = "/api/staff/support",
  myPath = "/api/support";
export function useSupport<T>(path: string, enabled = true) {
  const user = useMe().data?.user;
  return useQuery({
    queryKey: ["support", user?.id, user?.role, path],
    enabled: !!user && enabled,
    queryFn: ({ signal }) => api<T>(path, { signal }),
    retry: false,
    staleTime: 0,
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
  });
}
export function useBadge() {
  const role = useMe().data?.user.role ?? "";
  const staff = isStaff(role);
  const data = useSupport<Partial<MySupport & SupportQueue>>(
    (staff ? staffPath : myPath + "/mine") + "?countsOnly=1",
    staff || canAsk(role),
  ).data;
  // Finished work nobody could place on the map waits on staff too.
  const places = useQuery({
    queryKey: ["to-place", "count"],
    enabled: staff,
    retry: false,
    refetchInterval: 60000,
    queryFn: ({ signal }) => api<{ count: number }>("/api/staff/places?countsOnly=1", { signal }),
  }).data?.count;
  const waiting = data?.counts?.waitingOnUs;
  return {
    open: data?.counts?.open,
    waiting: staff ? (waiting == null && places == null ? undefined : (waiting ?? 0) + (places ?? 0)) : data?.unseen,
  };
}
export function useSend() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      body,
      method = "POST",
    }: {
      path: string;
      body?: object;
      method?: "POST" | "PUT";
    }) => api<{ id: string }>(path, { method, body }),
    onSuccess: async () => {
      await Promise.all(
        ["support", "staff", "notifications"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
  });
}
export function useParam(key: string) {
  const [path, go] = useLocation(),
    params = new URLSearchParams(useSearch());
  return {
    value: params.get(key),
    set: (value: string | null, replace = false) => {
      if (value === null) params.delete(key);
      else params.set(key, value);
      go(path + (params.size ? "?" + params : ""), { replace });
    },
  };
}
export function Panel({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const panel = ref.current!;
    panel.showModal();
    return () => panel.close();
  }, []);
  return (
    <dialog
      className="sp-panel"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button
          className="btn btn-secondary"
          data-testid="support-close"
          aria-label="Close"
          onClick={close}
        >
          ×
        </button>
      </header>
      <div className="sp-body">{children}</div>
    </dialog>
  );
}
export function Failed({ retry }: { retry: () => unknown }) {
  return (
    <p role="alert">
      Couldn’t load requests.{" "}
      <button
        className="btn btn-secondary"
        data-testid="support-retry"
        onClick={() => retry()}
      >
        Try again
      </button>
    </p>
  );
}
export function Conversation({
  messages,
}: {
  messages: (SupportPost | StaffPost)[];
}) {
  return (
    <div className="sp-stack">
      {messages.map((p, i) => {
        const note = "internal" in p && p.internal;
        return (
          <article
            key={i}
            className={
              "sp-message " +
              (note ? "sp-note" : p.fromStaff ? "sp-answer" : "")
            }
          >
            <b>
              {note ? "Staff note · " : ""}
              {("author" in p ? p.author : "") ||
                (p.fromStaff
                  ? "VRTSync Staff"
                  : "author" in p
                    ? "Customer"
                    : "You")}
            </b>{" "}
            <small>{new Date(p.createdAt).toLocaleString()}</small>
            <p>
              {p.body.split(/(https?:\/\/[^\s<>"']+)/gi).map((part, j) => {
                if (j % 2) {
                  try {
                    const url = new URL(part);
                    if (["http:", "https:"].includes(url.protocol))
                      return (
                        <a
                          data-testid={`support-url-${i}-${j}`}
                          key={j}
                          href={url.href}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                        >
                          {part}
                        </a>
                      );
                  } catch {
                    /* malformed links stay plain text */
                  }
                }
                return part;
              })}
            </p>
          </article>
        );
      })}
    </div>
  );
}
