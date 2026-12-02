/** LOCAL DEVELOPMENT ONLY: add fake demo data. 404 everywhere else. */
import { NextResponse } from "next/server";
import { devOnly } from "@/lib/dev";
import { seedDemo } from "@/lib/demo";

export async function GET() {
  if (!devOnly()) return new NextResponse("Not found", { status: 404 });
  return NextResponse.json({ result: await seedDemo() });
}
