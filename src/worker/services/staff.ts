import type { StaffPerm, StaffPlatform } from "../../shared/staff";

/**
 * Which API routes a staff login may call. Paths are relative to /api. Anything not listed is for the account
 * holder only (settings, connection, subscription, store connection, notifications, staff, data deletion…).
 * Default deny: a new route stays closed to staff until it is added here.
 */
type Rule = { re: RegExp; perms: StaffPerm[] | "any"; read?: boolean };

const RULES: Rule[] = [
  // Every staff member: their own login, the bell, and read-only views the app shell needs.
  { re: /^\/auth\/(me|menu|logout|sessions|devices|sessions\/revoke-others|totp(\/(setup|enable|disable))?)$/, perms: "any" },
  { re: /^\/account\/email(\/verify)?$/, perms: "any" },
  { re: /^\/account\/password(\/confirm)?$/, perms: "any" },
  { re: /^\/app-notifications(\/.*)?$/, perms: "any" },
  { re: /^\/push\/(config|subscribe|unsubscribe|test)$/, perms: "any" },
  { re: /^\/(dashboard|account|settings|subscription|usage|promos|topups|cycle)$/, perms: "any", read: true },
  { re: /^\/offers\/\d+\/click$/, perms: "any" },

  // Status of the Facebook Page / WhatsApp number, for the app to know what to show (read only).
  { re: /^\/(facebook|whatsapp)$/, perms: "any", read: true },
  { re: /^\/fb-inbox\/\d+(\/(label|send))?$/, perms: ["inbox"] },
  { re: /^\/wa-inbox\/\d+(\/(label|send))?$/, perms: ["inbox"] },
  { re: /^\/whatsapp\/(rules(\/\d+(\/status)?)?|simulate)$/, perms: ["campaigns"] },
  { re: /^\/whatsapp\/templates(\/send|\/[a-z0-9_]+)?$/, perms: ["campaigns"] },
  { re: /^\/facebook\/compose(\/\d+(\/(image|send))?)?$/, perms: ["schedule"] },
  { re: /^\/facebook\/(analytics|insights)$/, perms: ["analytics"], read: true },
  { re: /^\/facebook\/draws$/, perms: ["draws"] },
  { re: /^\/(inbox|inbox-labels|inbox-label-names|inbox-unread|saved-replies|dm-menu)(\/.*)?$/, perms: ["inbox"] },
  { re: /^\/(campaigns|templates)(\/.*)?$/, perms: ["campaigns"] },
  { re: /^\/campaigns(\/.*)?$/, perms: ["analytics"], read: true },
  { re: /^\/simulate$/, perms: ["campaigns"] },
  { re: /^\/facebook\/(rules(\/\d+(\/duplicate)?)?|posts|simulate)$/, perms: ["campaigns"] },
  { re: /^\/facebook\/rules\/\d+\/stats$/, perms: ["campaigns", "analytics"], read: true },
  { re: /^\/media(\/refresh|\/\d+\/thumb)?$/, perms: ["campaigns", "schedule", "draws", "analytics"] },
  { re: /^\/growth\/best-times$/, perms: ["schedule"], read: true },
  { re: /^\/growth\/posts$/, perms: ["store"], read: true },
  { re: /^\/schedule(\/.*)?$/, perms: ["schedule"] },
  { re: /^\/(draws|card-designs)(\/.*)?$/, perms: ["draws"] },
  { re: /^\/wheels(\/.*)?$/, perms: ["draws", "store"] },
  { re: /^\/(analytics|growth)(\/.*)?$/, perms: ["analytics"] },
  { re: /^\/store\/(analytics|campaigns\/\d+|products|costs)$/, perms: ["store"] },
  { re: /^\/stores$/, perms: ["store"], read: true },
  { re: /^\/stores\/custom(\/log)?$/, perms: ["store"], read: true },
  { re: /^\/(logs|flows|jobs|audit|undo|recover)(\/.*)?$/, perms: ["logs"] },

  // The service owner's panel (only exists for the owner account).
  { re: /^\/owner\/(tenants|health|broadcast|messages|message-templates)(\/.*)?$/, perms: ["owner_customers"] },
  { re: /^\/owner\/support(\/.*)?$/, perms: ["owner_support"] },
  { re: /^\/owner\/(plans|codes|coupons|referral|feature-order|featured-plan|topups|offers|offer-templates)(\/.*)?$/, perms: ["owner_plans"] },
  { re: /^\/owner\/(payment-(providers|accounts|methods)|card-payments|payments-report|manual-payments|manual-pay)(\/.*)?$/, perms: ["owner_payments"] },
  { re: /^\/owner\/(branding|login-banner|settings)$/, perms: ["owner_branding"] },
];

export function staffAllowed(method: string, path: string, perms: string[]): boolean {
  const isRead = method === "GET" || method === "HEAD";
  return RULES.some((r) => r.re.test(path) && (!r.read || isRead) && (r.perms === "any" || r.perms.some((p) => perms.includes(p))));
}

const PLATFORM_PATHS: Array<[RegExp, StaffPlatform]> = [
  [/^\/(facebook|fb-inbox)(\/|$)/, "facebook"],
  [/^\/(whatsapp|wa-inbox)(\/|$)/, "whatsapp"],
  [/^\/(campaigns|templates|simulate|media|schedule|analytics|growth|recover|dm-menu|wheels)(\/|$)/, "instagram"],
  [/^\/inbox\/(\d+|avatars)(\/|$)/, "instagram"],
];

/** The one platform a route works on, or null for shared routes (dashboard, saved replies, logs…) and mixed lists. */
export function pathPlatform(path: string): StaffPlatform | null {
  for (const [re, p] of PLATFORM_PATHS) if (re.test(path)) return p;
  return null;
}

/** A staff login limited to some platforms may not call another platform's routes. null = every platform. */
export function staffPlatformAllowed(path: string, platforms: StaffPlatform[] | null): boolean {
  if (!platforms) return true;
  const p = pathPlatform(path);
  return !p || platforms.includes(p);
}

export function parsePlatforms(raw: string | null | undefined): StaffPlatform[] | null {
  if (raw == null) return null;
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    return v.filter((x): x is StaffPlatform => x === "instagram" || x === "facebook" || x === "whatsapp");
  } catch {
    return null;
  }
}

export function parsePerms(raw: string | null | undefined): string[] {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
