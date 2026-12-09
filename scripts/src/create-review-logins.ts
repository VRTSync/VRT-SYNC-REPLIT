/**
 * scripts/src/create-review-logins.ts
 *
 * Idempotent CLI script to create or update the two review accounts:
 *   - review.pm@vrtsync.test (Property Manager)
 *   - review.am@vrtsync.test (Account Manager)
 *
 * Usage:
 *   REVIEW_LOGIN_PASSWORD="<12+ char secret>" pnpm --filter @workspace/scripts run create-review-logins -- \
 *     --company "<company name>" --communities "<name 1>,<name 2>"
 */

import bcrypt from "bcryptjs";
import pg from "pg";

const { Pool } = pg;

interface ParsedArgs {
  company: string;
  communities: string[];
}

function parseArgs(argv: string[]): ParsedArgs {
  let company = "";
  let communitiesRaw = "";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--company" && i + 1 < argv.length) {
      company = argv[++i].trim();
    } else if (arg.startsWith("--company=")) {
      company = arg.slice("--company=".length).trim();
    } else if (arg === "--communities" && i + 1 < argv.length) {
      communitiesRaw = argv[++i].trim();
    } else if (arg.startsWith("--communities=")) {
      communitiesRaw = arg.slice("--communities=".length).trim();
    }
  }

  const communities = communitiesRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!company || communities.length === 0) {
    console.error(
      'Usage: pnpm --filter @workspace/scripts run create-review-logins -- --company "<company name>" --communities "<name 1>,<name 2>"',
    );
    process.exit(1);
  }

  return { company, communities };
}

interface ReviewAccountSpec {
  username: string;
  displayName: string;
  role: "property_manager" | "contractor_manager";
}

const REVIEW_ACCOUNTS: readonly ReviewAccountSpec[] = [
  {
    username: "review.pm@vrtsync.test",
    displayName: "Review Property Manager",
    role: "property_manager",
  },
  {
    username: "review.am@vrtsync.test",
    displayName: "Review Account Manager",
    role: "contractor_manager",
  },
];

async function main(): Promise<void> {
  const password = process.env.REVIEW_LOGIN_PASSWORD ?? "";
  if (password.length < 12) {
    console.error(
      "ERROR: REVIEW_LOGIN_PASSWORD must be set in the environment and be at least 12 characters long.",
    );
    process.exit(1);
  }

  if (!process.env.DATABASE_URL) {
    console.error("ERROR: DATABASE_URL is not set.");
    process.exit(1);
  }

  const { company: companyName, communities: communityNames } = parseArgs(process.argv.slice(2));

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const companyRes = await client.query<{ id: string; name: string }>(
      "SELECT id, name FROM companies WHERE LOWER(TRIM(name)) = LOWER($1)",
      [companyName],
    );
    if (companyRes.rows.length === 0) {
      throw new Error(`Company not found (case-insensitive): "${companyName}"`);
    }
    if (companyRes.rows.length > 1) {
      throw new Error(
        `Company name "${companyName}" matched ${companyRes.rows.length} rows; expected exactly one.`,
      );
    }
    const company = companyRes.rows[0];

    const resolvedCommunities: Array<{ id: string; name: string }> = [];
    const seenCommunityIds = new Set<string>();
    for (const name of communityNames) {
      const commRes = await client.query<{ id: string; name: string }>(
        "SELECT id, name FROM communities WHERE LOWER(TRIM(name)) = LOWER($1)",
        [name],
      );
      if (commRes.rows.length === 0) {
        throw new Error(`Community not found (case-insensitive): "${name}"`);
      }
      if (commRes.rows.length > 1) {
        throw new Error(
          `Community name "${name}" matched ${commRes.rows.length} rows; expected exactly one.`,
        );
      }
      const comm = commRes.rows[0];
      if (!seenCommunityIds.has(comm.id)) {
        seenCommunityIds.add(comm.id);
        resolvedCommunities.push(comm);
      }
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    for (const spec of REVIEW_ACCOUNTS) {
      const existingRes = await client.query<{
        id: string;
        password: string;
        display_name: string;
        role: string;
        company_id: string | null;
        is_active: boolean;
      }>(
        "SELECT id, password, display_name, role, company_id, is_active FROM users WHERE LOWER(username) = LOWER($1)",
        [spec.username],
      );

      let userId: string;
      let status: "created" | "updated" | "unchanged";

      if (existingRes.rows.length === 0) {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO users (username, password, display_name, role, company_id, is_active)
           VALUES ($1, $2, $3, $4, $5, true)
           RETURNING id`,
          [spec.username, hashedPassword, spec.displayName, spec.role, company.id],
        );
        userId = inserted.rows[0].id;
        status = "created";
      } else {
        const existing = existingRes.rows[0];
        userId = existing.id;
        const passwordMatches = await bcrypt.compare(password, existing.password);
        const needsUpdate =
          !passwordMatches ||
          existing.display_name !== spec.displayName ||
          existing.role !== spec.role ||
          existing.company_id !== company.id ||
          existing.is_active !== true;

        if (needsUpdate) {
          await client.query(
            `UPDATE users
             SET password = $2,
                 display_name = $3,
                 role = $4,
                 company_id = $5,
                 is_active = true
             WHERE id = $1`,
            [
              userId,
              passwordMatches ? existing.password : hashedPassword,
              spec.displayName,
              spec.role,
              company.id,
            ],
          );
          status = "updated";
        } else {
          status = "unchanged";
        }
      }

      let addedMemberships = 0;
      for (const comm of resolvedCommunities) {
        const ins = await client.query(
          `INSERT INTO community_members (community_id, user_id)
           VALUES ($1, $2)
           ON CONFLICT (community_id, user_id) DO NOTHING`,
          [comm.id, userId],
        );
        if ((ins.rowCount ?? 0) > 0) addedMemberships++;
      }
      if (status === "unchanged" && addedMemberships > 0) {
        status = "updated";
      }

      const linkedList = resolvedCommunities.map((c) => c.name).join(", ");
      console.log(`${spec.username}: ${status} | communities: ${linkedList}`);
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("ERROR:", err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

void main();
