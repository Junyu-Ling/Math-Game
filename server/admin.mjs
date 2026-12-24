export const ADMIN_EMAIL = "jy.ling.cc@gmail.com";

export function isAdminEmail(email) {
  return String(email || "").trim().toLowerCase() === ADMIN_EMAIL;
}

/** Admin god view defaults on until the account turns it off. */
export function godViewOn(account) {
  return isAdminEmail(account?.email) && account?.godView !== false;
}

export function withAdminFlags(user) {
  const admin = isAdminEmail(user?.email);
  return {
    admin,
    godView: admin ? user?.godView !== false : false,
  };
}
