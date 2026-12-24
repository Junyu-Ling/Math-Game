import type { User } from "./api";

export const ADMIN_EMAIL = "jy.ling.cc@gmail.com";

export function isAdminUser(user?: Pick<User, "email" | "admin"> | null) {
  if (!user) return false;
  return String(user.email || "").trim().toLowerCase() === ADMIN_EMAIL;
}

export function godViewOn(user?: Pick<User, "email" | "admin" | "godView"> | null) {
  return isAdminUser(user) && user?.godView !== false;
}
