import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";

// Called daily by the Vercel cron in vercel.json. Supabase pauses free-tier
// projects after about a week with no activity, which takes the whole site
// down (every page 500s). This touches the database two independent ways --
// a direct SQL query through the pooler, and a request through Supabase's
// REST API -- so whichever one Supabase counts as "activity", it gets one.
//
// Vercel sends `Authorization: Bearer $CRON_SECRET` automatically when the
// CRON_SECRET env var is set. Fails closed: with no secret configured, or a
// wrong one, it does nothing.
function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const result = { sql: false, rest: false };

  try {
    await db.execute(sql`select 1`);
    result.sql = true;
  } catch (err) {
    console.error("keepalive: SQL check failed", err);
  }

  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/camps?select=id&limit=1`, {
      headers: {
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        Authorization: `Bearer ${process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!}`,
      },
      cache: "no-store",
    });
    result.rest = res.ok;
    if (!res.ok) console.error("keepalive: REST check failed", res.status);
  } catch (err) {
    console.error("keepalive: REST check failed", err);
  }

  // A non-200 shows up as a failed run in Vercel's cron logs, so a dead
  // database is visible instead of silently "succeeding".
  return Response.json(result, { status: result.sql && result.rest ? 200 : 500 });
}
