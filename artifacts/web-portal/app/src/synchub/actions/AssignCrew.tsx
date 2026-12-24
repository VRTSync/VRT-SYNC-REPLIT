import { useQuery } from "@tanstack/react-query";
import { getCrew } from "../api";
import { Radio, Text, type Props } from "./Fields";
export function AssignCrew(p: Props) {
  const q = useQuery({
    queryKey: ["synchub", "crew", p.item.communityId],
    queryFn: () => getCrew(p.item.communityId),
    retry: false,
  });
  return (
    <>
      {p.item.crew && <>Currently assigned: {p.item.crew.label}</>}
      {q.isError ? (
        <button className="linkbtn" data-testid="retry-crew" onClick={() => void q.refetch()}>
          Couldn't load crew. Try again
        </button>
      ) : !q.data ? (
        "Loading crew…"
      ) : (
        <Radio
          p={p}
          name="crewUserId"
          label="Crew Supervisor"
          options={{ "": "No crew", ...Object.fromEntries(q.data.map((u) => [u.id, u.displayName])) }}
        />
      )}
      {p.d.v.crewUserId && <Text p={p} name="instructions" label="Instructions for the crew (optional)" />}
    </>
  );
}
