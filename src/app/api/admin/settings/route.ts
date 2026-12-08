import type { NextRequest } from "next/server";
import { errorResponse, json, readJson, requireAdmin } from "@/lib/api";
import { getSettings, updateSettings } from "@/lib/settings";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  return json(getSettings());
}

export async function PUT(req: NextRequest) {
  const denied = requireAdmin(req, true);
  if (denied) return denied;
  try {
    return json(updateSettings(await readJson(req)));
  } catch (err) {
    return errorResponse(err);
  }
}
