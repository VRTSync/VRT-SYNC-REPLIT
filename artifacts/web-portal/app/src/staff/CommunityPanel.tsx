import { useState, useEffect, useRef } from "react";
import { useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, errorMessage } from "../api";
import { useUsersOverview, USERS_OVERVIEW_KEY } from "../users/useUsers";
import { Panel, State } from "./Common";
import {
  type Detail,
  endpoint,
  setupUrl,
  detailUrl,
  labels,
  type Step,
  stages,
} from "./model";
export function useStartOnboarding() {
  const [open, set] = useState(false),
    search = useSearch(),
    [path, go] = useLocation();
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get("add") === "1") {
      set(true);
      params.delete("add");
      go(path + (params.size ? "?" + params : ""), { replace: true });
    }
  }, [search, path, go]);
  return {
    button: (
      <button
        className="btn btn-primary"
        data-testid="staff-start"
        onClick={() => set(true)}
      >
        + Start onboarding
      </button>
    ),
    panel: open && <CommunityPanel close={() => set(false)} />,
  };
}
export function stageError(e: unknown) {
  const missing =
    e instanceof ApiError ? (e.data as { missing?: Step[] })?.missing : null;
  return missing?.length
    ? "Still needed: " + missing.map((k) => labels[k]).join(", ")
    : errorMessage(e);
}
export async function changeStage(
  r: Detail,
  stage: string,
  changes?: Record<string, unknown>,
) {
  if (
    stage === "live" &&
    !confirm(`${r.name} will move to your live communities.`)
  )
    return false;
  if (changes && Object.keys(changes).length)
    await api(endpoint + "/" + encodeURIComponent(r.id), {
      method: "PATCH",
      body: changes,
    });
  await api(endpoint + "/" + encodeURIComponent(r.id) + "/stage", {
    method: "PUT",
    body: { stage },
  });
  if (stage === "live") {
    const path = detailUrl(r.id);
    try {
      sessionStorage.setItem("staff-live:" + path, r.name + " is live");
    } catch {
      alert(r.name + " is live");
    }
    window.location.assign(path);
  }
  return true;
}
export function CommunityPanel({
  row,
  focus,
  close,
}: {
  row?: Detail;
  focus?: "crmUrl" | "stage";
  close: () => void;
}) {
  const q = useUsersOverview(true),
    cache = useQueryClient(),
    [, go] = useLocation();
  const [initial] = useState(() => ({
    name: row?.name ?? "",
    address: row?.address ?? "",
    city: row?.city ?? "",
    description: row?.description ?? "",
    company: row?.selfManaged ? "self" : (row?.managementCompanyId ?? ""),
    crmUrl: row?.profile.crmUrl ?? "",
    stage: row?.stage ?? "setup",
  }));
  const [form, set] = useState(initial),
    [error, fail] = useState(""),
    [duplicate, dup] = useState(""),
    [busy, wait] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (q.isSuccess)
      (focus
        ? document.querySelector<HTMLElement>(
            `[data-testid="community-${focus}"]`,
          )
        : nameInput.current
      )?.focus();
  }, [q.isSuccess, focus]);
  const dirty = JSON.stringify(initial) !== JSON.stringify(form);
  function cancel() {
    if (!busy && (!dirty || confirm("Discard your changes?"))) close();
  }
  const field = (k: keyof typeof form) => ({
    value: form[k],
    "data-testid": "community-" + k,
    onChange: (e: { target: { value: string } }) => {
      set({ ...form, [k]: e.target.value });
      dup("");
      fail("");
    },
  });
  async function save() {
    const { stage, company, ...values } = form;
    wait(true);
    fail("");
    dup("");
    try {
      if (values.crmUrl) {
        let u;
        try {
          u = new URL(values.crmUrl);
        } catch {}
        if (
          !u ||
          !/^https:\/\//i.test(values.crmUrl) ||
          u.username ||
          u.password
        )
          throw Error("Use an HTTPS link without a username or password.");
      }
      const body: Record<string, unknown> = {};
      for (const k of Object.keys(values) as (keyof typeof values)[])
        if (row ? values[k] !== initial[k] : k !== "description")
          body[k] = values[k].trim();
      if (company !== initial.company) {
        const selfManaged = company === "self";
        const managementCompanyId = selfManaged ? null : company;
        if (!row || row.selfManaged !== selfManaged)
          body.selfManaged = selfManaged;
        if (!row || row.managementCompanyId !== managementCompanyId)
          body.managementCompanyId = managementCompanyId;
      }
      let created: string | undefined;
      if (!row)
        created = (
          await api<{ id: string }>(endpoint, { method: "POST", body })
        ).id;
      else if (stage !== row.stage) {
        if (!(await changeStage({ ...row, name: form.name }, stage, body)))
          return;
      } else if (Object.keys(body).length) {
        await api(endpoint + "/" + encodeURIComponent(row.id), {
          method: "PATCH",
          body,
        });
      }
      close();
      if (created) go(setupUrl(created));
    } catch (e) {
      if (
        e instanceof ApiError &&
        e.status === 409 &&
        !(e.data as { missing?: string[] })?.missing
      )
        dup(e.message);
      else fail(stageError(e));
    } finally {
      wait(false);
      for (const queryKey of [["communities"], USERS_OVERVIEW_KEY, ["staff"]])
        void cache.invalidateQueries({ queryKey });
    }
  }
  const companies =
    q.data?.companies.filter(
      (c) => c.kind === "management_company" && c.isActive,
    ) ?? [];
  return (
    <Panel title={row ? "Edit community" : "Start onboarding"} close={cancel}>
      {!q.data ? (
        <State error={q.isError} retry={q.refetch} />
      ) : (
        <form
          className="usr-drawer-body st-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label>
            Community name
            <input required ref={nameInput} data-autofocus {...field("name")} />
            {duplicate && <span role="alert">{duplicate}</span>}
          </label>
          <label>
            Street address
            <input required {...field("address")} />
          </label>
          <label>
            City
            <input required {...field("city")} />
          </label>
          {row && (
            <label>
              Description
              <textarea {...field("description")} />
            </label>
          )}
          <label>
            Management company
            <select required {...field("company")}>
              <option value="">Choose a management company</option>
              <option value="self">None, the HOA manages itself</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            CRM link (optional)
            <input type="url" maxLength={500} {...field("crmUrl")} />
            <small>Lets you jump between the two apps.</small>
          </label>
          {row && (
            <label>
              Stage
              <select {...field("stage")}>
                {Object.entries(stages).map(([key, name]) => (
                  <option
                    key={key}
                    value={key}
                    disabled={
                      key === "setup"
                        ? row.stage !== "setup"
                        : key === "live"
                          ? row.stepsDone !== 5 &&
                            !row.profile.liveAt &&
                            row.stage !== "live"
                          : row.stage === "setup"
                    }
                  >
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <button
            className="btn btn-primary"
            data-testid="community-submit"
            disabled={busy || !dirty}
          >
            {busy ? "Saving…" : row ? "Save" : "Start"}
          </button>
        </form>
      )}
    </Panel>
  );
}
