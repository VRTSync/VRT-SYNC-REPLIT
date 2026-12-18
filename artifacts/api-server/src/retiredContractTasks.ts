import { isNull } from "drizzle-orm";
import { tasks } from "@workspace/db";

// Contract services stored as tasks with windows were retired in SC4b; the Schedule replaced them. Rows are kept.
export const notRetiredContractTask = isNull(tasks.windowStart);
export const isRetiredContractTask = (t: { windowStart: unknown }) => t.windowStart != null;
