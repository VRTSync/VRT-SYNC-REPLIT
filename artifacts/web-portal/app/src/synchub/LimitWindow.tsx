import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { ActionWindow } from "./actions/ActionWindow";
import { dollars } from "./model";
import type { HubListResponse } from "./api";
export function LimitWindow({
  community,
  staff,
  close,
  done,
}: {
  community: NonNullable<HubListResponse["community"]>;
  staff: boolean;
  close: () => void;
  done: () => void;
}) {
  const cache = useQueryClient();
  const [amount, set] = useState(String(community.approvalLimitCents / 100)),
    [reason, why] = useState(""),
    [tried, check] = useState(false);
  const cents = Math.round(Number(amount.replaceAll(",", "")) * 100);
  const valid = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(amount) && cents <= 10000000;
  const up = valid && cents > community.approvalLimitCents;
  const missing = !valid
    ? ["Enter an amount from $0 to $100,000."]
    : up && reason.trim().length < 10
      ? ["Say why the limit is going up."]
      : [];
  return (
    <ActionWindow
      title="Approval limit"
      kicker={community.name}
      summary="Applies to this property only"
      primaryLabel="Save limit"
      missing={missing}
      tried={() => check(true)}
      onClose={close}
      onSubmit={async () => {
        await api(`/api/synchub/communities/${encodeURIComponent(community.id)}/approval-limit`, {
          method: "PATCH",
          body: { cents, ...(up ? { reason: reason.trim() } : {}) },
        });
        done();
        for (const key of ["list", "item", "needs-you"])
          void cache.invalidateQueries({ queryKey: ["synchub", key] });
      }}
    >
      <p>At or under this amount the Property Manager approves alone. Over it, the HOA Admin approves.</p>
      <label>
        Limit *
        <div className="hf-money">
          $
          <input
            required
            inputMode="decimal"
            data-testid="limit-amount"
            value={amount}
            aria-invalid={tried && !valid}
            onChange={(e) => set(e.target.value)}
          />
        </div>
      </label>
      <div className="hf-note" aria-live="polite">
        {!valid ? (
          "Enter an amount to see what changes."
        ) : cents === 0 ? (
          "At $0 the HOA Admin approves every price."
        ) : (
          <>
            The Property Manager approves up to <b>{dollars(cents)}</b>. Prices already waiting are judged by the
            new limit.
          </>
        )}
      </div>
      {up && (
        <label>
          Why is it going up? *
          <textarea
            data-testid="limit-reason"
            required
            maxLength={500}
            aria-invalid={tried && !!missing.length}
            value={reason}
            onChange={(e) => why(e.target.value)}
            placeholder="e.g. Matches section 4 of the management agreement."
          />
        </label>
      )}
      <div className="hf-note">
        The HOA Admin is told the old limit, the new limit{up ? " and your reason" : ""}.
        {staff ? " The Property Manager is told too." : ""}
      </div>
    </ActionWindow>
  );
}
