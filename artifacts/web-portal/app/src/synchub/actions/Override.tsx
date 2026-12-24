import { useQuery } from "@tanstack/react-query";
import { authorizers } from "../api";
import { dollars } from "../model";
import { Text, Tick, Field, Radio, Files, type Props } from "./Fields";
import { localTime } from "./validate";
export const methods: Record<string, string> = {
  phone: "Phone",
  email: "Email",
  in_person: "In person",
  meeting_minutes: "Board meeting minutes",
};
export function Override(p: Props) {
  const i = p.item,
    over = !!i.price?.overLimit;
  const q = useQuery({
    queryKey: ["synchub", "authorizers", i.communityId, over],
    queryFn: () => authorizers(i.communityId, over),
    retry: false,
  });
  return (
    <>
      <div className="danger">
        VRTSync staff don't make money decisions. Only record this when the person below told you to.
      </div>
      <Radio
        p={p}
        name="action"
        label={"Action * · " + dollars(i.price?.cents ?? 0)}
        options={{ approve: "Approve", decline: "Decline" }}
      />
      <Field p={p} name="authorizedByUserId" label="Who authorized it *">
        <select
          aria-label="Who authorized it"
          data-testid="aw-authorizer"
          value={p.d.v.authorizedByUserId || ""}
          onChange={(e) => p.set("authorizedByUserId", e.target.value)}
        >
          <option value="">
            {q.isPending ? "Loading…" : `Select ${over ? "HOA Admin" : "Property Manager"}`}
          </option>
          {q.data?.map((u) => (
            <option value={u.id} key={u.id}>
              {u.displayName}
            </option>
          ))}
        </select>
        {q.isError ? (
          <button className="linkbtn" data-testid="retry-authorizers" onClick={() => void q.refetch()}>
            Couldn't load people. Try again
          </button>
        ) : (
          q.data?.length === 0 && "No eligible person found."
        )}
      </Field>
      <Radio p={p} name="authorizedVia" label="How *" options={methods} />
      <Text
        p={p}
        name="authorizedAt"
        type="datetime-local"
        label="When * · Denver time"
        max={localTime()}
        min={localTime(new Date(Date.now() - 30 * 86400000))}
      />
      <Text p={p} name="reason" label="Full reason * · at least 20 characters" />
      <Files p={p} pdf="Proof PDF" />
      <Tick p={p}>I'm recording what they told me.</Tick>
    </>
  );
}
