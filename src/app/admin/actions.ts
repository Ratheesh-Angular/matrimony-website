"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getClearAdminCookieOptions } from "@/lib/auth";

export async function logoutAdmin() {
  const jar = await cookies();
  const c = getClearAdminCookieOptions();
  jar.set(c.name, c.value, c);
  redirect("/admin/login");
}
