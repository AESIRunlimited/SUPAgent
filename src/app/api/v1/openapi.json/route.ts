import { buildOpenApiDocument } from "@/lib/supagent/openapi";

export async function GET() {
  return Response.json(buildOpenApiDocument(), {
    headers: { "Cache-Control": "public, max-age=300" }
  });
}
