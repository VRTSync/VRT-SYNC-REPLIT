import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { answerOverride, filePath, pendingOverrides, type PendingOverride } from "./api";
import { eventTime, dollars } from "./model";
import { methods } from "./actions/Override";
import { ActionWindow, refresh } from "./actions/ActionWindow";
export function OverrideCheck({ user, toast }: { user: string; toast: (s: string) => void }) {
  const key = ["synchub", "pending", user],
    storage = "hub-remind:" + user,
    cache = useQueryClient();
  const [later, hide] = useState(() => sessionStorage.getItem(storage) === "yes");
  const q = useQuery({
    queryKey: key,
    queryFn: pendingOverrides,
    refetchInterval: 300000,
    refetchOnMount: "always",
    retry: false,
  });
  const first = q.data?.overrides?.[0];
  const [current, set] = useState<PendingOverride>();
  useEffect(() => {
    if (later || !first) {
      set(undefined);
      return;
    }
    // Never fight an existing focus trap or replace an in-progress form.
    function check() {
      if (!document.querySelector("[role=dialog],.vrt-drawer-open")) set(first);
    }
    if (current?.overrideId === first.overrideId) return;
    if (current) {
      set(undefined);
      return;
    }
    check();
    const o = new MutationObserver(check);
    o.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    return () => o.disconnect();
  }, [later, first, current]);
  if (!current || later) return null;
  return (
    <Answer
      key={current.overrideId}
      item={current}
      defer={() => {
        sessionStorage.setItem(storage, "yes");
        hide(true);
      }}
      done={(wrong) => {
        refresh(cache, current.itemId);
        toast(wrong ? "Correction sent" : "Override confirmed");
        set(undefined);
        cache.setQueryData<{ overrides: PendingOverride[] }>(
          key,
          (old) => old && { overrides: old.overrides.filter((o) => o.overrideId !== current.overrideId) },
        );
        void cache.invalidateQueries({ queryKey: key });
      }}
    />
  );
}
function Answer({
  item: i,
  defer,
  done,
}: {
  item: PendingOverride;
  defer: () => void;
  done: (wrong: boolean) => void;
}) {
  const [answer, choose] = useState(""),
    [note, set] = useState(""),
    [tried, check] = useState(false);
  const wrong = answer === "wrong",
    missing = !answer
      ? ["Choose an answer"]
      : wrong && note.trim().length < 10
        ? ["What's wrong with it (at least 10 characters)"]
        : [];
  return (
    <ActionWindow
      kicker={"Staff override · #" + i.number}
      title={
        i.action === "decline"
          ? "Please confirm a decline made for you"
          : "Please confirm an approval made for you"
      }
      primaryLabel={wrong ? "Send" : "Confirm"}
      primaryTone={wrong ? "red" : "teal"}
      summary=""
      secondary="Remind me later"
      missing={missing}
      tried={() => check(true)}
      onClose={defer}
      onSubmit={async () => {
        await answerOverride(i.overrideId, { answer, note: wrong ? note.trim() : undefined });
        done(wrong);
      }}
    >
      <div className="aw-price">
        <strong>{dollars(i.priceCents)}</strong>
        <b>{i.title}</b>
        <small>{i.community}</small>
      </div>
      <p>
        {i.staffName} recorded your {i.action === "decline" ? "decline" : "approval"} · {methods[i.authorizedVia]}{" "}
        · {eventTime(i.authorizedAt)} (Denver)
      </p>
      <p>{i.reason}</p>
      {i.proofFileId && (
        <a data-testid="override-proof" href={filePath(i.proofFileId)} target="_blank" rel="noopener noreferrer">
          View proof PDF ↗
        </a>
      )}
      <div className={"aw-options " + (tried && !answer ? "invalid" : "")}>
        {["confirm", "wrong"].map((k) => (
          <button data-testid={"answer-" + k} key={k} aria-pressed={answer === k} onClick={() => choose(k)}>
            {k === "confirm" ? "Yes, that's right" : "No, that's not right"}
          </button>
        ))}
      </div>
      {wrong && (
        <>
          <label>
            What's wrong with it *
            <textarea
              className={tried && missing.length ? "invalid" : ""}
              data-testid="answer-note"
              value={note}
              maxLength={2000}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <div className="danger">
            If work hasn't started, the decision is taken back and the item waits on you again. Otherwise it's
            marked Override disputed for staff to resolve. VRTSync staff and the Property Manager are told.
          </div>
        </>
      )}
    </ActionWindow>
  );
}
