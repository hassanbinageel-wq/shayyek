/**
 * Who is signed in (set by the app shell from /api/auth/me): the account holder or a staff login and its sections.
 * `wa`: a WhatsApp number is connected, from the shell too (undefined = not known yet).
 */
export const me = { role: "owner" as "owner" | "staff", perms: [] as string[], platforms: null as string[] | null, display_name: null as string | null, username: "", is_owner: false, wa: undefined as boolean | undefined };
export const setMe = (v: Partial<typeof me>) => Object.assign(me, v);
export const isStaff = () => me.role === "staff";
export const hasPerm = (p: string) => me.role !== "staff" || me.perms.includes(p);
/** Staff limited to some platforms (null = all). The server enforces it; the app only hides the rest. */
export const hasPlatform = (p: "instagram" | "facebook" | "whatsapp") => me.role !== "staff" || !me.platforms || me.platforms.includes(p);
