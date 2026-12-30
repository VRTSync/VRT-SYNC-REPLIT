import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "../api";
import { useCommunity } from "../community";
import { useMe } from "../session";
import { Icon } from "../shell/icons";
import { PageBand } from "../ui/PageBand";
import { Section } from "../ui/Section";
import { Dialogs, type Asking, type Target } from "../documents/Dialogs";
import { More } from "../documents/More";
import { countIn, day, KIND_LABEL, kindOf, MAX_MB, pathTo, search, send, size, STARTERS, useCounts, useDrive, type Doc, type Folder } from "../documents/model";
import "../styles/documents.css";

const files = (n: number) => (n ? `${n} file${n === 1 ? "" : "s"}` : "Empty");
type Sending = { key: number; name: string; state: "going" | "done" | "failed"; why?: string; file: File; to: string | null; community: string };
let next = 1;

export default function DocumentsPage() {
  const role = useMe().data?.user.role ?? "";
  const allowed = role !== "contractor" && role !== "contractor_manager";
  const { ready, activeId, active, communities, error, retry, setActive } = useCommunity();
  const client = useQueryClient();
  const [, go] = useLocation();
  const params = new URLSearchParams(useSearch());
  const wanted = params.get("community"), folderId = params.get("folder");
  useEffect(() => {
    if (!ready || !wanted) return;
    if (communities.some((c) => c.id === wanted)) setActive(wanted);
    go("/documents", { replace: true });
  }, [ready, wanted]);
  const q = useDrive(allowed && !wanted ? activeId : null);
  const across = ready && !activeId;
  const counts = useCounts(allowed && across);
  const [text, setText] = useState("");
  const [ask, setAsk] = useState<Asking | null>(null);
  const [sending, setSending] = useState<Sending[]>([]);
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState("");
  const pick = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  const last = useRef(activeId);
  useEffect(() => {
    // Another property's folder means nothing here.
    if (last.current && last.current !== activeId && folderId) go("/documents", { replace: true });
    last.current = activeId;
    setText("");
  }, [activeId]);
  useEffect(() => setText(""), [folderId]);

  const drive = q.data;
  const canEdit = !!drive?.canEdit;
  const path = drive ? pathTo(drive.folders, folderId) : [];
  const here = path.at(-1) ?? null;
  const found = drive && text.trim() ? search(drive, text) : null;
  const folders = (found?.folders ?? drive?.folders.filter((f) => f.parentId === (here?.id ?? null)) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const docs = (found?.files ?? drive?.files.filter((f) => f.folderId === (here?.id ?? null)) ?? []).slice().sort((a, b) => b.addedOn.localeCompare(a.addedOn));
  const nothing = !!drive && !drive.folders.length && !drive.files.length;
  const failed = error ?? q.error ?? counts.error;

  const one = async (s: Sending) => {
    const set = (patch: Partial<Sending>) => setSending((all) => all.map((x) => (x.key === s.key ? { ...x, ...patch } : x)));
    set({ state: "going", why: undefined });
    try {
      if (s.file.size > MAX_MB * 1024 * 1024) throw new Error(`Files can be up to ${MAX_MB} MB.`);
      if (!s.file.size) throw new Error("This file is empty.");
      await send(s.file, s.community, s.to);
      set({ state: "done" });
      await client.invalidateQueries({ queryKey: ["documents"] });
      setTimeout(() => setSending((all) => all.filter((x) => x.key !== s.key || x.state !== "done")), 2500);
    } catch (e) {
      set({ state: "failed", why: errorMessage(e, "It did not upload.") });
    }
  };
  const add = async (list: FileList | null) => {
    if (!list?.length || !activeId || !canEdit) return;
    const batch = [...list].map((file) => ({ key: next++, name: file.name, state: "going" as const, file, to: here?.id ?? null, community: activeId }));
    setSending((all) => [...all.filter((x) => x.state !== "done"), ...batch]);
    for (const s of batch) await one(s);
  };
  const starters = useMutation({
    mutationFn: async () => {
      for (const name of STARTERS) await api("/api/app/documents/folders", { method: "POST", body: { communityId: activeId, parentId: null, name } });
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["documents"] }),
    onError: (e) => setToast(errorMessage(e)),
  });
  const more = (target: Target) => (
    <More name={target.item.name} testId={"doc-more-" + target.item.id} items={[
      ...(target.type === "file" ? [{ label: "Download", href: target.item.href + "?download=1" }] : []),
      ...(canEdit ? [
        { label: "Rename", run: () => setAsk({ do: "rename", target }) },
        { label: "Move", run: () => setAsk({ do: "move", target }) },
        { label: "Delete", danger: true, run: () => setAsk({ do: "remove", target }) },
      ] : []),
    ]} />
  );

  if (!allowed)
    return (
      <Section title="Documents" icon="lock" tone="navy">
        <p className="usr-muted-p">Documents are not part of your account.</p>
      </Section>
    );
  return (
    <div className="usr-page dc-page" data-testid="page-documents"
      onDragOver={(e) => { if (canEdit && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(e) => { if (!canEdit) return; e.preventDefault(); setDragging(false); void add(e.dataTransfer.files); }}>
      <PageBand icon="folder" kicker={active?.name ?? "All properties"} title="Documents" sub="Insurance, contracts, minutes and plans, all in one place"
        actions={canEdit && (
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setAsk({ do: "new" })} data-testid="doc-new-folder">New folder</button>
            <button type="button" className="btn btn-primary" onClick={() => pick.current?.click()} data-testid="doc-upload"><Icon name="upload" size={16} /> Upload</button>
          </>
        )} />
      <input ref={pick} type="file" multiple hidden data-testid="doc-file" onChange={(e) => { const list = e.target.files; void add(list && list.length ? list : null); setTimeout(() => { if (pick.current) pick.current.value = ""; }); }} />

      {sending.length > 0 && (
        <div className="dc-sending" role="status" data-testid="doc-sending">
          {sending.map((s) => (
            <div key={s.key} data-state={s.state}>
              <Icon name={s.state === "done" ? "tick" : s.state === "failed" ? "alert" : "upload"} size={16} />
              <b>{s.name}</b>
              <span>{s.state === "going" ? "Uploading" : s.state === "done" ? "Added" : s.why}</span>
              {s.state === "failed" && <button type="button" className="dc-text" onClick={() => void one(s)}>Try again</button>}
              {s.state === "failed" && <button type="button" className="dc-text" onClick={() => setSending((all) => all.filter((x) => x.key !== s.key))}>Dismiss</button>}
            </div>
          ))}
        </div>
      )}

      {failed && !drive ? (
        <Section title="Documents" icon="alert" tone="red">
          <p className="usr-muted-p">{errorMessage(failed, "The documents could not load.")}</p>
          <button type="button" className="btn btn-primary btn-sm usr-mt-sm" onClick={() => (error ? retry() : void (across ? counts : q).refetch())} data-testid="doc-retry">Try again</button>
        </Section>
      ) : across ? (
        <Section title="Pick a property" icon="building" tone="teal">
          <div className="dc-folders">
            {communities.map((c) => (
              <button key={c.id} type="button" className="dc-folder" onClick={() => setActive(c.id)} data-testid={"doc-property-" + c.id}>
                <span className="dc-tab"><Icon name="building" size={20} /></span>
                <span><b>{c.name}</b><small>{counts.data ? files(counts.data.counts[c.id] ?? 0) : " "}</small></span>
              </button>
            ))}
          </div>
        </Section>
      ) : !drive ? (
        <Section title="Documents" icon="folder" tone="teal" flush>
          <div className="usr-skeleton-list" aria-busy="true" aria-label="Loading documents">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="usr-skeleton-row"><div className="usr-skel-circle" /><div className="usr-skel-lines"><div className="usr-skel-bar usr-skel-bar--w40" /><div className="usr-skel-bar usr-skel-bar--w25" /></div></div>
            ))}
          </div>
        </Section>
      ) : nothing ? (
        <Section title="Documents" icon="folder" tone="teal">
          <div className="usr-empty" data-testid="doc-empty">
            <div className="usr-empty-title">No documents yet</div>
            {canEdit ? (
              <>
                <div className="usr-empty-sub">Drop files here, or start with these folders.</div>
                <div className="dc-starters">{STARTERS.map((s) => <span key={s}><Icon name="folder" size={15} /> {s}</span>)}</div>
                <button type="button" className="btn btn-primary" disabled={starters.isPending} onClick={() => starters.mutate()} data-testid="doc-starters">{starters.isPending ? "Adding" : "Add these folders"}</button>
              </>
            ) : (
              <div className="usr-empty-sub">Your Property Manager or HOA Admin can add them.</div>
            )}
          </div>
        </Section>
      ) : (
        <>
          <div className="dc-bar">
            <nav aria-label="Folders">
              {here || found ? <Link href="/documents" onClick={() => setText("")}>Documents</Link> : <b>Documents</b>}
              {!found && path.map((f, n) => <span key={f.id}><i aria-hidden="true">›</i>{n === path.length - 1 ? <b aria-current="page">{f.name}</b> : <Link href={"/documents?folder=" + f.id}>{f.name}</Link>}</span>)}
              {found && <span><i aria-hidden="true">›</i><b>Search</b></span>}
            </nav>
            <div className="usr-filter-search">
              <Icon name="search" size={15} className="usr-filter-search-ico" />
              <input type="search" className="usr-input usr-input--search" placeholder="Search all documents" aria-label="Search all documents" value={text} onChange={(e) => setText(e.target.value)} data-testid="doc-search" />
            </div>
          </div>
          {folders.length > 0 && (
            <div className="dc-folders" data-testid="doc-folders">
              {folders.map((f: Folder) => (
                <div key={f.id} className="dc-folder">
                  <Link href={"/documents?folder=" + encodeURIComponent(f.id)} data-testid={"doc-folder-" + f.id}>
                    <span className="dc-tab"><Icon name="folder" size={20} /></span>
                    <span><b>{f.name}</b><small>{files(countIn(drive, f.id))}</small></span>
                  </Link>
                  {canEdit && more({ type: "folder", item: f })}
                </div>
              ))}
            </div>
          )}
          {docs.length > 0 && (
            <div className="dc-files" data-testid="doc-files">
              {docs.map((f: Doc) => {
                const kind = kindOf(f), where = found && pathTo(drive.folders, f.folderId).map((x) => x.name).join(" › ");
                return (
                  <div key={f.id} className="dc-file">
                    <a href={f.href} target="_blank" rel="noreferrer" data-testid={"doc-open-" + f.id}>
                      <span className="dc-kind" data-kind={kind}>{KIND_LABEL[kind]}</span>
                      <span className="dc-main"><b>{f.name}</b><small>{[where, day(f.addedOn), f.addedBy && "Added by " + f.addedBy].filter(Boolean).join(" · ")}</small></span>
                      <span className="dc-size">{size(f.size)}</span>
                    </a>
                    {more({ type: "file", item: f })}
                  </div>
                );
              })}
            </div>
          )}
          {!folders.length && !docs.length && (
            <div className="dc-nothing" data-testid="doc-nothing">
              <b>{found ? "Nothing matches" : "This folder is empty"}</b>
              {found ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => setText("")}>Clear the search</button> : canEdit && <span>Drop files here, or use Upload.</span>}
            </div>
          )}
        </>
      )}
      {dragging && <div className="dc-dropping" aria-hidden="true"><span><Icon name="upload" size={26} /> Drop to add to {here?.name ?? "Documents"}</span></div>}
      {ask && drive && activeId && <Dialogs ask={ask} drive={drive} communityId={activeId} folderId={here?.id ?? null} close={() => setAsk(null)} done={setToast} />}
      {toast && <div className="usr-toast" role="status">{toast}</div>}
    </div>
  );
}
