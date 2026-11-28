import { NextResponse } from "next/server";
import { CH_CONFIG, chPing } from "@/lib/clickhouse";

export const dynamic = "force-dynamic";

export async function GET() {
  const connected = await chPing();
  return NextResponse.json(
    {
      ok: connected,
      clickhouse: {
        connected,
        url: CH_CONFIG.url,
        database: CH_CONFIG.database,
      },
    },
    { status: connected ? 200 : 503 },
  );
}
