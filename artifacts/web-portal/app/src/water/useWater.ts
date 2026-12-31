import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { Water } from "./model";
export const useWater = (id: string | null) =>
  useQuery({ queryKey: ["water", id], queryFn: ({ signal }) => api<Water>("/api/app/water?communityId=" + encodeURIComponent(id!), { signal }), enabled: !!id });
