import { cachedRead, MANY } from "./lib/readcache";
import { fullRun } from "./lib/turns";
import { checkKeys } from "./services/keycheck";
import { facebookAnalytics } from "./services/fbanalytics";
import { drawsHolder, fbDrawPost, fbDrawsHolder, fetchFbBatch, IG_DRAWS_HOLDER, isDrawsHolder } from "./services/fbdraws";
import { deleteFbPost, editFbPost, fbExtrasOpen, fbPostById, FB_POST_IMAGES_MAX, listFbPosts, pageHasScope, pageInsights, postImages, sendFbPost, validateFbPost } from "./services/fbposts";
import { completeSignup, createTemplate as createWaTemplate, deleteTemplate as deleteWaTemplate, disconnectWhatsapp, listTemplates as listWaTemplates, manualConnect as waManualConnect, handleWaMessages, recordWaMessage, ruleButtons as waRuleButtons, ruleKeywords as waRuleKeywords, sendWhatsapp, WA_EXPIRED, simulateWa, storeWhatsappEvents, tenantWhatsapp, waConfigId, WaConnectError, waMessagesOf, waToken, whatsappOpenFor, WA_RULES_MAX, WA_WINDOW_MS, type WaRule } from "./services/whatsapp";
import { waSignupCsp, waSignupPage } from "./pages-wa";
import { choosePage, disconnectPage, forgetFacebookUser, FbConnectError, facebookAuthorizeUrl, facebookConfigured, facebookRedirectUri, pageToken, pendingPages, startPagePick, storeFacebookEvents, tenantPage } from "./services/facebook";
import { Hono, type Context } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import type { Env } from "./env";
import { missingSecrets } from "./env";
import { all, audit, first, getSetting, OWNER_TENANT, run, setSetting, settingKey, tenantSettingsFilter } from "./lib/db";
import { decryptSecret, encryptSecret, fromB64, hashPassword, randomToken, sha256Hex, timingSafeEqual, verifyMetaSignature, verifyPassword } from "./lib/crypto";
import { parseWebhook } from "./meta/webhook-parse";
import { INSIGHTS_SCOPE, INSTAGRAM_SCOPES, WEBHOOK_FIELDS, sanitize } from "./meta/client";
import type { MediaItem } from "./meta/types";
import {
  allowedAppOrigins,
  clientIp,
  clientOf,
  createSession,
  rateLimit,
  requireAuth,
  SESSION_COOKIE,
  sessionTtl,
  WEB_COOKIE_MAX_AGE,
  type AppEnv,
} from "./services/auth";
import { refreshAccountProfiles,
  completeOAuth,
  DEFAULT_API_VERSION,
  disconnectAccount,
  engineContext,
  getAccessToken,
  metaClient,
  redirectUri,
  refreshToken,
  subscribeWebhooks,
} from "./services/account";
import { accountsOf, storeEvents } from "./services/webhook";
import { simulate } from "./services/simulate";
import { runQueue } from "./engine/executor";
import { cancelJobsWhere } from "./engine/jobs";
import type { AccountRow } from "./engine/context";
import {
  tenantCreateSchema,
  registerSchema,
  planUpdateSchema,
  paymentProviderSchema,
  paymentAccountSchema,
  exchangeRatesSchema,
  brandingSchema,
  dmMenuSchema,
  featuredSchema,
  featureOrderSchema,
  campaignInputSchema, lammaCols, lammaOnly, raceCols, raceOnly,
  drawInputSchema,
  loginSchema,
  settingsSchema,
  setupSchema,
  simulateSchema,
  templateInputSchema,
  username,
} from "../shared/schemas";
import { claimsDelivery, claimsFollowRequired, publicReplyVariants } from "../shared/template";
import { validE164 } from "../shared/phone";
import { cacheMediaStmt, refreshMediaThumb } from "./services/media";
import { INBOX_LABELS, deleteConversation, markRead, recordMessage, refreshAvatars, type InboxLabel } from "./services/inbox";
import { EMAIL_ATTACH_BYTES, EMAIL_LINK_TTL_MS, handleInboundEmail, parseAddress, sendSupportReply, verifySvix } from "./services/inbound-email";
import { deviceCount, fcmConfigured, pushToTenant, removeSubscription, saveSubscription, vapidPublicKey } from "./services/push";
import { buildDailyReport, deleteOwnerMessage, detectChat, getNotifySettings, hasBotToken, isTelegramToken, notify, receiptUpdate, remindOwnerMessage, saveBotToken, sendOwnerMessage, sendTelegram } from "./services/notify";
import { HUMAN_AGENT_WINDOW_MS, MESSAGING_WINDOW_MS } from "./engine/context";
import { cfPlan, estimateUsage, PAID_LIMITS, platformUsage } from "./services/usage";
import { cloudflareUsage } from "./services/cfusage";
import { claimStore, completeSallaOAuth, handleSallaWebhook, sallaAuthorizeUrl, sallaConfigured, syncProducts, verifySallaWebhook, applyStockChange } from "./services/salla";
import { bestTimes, postSales, valueReport, weeklyReport } from "./services/growth";
import { applyReferral, customerHealth, findCoupon, normCode, publicCoupon, referralDays, referralMessages, referralStats } from "./services/customers";
import { storeAnalytics, storeCampaignDetail, storeProductCosts, storeProducts } from "./services/store";
import { domainInfo } from "./services/domain";
import { recoverMissedComments } from "./services/recover";
import { duplicateIgFlags, freePlanRefusal, networkRefusal, recordFreeStart } from "./services/freeplan";
import { isDisposable } from "./lib/disposable";
import { auditCampaignComments } from "./services/audit";
import { activateWithCode, activationLookup, listFixedCodes } from "./services/fixedcodes";
import { handleMessages, simulateFb, messagesOf, MESSENGER_WINDOW_MS, recordFbMessage, sendMessenger } from "./services/messenger";
import { commentsOf, FB_RULES_MAX, replyToComments, ruleKeywords, rulePosts, type FbRule } from "./services/fbreplies";
import { LIMITS, hasPublishScope, isImage, isVideo, optionalScopes, removeFiles, signedMediaUrl, validatePost, verifyMediaUrl, wantsPublishScope, withSchedulingNotice, type PostKind } from "./services/publish";
import { captureInsights, insightsAccount, insightsScopeMode, insightsSummary, mediaInsightsSeries, wantsInsightsScope } from "./services/insights";
import { analyticsByCampaign, analyticsByPost, analyticsDevices, analyticsFollow, analyticsHeatmap, analyticsOverview, analyticsRetention, osFamily, tzOffsetMinutes, type AnalyticsFilter, type EventType, type HeatKind } from "./services/analytics";
import { deleteDraws, DrawFailure, eligibleNames, entriesPage, EXCLUDE_LABELS, fetchBatch, loadDraw, pickNext, prepareEligibility, preview, replaceWinner, runDraw, settingsOf, winnersOf } from "./services/draws";
import { instagramShortcode } from "../shared/draw";
import { cardDesignInputSchema } from "../shared/card";
import { cardByToken, planFor, publicReplyToWinner, sendCard, storeCard } from "./services/cards";

/** Settings shown to the client / exported in backups: never the Telegram bot token or notification state. */
import { toCsv } from "../shared/csv";
import { DEFAULT_RATES, EVENT_LABELS, FEATURE_LABELS, formatPrice, MESSAGE_LINKS, normalizeCode, orderFeatures, type ExchangeRates, type PlanLimits } from "../shared/plans";
import { diagnoseTenant } from "./services/diagnose";
import { parsePerms, parsePlatforms } from "./services/staff";
import { drawVideoSchema, parseVideoStyle, VIDEO_SETTING, WALL_NAMES } from "../shared/drawvideo";
import { MAX_PINS, MENU_PAGES, parsePins } from "../shared/nav";
import { STAFF_PLATFORMS, permsFor, type StaffPlatform } from "../shared/staff";

const MAX_STAFF = 10;
import { confirmEmailCode, confirmPasswordChange, requestPasswordReset, resetPassword, sendEmailCode, sendSignupCode, startPasswordChange, useSignupCode } from "./services/recovery";
import { emailEnabled, lastEmailError } from "./services/email";
import { newRecoveryCodes, newTotpSecret, normRecovery, otpauthUri, verifyTotp } from "./lib/totp";
import { APP_UPDATE_TEMPLATE, DEFAULT_MESSAGE_TEMPLATES, OUT_OF_MESSAGES_TEMPLATE, type MessageTemplates } from "../shared/messageTemplates";
const MESSAGE_LINK_PATHS = MESSAGE_LINKS.map((l) => l.to) as [string, ...string[]];
import { listPaymentMethods } from "./services/payments";
import { approveReceipt, deleteReceipt, deleteTenantReceiptFiles, lastRates, PAID_CURRENCIES, receiptsReport, setReceiptPaid, MANUAL_MODES, ManualPayError, manualPayAllowed, manualPlanQuote, ownReceipts, RECEIPT_MAX_BYTES, receiptsForOwner, rejectReceipt, submitReceipt, transferMethods } from "./services/manualpay";
import { knownDevices, noteLogin } from "./services/logins";
import { REPORT_SETTING, reportOffTenant } from "./services/monthlyreport";
import { LOGIN_CHECK_AFTER, loginFailures, turnstileOn, verifyTurnstile } from "./services/turnstile";
import { parseFaqText } from "../shared/support";
import { emptyMenu, extrasProblem, findNode, keywordsProblem, menuParts, menuProblem, parseMenuRoot, type DmMenu, type MenuNode } from "../shared/menu";
import { syncMenuProfile } from "./services/menuProfile";
import { ATTACH, attachKey, attachLimit, attachTooBig, cleanFileName, CATEGORIES, DEFAULT_RESPONSE_TIME, cardFontKey, deleteTenantCardFonts, deleteTenantSupportFiles, notifyState, ownMessage, setState, stateAfterCustomer, STATES, supportCenter, ticketNo, type Incident } from "./services/support";
import { CYCLE_MS, countMessage, usageCycle, codeHash, deleteTenantData, drawsThisMonth, extendPlan, getEntitlement, listPlans, monthlyMessages, newCode, parseLimits, PERIOD_DAYS, redeemCode, RedeemError } from "./services/plans";
import { cardEnabled, cardPriceHalalas, createInvoice, isTestKey, payablePlan, PayError, startCardPayment, syncInvoice } from "./services/moyasar";
import { planChangeBlock, quoteUpgrade } from "./services/upgrades";
import { allPacks, applyTopup, startTopup, topupHistory, topupSettings, topupState } from "./services/topups";
import { autoOfferLog, autoOfferRule, clickOffer, renewOfferRule, discounted, listOffers, markViewed, offerDiscount, offersFor, offerStats } from "./services/offers";
import { DEFAULT_OFFER_TEMPLATES, isOfferLink, OFFER_THEMES, topupSettingsOf, type OfferTemplate } from "../shared/promos";
import { LAMMA_COUNT_SQL, lammaCodesShort, startLamma } from "./engine/lamma";
import { codeList } from "../shared/lamma";
import { raceFull } from "./engine/race";
import { codesOfPlaces, parseTiers, racePlaces } from "../shared/race";
import { campaignSnapshot, drawSnapshots, listUndo, recordUndo, stopCampaignWork, undoOperation, UndoError } from "./services/undo";
import { dataDeletionPage, deletionStatusPage, oauthResultPage, PAGE_CSP, pageLang, parseSignedRequest, privacyPage, refundPage, termsPage } from "./pages";
import { DEFAULT_ORDER_TEXTS, ORDER_REPLY_SETTING, ORDER_TEXTS_SETTING, orderTexts } from "./services/orderstatus";
import { applyCustomEvent, customEventSchema, customStoreOf, disconnectCustomStore, hookLog, issueCustomStoreKey, logHook, setCustomStoreInfo, storeForKey } from "./services/customstore";
import { cleanPrizes, isLose, lowPrizeAlert, parseCodes, parsePrizes, prizeMessage, prizeUsage, spinBlocked, spinByToken, spinOnce, validDate, wheelStats } from "./services/wheel";
import { enqueue } from "./engine/jobs";
import { wheelCsp, wheelPage } from "./pages-wheel";
import { AI_MODELS, AI_SETTING, aiModel, aiOpen, smartPublicReply, type AiSettings } from "./services/ai";

type C = Context<AppEnv>;

/** A session counts as online when it said «here» within this window (the open app says it about once a minute). */
const ONLINE_MS = 90_000;

function apiError(c: C, status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500 | 503, code: string, message: string, details?: unknown) {
  return c.json({ error: { code, message, details } }, status);
}

async function parseBody<T extends z.ZodTypeAny>(c: C, schema: T): Promise<{ ok: true; data: z.infer<T> } | { ok: false; res: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { ok: false, res: apiError(c, 400, "invalid_json", "صيغة الطلب غير صحيحة") };
  }
  const r = schema.safeParse(body);
  if (!r.success) {
    return {
      ok: false,
      res: apiError(c, 422, "validation", "بيانات غير صالحة", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }))),
    };
  }
  return { ok: true, data: r.data };
}

/** FAQ text compared without case, diacritics, punctuation or extra spaces (to skip duplicates on import). */
const normFaq = (v: string) => v.toLowerCase().replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/[؟?!.,،:«»"'()\s]+/g, " ").trim();

const idParam = (c: C) => {
  const n = Number(c.req.param("id"));
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Second login step: a current authenticator code (never the same step twice) or an unused recovery code
 * (consumed). Returns which one matched, or null.
 */
/** The account given to Meta's reviewers: sees the features that wait on Meta's approval, before other customers. */
const isReviewAccount = async (db: D1Database, tenantId: number) => (await getSetting<boolean>(db, tenantId, "facebook_extras_access", false)) === true;
/** Whether replies after the 24 hours (Meta's Human Agent tag) are on: only by the owner's switch, the same for every account. */
const humanAgentOn = async (db: D1Database) => (await getSetting<boolean>(db, OWNER_TENANT, "human_agent", false)) === true;

async function checkSecondFactor(
  env: Env,
  u: { id: number; totp_ciphertext: string | null; totp_iv: string | null; totp_last_step: number | null; totp_recovery: string | null },
  code: string,
  now: number,
): Promise<"totp" | "recovery" | null> {
  if (/^\s*\d{3}\s?\d{3}\s*$/.test(code)) {
    if (!u.totp_ciphertext || !u.totp_iv) return null;
    const secret = await decryptSecret(u.totp_ciphertext, u.totp_iv, env.TOKEN_ENC_KEY, `totp:${u.id}`);
    const step = await verifyTotp(secret, code, now, u.totp_last_step);
    if (step === null) return null;
    const r = await env.DB.prepare("UPDATE admin_users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)").bind(step, u.id, step).run();
    return r.meta.changes ? "totp" : null;
  }
  const hashes: string[] = u.totp_recovery ? JSON.parse(u.totp_recovery) : [];
  const h = await sha256Hex(normRecovery(code));
  if (!hashes.includes(h)) return null;
  const left = JSON.stringify(hashes.filter((x) => x !== h));
  const r = await env.DB.prepare("UPDATE admin_users SET totp_recovery = ? WHERE id = ? AND totp_recovery = ?").bind(left, u.id, u.totp_recovery).run();
  return r.meta.changes ? "recovery" : null;
}

async function currentAccount(db: D1Database, tenantId: number): Promise<AccountRow & Record<string, any> | null> {
  return first(db, "SELECT * FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 0 ORDER BY (status = 'active') DESC, updated_at DESC LIMIT 1", tenantId);
}

/** SQL condition: a row's account_id belongs to the tenant (engine tables are keyed by Instagram account). */
const TENANT_ACCOUNTS = "(SELECT id FROM instagram_accounts WHERE tenant_id = ?)";
/** Same for webhook events, which carry the Instagram account id. */
const TENANT_IG_IDS = "(SELECT ig_user_id FROM instagram_accounts WHERE tenant_id = ?)";

function publicAccount(a: any) {
  if (!a) return null;
  const { token_ciphertext, token_iv, token_key_version, ...rest } = a;
  return {
    ...rest,
    has_token: !!token_ciphertext,
    scopes: JSON.parse(a.scopes || "[]"),
    webhook_fields: JSON.parse(a.webhook_fields || "[]"),
  };
}

/** One tenant's settings without secrets (Telegram token / notification internals). */
async function publicSettings(db: D1Database, tenantId: number): Promise<Record<string, unknown>> {
  const f = tenantSettingsFilter(tenantId);
  const rows = await all<{ key: string; value: string }>(db, `SELECT key, value FROM app_settings WHERE ${f.where}`, ...f.params);
  const out: Record<string, unknown> = {};
  for (const r of rows) {
    const k = f.strip(r.key);
    if (k.startsWith("telegram") || k.startsWith("notify") || k === "key_check_pepper" || k === "vapid_key") continue;
    // One unreadable value must not break the whole settings page.
    try {
      out[k] = JSON.parse(r.value);
    } catch {
      continue;
    }
  }
  // New customers have no saved zone yet: show the default instead of an empty choice.
  if (!out.timezone) out.timezone = "Asia/Riyadh";
  return out;
}

/** Starter templates for a new customer (no follow-requirement texts: customers only get the optional invitation). */
async function seedStarterTemplates(db: D1Database, tenantId: number, now: number): Promise<void> {
  await db.batch(
    [
      ["public", "رد عام — شيّك الخاص", "شيّك الخاص 🙌"],
      ["final", "المحتوى النهائي", "تفضل 🎁 {{content_url}}"],
      ["mention", "شكر على المنشن", "تسلم على المنشن 🙌 هذه هديتنا لك: {{content_url}}"],
    ].map(([kind, name, body]) => db.prepare("INSERT INTO templates (tenant_id, kind, name, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(tenantId, kind, name, body, now, now)),
  );
}

/** The tenant of the logged-in user: every query below is scoped to it. */
const T = (c: C): number => c.get("session").tenant_id;

/** Where customers download the Android app: the owner's link, or the APK served on this domain. */
async function appDownloadUrl(c: C): Promise<string> {
  const custom = await getSetting<string>(c.env.DB, OWNER_TENANT, "app_download_url", "");
  return custom || `${new URL(c.req.url).origin}/app.apk`;
}

const DEFAULT_PRICE_NOTE = "شامل الضريبة المضافة 15%";
/** The activation-code box on «اشتراكي» (owner-editable; card payment is the main way, a code is the other one). */
type CodeBox = { enabled: boolean; title: string; text: string; button_label: string; button_url: string };
const DEFAULT_CODE_BOX: CodeBox = {
  enabled: true,
  title: "عندك كود تفعيل؟",
  text: "طريقة ثانية للاشتراك: إذا وصلك كود تفعيل اكتبه هنا وتتفعّل باقتك فورًا. وإذا اشتراكك فعّال تنضاف المدة بعد تاريخ انتهائه.",
  button_label: "تواصل معنا",
  button_url: "",
};
const codeBoxOf = async (db: D1Database) => ({ ...DEFAULT_CODE_BOX, ...(await getSetting<Partial<CodeBox> | null>(db, OWNER_TENANT, "code_box", null)) });

/** The stored rates, limited to the offered currencies (old settings may hold others). */
const knownRates = (r: ExchangeRates): ExchangeRates => ({ USD: 1, SAR: Number(r?.SAR) > 0 ? Number(r.SAR) : DEFAULT_RATES.SAR });

/** What a buyer needs to see: active plans (with structured prices), exchange rates, payment accounts and the contact link. */
async function publicCatalog(c: C) {
  const [plans, rates, payment_methods, contact, featured, order, cardLabel, priceNote, codeBox, fbOpen, waOpen] = await Promise.all([
    listPlans(c.env.DB),
    getSetting<ExchangeRates>(c.env.DB, OWNER_TENANT, "exchange_rates", DEFAULT_RATES),
    listPaymentMethods(c.env.DB),
    getSetting<string>(c.env.DB, OWNER_TENANT, "sales_contact", ""),
    getSetting<{ plan_id: string | null; label: string } | null>(c.env.DB, OWNER_TENANT, "featured_plan", null),
    getSetting<string[] | null>(c.env.DB, OWNER_TENANT, "feature_order", null),
    getSetting<string>(c.env.DB, OWNER_TENANT, "card_button_label", ""),
    getSetting<string | null>(c.env.DB, OWNER_TENANT, "price_note", null),
    codeBoxOf(c.env.DB),
    getSetting<boolean>(c.env.DB, OWNER_TENANT, "facebook_customers", false),
    getSetting<boolean>(c.env.DB, OWNER_TENANT, "whatsapp_customers", false),
  ]);
  return {
    plans: plans
      .filter((p) => p.active)
      .map(({ id, name, price_label, price_amount, price_before, price_currency, price_period, card_price_halalas, description, limits, free }) => ({
        id, name, price_label, price_amount, price_currency, price_period, description, limits, free: !!free,
        // The old price, only when it is above the current one.
        price_before: price_amount !== null && price_before && price_before > price_amount ? price_before : null,
        // Fixed SAR price for card payment (Moyasar), only when card payments are on and the period has a length.
        card_price: !free && cardEnabled(c.env) ? (cardPriceHalalas({ card_price_halalas, price_amount, price_currency, price_period }) ?? 0) / 100 || null : null,
      })),
    card_payments: cardEnabled(c.env),
    // Text of the card pay button (owner-set), no currency or price in it.
    card_button_label: cardLabel || "اشترك الآن",
    // Small note next to every price (owner-set; empty hides it).
    price_note: priceNote ?? DEFAULT_PRICE_NOTE,
    rates: knownRates(rates),
    // Banks / wallets are no longer public: only signed-in accounts allowed to pay by transfer see them
    // (GET /api/manual-pay). Kept as an empty list for older app builds.
    payment_methods: [] as typeof payment_methods,
    sales_contact: contact || null,
    // The activation-code box; its button goes to the owner's link, else the sales contact (no link = no button).
    code_box: { ...codeBox, button_url: codeBox.button_url || contact || "" },
    // Which plan carries the highlight badge (default: the "pro" plan, "الأكثر طلبًا").
    featured: featured ?? { plan_id: "pro", label: "الأكثر طلبًا" },
    // The order the plan points are listed in (set by the owner by dragging).
    feature_order: orderFeatures(order),
    // Plan points customers cannot use yet: left out of the prices and the plan finder until the owner turns them on
    // for everyone («فيسبوك للعملاء» / «واتساب للعملاء»), then shown on their own.
    hidden_features: [...(fbOpen === true ? [] : ["facebook"]), ...(waOpen === true ? [] : ["whatsapp"])],
  };
}

/** The caller's subscription (the owner always has everything). */
const ENT = (c: C) => getEntitlement(c.env.DB, T(c));
/** 403 with a clear message when the caller's plan does not include a feature. */
/** A used sign-in link whose first opening connected the account (waits briefly while that one is still running). */
async function alreadyConnectedBy(db: D1Database, stateHash: string): Promise<{ client: "web" | "app" } | null> {
  for (let i = 0; i < 6; i++) {
    const row = await first<{ client: "web" | "app"; used_at: number; ok: number }>(
      db,
      `SELECT s.client, s.used_at, EXISTS (SELECT 1 FROM admin_users u JOIN instagram_accounts a ON a.tenant_id = u.tenant_id
         WHERE u.id = s.user_id AND a.status = 'active' AND a.is_demo = 0 AND a.connected_at >= s.used_at) AS ok
       FROM oauth_states s WHERE s.state_hash = ? AND s.used_at IS NOT NULL`,
      stateHash,
    );
    if (!row) return null;
    if (row.ok) return { client: row.client };
    if (Date.now() - row.used_at > 20_000) return null;
    await new Promise((done) => setTimeout(done, 1000));
  }
  return null;
}
/** The first plan on sale that includes the store (named to customers whose plan doesn't). */
async function storePlanName(db: D1Database): Promise<string | null> {
  return (await listPlans(db)).find((p) => p.active && p.limits.store)?.name ?? null;
}
async function planBlock(c: C, feature: keyof PlanLimits): Promise<Response | null> {
  const e = await ENT(c);
  if (!e.active) return apiError(c, 403, "subscription_inactive", "اشتراكك غير فعّال");
  if (!e.limits[feature]) return apiError(c, 403, "plan_feature", `باقتك لا تشمل: ${FEATURE_LABELS[feature] ?? feature} — رقِّ باقتك من صفحة «اشتراكي»`);
  return null;
}
/** Can one more campaign of this type be active? (excludeId: the campaign being activated). */
async function activationBlock(c: C, type: string, excludeId: number | null): Promise<Response | null> {
  const e = await ENT(c);
  if (!e.active) return apiError(c, 403, "subscription_inactive", "اشتراكك غير فعّال");
  if (!e.limits.events.includes(type as any)) return apiError(c, 403, "plan_event", `باقتك لا تشمل أتمتة «${EVENT_LABELS[type] ?? type}»`);
  if (e.limits.active_campaigns !== null) {
    const n = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM campaigns WHERE tenant_id = ? AND status = 'active' AND deleted_at IS NULL AND id != ?", T(c), excludeId ?? 0);
    if ((n?.n ?? 0) >= e.limits.active_campaigns) return apiError(c, 403, "plan_campaigns", `وصلت للحد الأعلى من الأتمتة النشطة في باقتك (${e.limits.active_campaigns}) — أوقف أتمتة أو رقِّ باقتك`);
  }
  return null;
}

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: undefined, // SPA CSP is set in public/_headers and index.html meta
      crossOriginResourcePolicy: false,
      referrerPolicy: "strict-origin-when-cross-origin",
      xFrameOptions: "DENY",
    }),
  );

  // CORS only for the Android app origins (bearer-token auth, no cookies).
  app.use("/api/*", async (c, next) => {
    const allowed = allowedAppOrigins(c.env);
    return cors({
      origin: (origin) => (allowed.includes(origin) ? origin : null),
      allowHeaders: ["Authorization", "Content-Type", "X-File-Name"],
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      credentials: false,
      maxAge: 600,
    })(c, next);
  });

  app.onError((err, c) => {
    console.error("unhandled", sanitize(String(err?.stack ?? err)));
    return c.json({ error: { code: "internal", message: "حدث خطأ داخلي" } }, 500);
  });

  app.get("/healthz", (c) => c.json({ ok: true, version: c.env.APP_VERSION }));
  // The release calls this on a new version before it goes live: same encryption key and pepper as the stored data?
  app.get("/healthz/keys", async (c) => {
    const r = await checkKeys(c.env);
    return c.json({ ...r, version: c.env.APP_VERSION }, r.ok ? 200 : 503);
  });

  // ------------------------------------------------------------------ Public legal pages
  const html = (c: C, body: string) => {
    c.header("Content-Security-Policy", PAGE_CSP);
    return c.html(body);
  };
  // Public congratulation card image (unguessable token) — Meta fetches it when the card is sent.
  app.get("/c/:token", async (c) => {
    const token = c.req.param("token").replace(/\.(jpg|jpeg|png)$/, "");
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return c.text("not found", 404);
    const card = await cardByToken(c.env.DB, token);
    if (!card) return c.text("not found", 404);
    return new Response(card.data, { headers: { "Content-Type": card.mime, "Cache-Control": "public, max-age=31536000, immutable", "X-Robots-Tag": "noindex" } });
  });

  // Tracked content link: counts the tap, then redirects to the campaign's real link.
  // Link-preview crawlers (Instagram/Meta fetch the URL to render a card) are redirected but not counted.
  // Scheduled-publishing files, fetched by Meta through signed links that expire (the bucket itself is private).
  app.on(["GET", "HEAD"], "/m/:key", async (c) => {
    const key = c.req.param("key");
    if (!c.env.MEDIA || !/^[A-Za-z0-9._-]{8,120}$/.test(key) || !(await verifyMediaUrl(c.env, key, c.req.query("e"), c.req.query("s")))) return c.text("not found", 404);
    // A support video opened from an email: iPhone only plays it when the server answers partial requests.
    const range = key.startsWith("sup-") && c.req.method === "GET" ? /^bytes=(\d+)-(\d*)$/.exec(c.req.header("Range") ?? "") : null;
    if (range) {
      const head = await c.env.MEDIA.head(key);
      if (!head) return c.text("not found", 404);
      const from = Number(range[1]);
      const to = Math.min(range[2] ? Number(range[2]) : head.size - 1, head.size - 1);
      if (from > to) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${head.size}` } });
      const part = await c.env.MEDIA.get(key, { range: { offset: from, length: to - from + 1 } });
      if (!part) return c.text("not found", 404);
      return new Response(part.body, {
        status: 206,
        headers: { "Content-Type": head.httpMetadata?.contentType ?? "application/octet-stream", "Content-Length": String(to - from + 1), "Content-Range": `bytes ${from}-${to}/${head.size}`, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
      });
    }
    const obj = await c.env.MEDIA.get(key);
    if (!obj) return c.text("not found", 404);
    return new Response(c.req.method === "HEAD" ? null : obj.body, {
      headers: { "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream", "Content-Length": String(obj.size), "Cache-Control": "private, max-age=3600", ...(key.startsWith("sup-") ? { "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff" } : {}) },
    });
  });

  app.on(["GET", "HEAD"], "/l/:token", async (c) => {
    const token = c.req.param("token");
    const notFound = () => c.html('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font-family:system-ui;text-align:center;padding:3rem">الرابط غير صالح أو منتهي.</body>', 404);
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return notFound();
    const row = await first<{ id: number; link_url: string | null; account_id: number; menu_root: string | null }>(
      c.env.DB,
      "SELECT f.id, f.link_url, f.account_id, c.menu_root FROM conversation_flows f LEFT JOIN campaigns c ON c.id = f.campaign_id WHERE f.link_token = ?",
      token,
    );
    if (!row) return notFound();
    // A link inside a campaign's interactive menu: looked up in that campaign's tree by the option's key.
    const k = c.req.query("k");
    let target = row.link_url;
    if (k !== undefined) {
      const root = /^[A-Za-z0-9]{4,16}$/.test(k) ? parseMenuRoot(row.menu_root) : null;
      target = (root && findNode(root, k)?.link?.url) || null;
    }
    if (!target || !/^https?:\/\//i.test(target)) return notFound();
    const ua = c.req.header("User-Agent") ?? "";
    const isBot = !ua || /facebookexternalhit|facebot|meta-external|bot\b|bot\/|crawler|spider|preview|slurp|whatsapp|telegram|curl|wget|python-requests|headless/i.test(ua);
    if (c.req.method === "GET" && !isBot) {
      const now = Date.now();
      await c.env.DB.batch([
        c.env.DB
          .prepare("UPDATE conversation_flows SET link_clicks = link_clicks + 1, link_first_click_at = COALESCE(link_first_click_at, ?), link_last_click_at = ? WHERE id = ?")
          .bind(now, now, row.id),
        c.env.DB.prepare("INSERT INTO link_clicks (flow_id, account_id, clicked_at, os) VALUES (?, ?, ?, ?)").bind(row.id, row.account_id, now, osFamily(ua)),
      ]);
    }
    return new Response(null, {
      status: 302,
      headers: { Location: target, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" },
    });
  });

  app.get("/privacy", (c) => html(c, privacyPage(c.env.PUBLIC_BASE_URL, pageLang(c.req.query("lang")))));
  // The plans page lives in the app now (works for visitors without an account).
  app.get("/pricing", (c) => c.redirect("/#/plans", 302));
  app.get("/terms", (c) => html(c, termsPage(pageLang(c.req.query("lang")))));
  app.get("/refund", (c) => html(c, refundPage(pageLang(c.req.query("lang")))));
  app.get("/data-deletion", (c) => html(c, dataDeletionPage(pageLang(c.req.query("lang")))));
  app.get("/meta/deletion-status", (c) => html(c, deletionStatusPage(c.req.query("code") ?? "")));

  // ------------------------------------------------------------------ Webhooks
  app.get("/webhooks/instagram", (c) => {
    const mode = c.req.query("hub.mode");
    const token = c.req.query("hub.verify_token") ?? "";
    const challenge = c.req.query("hub.challenge") ?? "";
    if (mode === "subscribe" && c.env.META_WEBHOOK_VERIFY_TOKEN && timingSafeEqual(token, c.env.META_WEBHOOK_VERIFY_TOKEN)) {
      return c.text(challenge, 200);
    }
    return c.text("forbidden", 403);
  });


  // ---- Facebook Pages (Facebook Login for Business): webhooks and the login's return
  app.get("/webhooks/facebook", (c) => {
    const token = c.req.query("hub.verify_token") ?? "";
    if (c.req.query("hub.mode") === "subscribe" && c.env.META_WEBHOOK_VERIFY_TOKEN && timingSafeEqual(token, c.env.META_WEBHOOK_VERIFY_TOKEN)) return c.text(c.req.query("hub.challenge") ?? "", 200);
    return c.text("forbidden", 403);
  });
  app.post("/webhooks/facebook", async (c) => {
    const raw = new Uint8Array(await c.req.arrayBuffer());
    if (raw.byteLength > 1_000_000) return c.text("payload too large", 413);
    if (!(await verifyMetaSignature(raw, c.req.header("X-Hub-Signature-256") ?? null, c.env.FACEBOOK_APP_SECRET ?? ""))) return c.text("invalid signature", 401);
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return c.text("bad json", 400);
    }
    try {
      await storeFacebookEvents(c.env.DB, body);
    } catch (err) {
      console.error("facebook webhook store failed", sanitize(String(err)));
      return c.text("storage error", 500); // Meta will retry
    }
    // Automatic comment replies run after the 200 (Meta wants a fast answer); each comment is claimed once.
    const comments = commentsOf(body);
    if (comments.length) c.executionCtx.waitUntil(replyToComments(c.env, comments));
    const msgs = messagesOf(body);
    if (msgs.length) c.executionCtx.waitUntil(handleMessages(c.env, msgs));
    return c.text("ok", 200);
  });
  app.get("/oauth/facebook/callback", async (c) => {
    const state = c.req.query("state") ?? "";
    const code = c.req.query("code") ?? "";
    const now = Date.now();
    c.header("Content-Security-Policy", PAGE_CSP);
    c.header("Cache-Control", "no-store");
    const st = state
      ? await first<{ client: "web" | "app"; user_id: number }>(c.env.DB, "UPDATE oauth_states SET used_at = ? WHERE state_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING client, user_id", now, await sha256Hex(`fb:${state}`), now)
      : null;
    if (!st) return c.html(oauthResultPage(false, "رابط الربط غير صالح أو منتهي. ابدأ ربط فيسبوك من جديد.", "web", c.env.APP_DEEP_LINK), 400);
    if (c.req.query("error") || !code) return c.html(oauthResultPage(false, "تم إلغاء ربط فيسبوك أو رفض الأذونات.", st.client, c.env.APP_DEEP_LINK), 400);
    const owner = await first<{ tenant_id: number }>(c.env.DB, "SELECT tenant_id FROM admin_users WHERE id = ?", st.user_id);
    if (!owner) return c.html(oauthResultPage(false, "رابط الربط غير صالح أو منتهي.", "web", c.env.APP_DEEP_LINK), 400);
    try {
      const r = await startPagePick(c.env, code, st.user_id, owner.tenant_id);
      if (!r.pages.length) return c.html(oauthResultPage(false, "ما لقينا صفحات فيسبوك تديرها بهذا الحساب، أو ما اخترت أي صفحة في نافذة فيسبوك. أعد الربط واختر صفحتك.", st.client, c.env.APP_DEEP_LINK), 400);
      if (r.pages.length === 1) {
        try {
          await choosePage(c.env, r.pendingId, owner.tenant_id, r.pages[0].id);
          await audit(c.env.DB, owner.tenant_id, "system", "facebook.connected", r.pages[0].id);
          return c.html(oauthResultPage(true, `تم ربط صفحة فيسبوك «${r.pages[0].name}» بنجاح.`, st.client, c.env.APP_DEEP_LINK));
        } catch (e) {
          return c.html(oauthResultPage(false, e instanceof FbConnectError ? e.message : "تعذّر ربط الصفحة — حاول مرة ثانية.", st.client, c.env.APP_DEEP_LINK), 409);
        }
      }
      // More than one page: the customer picks one in Shayyek.
      return c.redirect(`${c.env.PUBLIC_BASE_URL.replace(/\/$/, "")}/#/connection?fb_pick=${encodeURIComponent(r.pendingId)}`, 302);
    } catch (e) {
      console.error("facebook oauth failed", sanitize(String(e)));
      await audit(c.env.DB, owner.tenant_id, "system", "facebook.oauth_failed", undefined, { detail: sanitize(String(e)).slice(0, 200) });
      return c.html(oauthResultPage(false, "تعذّر إكمال ربط فيسبوك مع Meta — حاول مرة ثانية.", st.client, c.env.APP_DEEP_LINK), 502);
    }
  });

  // ---- WhatsApp Business (Cloud API): webhooks and the Embedded Signup page
  app.get("/webhooks/whatsapp", (c) => {
    const token = c.req.query("hub.verify_token") ?? "";
    if (c.req.query("hub.mode") === "subscribe" && c.env.META_WEBHOOK_VERIFY_TOKEN && timingSafeEqual(token, c.env.META_WEBHOOK_VERIFY_TOKEN)) return c.text(c.req.query("hub.challenge") ?? "", 200);
    return c.text("forbidden", 403);
  });
  app.post("/webhooks/whatsapp", async (c) => {
    const raw = new Uint8Array(await c.req.arrayBuffer());
    if (raw.byteLength > 1_000_000) return c.text("payload too large", 413);
    if (!(await verifyMetaSignature(raw, c.req.header("X-Hub-Signature-256") ?? null, c.env.FACEBOOK_APP_SECRET ?? ""))) return c.text("invalid signature", 401);
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return c.text("bad json", 400);
    }
    try {
      await storeWhatsappEvents(c.env.DB, body);
    } catch (err) {
      console.error("whatsapp webhook store failed", sanitize(String(err)));
      return c.text("storage error", 500); // Meta will retry
    }
    const msgs = waMessagesOf(body);
    if (msgs.length) c.executionCtx.waitUntil(handleWaMessages(c.env, msgs));
    return c.text("ok", 200);
  });
  // «عجلة الحظ»: the person's wheel page (the link in their DM) and its one spin. Public; the token is the key.
  app.get("/w/:token", async (c) => {
    c.header("Cache-Control", "no-store");
    const v = await spinByToken(c.env.DB, c.req.param("token"));
    const stop = v ? spinBlocked(v) : null;
    if (!v || stop) {
      c.header("Content-Security-Policy", PAGE_CSP);
      return c.html(oauthResultPage(false, stop?.message ?? "رابط العجلة غير صالح أو انتهت العجلة.", "web", c.env.APP_DEEP_LINK), v ? 410 : 404);
    }
    if (!v.spin.spun_at) await run(c.env.DB, "UPDATE wheel_spins SET opened_at = COALESCE(opened_at, ?) WHERE id = ?", Date.now(), v.spin.id);
    const acc = await first<{ username: string | null }>(c.env.DB, "SELECT username FROM instagram_accounts WHERE tenant_id = ? ORDER BY id LIMIT 1", v.wheel.tenant_id);
    const nonce = randomToken(16);
    c.header("Content-Security-Policy", wheelCsp(nonce));
    const done = v.spin.spun_at !== null && v.spin.prize_index !== null ? { index: v.spin.prize_index, label: v.prizes[v.spin.prize_index]?.label ?? "", code: v.spin.code ?? "", won: !isLose(v.prizes[v.spin.prize_index]) } : null;
    return c.html(wheelPage({ nonce, token: c.req.param("token"), store: acc?.username ? `@${acc.username}` : "عجلة الحظ", title: v.wheel.title?.trim() || "لف وجرّب حظك!", prizes: v.prizes, done, shopUrl: v.wheel.shop_url, test: v.spin.test === 1, validUntil: v.wheel.code_valid_until ? validDate(v.wheel.code_valid_until) : null }));
  });
  app.post("/w/:token/spin", async (c) => {
    if (!(await rateLimit(c.env.DB, `wheel:${c.req.header("CF-Connecting-IP") ?? "?"}`, 30, 3_600_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة — حاول بعد شوي");
    const v = await spinByToken(c.env.DB, c.req.param("token"));
    if (!v) return apiError(c, 404, "not_found", "رابط العجلة غير صالح");
    const r = await spinOnce(c.env.DB, v);
    if ("blocked" in r) return apiError(c, 409, r.blocked.code, r.blocked.message);
    let dm = false;
    if (r.fresh && !v.spin.test) {
      // The prize code also goes to the person's DM (inside the 24 hours that the automation's message opened).
      const text = prizeMessage(r.prize, v.wheel.code_valid_until);
      const part = text ? await first<{ account_id: number; is_demo: number; last_user_message_at: number | null }>(c.env.DB, "SELECT account_id, is_demo, last_user_message_at FROM participants WHERE id = ?", v.spin.participant_id) : null;
      // Only inside Meta's 24 hours since the person's last message (a comment alone does not open it).
      if (text && part && part.last_user_message_at && Date.now() - part.last_user_message_at < 24 * 3_600_000) {
        await enqueue(c.env.DB, { kind: "order_reply", accountId: part.account_id, isDemo: part.is_demo === 1, payload: { participant_id: v.spin.participant_id, text }, dedupKey: `wheel:${v.spin.id}` }, Date.now());
        dm = true;
      }
      await audit(c.env.DB, v.wheel.tenant_id, "wheel", "wheel.spun", `wheel:${v.wheel.id}`, { prize: r.prize.label });
      const alert = await lowPrizeAlert(c.env.DB, v.wheel, r.prize);
      if (alert) await notify(c.env, v.wheel.tenant_id, "stock", alert, undefined, { link: "/draws/wheel" });
    }
    return c.json({ index: r.index, label: r.prize.label, code: r.prize.code || "", won: !isLose(r.prize), dm });
  });

  // The signup page: opened from «الربط» with a one-time state; loads Meta's SDK under its own CSP.
  app.get("/wa/signup", async (c) => {
    const state = c.req.query("state") ?? "";
    c.header("Cache-Control", "no-store");
    const ok = state && (await first(c.env.DB, "SELECT 1 FROM whatsapp_signup_states WHERE state_hash = ? AND used_at IS NULL AND expires_at > ?", await sha256Hex(`wa:${state}`), Date.now()));
    const configId = await waConfigId(c.env.DB);
    if (!ok || !configId || !c.env.FACEBOOK_APP_ID) {
      c.header("Content-Security-Policy", PAGE_CSP);
      return c.html(oauthResultPage(false, !configId ? "ربط واتساب غير مفعّل على الخادم بعد." : "رابط الربط غير صالح أو منتهي. ابدأ ربط واتساب من جديد من صفحة «الربط».", "web", c.env.APP_DEEP_LINK), 400);
    }
    const nonce = randomToken(16);
    c.header("Content-Security-Policy", waSignupCsp(nonce));
    return c.html(waSignupPage({ nonce, state, appId: c.env.FACEBOOK_APP_ID, configId, apiVersion: c.env.META_API_VERSION || "v26.0", back: "/#/connection" }));
  });
  app.post("/wa/signup/complete", async (c) => {
    if (!(await rateLimit(c.env.DB, `wa_signup:${c.req.header("CF-Connecting-IP") ?? "?"}`, 20, 3_600_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة — حاول بعد ساعة");
    const p = await parseBody(c, z.object({ state: z.string().min(10).max(200), code: z.string().min(10).max(2000), waba_id: z.string().regex(/^\d{3,30}$/), phone_number_id: z.string().regex(/^\d{3,30}$/), business_id: z.string().regex(/^\d{3,30}$/).nullable().optional(), event: z.string().max(60).optional() }));
    if (!p.ok) return p.res;
    const now = Date.now();
    // One use per link: claimed here, so a replayed request cannot connect a number to someone else.
    const st = await first<{ tenant_id: number; user_id: number }>(c.env.DB, "UPDATE whatsapp_signup_states SET used_at = ? WHERE state_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING tenant_id, user_id", now, await sha256Hex(`wa:${p.data.state}`), now);
    if (!st) return apiError(c, 400, "bad_state", "رابط الربط غير صالح أو منتهي — ابدأ من جديد من صفحة «الربط»");
    try {
      const r = await completeSignup(c.env, st.tenant_id, { code: p.data.code, waba_id: p.data.waba_id, phone_number_id: p.data.phone_number_id, business_id: p.data.business_id ?? null, coexistence: p.data.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" });
      await audit(c.env.DB, st.tenant_id, "system", "whatsapp.connected", p.data.phone_number_id);
      return c.json({ ok: true, display_phone: r.display_phone, webhook_status: r.webhook_status });
    } catch (e) {
      if (e instanceof WaConnectError) return apiError(c, 409, e.code, e.message);
      console.error("whatsapp signup failed", sanitize(String(e)));
      await audit(c.env.DB, st.tenant_id, "system", "whatsapp.signup_failed", undefined, { detail: sanitize(String(e)).slice(0, 200) });
      return apiError(c, 502 as any, "meta_error", "تعذّر إكمال ربط واتساب مع Meta — حاول مرة ثانية");
    }
  });

  // ---- Salla store connection (official OAuth "Custom mode") and webhooks
  app.get("/oauth/salla/callback", async (c) => {
    const state = c.req.query("state") ?? "";
    const code = c.req.query("code") ?? "";
    const now = Date.now();
    c.header("Content-Security-Policy", PAGE_CSP);
    c.header("Cache-Control", "no-store");
    const st = state
      ? await first<{ tenant_id: number; client: "web" | "app" }>(
          c.env.DB,
          "UPDATE store_oauth_states SET used_at = ? WHERE state_hash = ? AND used_at IS NULL AND expires_at > ? AND platform = 'salla' RETURNING tenant_id, client",
          now,
          await sha256Hex(state),
          now,
        )
      : null;
    if (!st) {
      // Installed from Salla's side (app store / partner portal): connect the store, then let the signed-in customer
      // claim it with a one-time token (the session cookie is SameSite=Strict, so it is not sent on this redirect).
      if (!code || c.req.query("error")) return c.html(oauthResultPage(false, "رابط ربط المتجر غير صالح أو منتهي. ابدأ الربط من صفحة الربط في شيّك.", "web", c.env.APP_DEEP_LINK), 400);
      const r = await completeSallaOAuth(c.env, code, 0);
      if (!r.ok) return c.html(oauthResultPage(false, `تعذر ربط متجر سلة: ${sanitize(r.error ?? "")}`, "web", c.env.APP_DEEP_LINK), 502);
      c.executionCtx.waitUntil(syncProducts(c.env, r.storeId!).catch(() => undefined));
      if (r.tenantId) return c.html(oauthResultPage(true, `تم تحديث ربط متجر «${r.name ?? "سلة"}».`, "web", c.env.APP_DEEP_LINK));
      const claim = randomToken(24);
      await run(
        c.env.DB,
        "INSERT INTO store_oauth_states (state_hash, tenant_id, user_id, platform, client, created_at, expires_at) VALUES (?, 0, ?, 'salla_claim', 'web', ?, ?)",
        await sha256Hex(claim),
        r.storeId,
        now,
        now + 30 * 60_000,
      );
      return c.redirect(`/#/connection?claim=${claim}`, 302);
    }
    if (c.req.query("error") || !code) return c.html(oauthResultPage(false, "تم إلغاء ربط المتجر أو رفض الصلاحيات.", st.client, c.env.APP_DEEP_LINK), 400);
    const r = await completeSallaOAuth(c.env, code, st.tenant_id);
    if (!r.ok) {
      await audit(c.env.DB, st.tenant_id, "system", "store.connect_failed", undefined, { detail: sanitize(r.error ?? "") });
      return c.html(oauthResultPage(false, `تعذر ربط متجر سلة: ${sanitize(r.error ?? "")}`, st.client, c.env.APP_DEEP_LINK), 502);
    }
    c.executionCtx.waitUntil(syncProducts(c.env, r.storeId!).catch((e) => console.error("salla sync", sanitize(String(e)))));
    return c.html(oauthResultPage(true, `تم ربط متجر «${r.name ?? "سلة"}» بنجاح. المنتجات تنجلب الحين، والطلبات الجديدة توصل تلقائيًا.`, st.client, c.env.APP_DEEP_LINK));
  });
  // Email to support@ (received by Resend): becomes a support ticket. Signed by Resend (Svix); replays are ignored.
  app.post("/webhooks/resend", async (c) => {
    // The reason is in the answer (Resend shows it on the webhook page); nothing secret is ever returned.
    if (!c.env.RESEND_WEBHOOK_SECRET) return c.json({ ok: false, reason: "secret_not_set" }, 503);
    const raw = await c.req.text();
    if (raw.length > 1_000_000) return c.json({ ok: false, reason: "too_large" }, 413);
    if (!(await verifySvix(c.env.RESEND_WEBHOOK_SECRET, c.req.header("svix-id") ?? null, c.req.header("svix-timestamp") ?? null, c.req.header("svix-signature") ?? null, raw))) return c.json({ ok: false, reason: "bad_signature" }, 401);
    let body: any;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ ok: false, reason: "bad_json" }, 400);
    }
    try {
      const id = await handleInboundEmail(c.env, body);
      return c.json({ ok: true, ticket: id });
    } catch (e) {
      const reason = sanitize(String((e as Error)?.message ?? e)).slice(0, 120);
      console.error("inbound email", reason);
      return c.json({ ok: false, reason }, 500); // Resend retries
    }
  });
  app.post("/webhooks/salla", async (c) => {
    const raw = new Uint8Array(await c.req.arrayBuffer());
    if (raw.byteLength > 1_000_000) return c.json({ ok: false }, 413);
    if (!(await verifySallaWebhook(c.env, raw, c.req.header("X-Salla-Signature") ?? null, c.req.header("Authorization") ?? null))) return c.json({ ok: false }, 401);
    let body: any;
    try {
      body = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return c.json({ ok: false }, 400);
    }
    const out = await handleSallaWebhook(c.env, body).catch((e) => (console.error("salla webhook", sanitize(String(e))), "error"));
    return c.json({ ok: out !== "error", result: out }, out === "error" ? 500 : 200);
  });

  // «متجر خاص»: a store the account holder built sends its orders here with its API key (Authorization: Bearer).
  app.post("/webhooks/store", async (c) => {
    const key = (c.req.header("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const store = await storeForKey(c.env.DB, key);
    if (!store) return c.json({ ok: false, error: "invalid_key" }, 401);
    if (!(await rateLimit(c.env.DB, `store_hook:${store.id}`, 600, 60_000))) return c.json({ ok: false, error: "rate_limited" }, 429);
    const raw = await c.req.text();
    const refuse = async (status: 400 | 413 | 422, error: string, event = "?", ref: string | null = null, detail: string | null = null) => {
      await logHook(c.env.DB, store.id, { event, ref, ok: false, detail: detail ?? error });
      return c.json({ ok: false, error, ...(detail ? { detail } : {}) }, status);
    };
    if (raw.length > 256_000) return refuse(413, "too_large");
    let body: any;
    try {
      body = JSON.parse(raw);
    } catch {
      return refuse(400, "bad_json", "?", null, "JSON غير صحيح");
    }
    const event = typeof body?.event === "string" ? body.event : "?";
    const refOf = (b: any) => (b?.order ? String(b.order.number ?? b.order.id ?? "") : b?.product ? String(b.product.id ?? "") : Array.isArray(b?.products) ? `${b.products.length} منتج` : "") || null;
    const p = customEventSchema.safeParse(body);
    if (!p.success) {
      const issue = p.error.issues[0];
      const why = `${issue?.path.join(".") || "body"}: ${issue?.message ?? "invalid"}`.slice(0, 200);
      await run(c.env.DB, "UPDATE stores SET last_error = ? WHERE id = ?", `بيانات غير صحيحة — ${why}`, store.id);
      return refuse(422, "invalid_payload", event, refOf(body), why);
    }
    const result = await applyCustomEvent(c.env.DB, store.id, p.data, Date.now(), (pid, prev, next) => applyStockChange(c.env, store, pid, prev, next));
    if (result === "no_order") return refuse(422, "order_required", event, null, "الحدث يحتاج order");
    if (result === "no_product") return refuse(422, "product_required", event, null, "الحدث يحتاج product أو products");
    await logHook(c.env.DB, store.id, { event, ref: refOf(body), ok: true, detail: result });
    return c.json({ ok: true, result });
  });

  // Moyasar calls this when an invoice is paid. The body is only a hint: the invoice is fetched again with the
  // secret key before anything is activated (syncInvoice), so a forged call cannot activate a plan.
  app.post("/webhooks/moyasar", async (c) => {
    if (!cardEnabled(c.env)) return c.json({ ok: false }, 404);
    const raw = await c.req.text();
    if (raw.length > 100_000) return c.json({ ok: false }, 413);
    let body: any;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ ok: false }, 400);
    }
    const id = String(body?.invoice_id ?? body?.data?.invoice_id ?? body?.id ?? body?.data?.id ?? "");
    if (!/^[\w-]{8,64}$/.test(id)) return c.json({ ok: false }, 400);
    if (!(await rateLimit(c.env.DB, "moyasar_webhook", 300, 3_600_000))) return c.json({ ok: false }, 429);
    const out = await syncInvoice(c.env, id).catch((e) => (console.error("moyasar webhook", sanitize(String(e))), "error"));
    return c.json({ ok: out !== "error", result: out }, out === "error" ? 500 : 200);
  });

  app.post("/webhooks/instagram", async (c) => {
    const raw = new Uint8Array(await c.req.arrayBuffer());
    if (raw.byteLength > 1_000_000) return c.text("payload too large", 413);
    const ok = await verifyMetaSignature(raw, c.req.header("X-Hub-Signature-256") ?? null, c.env.INSTAGRAM_APP_SECRET);
    if (!ok) return c.text("invalid signature", 401);
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return c.text("bad json", 400);
    }
    const events = await parseWebhook(body);
    try {
      await storeEvents(c.env.DB, events);
    } catch (err) {
      console.error("webhook store failed", sanitize(String(err)));
      return c.text("storage error", 500); // Meta will retry
    }
    // Opportunistic immediate processing; the cron trigger is the durable guarantee.
    // Its own accounts first, then whoever is waiting; on the paid plan with a run's whole allowance.
    const inline = async () => {
      const [prefer, plan] = await Promise.all([accountsOf(c.env.DB, events).catch(() => []), cfPlan(c.env.DB).catch(() => null)]);
      const o = { prefer, includeDemo: false, deadlineMs: 25_000, waitForSoonMs: 20_000 };
      if (plan?.paid) {
        const run = fullRun(c.env, engineContext);
        return runQueue(run.ctx, { ...o, maxJobs: 30, lanes: 2, budget: run.budget });
      }
      let used = 0;
      return runQueue(engineContext(c.env, () => used++), { ...o, maxJobs: 8, budget: { used: () => used, limit: 40 } });
    };
    c.executionCtx.waitUntil(inline().catch((e) => console.error("inline queue", sanitize(String(e)))));
    return c.text("EVENT_RECEIVED", 200);
  });

  // Meta "Deauthorize callback" and "Data deletion request" (signed_request, verified with the app secret).
  app.post("/meta/deauthorize", async (c) => {
    const form = await c.req.parseBody();
    const data = await parseSignedRequest(String(form["signed_request"] ?? ""), c.env.INSTAGRAM_APP_SECRET);
    if (!data?.user_id) return c.text("invalid", 400);
    const acc = await first<{ id: number }>(c.env.DB, "SELECT id FROM instagram_accounts WHERE (ig_user_id = ? OR app_scoped_id = ?) AND is_demo = 0", String(data.user_id), String(data.user_id));
    if (acc) await disconnectAccount(c.env, acc.id, { purge: false, actor: "meta:deauthorize", skipRemote: true });
    return c.json({ success: true });
  });

  app.post("/meta/data-deletion", async (c) => {
    const form = await c.req.parseBody();
    const data = await parseSignedRequest(String(form["signed_request"] ?? ""), c.env.INSTAGRAM_APP_SECRET);
    if (!data?.user_id) return c.text("invalid", 400);
    const uid = String(data.user_id);
    const acc = await first<{ id: number; tenant_id: number }>(c.env.DB, "SELECT id, tenant_id FROM instagram_accounts WHERE (ig_user_id = ? OR app_scoped_id = ?) AND is_demo = 0", uid, uid);
    // Customers who had this account before it moved keep its history under a retired id: deleted too.
    const former = /^\d+$/.test(uid) ? await all<{ id: number }>(c.env.DB, "SELECT id FROM instagram_accounts WHERE ig_user_id LIKE 'moved:%:' || ?", acc ? ((await first<{ ig: string }>(c.env.DB, "SELECT ig_user_id AS ig FROM instagram_accounts WHERE id = ?", acc.id))?.ig ?? uid) : uid) : [];
    for (const f of former) await disconnectAccount(c.env, f.id, { purge: true, actor: "meta:data-deletion", skipRemote: true });
    if (acc) {
      await disconnectAccount(c.env, acc.id, { purge: true, actor: "meta:data-deletion", skipRemote: true });
    } else {
      // A regular Instagram user who interacted with the account: remove their participant data.
      await c.env.DB.batch([
        c.env.DB.prepare("DELETE FROM messages WHERE participant_id IN (SELECT id FROM participants WHERE igsid = ?)").bind(uid),
        c.env.DB.prepare("DELETE FROM participants WHERE igsid = ?").bind(uid),
        c.env.DB.prepare("UPDATE webhook_events SET text = NULL, sender_username = NULL, payload = '{}' WHERE sender_id = ?").bind(uid),
      ]);
    }
    const code = randomToken(9);
    await audit(c.env.DB, acc?.tenant_id ?? OWNER_TENANT, "meta", "data_deletion", code);
    return c.json({ url: `${c.env.PUBLIC_BASE_URL}/meta/deletion-status?code=${code}`, confirmation_code: code });
  });

  // Facebook Login for Business: the same two callbacks, signed with the Facebook app secret; they name the person.
  app.post("/meta/facebook/deauthorize", async (c) => {
    const form = await c.req.parseBody();
    const data = await parseSignedRequest(String(form["signed_request"] ?? ""), c.env.FACEBOOK_APP_SECRET ?? "");
    if (!data?.user_id) return c.text("invalid", 400);
    const tenants = await forgetFacebookUser(c.env.DB, String(data.user_id), false);
    for (const t of tenants) await audit(c.env.DB, t, "meta", "facebook.deauthorized");
    return c.json({ success: true });
  });
  app.post("/meta/facebook/data-deletion", async (c) => {
    const form = await c.req.parseBody();
    const data = await parseSignedRequest(String(form["signed_request"] ?? ""), c.env.FACEBOOK_APP_SECRET ?? "");
    if (!data?.user_id) return c.text("invalid", 400);
    const tenants = await forgetFacebookUser(c.env.DB, String(data.user_id), true);
    const code = randomToken(9);
    await audit(c.env.DB, tenants[0] ?? OWNER_TENANT, "meta", "facebook.data_deletion", code);
    return c.json({ url: `${c.env.PUBLIC_BASE_URL}/meta/deletion-status?code=${code}`, confirmation_code: code });
  });

  // ------------------------------------------------------------------ OAuth callback (system browser)
  app.get("/oauth/instagram/callback", async (c) => {
    const state = c.req.query("state") ?? "";
    const code = c.req.query("code") ?? "";
    const now = Date.now();
    // State must exist, be unexpired and unused — it is consumed atomically.
    const st = state
      ? await first<{ client: "web" | "app"; user_id: number }>(
          c.env.DB,
          "UPDATE oauth_states SET used_at = ? WHERE state_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING client, user_id",
          now,
          await sha256Hex(state),
          now,
        )
      : null;
    c.header("Content-Security-Policy", PAGE_CSP);
    c.header("Cache-Control", "no-store");
    if (!st) {
      // Phones sometimes open the same return link twice (a preloaded or restored tab). The code is never used again,
      // but when the first opening connected the account, the second one says so instead of «failed».
      const done = state && code ? await alreadyConnectedBy(c.env.DB, await sha256Hex(state)) : null;
      if (done) return c.html(oauthResultPage(true, "تم ربط حساب إنستقرام بنجاح.", done.client, c.env.APP_DEEP_LINK));
      return c.html(oauthResultPage(false, "رابط الربط غير صالح أو منتهي. ابدأ الربط من جديد من التطبيق.", "web", c.env.APP_DEEP_LINK, "expired"), 400);
    }
    // A failed attempt drops its state, so opening its link again is answered at once.
    const drop = async () => run(c.env.DB, "DELETE FROM oauth_states WHERE state_hash = ?", await sha256Hex(state));
    if (c.req.query("error") || !code) {
      await drop();
      return c.html(oauthResultPage(false, "تم إلغاء الربط أو رفض الأذونات.", st.client, c.env.APP_DEEP_LINK, "canceled"), 400);
    }
    // The account is connected to the tenant of the user who started the flow.
    const owner = await first<{ tenant_id: number }>(c.env.DB, "SELECT tenant_id FROM admin_users WHERE id = ?", st.user_id);
    if (!owner) return c.html(oauthResultPage(false, "رابط الربط غير صالح أو منتهي. ابدأ الربط من جديد من التطبيق.", "web", c.env.APP_DEEP_LINK), 400);
    const r = await completeOAuth(c.env, code.replace(/#_$/, ""), owner.tenant_id);
    if (!r.ok) {
      await drop();
      const detail = sanitize(r.error ?? "unknown");
      console.error("oauth failed", detail);
      await audit(c.env.DB, owner.tenant_id, "system", "oauth.failed", undefined, { detail });
      // Refusals by our own rules (account belongs to someone else, or the subscription is locked): show them as they are.
      const own = /^account_(locked|owned_by_other_customer): (.+)$/.exec(r.error ?? "");
      if (own) return c.html(oauthResultPage(false, own[2], st.client, c.env.APP_DEEP_LINK, own[1] === "locked" ? "locked" : "owned", r.username), 409);
      const hint = detail.startsWith("code_exchange")
        ? "غالبًا INSTAGRAM_APP_SECRET غير صحيح (يجب أن يكون «Instagram app secret» من صفحة إعداد API باستخدام تسجيل دخول Instagram، وليس المفتاح السري في «الإعدادات › أساسي»)، أو INSTAGRAM_APP_ID غير مطابق."
        : "تحقق من إعدادات التطبيق في Meta ثم أعد المحاولة.";
      return c.html(oauthResultPage(false, `تعذر إكمال الربط مع Meta. ${hint} — التفاصيل: ${detail}`, st.client, c.env.APP_DEEP_LINK, "meta"), 502);
    }
    return c.html(oauthResultPage(true, "تم ربط حساب إنستقرام بنجاح. ارجع للتطبيق لمراجعة الأذونات وحالة Webhooks.", st.client, c.env.APP_DEEP_LINK));
  });

  // ------------------------------------------------------------------ Public API
  app.get("/api/app/version", async (c) =>
    c.json({
      version: c.env.APP_VERSION,
      releases_url: c.env.RELEASES_URL || null,
      // The owner's download link, else the APK served on this domain (always the latest build).
      apk_url: c.env.APK_DOWNLOAD_URL || (await appDownloadUrl(c)),
      api_version: c.env.META_API_VERSION || DEFAULT_API_VERSION,
      api_version_verified_at: c.env.META_API_VERIFIED_AT || null,
    }),
  );

  // Public: the plans and how to buy, shown on the sign-up screen before an account exists.
  app.get("/api/public/plans", async (c) => c.json(await publicCatalog(c)));
  // Help widget: FAQ (with video links), expected response time and the incident banner.
  app.get("/api/public/support", async (c) => c.json(await supportCenter(c.env.DB)));
  // Subscription discount codes: check a code (plans page), and count it when the receipt is sent.
  app.get("/api/public/coupon", async (c) => {
    if (!(await rateLimit(c.env.DB, `coupon_check:${clientIp(c)}`, 30, 3_600_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد شوي");
    const raw = c.req.query("code") ?? "";
    const cp = await findCoupon(c.env.DB, raw);
    if (cp) return c.json({ ...publicCoupon(cp), kind: "discount" });
    // The same box takes activation codes: those plans activate for free, no payment.
    const act = await activationLookup(c.env.DB, raw);
    if (act) return c.json({ code: act.code, percent: 100, plans: act.plans, expires_at: null, kind: "activation" });
    return apiError(c, 404, "invalid_coupon", "الكود غير صحيح أو منتهي");
  });
  app.post("/api/public/coupon/use", async (c) => {
    const p = await parseBody(c, z.object({ code: z.string().max(40) }));
    if (!p.ok) return p.res;
    if (!(await rateLimit(c.env.DB, `coupon_use:${clientIp(c)}`, 10, 3_600_000))) return c.json({ ok: true });
    const cp = await findCoupon(c.env.DB, p.data.code);
    if (cp) await run(c.env.DB, "UPDATE sub_coupons SET uses = uses + 1 WHERE id = ?", cp.id);
    return c.json({ ok: true });
  });
  // Login-page look chosen by the owner: banner images (computer / phone, cacheable per version), texts and logo.
  app.get("/api/public/branding", async (c) => {
    const db = c.env.DB;
    const [d, m, texts, logo, appIcon, download] = await Promise.all([
      getSetting<number>(db, OWNER_TENANT, "login_banner_at", 0),
      getSetting<number>(db, OWNER_TENANT, "login_banner_mobile_at", 0),
      getSetting<unknown>(db, OWNER_TENANT, "login_texts", null),
      getSetting<string>(db, OWNER_TENANT, "login_logo", ""),
      getSetting<string>(db, OWNER_TENANT, "login_app_icon", ""),
      appDownloadUrl(c),
    ]);
    return c.json({
      login_banner: d ? `/api/public/login-banner?v=${d}` : null,
      login_banner_mobile: m ? `/api/public/login-banner?k=mobile&v=${m}` : null,
      texts,
      logo: logo || null,
      app_icon: appIcon || null,
      app_download_url: download,
    });
  });
  app.get("/api/public/login-banner", async (c) => {
    const key = c.req.query("k") === "mobile" ? "login_banner_mobile" : "login_banner";
    const data = await getSetting<string>(c.env.DB, OWNER_TENANT, key, "");
    const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(data);
    if (!m) return c.body(null, 404);
    const bytes = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0));
    return c.body(bytes, 200, { "Content-Type": m[1], "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
  });

  app.get("/api/auth/status", async (c) => {
    const admin = await first(c.env.DB, "SELECT id FROM admin_users LIMIT 1");
    // Which server secrets are missing is shown only before the first-time setup (it helps the installer, not a visitor).
    return c.json({ needs_setup: !admin, setup_enabled: !admin && !!c.env.SETUP_TOKEN, missing_secrets: admin ? [] : missingSecrets(c.env) });
  });

  app.post("/api/auth/setup", async (c) => {
    if (!(await rateLimit(c.env.DB, `setup:${clientIp(c)}`, 5, 15 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول لاحقًا");
    const p = await parseBody(c, setupSchema);
    if (!p.ok) return p.res;
    if (!c.env.SETUP_TOKEN || !c.env.PASSWORD_PEPPER) return apiError(c, 403, "setup_disabled", "الإعداد الأولي غير مفعّل على الخادم");
    if (!timingSafeEqual(p.data.setup_token, c.env.SETUP_TOKEN)) return apiError(c, 403, "bad_setup_token", "رمز الإعداد غير صحيح");
    const hash = await hashPassword(p.data.password, c.env.PASSWORD_PEPPER, Number(c.env.PBKDF2_ITERATIONS || 100_000));
    const now = Date.now();
    try {
      // First-time setup only: the owner login is created when no login exists at all (customers are added by the owner).
      const r = await run(
        c.env.DB,
        "INSERT INTO admin_users (username, password_hash, tenant_id, created_at, updated_at) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM admin_users)",
        p.data.username, hash, OWNER_TENANT, now, now,
      );
      if (!r.meta.changes) return apiError(c, 409, "already_setup", "تم الإعداد مسبقًا");
    } catch {
      return apiError(c, 409, "already_setup", "تم الإعداد مسبقًا");
    }
    await audit(c.env.DB, OWNER_TENANT, p.data.username, "admin.setup");
    return c.json({ ok: true, next: "احذف SETUP_TOKEN من أسرار Worker الآن (wrangler secret delete SETUP_TOKEN)" });
  });

  // «تحقق أنك إنسان» (Cloudflare Turnstile): the page asks for the site key; the forms send the token in a header.
  const humanCheck = async (c: C) =>
    (await verifyTurnstile(c.env, c.req.header("X-Turnstile-Token"), clientIp(c))) ? null : apiError(c, 403, "captcha_required", "تحقق أنك إنسان (المربع فوق الزر) وحاول مرة ثانية");
  // «إيقاف هذا التقرير» from the monthly email: a signed link (no sign-in), turning only that email off.
  app.get("/api/public/report-off", async (c) => {
    const tid = await reportOffTenant(c.env, c.req.query("t") ?? "");
    c.header("Content-Security-Policy", PAGE_CSP);
    if (!tid) return c.html(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:Tahoma,Arial,sans-serif;text-align:center;padding:40px">الرابط غير صالح.</body></html>`, 400);
    await setSetting(c.env.DB, tid, REPORT_SETTING, false);
    return c.html(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:Tahoma,Arial,sans-serif;text-align:center;padding:40px;color:#0f172a"><h2>تم إيقاف التقرير الشهري ✅</h2><p style="color:#64748b">تقدر ترجّعه من الإعدادات › الإشعارات في شيّك.</p></body></html>`);
  });
  app.get("/api/public/turnstile", (c) => c.json({ site_key: turnstileOn(c.env) ? c.env.TURNSTILE_SITE_KEY : null }));

  app.post("/api/auth/login", async (c) => {
    const ip = clientIp(c);
    if (!(await rateLimit(c.env.DB, `login:${ip}`, 10, 15 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، انتظر 15 دقيقة");
    const p = await parseBody(c, loginSchema);
    if (!p.ok) return p.res;
    // After a few wrong passwords from this connection, the login asks «تحقق أنك إنسان» too.
    if (turnstileOn(c.env) && (await loginFailures(c.env.DB, ip)) >= LOGIN_CHECK_AFTER) {
      const blocked = await humanCheck(c);
      if (blocked) return blocked;
    }
    const user = await first<{ id: number; username: string; password_hash: string; failed_attempts: number; locked_until: number | null; tenant_id: number; tenant_status: string; totp_enabled_at: number | null; totp_ciphertext: string | null; totp_iv: string | null; totp_last_step: number | null; totp_recovery: string | null; disabled_at: number | null }>(
      c.env.DB,
      // The store name logs in without caring about upper/lower case (exact match preferred).
      "SELECT u.*, t.status AS tenant_status FROM admin_users u JOIN tenants t ON t.id = u.tenant_id WHERE u.username = ? COLLATE NOCASE ORDER BY (u.username = ?) DESC LIMIT 1",
      p.data.username,
      p.data.username,
    );
    const now = Date.now();
    if (user?.locked_until && user.locked_until > now) return apiError(c, 429, "locked", "الحساب مقفل مؤقتًا بسبب محاولات فاشلة");
    // An unknown name costs the same password work as a known one, so the answer time does not reveal which names exist.
    const valid = user
      ? await verifyPassword(p.data.password, user.password_hash, c.env.PASSWORD_PEPPER)
      : (await hashPassword(p.data.password, c.env.PASSWORD_PEPPER || "x", Number(c.env.PBKDF2_ITERATIONS || 100_000)), false);
    if (!user || !valid) {
      await rateLimit(c.env.DB, `loginfail:${ip}`, 1_000_000, 3_600_000);
      if (user) await loginFailed(c.env, user, "password", now);
      else await audit(c.env.DB, OWNER_TENANT, "system", "auth.login_failed", undefined, { reason: "unknown_user" }).catch(() => undefined);
      return apiError(c, 401, "invalid_credentials", "بيانات الدخول غير صحيحة");
    }
    // Two-step login: after the right password, the authenticator code (or a one-time recovery code).
    if (user.totp_enabled_at) {
      if (!p.data.totp) return apiError(c, 401, "totp_required", "اكتب رمز التحقق من تطبيق المصادقة");
      const ok = await checkSecondFactor(c.env, user, p.data.totp, now);
      if (!ok) {
        await loginFailed(c.env, user, "totp", now);
        return apiError(c, 401, "invalid_totp", "رمز التحقق غير صحيح أو انتهى وقته — اكتب الرمز الحالي من التطبيق");
      }
      if (ok === "recovery") await audit(c.env.DB, user.tenant_id, user.username, "auth.recovery_code_used");
    }
    await run(c.env.DB, "UPDATE admin_users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?", now, user.id);
    if (user.disabled_at) return apiError(c, 403, "staff_disabled", "هذا الحساب موقوف من صاحب الحساب");
    if (user.tenant_status !== "active") return apiError(c, 403, "account_suspended", "هذا الحساب موقوف — تواصل مع إدارة الخدمة");
    const kind = p.data.client === "app" ? "device" : "web";
    const ownerTenant = !!(await first<{ is_owner: number }>(c.env.DB, "SELECT is_owner FROM tenants WHERE id = ?", user.tenant_id))?.is_owner;
    const s = await createSession(c.env.DB, user.id, kind, p.data.device_label, ownerTenant);
    await audit(c.env.DB, user.tenant_id, user.username, "auth.login", kind);
    // «دخول من جهاز جديد»: remembers the device and tells the account when it is a new one.
    await noteLogin(c.env, user as any, kind, c.req.header("User-Agent"), ((c.req.raw as any).cf?.country as string | undefined) ?? null, now);
    if (kind === "web") {
      setCookie(c, SESSION_COOKIE, s.token, { httpOnly: true, secure: true, sameSite: "Strict", path: "/", maxAge: WEB_COOKIE_MAX_AGE });
      return c.json({ ok: true, username: user.username, csrf_token: s.csrf });
    }
    return c.json({ ok: true, username: user.username, token: s.token, expires_at: s.expiresAt });
  });

  // ---- Forgot password: a one-time link to the confirmed email. Same answer whether or not the account exists.
  app.post("/api/auth/forgot", async (c) => {
    if (!(await rateLimit(c.env.DB, `forgot:${clientIp(c)}`, 5, 60 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد ساعة");
    const notHuman = await humanCheck(c);
    if (notHuman) return notHuman;
    const p = await parseBody(c, z.object({ login: z.string().trim().min(2).max(254) }));
    if (!p.ok) return p.res;
    if (!emailEnabled(c.env)) return apiError(c, 503, "email_off", "استرجاع كلمة المرور بالإيميل غير مفعّل بعد — تواصل مع إدارة الخدمة");
    // The link opens on the service's own domain when it has one (PUBLIC_BASE_URL stays as Meta's/Salla's callback base).
    const r = await requestPasswordReset(c.env, p.data.login, c.env.SERVICE_DOMAIN ? `https://${c.env.SERVICE_DOMAIN}` : c.env.PUBLIC_BASE_URL);
    if (r === "sent") await audit(c.env.DB, OWNER_TENANT, "system", "auth.reset_requested").catch(() => undefined);
    return c.json({ ok: true, message: "إذا كان الحساب مسجّل بإيميل مؤكَّد، وصلك رابط خلال دقائق. شيّك على البريد غير المرغوب (Spam) كمان." });
  });
  app.post("/api/auth/reset", async (c) => {
    if (!(await rateLimit(c.env.DB, `reset:${clientIp(c)}`, 10, 60 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد ساعة");
    const p = await parseBody(c, z.object({ token: z.string().min(20).max(200), password: z.string().min(12, "كلمة المرور 12 حرفًا على الأقل").max(256) }));
    if (!p.ok) return p.res;
    const r = await resetPassword(c.env, p.data.token, p.data.password);
    if (!r.ok) return apiError(c, 422, "invalid_link", "الرابط غير صالح أو انتهى وقته أو استُخدم — اطلب رابط جديد");
    await audit(c.env.DB, r.tenant_id, r.username, "auth.password_reset");
    return c.json({ ok: true, username: r.username });
  });

  // The free plan's sign-up confirms the email first: this sends the code to type into the sign-up form.
  app.post("/api/auth/register/email-code", async (c) => {
    if (!(await rateLimit(c.env.DB, `signup_code:${clientIp(c)}`, 6, 60 * 60_000))) return apiError(c, 429, "rate_limited", "طلبات كثيرة — حاول بعد ساعة");
    const notHuman = await humanCheck(c);
    if (notHuman) return notHuman;
    const p = await parseBody(c, z.object({ email: z.string().trim().max(254).email("اكتب إيميل صحيح") }));
    if (!p.ok) return p.res;
    if (await isDisposable(c.env.DB, p.data.email)) return apiError(c, 422, "email_disposable", "النظام يرفض الإيميلات المؤقتة");
    if (!(await rateLimit(c.env.DB, `signup_code:${p.data.email.toLowerCase()}`, 4, 60 * 60_000))) return apiError(c, 429, "rate_limited", "أرسلنا رموز كثيرة لهذا الإيميل — حاول بعد ساعة");
    const r = await sendSignupCode(c.env, p.data.email);
    if (!r.ok) {
      if (r.error === "email_not_configured") return apiError(c, 503, "email_off", "إرسال الإيميلات غير مفعّل");
      if (r.error === "email_taken") return apiError(c, 409, "email_taken", "هذا الإيميل مستخدم في حساب ثاني — سجّل دخولك أو استخدم إيميل ثاني");
      return apiError(c, 503, "email_failed", "ما قدرنا نرسل الإيميل الحين — حاول بعد شوي");
    }
    return c.json({ ok: true });
  });

  // Self sign-up with an activation code, or (when card payment is on) with a plan to pay for right after:
  // that account starts without a plan and is activated by the card payment.
  app.post("/api/auth/register", async (c) => {
    if (!(await rateLimit(c.env.DB, `register:${clientIp(c)}`, 5, 60 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد ساعة");
    const notHuman = await humanCheck(c);
    if (notHuman) return notHuman;
    const p = await parseBody(c, registerSchema);
    if (!p.ok) return p.res;
    const now = Date.now();
    const withCode = !!p.data.code;
    if (withCode) {
      // Check the code first (without using it) so a typo never creates an empty account.
      const code = await first<{ id: number }>(c.env.DB, "SELECT id FROM activation_codes WHERE code_hash = ? AND used_at IS NULL AND revoked_at IS NULL", await codeHash(p.data.code!));
      if (!code) return apiError(c, 422, "invalid_code", "كود التفعيل غير صحيح أو مستخدم");
    }
    const freePlan = !withCode && p.data.plan_id ? await first<{ id: string; price_period: string }>(c.env.DB, "SELECT id, price_period FROM plans WHERE id = ? AND free = 1 AND active = 1", p.data.plan_id) : null;
    if (!withCode && !freePlan && (!p.data.plan_id || !(await payablePlan(c.env, p.data.plan_id)))) {
      return apiError(c, 422, "code_required", "أدخل كود التفعيل، أو اختر باقة من صفحة الباقات وادفع بالبطاقة");
    }
    const phone = p.data.phone ? validE164(p.data.phone) : null;
    if (p.data.phone && !phone) return apiError(c, 422, "invalid_phone", "رقم الجوال غير صحيح — تأكد من الدولة المختارة وعدد الأرقام");
    if (await first(c.env.DB, "SELECT 1 FROM admin_users WHERE username = ? COLLATE NOCASE", p.data.username)) return apiError(c, 409, "username_taken", "اسم الحساب هذا مسجّل من قبل — اختر غيره");
    // The free plan: a confirmed, lasting email (the code from the form) and the weekly cap per network; it then
    // starts right away. Without email sending, only the network cap applies.
    let emailConfirmed = false;
    if (freePlan) {
      if (emailEnabled(c.env)) {
        if (!p.data.email) return apiError(c, 422, "email_required", "اكتب إيميلك — الباقة المجانية تحتاج إيميل مؤكَّد");
        if (await isDisposable(c.env.DB, p.data.email)) return apiError(c, 422, "email_disposable", "النظام يرفض الإيميلات المؤقتة");
        if (!p.data.email_code) return apiError(c, 422, "email_code_required", "اكتب رمز التأكيد اللي وصلك على إيميلك — إذا ما ظهر لك مربع الرمز، حدّث الصفحة");
        if (await first(c.env.DB, "SELECT 1 FROM admin_users WHERE email = ? COLLATE NOCASE AND email_verified_at IS NOT NULL", p.data.email)) return apiError(c, 409, "email_taken", "هذا الإيميل مستخدم في حساب ثاني");
      }
      const net = await networkRefusal(c.env, clientIp(c));
      if (net) return apiError(c, 409, net.code, net.message);
      if (emailEnabled(c.env)) {
        const v = await useSignupCode(c.env.DB, p.data.email!, p.data.email_code!);
        if (v !== "ok") return apiError(c, 422, "invalid_email_code", v === "expired" ? "الرمز انتهى أو كثرت المحاولات — اطلب رمز جديد" : "رمز التأكيد غير صحيح");
        emailConfirmed = true;
      }
    }
    const hash = await hashPassword(p.data.password, c.env.PASSWORD_PEPPER, Number(c.env.PBKDF2_ITERATIONS || 100_000));
    const t = await first<{ id: number }>(c.env.DB, "INSERT INTO tenants (name, phone, phone_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id", p.data.name, phone, phone ? now : null, now, now);
    const tid = t!.id;
    try {
      await run(c.env.DB, "INSERT INTO admin_users (username, password_hash, tenant_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", p.data.username, hash, tid, now, now);
      if (withCode) await redeemCode(c.env.DB, tid, p.data.code!, now);
      else if (freePlan) {
        if (emailConfirmed) await run(c.env.DB, "UPDATE admin_users SET email = ?, email_verified_at = ? WHERE tenant_id = ?", p.data.email!.toLowerCase(), now, tid);
        await extendPlan(c.env.DB, tid, freePlan.id, PERIOD_DAYS[freePlan.price_period] ?? 30, now);
        await recordFreeStart(c.env, tid, clientIp(c), now);
      }
    } catch (e) {
      await deleteTenantData(c.env.DB, tid);
      if (e instanceof RedeemError) return apiError(c, 422, e.code, e.message);
      return apiError(c, 409, "username_taken", "اسم المستخدم مستخدم — اختر غيره");
    }
    await seedStarterTemplates(c.env.DB, tid, now);
    await audit(c.env.DB, tid, p.data.username, "tenant.registered", String(tid), withCode ? undefined : { pay_plan: p.data.plan_id });
    // The email (for password recovery) gets a confirmation code; it works for recovery once confirmed.
    if (p.data.email && !emailConfirmed) {
      const u = await first<{ id: number }>(c.env.DB, "SELECT id FROM admin_users WHERE tenant_id = ? ORDER BY id LIMIT 1", tid);
      if (u) {
        await run(c.env.DB, "UPDATE admin_users SET email = ? WHERE id = ?", p.data.email.toLowerCase(), u.id);
        await sendEmailCode(c.env, u.id, p.data.email, now).catch(() => undefined);
      }
    }
    // Signed up through a customer's referral link: both get bonus days once the new customer's first paid
    // plan starts (now, when they signed up with a code; otherwise when they pay or activate later).
    await applyReferral(c.env.DB, tid, p.data.ref, now).catch(() => null);
    return c.json({ ok: true });
  });

  // ------------------------------------------------------------------ Authenticated API
  const api = new Hono<AppEnv>();
  api.use("*", requireAuth);

  // ---- Push notifications on this device (phone or computer), even with the app closed.
  api.get("/push/config", async (c) => c.json({ vapid_public_key: await vapidPublicKey(c.env), fcm: fcmConfigured(c.env) }));
  api.post("/push/subscribe", async (c) => {
    const p = await parseBody(c, z.object({ kind: z.enum(["web", "fcm"]), endpoint: z.string().trim().min(10).max(1000), p256dh: z.string().max(200).optional(), auth: z.string().max(100).optional() }));
    if (!p.ok) return p.res;
    const s = c.get("session");
    const ok = await saveSubscription(c.env, { tenantId: s.tenant_id, userId: s.user_id, ...p.data });
    if (!ok) return apiError(c, 422, "bad_subscription", "ما قدرنا نفعّل الإشعارات على هذا الجهاز");
    return c.json({ ok: true });
  });
  api.post("/push/unsubscribe", async (c) => {
    const p = await parseBody(c, z.object({ endpoint: z.string().trim().min(10).max(1000) }));
    if (!p.ok) return p.res;
    await removeSubscription(c.env, c.get("session").user_id, p.data.endpoint);
    return c.json({ ok: true });
  });
  api.post("/push/test", async (c) => {
    const s = c.get("session");
    if (!(await rateLimit(c.env.DB, `push_test:${s.user_id}`, 5, 3_600_000))) return apiError(c, 429, "rate_limited", "جرّبت كثير — حاول بعد ساعة");
    const devices = await deviceCount(c.env, s.tenant_id);
    // Sent after a short wait, so there is time to close the app (a phone does not show a push for the app that is open).
    if (devices) c.executionCtx.waitUntil(new Promise((r) => setTimeout(r, 8_000)).then(() => pushToTenant(c.env, s.tenant_id, { title: "🔔 تجربة إشعار من شيّك", body: "الإشعارات شغّالة على أجهزتك.", link: "/settings" })));
    return c.json({ ok: true, devices });
  });

  // ---- Two-step login (every account): set up with an authenticator app, confirm with a code, turn off.
  api.get("/auth/totp", async (c) => {
    const u = await first<{ totp_enabled_at: number | null; totp_recovery: string | null }>(c.env.DB, "SELECT totp_enabled_at, totp_recovery FROM admin_users WHERE id = ?", c.get("session").user_id);
    return c.json({ available: true, enabled: !!u?.totp_enabled_at, enabled_at: u?.totp_enabled_at ?? null, recovery_left: u?.totp_recovery ? (JSON.parse(u.totp_recovery) as string[]).length : 0 });
  });
  api.post("/auth/totp/setup", async (c) => {
    const s = c.get("session");
    const u = await first<{ totp_enabled_at: number | null }>(c.env.DB, "SELECT totp_enabled_at FROM admin_users WHERE id = ?", s.user_id);
    if (u?.totp_enabled_at) return apiError(c, 409, "already_enabled", "التحقق بخطوتين مفعّل — أوقفه أولًا إذا تبغى تربط جهاز جديد");
    const secret = newTotpSecret();
    const e = await encryptSecret(secret, c.env.TOKEN_ENC_KEY, `totp:${s.user_id}`);
    await run(c.env.DB, "UPDATE admin_users SET totp_ciphertext = ?, totp_iv = ?, totp_enabled_at = NULL, totp_last_step = NULL, totp_recovery = NULL, updated_at = ? WHERE id = ?", e.ciphertext, e.iv, Date.now(), s.user_id);
    return c.json({ secret, uri: otpauthUri(secret, s.username) });
  });
  api.post("/auth/totp/enable", async (c) => {
    const s = c.get("session");
    if (!(await rateLimit(c.env.DB, `totp_enable:${s.user_id}`, 10, 15 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، انتظر 15 دقيقة");
    const p = await parseBody(c, z.object({ code: z.string().trim().min(6).max(10) }));
    if (!p.ok) return p.res;
    const u = await first<{ totp_ciphertext: string | null; totp_iv: string | null; totp_enabled_at: number | null }>(c.env.DB, "SELECT totp_ciphertext, totp_iv, totp_enabled_at FROM admin_users WHERE id = ?", s.user_id);
    if (!u?.totp_ciphertext || !u.totp_iv) return apiError(c, 409, "not_setup", "ابدأ الإعداد أولًا");
    if (u.totp_enabled_at) return apiError(c, 409, "already_enabled", "مفعّل مسبقًا");
    const secret = await decryptSecret(u.totp_ciphertext, u.totp_iv, c.env.TOKEN_ENC_KEY, `totp:${s.user_id}`);
    const now = Date.now();
    const step = await verifyTotp(secret, p.data.code, now);
    if (step === null) return apiError(c, 422, "invalid_totp", "الرمز غير صحيح — تأكد إن وقت الجوال مضبوط واكتب الرمز الحالي");
    const codes = newRecoveryCodes();
    const hashes = await Promise.all(codes.map((x) => sha256Hex(normRecovery(x))));
    await run(c.env.DB, "UPDATE admin_users SET totp_enabled_at = ?, totp_last_step = ?, totp_recovery = ?, updated_at = ? WHERE id = ?", now, step, JSON.stringify(hashes), now, s.user_id);
    await audit(c.env.DB, s.tenant_id, s.username, "auth.totp_enabled");
    return c.json({ ok: true, recovery_codes: codes });
  });
  api.post("/auth/totp/disable", async (c) => {
    const s = c.get("session");
    if (!(await rateLimit(c.env.DB, `totp_disable:${s.user_id}`, 10, 15 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، انتظر 15 دقيقة");
    const p = await parseBody(c, z.object({ password: z.string().min(1).max(256), code: z.string().trim().min(6).max(20) }));
    if (!p.ok) return p.res;
    const u = await first<any>(c.env.DB, "SELECT * FROM admin_users WHERE id = ?", s.user_id);
    if (!u?.totp_enabled_at) return c.json({ ok: true });
    const now = Date.now();
    if (!(await verifyPassword(p.data.password, u.password_hash, c.env.PASSWORD_PEPPER)) || !(await checkSecondFactor(c.env, u, p.data.code, now)))
      return apiError(c, 422, "invalid_credentials", "كلمة المرور أو رمز التحقق غير صحيح");
    await run(c.env.DB, "UPDATE admin_users SET totp_ciphertext = NULL, totp_iv = NULL, totp_enabled_at = NULL, totp_last_step = NULL, totp_recovery = NULL, updated_at = ? WHERE id = ?", now, s.user_id);
    await audit(c.env.DB, s.tenant_id, s.username, "auth.totp_disabled");
    return c.json({ ok: true });
  });


  // «حذف حسابي»: the account holder deletes their own account and all of its data, for good (Google Play requires
  // this inside the app). Their password and the words «حذف حسابي» confirm it; staff cannot; the owner hears.
  api.post("/account/delete", async (c) => {
    const s = c.get("session");
    if (s.is_owner) return apiError(c, 409, "owner", "حساب المالك ما ينحذف من هنا");
    if (s.role !== "owner") return apiError(c, 403, "holder_only", "حذف الحساب لصاحب الحساب فقط");
    if (!(await rateLimit(c.env.DB, `account_delete:${s.user_id}`, 5, 60 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة — حاول بعد ساعة");
    const p = await parseBody(c, z.object({ password: z.string().min(1).max(256), confirm: z.string().max(40) }));
    if (!p.ok) return p.res;
    if (p.data.confirm.trim() !== "حذف حسابي") return apiError(c, 422, "confirm", "اكتب «حذف حسابي» للتأكيد");
    const u = await first<{ password_hash: string }>(c.env.DB, "SELECT password_hash FROM admin_users WHERE id = ?", s.user_id);
    if (!u || !(await verifyPassword(p.data.password, u.password_hash, c.env.PASSWORD_PEPPER))) return apiError(c, 403, "wrong_password", "كلمة المرور غير صحيحة");
    const t = await first<{ name: string }>(c.env.DB, "SELECT name FROM tenants WHERE id = ?", s.tenant_id);
    await wipeTenant(c, s.tenant_id, s.username);
    await audit(c.env.DB, OWNER_TENANT, s.username, "tenant.self_deleted", String(s.tenant_id), { name: t?.name ?? "" });
    await notify(c.env, OWNER_TENANT, "system", `🗑️ «${t?.name ?? s.username}» حذف حسابه وكل بياناته`, undefined, { link: "/owner" }).catch(() => undefined);
    return c.json({ ok: true });
  });

  // Ownership guard: any route addressing a row by id only reaches rows of the caller's tenant (404 otherwise).
  const OWNED: Record<string, string> = {
    campaigns: "SELECT 1 FROM campaigns WHERE id = ? AND tenant_id = ?",
    draws: "SELECT 1 FROM draws WHERE id = ? AND tenant_id = ?",
    "card-designs": "SELECT 1 FROM card_designs WHERE id = ? AND tenant_id = ?",
    templates: "SELECT 1 FROM templates WHERE id = ? AND tenant_id = ?",
    "saved-replies": "SELECT 1 FROM saved_replies WHERE id = ? AND tenant_id = ?",
    support: "SELECT 1 FROM support_threads WHERE id = ? AND tenant_id = ?",
    undo: "SELECT 1 FROM undo_ops WHERE id = ? AND tenant_id = ?",
    inbox: `SELECT 1 FROM participants WHERE id = ? AND account_id IN ${TENANT_ACCOUNTS}`,
    "fb-inbox": "SELECT 1 FROM fb_participants WHERE id = ? AND tenant_id = ?",
    "wa-inbox": "SELECT 1 FROM wa_participants WHERE id = ? AND tenant_id = ?",
    flows: `SELECT 1 FROM conversation_flows WHERE id = ? AND account_id IN ${TENANT_ACCOUNTS}`,
    jobs: `SELECT 1 FROM action_jobs WHERE id = ? AND account_id IN ${TENANT_ACCOUNTS}`,
  };
  api.use("/:kind/:id/*", ownedGuard);
  api.use("/:kind/:id", ownedGuard);
  async function ownedGuard(c: C, next: () => Promise<void>) {
    const sql = OWNED[c.req.param("kind") ?? ""];
    const raw = c.req.param("id") ?? "";
    if (sql && /^\d+$/.test(raw)) {
      const ok = await first(c.env.DB, sql, Number(raw), T(c));
      if (!ok) return apiError(c, 404, "not_found", "غير موجود");
    }
    await next();
  }

  // Staff limited to some platforms: a draw of another platform is out of reach (draws list Instagram and Facebook together).
  const canPlatform = (c: C, p: StaffPlatform) => {
    const pl = c.get("session").platforms;
    return !pl || pl.includes(p);
  };
  const drawPlatformSql = (c: C) => {
    const pl = c.get("session").platforms;
    if (!pl) return "";
    const ok = (["instagram", "facebook"] as const).filter((p) => pl.includes(p));
    return ok.length ? ` AND COALESCE(d.platform, 'instagram') IN (${ok.map((p) => `'${p}'`).join(",")})` : " AND 0";
  };
  async function drawPlatformGuard(c: C, next: () => Promise<void>) {
    const raw = c.req.param("id") ?? "";
    if (c.get("session").platforms && /^\d+$/.test(raw)) {
      const d = await first<{ platform: string | null }>(c.env.DB, "SELECT platform FROM draws WHERE id = ? AND tenant_id = ?", Number(raw), T(c));
      if (d && !canPlatform(c, (d.platform ?? "instagram") as StaffPlatform)) return apiError(c, 403, "staff_platform", "هذي المنصة غير مفتوحة لك — اطلبها من صاحب الحساب");
    }
    await next();
  }
  api.use("/draws/:id/*", drawPlatformGuard);
  api.use("/draws/:id", drawPlatformGuard);

  // Presence: the open app/site says it is in front of the customer (about once a minute while visible), or that it
  // was closed / sent to the background. At most one write a minute per session.
  api.post("/presence", async (c) => {
    const p = await parseBody(c, z.object({ state: z.enum(["here", "left"]), mobile: z.boolean().optional(), version: z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,4}$/).optional() }));
    if (!p.ok) return p.res;
    const now = Date.now();
    const id = c.get("session").id;
    // The phone app, or the site on a phone / a computer (from the browser's own User-Agent, and what the page saw).
    const client = clientOf(c.get("session").kind, c.req.header("User-Agent") ?? "", p.data.mobile);
    if (p.data.state === "left") await run(c.env.DB, "UPDATE sessions SET left_at = ? WHERE id = ? AND left_at IS NULL", now, id);
    // In use = stays signed in: the expiry slides forward with presence too.
    // The app's version (the phone app's own build): kept so the owner knows who still runs an old one.
    else await run(c.env.DB, "UPDATE sessions SET last_seen_at = ?, left_at = NULL, client = ?, app_version = COALESCE(?, app_version), expires_at = MAX(expires_at, ?) WHERE id = ? AND (left_at IS NOT NULL OR last_seen_at < ? OR client IS NOT ? OR (? IS NOT NULL AND app_version IS NOT ?))", now, client, p.data.version ?? null, now + sessionTtl(c.get("session").is_owner), id, now - 45_000, client, p.data.version ?? null, p.data.version ?? null);
    return c.json({ ok: true });
  });
  /**
   * The first screen after signing up («وين تبغى تبدأ؟»): the platforms this customer can connect, or null when it isn't
   * for them (staff, the owner, no active plan, skipped, or anything was ever connected). Facebook and WhatsApp join by
   * themselves once the owner opens them.
   */
  const startChannels = async (c: C): Promise<Array<{ key: "instagram" | "facebook" | "whatsapp"; allowed: boolean }> | null> => {
    const s = c.get("session");
    if (s.is_owner || s.role === "staff") return null;
    const t = T(c);
    const seen = await first(
      c.env.DB,
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 0)
         OR EXISTS (SELECT 1 FROM facebook_pages WHERE tenant_id = ?) OR EXISTS (SELECT 1 FROM whatsapp_accounts WHERE tenant_id = ?)`,
      t, t, t,
    );
    if (seen || (await getSetting<boolean>(c.env.DB, t, "start_skipped", false)) === true) return null;
    const e = await ENT(c);
    if (!e.active) return null;
    const [fb, wa, waConfig] = await Promise.all([facebookOpen(c), whatsappOpen(c), waConfigId(c.env.DB)]);
    return [
      { key: "instagram", allowed: true },
      ...(fb && facebookConfigured(c.env) ? [{ key: "facebook" as const, allowed: !!e.limits.facebook }] : []),
      ...(wa && waConfig && c.env.FACEBOOK_APP_ID && c.env.FACEBOOK_APP_SECRET ? [{ key: "whatsapp" as const, allowed: !!e.limits.whatsapp }] : []),
    ];
  };
  // «تخطي الحين»: not shown again on any of the customer's devices.
  api.post("/auth/start/skip", async (c) => {
    if (c.get("session").role === "staff") return apiError(c, 403, "holder_only", "لصاحب الحساب فقط");
    await setSetting(c.env.DB, T(c), "start_skipped", true);
    return c.json({ ok: true });
  });
  api.get("/auth/me", async (c) => {
    const s = c.get("session");
    // A customer's account holder without a mobile number yet (signed up before it was asked) is asked once.
    const needsPhone = !s.is_owner && s.role !== "staff" && !(await first(c.env.DB, "SELECT 1 FROM tenants WHERE id = ? AND phone IS NOT NULL", s.tenant_id));
    return c.json({ username: s.username, kind: s.kind, is_owner: s.is_owner, role: s.role, perms: s.perms, platforms: s.platforms, display_name: s.display_name, csrf_token: s.kind === "web" ? s.csrf_token : undefined, needs_phone: needsPhone, menu_pins: parsePins((await first<{ menu_pins: string | null }>(c.env.DB, "SELECT menu_pins FROM admin_users WHERE id = ?", s.user_id))?.menu_pins), start: await startChannels(c) });
  });
  // «المزيد»: the big cards this login chose and their order (null = back to the original). Only ever its own.
  api.put("/auth/menu", async (c) => {
    const p = await parseBody(c, z.object({ pins: z.array(z.enum(MENU_PAGES)).min(1).max(MAX_PINS).refine((a) => new Set(a).size === a.length, "قسم مكرر").nullable() }));
    if (!p.ok) return p.res;
    await run(c.env.DB, "UPDATE admin_users SET menu_pins = ? WHERE id = ?", p.data.pins ? JSON.stringify(p.data.pins) : null, c.get("session").user_id);
    return c.json({ ok: true });
  });

  api.post("/auth/logout", async (c) => {
    await run(c.env.DB, "UPDATE sessions SET revoked_at = ? WHERE id = ?", Date.now(), c.get("session").id);
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
    return c.json({ ok: true });
  });

  // The devices this login has used (browser or app + system, and the country of the first login from each).
  api.get("/auth/devices", async (c) => c.json(await knownDevices(c.env.DB, c.get("session").user_id)));
  api.get("/auth/sessions", async (c) =>
    c.json(await all(c.env.DB, "SELECT substr(id,1,12) AS id, kind, device_label, created_at, last_seen_at, expires_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC", c.get("session").user_id, Date.now())),
  );

  // ---- Staff: the account holder adds logins limited to chosen sections (enforced in requireAuth).
  const holderOnly = (c: C) => (c.get("session").role !== "owner" ? apiError(c, 403, "holder_only", "إدارة المستخدمين لصاحب الحساب فقط") : null);
  const staffSchema = z.object({
    display_name: z.string().trim().min(2, "اكتب الاسم").max(60),
    perms: z.array(z.string().max(30)).max(20),
    platforms: z.array(z.enum(["instagram", "facebook", "whatsapp"])).max(3).nullable().optional(),
  });
  /** How many staff the account may have: its plan's limit (the owner's account: the service maximum). */
  const staffLimit = async (c: C) => {
    if (c.get("session").is_owner) return MAX_STAFF;
    const ent = await getEntitlement(c.env.DB, T(c));
    if (!ent.active) return 0;
    const l = ent.limits.staff ?? 0;
    return l === null ? MAX_STAFF : Math.min(l, MAX_STAFF);
  };
  // All three chosen (or none sent) = every platform (null), so a platform added later is open to them too.
  const cleanPlatforms = (v: StaffPlatform[] | null | undefined) => {
    const set = [...new Set(v ?? [])].filter((x) => STAFF_PLATFORMS.some((p) => p.key === x));
    return !v || set.length === 0 || set.length === STAFF_PLATFORMS.length ? null : JSON.stringify(set);
  };
  const cleanPerms = (c: C, perms: string[]) => {
    const allowed = new Set(permsFor(c.get("session").is_owner).map((p) => p.key as string));
    return [...new Set(perms)].filter((p) => allowed.has(p));
  };
  api.get("/staff", async (c) => {
    const bad = holderOnly(c);
    if (bad) return bad;
    const rows = await all<any>(
      c.env.DB,
      `SELECT u.id, u.username, u.display_name, u.perms, u.platforms, u.disabled_at, u.created_at, u.totp_enabled_at IS NOT NULL AS totp,
              (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen
         FROM admin_users u WHERE u.tenant_id = ? AND u.role = 'staff' ORDER BY u.id`,
      T(c),
    );
    return c.json({ staff: rows.map((r) => ({ ...r, perms: parsePerms(r.perms), platforms: parsePlatforms(r.platforms) })), available: permsFor(c.get("session").is_owner), max: await staffLimit(c) });
  });
  api.post("/staff", async (c) => {
    const bad = holderOnly(c);
    if (bad) return bad;
    const p = await parseBody(c, staffSchema.extend({ username: username(), password: z.string().min(12, "كلمة المرور 12 حرفًا على الأقل").max(256) }));
    if (!p.ok) return p.res;
    const n = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM admin_users WHERE tenant_id = ? AND role = 'staff'", T(c));
    const limit = await staffLimit(c);
    if (limit === 0) return apiError(c, 403, "plan_feature", "إضافة المستخدمين غير متاحة في باقتك — رقّ باقتك من «اشتراكي»");
    if ((n?.n ?? 0) >= limit) return apiError(c, 403, "plan_feature", `باقتك تسمح بـ ${limit} ${limit === 1 ? "مستخدم" : "مستخدمين"} — رقّ باقتك من «اشتراكي» لإضافة المزيد`);
    if (await first(c.env.DB, "SELECT 1 FROM admin_users WHERE username = ? COLLATE NOCASE", p.data.username)) return apiError(c, 409, "username_taken", "اسم الدخول هذا مستخدم — اختر غيره");
    const perms = cleanPerms(c, p.data.perms);
    if (!perms.length) return apiError(c, 422, "no_perms", "اختر قسم واحد على الأقل");
    const now = Date.now();
    const hash = await hashPassword(p.data.password, c.env.PASSWORD_PEPPER, Number(c.env.PBKDF2_ITERATIONS || 100_000));
    await run(
      c.env.DB,
      "INSERT INTO admin_users (username, password_hash, tenant_id, role, perms, platforms, display_name, created_by, created_at, updated_at) VALUES (?, ?, ?, 'staff', ?, ?, ?, ?, ?, ?)",
      p.data.username, hash, T(c), JSON.stringify(perms), cleanPlatforms(p.data.platforms), p.data.display_name, c.get("session").user_id, now, now,
    );
    await audit(c.env.DB, T(c), c.get("session").username, "staff.created", p.data.username, { perms });
    return c.json({ ok: true });
  });
  const staffRow = (c: C) => first<{ id: number; username: string }>(c.env.DB, "SELECT id, username FROM admin_users WHERE id = ? AND tenant_id = ? AND role = 'staff'", idParam(c), T(c));
  api.put("/staff/:id", async (c) => {
    const bad = holderOnly(c);
    if (bad) return bad;
    const u = await staffRow(c);
    if (!u) return apiError(c, 404, "not_found", "المستخدم غير موجود");
    const p = await parseBody(c, staffSchema.partial().extend({ disabled: z.boolean().optional() }));
    if (!p.ok) return p.res;
    const now = Date.now();
    if (p.data.perms) {
      const perms = cleanPerms(c, p.data.perms);
      if (!perms.length) return apiError(c, 422, "no_perms", "اختر قسم واحد على الأقل");
      await run(c.env.DB, "UPDATE admin_users SET perms = ?, updated_at = ? WHERE id = ?", JSON.stringify(perms), now, u.id);
    }
    if (p.data.platforms !== undefined) {
      if (p.data.platforms && !p.data.platforms.length) return apiError(c, 422, "no_platforms", "اختر منصة واحدة على الأقل");
      await run(c.env.DB, "UPDATE admin_users SET platforms = ?, updated_at = ? WHERE id = ?", cleanPlatforms(p.data.platforms), now, u.id);
    }
    if (p.data.display_name) await run(c.env.DB, "UPDATE admin_users SET display_name = ?, updated_at = ? WHERE id = ?", p.data.display_name, now, u.id);
    if (p.data.disabled !== undefined) {
      await run(c.env.DB, "UPDATE admin_users SET disabled_at = ?, updated_at = ? WHERE id = ?", p.data.disabled ? now : null, now, u.id);
      if (p.data.disabled) {
        await run(c.env.DB, "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", now, u.id);
        await run(c.env.DB, "DELETE FROM push_subscriptions WHERE user_id = ?", u.id);
      }
    }
    await audit(c.env.DB, T(c), c.get("session").username, "staff.updated", u.username, p.data);
    return c.json({ ok: true });
  });
  api.post("/staff/:id/password", async (c) => {
    const bad = holderOnly(c);
    if (bad) return bad;
    const u = await staffRow(c);
    if (!u) return apiError(c, 404, "not_found", "المستخدم غير موجود");
    const p = await parseBody(c, z.object({ password: z.string().min(12, "كلمة المرور 12 حرفًا على الأقل").max(256) }));
    if (!p.ok) return p.res;
    const now = Date.now();
    const hash = await hashPassword(p.data.password, c.env.PASSWORD_PEPPER, Number(c.env.PBKDF2_ITERATIONS || 100_000));
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE admin_users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?").bind(hash, now, u.id),
      c.env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(now, u.id),
    ]);
    await audit(c.env.DB, T(c), c.get("session").username, "staff.password", u.username);
    return c.json({ ok: true });
  });
  api.delete("/staff/:id", async (c) => {
    const bad = holderOnly(c);
    if (bad) return bad;
    const u = await staffRow(c);
    if (!u) return apiError(c, 404, "not_found", "المستخدم غير موجود");
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(u.id),
      c.env.DB.prepare("DELETE FROM push_subscriptions WHERE user_id = ?").bind(u.id),
      c.env.DB.prepare("DELETE FROM oauth_states WHERE user_id = ?").bind(u.id),
      c.env.DB.prepare("DELETE FROM password_resets WHERE user_id = ?").bind(u.id),
      c.env.DB.prepare("DELETE FROM email_codes WHERE user_id = ?").bind(u.id),
      c.env.DB.prepare("DELETE FROM admin_users WHERE id = ?").bind(u.id),
    ]);
    await audit(c.env.DB, T(c), c.get("session").username, "staff.deleted", u.username);
    return c.json({ ok: true });
  });

  // ---- The account holder's mobile number (one per account; staff can't see or change it)
  api.get("/account/phone", async (c) => {
    if (c.get("session").role === "staff") return apiError(c, 403, "forbidden", "لصاحب الحساب فقط");
    const t = await first<{ phone: string | null }>(c.env.DB, "SELECT phone FROM tenants WHERE id = ?", T(c));
    return c.json({ phone: t?.phone ?? null });
  });
  api.put("/account/phone", async (c) => {
    const s = c.get("session");
    if (s.role === "staff") return apiError(c, 403, "forbidden", "لصاحب الحساب فقط");
    if (!(await rateLimit(c.env.DB, `phone_set:${T(c)}`, 10, 24 * 60 * 60_000))) return apiError(c, 429, "rate_limited", "غيّرت الرقم كثير اليوم — حاول بكرة");
    const p = await parseBody(c, z.object({ phone: z.string().trim().max(20) }));
    if (!p.ok) return p.res;
    const phone = validE164(p.data.phone);
    if (!phone) return apiError(c, 422, "invalid_phone", "رقم الجوال غير صحيح — تأكد من الدولة المختارة وعدد الأرقام");
    const prev = await first<{ phone: string | null }>(c.env.DB, "SELECT phone FROM tenants WHERE id = ?", T(c));
    await run(c.env.DB, "UPDATE tenants SET phone = ?, phone_at = ?, updated_at = ? WHERE id = ?", phone, Date.now(), Date.now(), T(c));
    // The audit keeps only the country code, not the number.
    await audit(c.env.DB, T(c), s.username, prev?.phone ? "account.phone_changed" : "account.phone_added", "phone", { country: phone.slice(0, 4) });
    return c.json({ ok: true, phone });
  });

  // ---- Account email (password recovery): set → confirm with the emailed code
  api.get("/account/email", async (c) => {
    const u = await first<{ email: string | null; email_verified_at: number | null }>(c.env.DB, "SELECT email, email_verified_at FROM admin_users WHERE id = ?", c.get("session").user_id);
    return c.json({ email: u?.email ?? null, verified: !!u?.email_verified_at, enabled: emailEnabled(c.env) });
  });
  api.post("/account/email", async (c) => {
    const s = c.get("session");
    if (!(await rateLimit(c.env.DB, `email_code:${s.user_id}`, 5, 60 * 60_000))) return apiError(c, 429, "rate_limited", "طلبات كثيرة — حاول بعد ساعة");
    const p = await parseBody(c, z.object({ email: z.string().trim().max(254).email("اكتب إيميل صحيح") }));
    if (!p.ok) return p.res;
    const r = await sendEmailCode(c.env, s.user_id, p.data.email);
    if (!r.ok) {
      if (r.error === "email_not_configured") return apiError(c, 503, "email_off", "إرسال الإيميلات غير مفعّل بعد — تواصل مع إدارة الخدمة");
      if (r.error === "email_taken") return apiError(c, 409, "email_taken", "هذا الإيميل مستخدم في حساب ثاني");
      return apiError(c, 503, "email_failed", "ما قدرنا نرسل الإيميل الحين — حاول بعد شوي");
    }
    return c.json({ ok: true });
  });
  api.post("/account/email/verify", async (c) => {
    const s = c.get("session");
    if (!(await rateLimit(c.env.DB, `email_verify:${s.user_id}`, 10, 60 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة — حاول بعد ساعة");
    const p = await parseBody(c, z.object({ code: z.string().trim().min(6).max(10) }));
    if (!p.ok) return p.res;
    const r = await confirmEmailCode(c.env.DB, s.user_id, p.data.code);
    if (r === "invalid") return apiError(c, 422, "invalid_code", "الرمز غير صحيح");
    if (r === "expired") return apiError(c, 422, "expired", "الرمز انتهى — اطلب رمز جديد");
    if (r === "taken") return apiError(c, 409, "email_taken", "هذا الإيميل مستخدم في حساب ثاني");
    await audit(c.env.DB, s.tenant_id, s.username, "account.email_confirmed");
    return c.json({ ok: true });
  });
  // ---- Change password (Settings ← الأمان): current password → code to the confirmed email → applied.
  api.post("/account/password", async (c) => {
    const s = c.get("session");
    if (!(await rateLimit(c.env.DB, `pw_change:${s.user_id}`, 5, 60 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة — حاول بعد ساعة");
    const p = await parseBody(c, z.object({ current: z.string().min(1).max(256), password: z.string().min(12, "كلمة المرور الجديدة 12 حرفًا على الأقل").max(256) }));
    if (!p.ok) return p.res;
    const r = await startPasswordChange(c.env, s.user_id, p.data.current, p.data.password);
    if (r === "wrong_current") return apiError(c, 422, "wrong_current", "كلمة المرور الحالية غير صحيحة");
    if (r === "same") return apiError(c, 422, "same_password", "كلمة المرور الجديدة نفس الحالية");
    if (r === "no_email") return apiError(c, 409, "need_email", "أضف إيميلك وأكّده أول (من «إيميل استرجاع الحساب») — التغيير يحتاج تأكيد عليه");
    if (r === "email_off") return apiError(c, 503, "email_off", "إرسال الإيميلات غير مفعّل — تواصل مع إدارة الخدمة");
    if (r === "send_failed") return apiError(c, 503, "email_failed", "ما قدرنا نرسل الإيميل الحين — حاول بعد شوي");
    return c.json({ ok: true });
  });
  api.post("/account/password/confirm", async (c) => {
    const s = c.get("session");
    if (!(await rateLimit(c.env.DB, `pw_confirm:${s.user_id}`, 10, 60 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة — حاول بعد ساعة");
    const p = await parseBody(c, z.object({ code: z.string().trim().min(6).max(10) }));
    if (!p.ok) return p.res;
    const r = await confirmPasswordChange(c.env, s.user_id, s.id, p.data.code);
    if (r === "invalid") return apiError(c, 422, "invalid_code", "الرمز غير صحيح");
    if (r === "expired") return apiError(c, 422, "expired", "الرمز انتهى — ابدأ التغيير من جديد");
    await audit(c.env.DB, s.tenant_id, s.username, "account.password_changed");
    return c.json({ ok: true });
  });
  api.post("/auth/sessions/revoke-others", async (c) => {
    await run(c.env.DB, "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL", Date.now(), c.get("session").user_id, c.get("session").id);
    return c.json({ ok: true });
  });

  // ---- Subscription of the logged-in customer
  api.get("/subscription", async (c) => {
    const e = await ENT(c);
    const [messages, activeCampaigns, draws, cycle] = await Promise.all([
      monthlyMessages(c.env.DB, T(c)),
      first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM campaigns WHERE tenant_id = ? AND status = 'active' AND deleted_at IS NULL", T(c)),
      drawsThisMonth(c.env.DB, T(c)),
      usageCycle(c.env.DB, T(c)),
    ]);
    const catalog = await publicCatalog(c);
    // A running offer's discount for this customer only: its % and the card price after it, per plan.
    const plans = await Promise.all(
      catalog.plans.map(async (p) => {
        const d = c.get("session").is_owner ? null : await offerDiscount(c.env.DB, T(c), p.id);
        return d && p.card_price ? { ...p, offer_pct: d.pct, offer_card_price: discounted(Math.round(p.card_price * 100), d.pct) / 100 } : p;
      }),
    );
    return c.json({
      ...e,
      // Monthly limits renew every 30 days of the subscription (resets_at null = with the next renewal).
      usage: { messages, active_campaigns: activeCampaigns?.n ?? 0, draws_this_month: draws, cycle_start: cycle.start, resets_at: cycle.resets_at },
      ...catalog,
      plans,
      app_download_url: await appDownloadUrl(c),
    });
  });
  // An activation code typed in the «كود الخصم» box: «فعّل الحين» on a plan it covers activates it, no payment.
  api.post("/subscription/activate", async (c) => {
    if (!(await rateLimit(c.env.DB, `redeem:${T(c)}`, 10, 60 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد ساعة");
    const p = await parseBody(c, z.object({ code: z.string().trim().min(3).max(40), plan_id: z.string().max(20) }));
    if (!p.ok) return p.res;
    if (c.get("session").is_owner) return apiError(c, 409, "owner", "حساب المالك لا يحتاج اشتراكًا");
    try {
      const r = await withSchedulingNotice(c.env, T(c), () => activateWithCode(c.env.DB, T(c), p.data.code, p.data.plan_id));
      await audit(c.env.DB, T(c), c.get("session").username, "subscription.activated_code", r.plan_id, { code: r.fixed ? r.code : "one-person", expires_at: r.expires_at });
      const who = await first<{ name: string }>(c.env.DB, "SELECT name FROM tenants WHERE id = ?", T(c));
      const plan = await first<{ name: string }>(c.env.DB, "SELECT name FROM plans WHERE id = ?", r.plan_id);
      await notify(c.env, OWNER_TENANT, "service", `🎟️ تفعيل بكود\n${who?.name ?? "عميل"} فعّل ${plan?.name ?? r.plan_id} بالكود ${r.fixed ? r.code : "(كود تفعيل لشخص واحد)"} — بدون دفع.`, undefined, { link: "/owner?tab=codes" });
      return c.json({ ok: true, plan_id: r.plan_id, expires_at: r.expires_at });
    } catch (e) {
      if (e instanceof RedeemError) return apiError(c, 422, e.code, e.message);
      throw e;
    }
  });
  api.post("/subscription/redeem", async (c) => {
    if (!(await rateLimit(c.env.DB, `redeem:${T(c)}`, 10, 60 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد ساعة");
    const p = await parseBody(c, z.object({ code: z.string().trim().min(4).max(40) }));
    if (!p.ok) return p.res;
    if (c.get("session").is_owner) return apiError(c, 409, "owner", "حساب المالك لا يحتاج اشتراكًا");
    // A discount code typed in the activation box: say where it goes.
    if (normalizeCode(p.data.code).length !== 12) {
      const cp = await findCoupon(c.env.DB, p.data.code);
      if (cp) return apiError(c, 422, "is_coupon", `«${cp.code}» كود خصم ${cp.percent}% وليس كود تفعيل — استخدمه فوق في «الباقات وطرق الدفع» ← «عندك كود خصم؟» عشان يطلع لك السعر بعد الخصم.`);
    }
    try {
      const r = await withSchedulingNotice(c.env, T(c), () => redeemCode(c.env.DB, T(c), p.data.code));
      await audit(c.env.DB, T(c), c.get("session").username, "subscription.redeemed", r.plan_id, { expires_at: r.expires_at });
      return c.json({ ok: true, ...r });
    } catch (e) {
      if (e instanceof RedeemError) return apiError(c, 422, e.code, e.message);
      throw e;
    }
  });

  // Card payment (Moyasar): the account holder opens a payment page for one period of a plan.
  api.post("/subscription/pay", async (c) => {
    if (c.get("session").is_owner) return apiError(c, 409, "owner", "حساب المالك لا يحتاج اشتراكًا");
    if (c.get("session").role !== "owner") return apiError(c, 403, "holder_only", "الدفع لصاحب الحساب فقط");
    const p = await parseBody(c, z.object({ plan_id: z.string().max(20), coupon: z.string().trim().max(40).nullable().optional() }));
    if (!p.ok) return p.res;
    const block = await planChangeBlock(c.env, T(c), p.data.plan_id);
    if (block) return apiError(c, 409, block.code, block.message);
    if (!(await rateLimit(c.env.DB, `card_pay:${T(c)}`, 10, 3_600_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد ساعة");
    try {
      // Back to the domain the API was called on (the web app's own domain, where its session cookie lives).
      const r = await startCardPayment(c.env, T(c), p.data.plan_id, c.get("session").username, new URL(c.req.url).origin, Date.now(), p.data.coupon || null);
      await audit(c.env.DB, T(c), c.get("session").username, "subscription.card_started", p.data.plan_id, { payment: r.id, coupon: p.data.coupon || null });
      return c.json({ ok: true, ...r });
    } catch (e) {
      if (e instanceof PayError) return apiError(c, e.status as any, e.code, e.message);
      throw e;
    }
  });
  // The free plan: subscribed to without paying, for its period, while no other plan is running.
  api.post("/subscription/free", async (c) => {
    if (c.get("session").is_owner) return apiError(c, 409, "owner", "حساب المالك لا يحتاج اشتراكًا");
    if (c.get("session").role !== "owner") return apiError(c, 403, "holder_only", "الاشتراك لصاحب الحساب فقط");
    const p = await parseBody(c, z.object({ plan_id: z.string().max(20) }));
    if (!p.ok) return p.res;
    const plan = await first<{ id: string; name: string; price_period: string }>(c.env.DB, "SELECT id, name, price_period FROM plans WHERE id = ? AND free = 1 AND active = 1", p.data.plan_id);
    if (!plan) return apiError(c, 404, "not_found", "الباقة المجانية غير متاحة");
    const e = await ENT(c);
    if (e.active && e.plan?.id === plan.id) return apiError(c, 409, "already_free", `باقتك المجانية فعّالة لين ${new Date(e.expires_at ?? 0).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long", timeZone: "Asia/Riyadh" })} — تقدر تجددها بعد ما تنتهي`);
    const block = await planChangeBlock(c.env, T(c), plan.id);
    if (block) return apiError(c, 409, block.code, block.message);
    if (!(await rateLimit(c.env.DB, `free_start:${T(c)}`, 10, 60 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد شوي");
    const refused = await freePlanRefusal(c.env, T(c), c.get("session").user_id, clientIp(c));
    if (refused) return apiError(c, refused.code === "email_required" || refused.code === "email_disposable" ? 422 : 409, refused.code, refused.message);
    const r = await withSchedulingNotice(c.env, T(c), () => extendPlan(c.env.DB, T(c), plan.id, PERIOD_DAYS[plan.price_period] ?? 30));
    await recordFreeStart(c.env, T(c), clientIp(c));
    await audit(c.env.DB, T(c), c.get("session").username, "subscription.free", plan.id, { expires_at: r.expires_at });
    return c.json({ ok: true, ...r });
  });
  // After returning from the payment page: re-checks that payment with Moyasar (own payments only).
  api.get("/subscription/pay/:id", async (c) => {
    const pay = await first<{ id: number; invoice_id: string | null; status: string; plan_id: string; amount: number; days: number; upgrade_id: number | null; topup_messages: number | null }>(
      c.env.DB,
      "SELECT id, invoice_id, status, plan_id, amount, days, upgrade_id, topup_messages FROM card_payments WHERE id = ? AND tenant_id = ?",
      Number(c.req.param("id")) || 0, T(c),
    );
    if (!pay) return apiError(c, 404, "not_found", "الدفعة غير موجودة");
    let status = pay.status;
    if (status === "initiated" && pay.invoice_id && cardEnabled(c.env) && (await rateLimit(c.env.DB, `card_check:${T(c)}`, 60, 3_600_000)))
      status = await syncInvoice(c.env, pay.invoice_id).catch(() => status);
    return c.json({ id: pay.id, status, plan_id: pay.plan_id, amount: pay.amount / 100, days: pay.days, upgrade: !!pay.upgrade_id, topup_messages: pay.topup_messages });
  });

  // ---- Plan upgrade (automatic): the account holder pays the difference and the plan changes with the same expiry.
  api.use("/subscription/upgrade*", async (c, next) => {
    if (c.get("session").is_owner) return apiError(c, 409, "owner", "حساب المالك لا يحتاج اشتراكًا");
    if (c.req.method !== "GET" && c.get("session").role !== "owner") return apiError(c, 403, "holder_only", "الترقية لصاحب الحساب فقط");
    await next();
  });
  api.get("/subscription/upgrade", async (c) => {
    const u = await first<any>(
      c.env.DB,
      `SELECT u.id, u.from_plan, u.to_plan, f.name AS from_name, p.name AS to_name, u.status, u.amount, u.note, u.updated_at
         FROM plan_upgrades u LEFT JOIN plans f ON f.id = u.from_plan LEFT JOIN plans p ON p.id = u.to_plan
        WHERE u.tenant_id = ? AND u.status IN ('paid', 'done') AND u.updated_at > ? ORDER BY u.id DESC LIMIT 1`,
      T(c), Date.now() - 7 * 86_400_000,
    );
    return c.json({ upgrade: u ? { ...u, amount: u.amount === null ? null : u.amount / 100 } : null });
  });
  // What an upgrade costs now (fully automatic: the higher plan for the days left, less what is left of the current one).
  api.get("/subscription/upgrade/quote", async (c) => {
    try {
      const q = await quoteUpgrade(c.env, T(c), c.req.query("plan_id") ?? "");
      return c.json({ amount: q.amount / 100, days_left: q.days_left, used_messages: q.used_messages, messages_limit: q.messages_limit, new_value: q.new_value / 100, credit: q.credit / 100, discount_pct: q.discount_pct });
    } catch (e) {
      if (e instanceof PayError) return apiError(c, e.status as any, e.code, e.message);
      throw e;
    }
  });
  // Starts an upgrade: the amount is computed now and the payment page opens; the plan changes once it is paid.
  api.post("/subscription/upgrade", async (c) => {
    const p = await parseBody(c, z.object({ plan_id: z.string().max(20) }));
    if (!p.ok) return p.res;
    if (!(await rateLimit(c.env.DB, `card_pay:${T(c)}`, 10, 3_600_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد ساعة");
    const now = Date.now();
    try {
      const q = await quoteUpgrade(c.env, T(c), p.data.plan_id, now);
      await run(c.env.DB, "UPDATE plan_upgrades SET status = 'canceled', updated_at = ? WHERE tenant_id = ? AND status IN ('pending', 'approved')", now, T(c));
      const row = await run(
        c.env.DB,
        `INSERT INTO plan_upgrades (tenant_id, from_plan, to_plan, status, suggested, amount, used_messages, days_left, decided_by, decided_at, created_at, updated_at)
         VALUES (?, ?, ?, 'approved', ?, ?, ?, ?, 'auto', ?, ?, ?)`,
        T(c), q.from_plan, q.to_plan, q.amount, q.amount, q.used_messages, q.days_left, now, now, now,
      );
      const id = Number(row.meta.last_row_id);
      const to = await first<{ name: string }>(c.env.DB, "SELECT name FROM plans WHERE id = ?", q.to_plan);
      const r = await createInvoice(c.env, { tenantId: T(c), planId: q.to_plan, days: 0, amount: q.amount, description: `شيّك — ترقية إلى ${to?.name ?? q.to_plan}${q.discount_pct ? ` — عرض ${q.discount_pct}%` : ""}`, actor: c.get("session").username, siteOrigin: new URL(c.req.url).origin, upgradeId: id, offerId: q.offer_id ?? undefined });
      await audit(c.env.DB, T(c), c.get("session").username, "subscription.upgrade_started", q.to_plan, { upgrade: id, from: q.from_plan, amount: q.amount, used: q.used_messages, payment: r.id });
      return c.json({ ok: true, upgrade_id: id, amount: q.amount / 100, ...r });
    } catch (e) {
      if (e instanceof PayError) return apiError(c, e.status as any, e.code, e.message);
      throw e;
    }
  });
  api.delete("/subscription/upgrade/:id", async (c) => {
    const r = await run(c.env.DB, "UPDATE plan_upgrades SET status = 'canceled', updated_at = ? WHERE id = ? AND tenant_id = ? AND status IN ('pending', 'approved')", Date.now(), Number(c.req.param("id")) || 0, T(c));
    if (!r.meta.changes) return apiError(c, 404, "not_found", "الطلب غير موجود");
    return c.json({ ok: true });
  });

  // ---- Paying by transfer (bank / wallet + receipt): only accounts the server allows see any of it.
  const holderPay = (c: C) =>
    c.get("session").is_owner ? apiError(c, 409, "owner", "حساب المالك لا يحتاج اشتراكًا") : c.get("session").role !== "owner" ? apiError(c, 403, "holder_only", "الدفع لصاحب الحساب فقط") : null;
  const manualErr = (c: C, e: unknown) => {
    if (e instanceof ManualPayError) return apiError(c, e.status as any, e.code, e.message);
    throw e;
  };
  api.get("/manual-pay", async (c) => {
    const s = c.get("session");
    if (s.is_owner || s.role !== "owner") return c.json({ allowed: false, methods: [], receipts: [] });
    const allowed = await manualPayAllowed(c.env.DB, T(c));
    const [methods, receipts, rates] = await Promise.all([
      allowed ? transferMethods(c.env.DB) : Promise.resolve([]),
      ownReceipts(c.env.DB, T(c)),
      getSetting<ExchangeRates>(c.env.DB, OWNER_TENANT, "exchange_rates", DEFAULT_RATES),
    ]);
    return c.json({ allowed: allowed && methods.length > 0, methods, receipts, rates: knownRates(rates) });
  });
  // The price of a plan period by transfer (same as by card, less a running offer), before uploading.
  api.get("/manual-pay/quote", async (c) => {
    const no = holderPay(c);
    if (no) return no;
    if (!(await manualPayAllowed(c.env.DB, T(c)))) return apiError(c, 403, "not_allowed", "الدفع بالتحويل غير متاح لحسابك");
    try {
      const q = await manualPlanQuote(c.env, T(c), c.req.query("plan_id") ?? "", Date.now(), c.req.query("coupon") || null);
      return c.json({ amount: q.amount / 100, days: q.days, name: q.name, offer: !!q.offer_id, coupon: q.coupon ? { code: q.coupon.code, pct: q.coupon.pct } : null, pct: q.pct });
    } catch (e) {
      return manualErr(c, e);
    }
  });
  // The receipt file as the raw body; what it pays for in the query.
  api.put("/manual-pay", async (c) => {
    const no = holderPay(c);
    if (no) return no;
    const size = Number(c.req.header("Content-Length") ?? 0);
    if (size > RECEIPT_MAX_BYTES) return apiError(c, 422, "size", "الإيصال أكبر من 10 ميجا");
    if (!(await rateLimit(c.env.DB, `manual_pay:${T(c)}`, 10, 24 * 60 * 60_000))) return apiError(c, 429, "rate_limited", "رفعت إيصالات كثيرة اليوم — حاول بكرة");
    const purpose = c.req.query("purpose") === "topup" ? "topup" : "plan";
    const bytes = await c.req.arrayBuffer();
    try {
      const r = await submitReceipt(c.env, T(c), {
        purpose,
        planId: c.req.query("plan_id") ?? undefined,
        coupon: c.req.query("coupon") || null,
        packId: Number(c.req.query("pack_id")) || undefined,
        providerId: Number(c.req.query("provider_id")) || 0,
        txnRef: c.req.query("txn") ?? "",
        mime: (c.req.header("Content-Type") ?? "").split(";")[0].trim().toLowerCase(),
        bytes,
        actor: c.get("session").username,
      });
      return c.json({ ok: true, id: r.id, amount: r.amount / 100 });
    } catch (e) {
      return manualErr(c, e);
    }
  });
  // Customers don't delete receipts (they are the record of what was paid): only the owner does. Answered, not
  // removed, because installed apps of older versions still show the button.
  api.delete("/manual-pay/:id", (c) => apiError(c, 403, "keep_receipt", "الإيصالات ما تنحذف — إذا أرسلت إيصال غلط راسل الدعم"));
  // All of the customer's receipts (as in their list) for the PDF they download.
  api.get("/manual-pay/export", async (c) => {
    const no = holderPay(c);
    if (no) return no;
    const t = await first<{ name: string }>(c.env.DB, "SELECT name FROM tenants WHERE id = ?", T(c));
    return c.json({ name: t?.name ?? "", receipts: await ownReceipts(c.env.DB, T(c), 1000) });
  });

  // ---- Message top-ups (the customer's own cycle) and what the app shows on top: the out-of-messages window, offers.
  api.get("/topups", async (c) => {
    if (c.get("session").is_owner) return c.json({ packs: [], history: [] });
    const st = await topupState(c.env, T(c));
    return c.json({ ...st, settings: { max_per_cycle: st.settings.max_per_cycle, show_at_pct: st.settings.show_at_pct }, history: await topupHistory(c.env.DB, T(c)) });
  });
  api.post("/topups/pay", async (c) => {
    if (c.get("session").is_owner) return apiError(c, 409, "owner", "حساب المالك لا يحتاج رسائل إضافية");
    if (c.get("session").role !== "owner") return apiError(c, 403, "holder_only", "الشحن لصاحب الحساب فقط");
    const p = await parseBody(c, z.object({ pack_id: z.number().int().positive() }));
    if (!p.ok) return p.res;
    if (!(await rateLimit(c.env.DB, `card_pay:${T(c)}`, 10, 3_600_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد ساعة");
    try {
      const r = await startTopup(c.env, T(c), p.data.pack_id, c.get("session").username, new URL(c.req.url).origin);
      await audit(c.env.DB, T(c), c.get("session").username, "subscription.topup_started", String(r.messages), { payment: r.id, pack: p.data.pack_id });
      return c.json({ ok: true, ...r });
    } catch (e) {
      if (e instanceof PayError) return apiError(c, e.status as any, e.code, e.message);
      throw e;
    }
  });
  // The side menu's «رسائل الدورة الحالية» card.
  api.get("/cycle", async (c) => {
    if (c.get("session").is_owner) return c.json({ used: null, limit: null, extra: 0, expires_at: null });
    const e = await ENT(c);
    return c.json({ used: await monthlyMessages(c.env.DB, T(c)), limit: e.active ? e.limits.monthly_messages : 0, extra: e.extra_messages ?? 0, expires_at: e.expires_at ?? null });
  });
  api.get("/promos", async (c) => {
    if (c.get("session").is_owner) return c.json({ topup: null, popup: null, offers: [] });
    const [st, offers, ent] = await Promise.all([topupState(c.env, T(c)), offersFor(c.env.DB, T(c)), ENT(c)]);
    await markViewed(c.env.DB, T(c), offers);
    const pop = st.settings.popup;
    // Messages notes only for a running subscription: a new account without a plan has nothing "used up".
    const running = ent.active && !!ent.plan;
    return c.json({
      topup: { out: running && st.out, show: running && st.show, can_buy: st.can_buy, used: st.used, limit: st.limit, resets_at: st.resets_at, cycle_key: st.cycle_key },
      // The window from the owner's share of messages used (default: used up), shown after the owner's delay.
      popup: running && pop.enabled && st.limit !== null && (st.out || st.gone >= pop.show_at)
        ? { title: pop.title, body: pop.body, cta: pop.cta, cancel: pop.cancel, icon: pop.icon ?? null, buy: st.can_buy, delay_min: pop.delay_min }
        : null,
      offers,
    });
  });
  api.post("/offers/:id/click", async (c) => c.json({ ok: await clickOffer(c.env.DB, T(c), Number(c.req.param("id")) || 0) }));

  // ---- Owner panel (customers). Owner tenant only.
  const owner = new Hono<AppEnv>();
  owner.use("*", async (c, next) => {
    if (!c.get("session").is_owner) return apiError(c, 403, "owner_only", "هذه الصفحة لإدارة الخدمة فقط");
    await next();
  });
  // A notice to every active customer's bell (maintenance, an interruption, service back).
  owner.post("/broadcast", async (c) => {
    const p = await parseBody(c, z.object({ title: z.string().trim().min(3).max(200), body: z.string().trim().max(1000).optional(), link: z.enum(MESSAGE_LINK_PATHS).optional(), days: z.number().int().min(1).max(365).optional() }));
    if (!p.ok) return p.res;
    if (!(await rateLimit(c.env.DB, "owner_broadcast", 10, 3_600_000))) return apiError(c, 429, "rate_limited", "أرسلت إشعارات كثيرة — جرّب بعد شوي");
    const r = await sendOwnerMessage(c.env, { tenantId: null, title: p.data.title, body: p.data.body ?? null, link: p.data.link ?? "/", days: p.data.days ?? 7 });
    await audit(c.env.DB, T(c), c.get("session").username, "owner.broadcast", String(r.sent), { title: p.data.title });
    return c.json({ ok: true, sent: r.sent });
  });
  // Sent messages: remind (rings and flashes again) or delete (also from the customers' bell).
  owner.get("/messages", async (c) =>
    c.json(
      await all(
        c.env.DB,
        `SELECT m.id, m.tenant_id, n.name AS tenant_name, m.kind, m.title, m.body, m.link, m.keep_days, m.reminders, m.reminded_at, m.created_at,
                (SELECT GROUP_CONCAT(u.username, '، ') FROM admin_users u WHERE u.tenant_id = m.tenant_id AND u.role = 'owner') AS tenant_usernames,
                (SELECT COUNT(*) FROM owner_message_receipts r WHERE r.owner_message_id = m.id) AS copies,
                (SELECT COUNT(*) FROM owner_message_receipts r WHERE r.owner_message_id = m.id AND r.read_at IS NOT NULL) AS read,
                (SELECT COUNT(*) FROM owner_message_receipts r WHERE r.owner_message_id = m.id AND r.clicked_at IS NOT NULL) AS clicked,
                (SELECT COUNT(*) FROM owner_message_receipts r WHERE r.owner_message_id = m.id AND r.deleted_at IS NOT NULL) AS deleted,
                (SELECT MIN(r.read_at) FROM owner_message_receipts r WHERE r.owner_message_id = m.id) AS read_at,
                (SELECT MIN(r.clicked_at) FROM owner_message_receipts r WHERE r.owner_message_id = m.id) AS clicked_at,
                (SELECT MAX(r.deleted_at) FROM owner_message_receipts r WHERE r.owner_message_id = m.id) AS deleted_at
           FROM owner_messages m LEFT JOIN tenants n ON n.id = m.tenant_id ORDER BY m.id DESC LIMIT 200`,
      ),
    ),
  );
  // One sent message: who got it, who read it, who opened its link.
  owner.get("/messages/:id", async (c) =>
    c.json(
      await all(
        c.env.DB,
        `SELECT a.tenant_id, n.name AS tenant_name, (SELECT GROUP_CONCAT(u.username, '، ') FROM admin_users u WHERE u.tenant_id = a.tenant_id AND u.role = 'owner') AS tenant_usernames,
                a.delivered_at, a.last_delivered_at, a.read_at, a.clicked_at, a.deleted_at,
                EXISTS (SELECT 1 FROM app_notifications x WHERE x.owner_message_id = a.owner_message_id AND x.tenant_id = a.tenant_id) AS on_bell
           FROM owner_message_receipts a JOIN tenants n ON n.id = a.tenant_id WHERE a.owner_message_id = ? ORDER BY (a.clicked_at IS NULL), (a.read_at IS NULL), n.name LIMIT 1000`,
        idParam(c),
      ),
    ),
  );
  // Deletes every sent message (and their copies on the customers' bell).
  owner.delete("/messages", async (c) => {
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM app_notifications WHERE owner_message_id IS NOT NULL"),
      c.env.DB.prepare("DELETE FROM owner_message_receipts"),
      c.env.DB.prepare("DELETE FROM owner_messages"),
    ]);
    await audit(c.env.DB, T(c), c.get("session").username, "owner.messages_cleared", "all");
    return c.json({ ok: true });
  });
  owner.post("/messages/:id/remind", async (c) => {
    if (!(await rateLimit(c.env.DB, "owner_remind", 30, 3_600_000))) return apiError(c, 429, "rate_limited", "تذكيرات كثيرة — جرّب بعد شوي");
    const p = await parseBody(c, z.object({ unread_only: z.boolean().optional() }));
    if (!p.ok) return p.res;
    const n = await remindOwnerMessage(c.env, idParam(c)!, Date.now(), p.data.unread_only);
    if (!n) return apiError(c, 404, "not_found", "الرسالة غير موجودة أو ما فيه عملاء نشطين");
    return c.json({ ok: true, sent: n });
  });
  owner.delete("/messages/:id", async (c) => {
    await deleteOwnerMessage(c.env.DB, idParam(c)!);
    return c.json({ ok: true });
  });
  // Ready-made messages (notices / private), editable by the owner. Without a saved list: the defaults.
  owner.get("/message-templates", async (c) => {
    const templates = await getSetting<MessageTemplates>(c.env.DB, OWNER_TENANT, "message_templates", DEFAULT_MESSAGE_TEMPLATES);
    // New built-in templates reach an owner who already saved their own list, once (deleting it later sticks).
    if (!(await getSetting<boolean>(c.env.DB, OWNER_TENANT, "tpl_topup_added", false))) {
      const t = DEFAULT_MESSAGE_TEMPLATES.private.find((x) => x.label === OUT_OF_MESSAGES_TEMPLATE);
      if (t && !templates.private.some((x) => x.label === t.label)) templates.private = [t, ...templates.private];
      await setSetting(c.env.DB, OWNER_TENANT, "tpl_topup_added", true);
      if (t) await setSetting(c.env.DB, OWNER_TENANT, "message_templates", templates);
    }
    // The same for «تحديث التطبيق» (a notice and a private message), once.
    if (!(await getSetting<boolean>(c.env.DB, OWNER_TENANT, "tpl_app_update_added", false))) {
      let added = false;
      for (const kind of ["notice", "private"] as const) {
        const t = DEFAULT_MESSAGE_TEMPLATES[kind].find((x) => x.label === APP_UPDATE_TEMPLATE);
        if (t && !templates[kind].some((x) => x.label === t.label)) {
          templates[kind] = [t, ...templates[kind]];
          added = true;
        }
      }
      await setSetting(c.env.DB, OWNER_TENANT, "tpl_app_update_added", true);
      if (added) await setSetting(c.env.DB, OWNER_TENANT, "message_templates", templates);
    }
    return c.json({ templates, defaults: DEFAULT_MESSAGE_TEMPLATES });
  });
  owner.put("/message-templates", async (c) => {
    const tpl = z.object({ label: z.string().trim().min(1).max(40), title: z.string().trim().min(3).max(200), body: z.string().trim().max(1000), link: z.enum(MESSAGE_LINK_PATHS), days: z.number().int().min(1).max(365) });
    const p = await parseBody(c, z.object({ notice: z.array(tpl).max(40), private: z.array(tpl).max(40) }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, OWNER_TENANT, "message_templates", p.data);
    return c.json({ ok: true });
  });
  // A customer lost both the phone and the recovery codes: the owner turns their two-step login off.
  owner.post("/tenants/:id/totp-reset", async (c) => {
    const id = idParam(c);
    const t = id && (await first<{ is_owner: number }>(c.env.DB, "SELECT is_owner FROM tenants WHERE id = ?", id));
    if (!t || t.is_owner) return apiError(c, 404, "not_found", "العميل غير موجود");
    await run(c.env.DB, "UPDATE admin_users SET totp_ciphertext = NULL, totp_iv = NULL, totp_enabled_at = NULL, totp_last_step = NULL, totp_recovery = NULL, updated_at = ? WHERE tenant_id = ?", Date.now(), id);
    await audit(c.env.DB, T(c), c.get("session").username, "owner.totp_reset", String(id));
    return c.json({ ok: true });
  });
  // Instagram account lock: the owner lets a customer switch to another account once (or turns a request down).
  owner.post("/tenants/:id/ig-change", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ allow: z.boolean() }));
    if (!p.ok) return p.res;
    const t = id && (await first<{ is_owner: number }>(c.env.DB, "SELECT is_owner FROM tenants WHERE id = ?", id));
    if (!t || t.is_owner) return apiError(c, 404, "not_found", "العميل غير موجود");
    await run(c.env.DB, "UPDATE tenants SET ig_change_allowed = ?, ig_change_request = NULL, updated_at = ? WHERE id = ?", p.data.allow ? 1 : 0, Date.now(), id);
    await audit(c.env.DB, T(c), c.get("session").username, p.data.allow ? "owner.ig_change_allowed" : "owner.ig_change_refused", String(id));
    await notify(
      c.env,
      id as number,
      "service",
      p.data.allow
        ? "✅ تمت الموافقة على تغيير حساب إنستقرام\nاربط حسابك الجديد من «الربط». الموافقة لمرة وحدة."
        : "تغيير حساب إنستقرام ما تمت الموافقة عليه\nاشتراكك يبقى على حسابك الحالي. للاستفسار تواصل مع الدعم.",
      undefined,
      { link: "/connection" },
    );
    return c.json({ ok: true });
  });
  // The same for the Facebook Page and the WhatsApp number.
  owner.post("/tenants/:id/link-change", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ platform: z.enum(["facebook", "whatsapp"]), allow: z.boolean() }));
    if (!p.ok) return p.res;
    const t = id && (await first<{ is_owner: number }>(c.env.DB, "SELECT is_owner FROM tenants WHERE id = ?", id));
    if (!t || t.is_owner) return apiError(c, 404, "not_found", "العميل غير موجود");
    const fb = p.data.platform === "facebook";
    const col = fb ? "fb" : "wa";
    const what = fb ? "صفحة فيسبوك" : "رقم واتساب";
    await run(c.env.DB, `UPDATE tenants SET ${col}_change_allowed = ?, ${col}_change_request = NULL, updated_at = ? WHERE id = ?`, p.data.allow ? 1 : 0, Date.now(), id);
    await audit(c.env.DB, T(c), c.get("session").username, p.data.allow ? `owner.${col}_change_allowed` : `owner.${col}_change_refused`, String(id));
    await notify(
      c.env,
      id as number,
      "service",
      p.data.allow
        ? `✅ تمت الموافقة على تغيير ${what}\n${fb ? "اربط صفحتك الجديدة" : "اربط رقمك الجديد"} من «الربط». الموافقة لمرة وحدة.`
        : `تغيير ${what} ما تمت الموافقة عليه\n${fb ? "اشتراكك يبقى على صفحتك الحالية" : "اشتراكك يبقى على رقمك الحالي"}. للاستفسار تواصل مع الدعم.`,
      undefined,
      { link: "/connection" },
    );
    return c.json({ ok: true });
  });
  // Diagnosis of one customer (no tokens, message texts or follower names): checks + details to download.
  owner.get("/tenants/:id/diagnose", async (c) => {
    const id = idParam(c);
    const t = id && (await first<{ is_owner: number }>(c.env.DB, "SELECT is_owner FROM tenants WHERE id = ?", id));
    if (!t || t.is_owner) return apiError(c, 404, "not_found", "العميل غير موجود");
    return c.json(await diagnoseTenant(c.env.DB, id!, c.env.APP_VERSION));
  });
  // Customer health: who may be about to leave, and why.
  owner.get("/health", async (c) => c.json({ customers: await customerHealth(c.env.DB) }));

  // Subscription coupons and referral reward.
  owner.get("/coupons", async (c) =>
    c.json({ coupons: await all(c.env.DB, "SELECT * FROM sub_coupons ORDER BY id DESC LIMIT 200"), referral_days: await referralDays(c.env.DB), referral_messages: await referralMessages(c.env.DB) }),
  );
  owner.post("/coupons", async (c) => {
    const p = await parseBody(
      c,
      z.object({
        code: z.string().trim().min(3).max(30),
        percent: z.number().int().min(1).max(99, "الخصم من 1 إلى 99% — للمجاني استخدم «أكواد التفعيل»"),
        plan_ids: z.array(z.string().max(40)).max(20).nullable().optional(),
        expires_at: z.number().int().positive().nullable().optional(),
        max_uses: z.number().int().min(1).max(1_000_000).nullable().optional(),
        note: z.string().trim().max(120).nullable().optional(),
      }),
    );
    if (!p.ok) return p.res;
    const code = normCode(p.data.code);
    if (code.length < 3) return apiError(c, 422, "validation", "الكود: 3 حروف إنجليزية أو أرقام على الأقل");
    if ((await first(c.env.DB, "SELECT 1 FROM sub_coupons WHERE code = ?", code)) || (await first(c.env.DB, "SELECT 1 FROM fixed_codes WHERE code = ?", code))) return apiError(c, 409, "exists", "الكود موجود — اختر كود ثاني");
    await run(
      c.env.DB,
      "INSERT INTO sub_coupons (code, percent, plan_ids, expires_at, max_uses, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      code,
      p.data.percent,
      p.data.plan_ids?.length ? JSON.stringify(p.data.plan_ids) : null,
      p.data.expires_at ?? null,
      p.data.max_uses ?? null,
      p.data.note ?? null,
      Date.now(),
    );
    await audit(c.env.DB, T(c), c.get("session").username, "owner.coupon_created", code, { percent: p.data.percent });
    return c.json({ ok: true, code });
  });
  owner.put("/coupons/:id", async (c) => {
    const p = await parseBody(c, z.object({ active: z.boolean() }));
    if (!p.ok) return p.res;
    await run(c.env.DB, "UPDATE sub_coupons SET active = ? WHERE id = ?", p.data.active ? 1 : 0, idParam(c));
    return c.json({ ok: true });
  });
  owner.delete("/coupons/:id", async (c) => {
    await run(c.env.DB, "DELETE FROM sub_coupons WHERE id = ?", idParam(c));
    return c.json({ ok: true });
  });
  owner.put("/referral", async (c) => {
    const p = await parseBody(c, z.object({ days: z.number().int().min(0).max(90), messages: z.number().int().min(0).max(1_000_000).optional() }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, OWNER_TENANT, "referral_days", p.data.days);
    if (p.data.messages !== undefined) await setSetting(c.env.DB, OWNER_TENANT, "referral_messages", p.data.messages);
    return c.json({ ok: true });
  });

  // ---- Support center (owner): every customer's tickets, FAQ, canned replies, response time and incident banner.
  const WHO = `(SELECT GROUP_CONCAT(u.username, '، ') FROM admin_users u WHERE u.tenant_id = t.tenant_id AND u.role = 'owner') AS tenant_usernames,
                (SELECT a.username FROM instagram_accounts a WHERE a.tenant_id = t.tenant_id AND a.is_demo = 0 ORDER BY (a.status = 'active') DESC, a.updated_at DESC LIMIT 1) AS ig_username,
                (SELECT st.name FROM stores st WHERE st.tenant_id = t.tenant_id AND st.status != 'disconnected' ORDER BY st.id DESC LIMIT 1) AS store_name`;
  // The file's original name, sent by the app as an encoded header.
  const fileNameHeader = (c: C) => {
    try {
      return cleanFileName(decodeURIComponent(c.req.header("X-File-Name") ?? ""));
    } catch {
      return null;
    }
  };
  const bytesToB64 = (b: Uint8Array) => {
    let s = "";
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return btoa(s);
  };
  // Email tickets from someone without an account show the sender (name and address) instead of a customer.
  const TICKET_NAME = `CASE WHEN t.channel = 'email' AND t.tenant_id = ${OWNER_TENANT} THEN COALESCE(t.email_name, t.email_from) WHEN t.channel = 'email' THEN n.name ELSE n.name END`;
  const MSG_COLS = "id, sender, body, created_at, read_at, att_mime, att_size, att_name, (att_key IS NOT NULL AND att_deleted_at IS NULL) AS has_att, (att_deleted_at IS NOT NULL) AS att_removed, email_state";
  owner.get("/support", async (c) =>
    c.json(
      await all(
        c.env.DB,
        `SELECT t.id, t.tenant_id, ${TICKET_NAME} AS tenant_name, t.channel, t.email_from, t.subject, t.category, t.state, t.priority, t.status, t.last_from, t.created_at, t.updated_at, ${WHO},
                (t.last_from = 'customer' AND COALESCE(t.owner_read_at, 0) < t.updated_at) AS unread,
                -- the owner's last reply, like WhatsApp: 0 sent, 1 delivered (the customer was in the app/site since), 2 read
                -- (NULL: not the owner's turn, or an emailed ticket)
                CASE WHEN t.last_from = 'owner' AND t.channel != 'email' THEN (
                  SELECT CASE WHEN m.read_at IS NOT NULL THEN 2
                              WHEN (SELECT MAX(s.last_seen_at) FROM sessions s JOIN admin_users u ON u.id = s.user_id WHERE u.tenant_id = t.tenant_id) > m.created_at THEN 1
                              ELSE 0 END
                    FROM support_messages m WHERE m.thread_id = t.id AND m.sender = 'owner' ORDER BY m.id DESC LIMIT 1) END AS reply_ticks,
                (SELECT m.read_at FROM support_messages m WHERE m.thread_id = t.id AND m.sender = 'owner' ORDER BY m.id DESC LIMIT 1) AS reply_read_at,
                (SELECT body FROM support_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_body
           FROM support_threads t JOIN tenants n ON n.id = t.tenant_id
          ORDER BY (t.state = 'resolved'), CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, t.updated_at DESC LIMIT 300`,
      ),
    ),
  );
  // FAQ shown in the help widget (with optional YouTube / Instagram video links).
  const videoUrl = z
    .string()
    .trim()
    .max(300)
    .refine((v) => v === "" || /^https:\/\/((www\.|m\.)?youtube\.com|youtu\.be|(www\.)?instagram\.com)\//i.test(v), "رابط الفيديو لازم يكون من يوتيوب أو إنستقرام ويبدأ بـ https://");
  const faqSchema = z.object({ question: z.string().trim().min(3).max(200), answer: z.string().trim().min(1).max(3000), video_url: videoUrl.optional(), section_id: z.number().int().positive().nullable().optional(), sort: z.number().int().min(0).max(10_000).optional(), active: z.boolean().optional() });
  const sectionOk = async (c: C, id: number | null | undefined) => !id || !!(await first(c.env.DB, "SELECT 1 FROM support_faq_sections WHERE id = ?", id));
  owner.get("/support-faq", async (c) =>
    c.json({
      sections: await all(c.env.DB, "SELECT id, title, sort FROM support_faq_sections ORDER BY sort, id LIMIT 50"),
      items: await all(c.env.DB, "SELECT id, question, answer, video_url, section_id, sort, active FROM support_faq ORDER BY sort, id LIMIT 300"),
    }),
  );
  owner.post("/support-faq", async (c) => {
    const p = await parseBody(c, faqSchema);
    if (!p.ok) return p.res;
    if (!(await sectionOk(c, p.data.section_id))) return apiError(c, 422, "validation", "القسم غير موجود");
    const now = Date.now();
    const sort = p.data.sort ?? ((await first<{ n: number | null }>(c.env.DB, "SELECT MAX(sort) AS n FROM support_faq"))?.n ?? 0) + 1;
    const r = await first<{ id: number }>(c.env.DB, "INSERT INTO support_faq (question, answer, video_url, section_id, sort, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id", p.data.question, p.data.answer, p.data.video_url || null, p.data.section_id ?? null, sort, p.data.active === false ? 0 : 1, now, now);
    return c.json({ id: r!.id });
  });
  owner.put("/support-faq/:id", async (c) => {
    const p = await parseBody(c, faqSchema);
    if (!p.ok) return p.res;
    if (!(await sectionOk(c, p.data.section_id))) return apiError(c, 422, "validation", "القسم غير موجود");
    const r = await run(
      c.env.DB,
      "UPDATE support_faq SET question = ?, answer = ?, video_url = ?, section_id = CASE WHEN ? THEN ? ELSE section_id END, sort = COALESCE(?, sort), active = ?, updated_at = ? WHERE id = ?",
      p.data.question, p.data.answer, p.data.video_url || null, p.data.section_id !== undefined ? 1 : 0, p.data.section_id ?? null, p.data.sort ?? null, p.data.active === false ? 0 : 1, Date.now(), idParam(c),
    );
    if (!r.meta.changes) return apiError(c, 404, "not_found", "السؤال غير موجود");
    return c.json({ ok: true });
  });
  // Moves a question to a section (null = no section) and/or a new place in the order.
  owner.post("/support-faq/:id/move", async (c) => {
    const p = await parseBody(c, z.object({ section_id: z.number().int().positive().nullable().optional(), sort: z.number().int().min(0).max(10_000).optional() }));
    if (!p.ok) return p.res;
    if (!(await sectionOk(c, p.data.section_id))) return apiError(c, 422, "validation", "القسم غير موجود");
    await run(c.env.DB, "UPDATE support_faq SET section_id = CASE WHEN ? THEN ? ELSE section_id END, sort = COALESCE(?, sort), updated_at = ? WHERE id = ?", p.data.section_id !== undefined ? 1 : 0, p.data.section_id ?? null, p.data.sort ?? null, Date.now(), idParam(c));
    return c.json({ ok: true });
  });
  // Sections of the FAQ.
  const sectionSchema = z.object({ title: z.string().trim().min(1).max(80) });
  owner.post("/support-faq-sections", async (c) => {
    const p = await parseBody(c, sectionSchema);
    if (!p.ok) return p.res;
    if (((await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM support_faq_sections"))?.n ?? 0) >= 50) return apiError(c, 409, "too_many", "الحد 50 قسم");
    const sort = ((await first<{ n: number | null }>(c.env.DB, "SELECT MAX(sort) AS n FROM support_faq_sections"))?.n ?? 0) + 1;
    const r = await first<{ id: number }>(c.env.DB, "INSERT INTO support_faq_sections (title, sort, created_at) VALUES (?, ?, ?) RETURNING id", p.data.title, sort, Date.now());
    return c.json({ id: r!.id });
  });
  owner.put("/support-faq-sections/order", async (c) => {
    const p = await parseBody(c, z.object({ ids: z.array(z.number().int().positive()).max(50) }));
    if (!p.ok) return p.res;
    await c.env.DB.batch(p.data.ids.map((id, i) => c.env.DB.prepare("UPDATE support_faq_sections SET sort = ? WHERE id = ?").bind(i, id)));
    return c.json({ ok: true });
  });
  owner.put("/support-faq-sections/:id", async (c) => {
    const p = await parseBody(c, sectionSchema);
    if (!p.ok) return p.res;
    await run(c.env.DB, "UPDATE support_faq_sections SET title = ? WHERE id = ?", p.data.title, idParam(c));
    return c.json({ ok: true });
  });
  // Deleting a section keeps its questions (they move to «بدون قسم»).
  owner.delete("/support-faq-sections/:id", async (c) => {
    await run(c.env.DB, "UPDATE support_faq SET section_id = NULL WHERE section_id = ?", idParam(c));
    await run(c.env.DB, "DELETE FROM support_faq_sections WHERE id = ?", idParam(c));
    return c.json({ ok: true });
  });
  // Many questions at once from pasted text (sections created by title; a question already there is skipped).
  owner.post("/support-faq/import", async (c) => {
    const p = await parseBody(c, z.object({ text: z.string().max(100_000) }));
    if (!p.ok) return p.res;
    const parsed = parseFaqText(p.data.text);
    if (!parsed.sections.length) return apiError(c, 422, "validation", "ما لقينا أسئلة — كل سؤال يبدأ بـ «س:» وجوابه بـ «ج:»");
    // A question already there (same text) is moved to the pasted section and gets the pasted answer — not duplicated.
    const rows = await all<{ id: number; question: string; section_id: number | null }>(c.env.DB, "SELECT id, question, section_id FROM support_faq");
    const existing = new Map(rows.map((r) => [normFaq(r.question), r.id]));
    const left = new Set<number>();
    const sections = await all<{ id: number; title: string }>(c.env.DB, "SELECT id, title FROM support_faq_sections");
    let sSort = ((await first<{ n: number | null }>(c.env.DB, "SELECT MAX(sort) AS n FROM support_faq_sections"))?.n ?? 0) + 1;
    let qSort = ((await first<{ n: number | null }>(c.env.DB, "SELECT MAX(sort) AS n FROM support_faq"))?.n ?? 0) + 1;
    const now = Date.now();
    let added = 0;
    let updated = 0;
    for (const sec of parsed.sections) {
      let sid = sections.find((s) => normFaq(s.title) === normFaq(sec.title))?.id;
      if (!sid) {
        if (sections.length >= 50) return apiError(c, 409, "too_many", "الحد 50 قسم");
        sid = (await first<{ id: number }>(c.env.DB, "INSERT INTO support_faq_sections (title, sort, created_at) VALUES (?, ?, ?) RETURNING id", sec.title, sSort++, now))!.id;
        sections.push({ id: sid, title: sec.title });
      }
      for (const it of sec.items) {
        const video = it.video_url && /^https:\/\/((www\.|m\.)?youtube\.com|youtu\.be|(www\.)?instagram\.com)\//i.test(it.video_url) ? it.video_url : null;
        const known = existing.get(normFaq(it.question));
        if (known) {
          const was = rows.find((r) => r.id === known)?.section_id;
          if (was && was !== sid) left.add(was);
          await run(c.env.DB, "UPDATE support_faq SET answer = ?, video_url = COALESCE(?, video_url), section_id = ?, sort = ?, updated_at = ? WHERE id = ?", it.answer, video, sid, qSort++, now, known);
          updated++;
          continue;
        }
        const r = await first<{ id: number }>(c.env.DB, "INSERT INTO support_faq (question, answer, video_url, section_id, sort, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?) RETURNING id", it.question, it.answer, video, sid, qSort++, now, now);
        existing.set(normFaq(it.question), r!.id);
        added++;
      }
    }
    // A section the import emptied (e.g. «عام») is removed; sections the owner left empty on purpose stay.
    for (const id of left) await run(c.env.DB, "DELETE FROM support_faq_sections WHERE id = ? AND NOT EXISTS (SELECT 1 FROM support_faq f WHERE f.section_id = ?)", id, id);
    await audit(c.env.DB, T(c), c.get("session").username, "support.faq_import", String(added), { updated });
    return c.json({ ok: true, added, updated });
  });
  owner.delete("/support-faq/:id", async (c) => {
    await run(c.env.DB, "DELETE FROM support_faq WHERE id = ?", idParam(c));
    return c.json({ ok: true });
  });
  // Canned replies for the owner's answers.
  const cannedSchema = z.object({ title: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(2000) });
  owner.get("/support-canned", async (c) => c.json(await all(c.env.DB, "SELECT id, title, body FROM support_canned ORDER BY id LIMIT 100")));
  owner.post("/support-canned", async (c) => {
    const p = await parseBody(c, cannedSchema);
    if (!p.ok) return p.res;
    if (((await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM support_canned"))?.n ?? 0) >= 100) return apiError(c, 409, "too_many", "الحد 100 رد جاهز");
    const r = await first<{ id: number }>(c.env.DB, "INSERT INTO support_canned (title, body, created_at) VALUES (?, ?, ?) RETURNING id", p.data.title, p.data.body, Date.now());
    return c.json({ id: r!.id });
  });
  owner.put("/support-canned/:id", async (c) => {
    const p = await parseBody(c, cannedSchema);
    if (!p.ok) return p.res;
    await run(c.env.DB, "UPDATE support_canned SET title = ?, body = ? WHERE id = ?", p.data.title, p.data.body, idParam(c));
    return c.json({ ok: true });
  });
  owner.delete("/support-canned/:id", async (c) => {
    await run(c.env.DB, "DELETE FROM support_canned WHERE id = ?", idParam(c));
    return c.json({ ok: true });
  });
  // The expected response time and the service-wide incident banner.
  owner.get("/support-settings", async (c) =>
    c.json({
      response_time: await getSetting<string>(c.env.DB, OWNER_TENANT, "support_response_time", ""),
      default_response_time: DEFAULT_RESPONSE_TIME,
      incident: (await getSetting<Incident | null>(c.env.DB, OWNER_TENANT, "support_incident", null)) ?? { active: false, text: "", tone: "warn" },
    }),
  );
  owner.put("/support-settings", async (c) => {
    const p = await parseBody(c, z.object({ response_time: z.string().trim().max(160).optional(), incident: z.object({ active: z.boolean(), text: z.string().trim().max(300), tone: z.enum(["info", "warn", "bad"]) }).optional() }));
    if (!p.ok) return p.res;
    if (p.data.incident?.active && !p.data.incident.text) return apiError(c, 422, "validation", "اكتب نص الإعلان");
    if (p.data.response_time !== undefined) await setSetting(c.env.DB, OWNER_TENANT, "support_response_time", p.data.response_time);
    if (p.data.incident) {
      await setSetting(c.env.DB, OWNER_TENANT, "support_incident", p.data.incident);
      await audit(c.env.DB, T(c), c.get("session").username, "support.incident", p.data.incident.active ? "on" : "off", { text: p.data.incident.text });
    }
    return c.json({ ok: true });
  });
  owner.get("/support/attachment/:mid", async (c) => {
    const m = await first<{ att_key: string }>(c.env.DB, "SELECT att_key FROM support_messages WHERE id = ? AND att_key IS NOT NULL AND att_deleted_at IS NULL", Number(c.req.param("mid")) || 0);
    const obj = m && c.env.MEDIA ? await c.env.MEDIA.get(m.att_key) : null;
    if (!obj) return c.text("not found", 404);
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream", "Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff" } });
  });
  // The file of a reply the team just wrote (same limits as customers: image 5 MB, video 25 MB, PDF 10 MB).
  owner.put("/support/:id/messages/:mid/attachment", async (c) => {
    if (!c.env.MEDIA) return apiError(c, 503, "no_storage", "مساحة حفظ الملفات غير مفعّلة على الخادم");
    const id = idParam(c) ?? 0;
    const m = await first<{ id: number; sender: string; att_key: string | null; created_at: number; tenant_id: number }>(
      c.env.DB,
      "SELECT m.id, m.sender, m.att_key, m.created_at, t.tenant_id FROM support_messages m JOIN support_threads t ON t.id = m.thread_id WHERE m.id = ? AND t.id = ?",
      Number(c.req.param("mid")) || 0, id,
    );
    if (!m || m.sender !== "owner") return apiError(c, 404, "not_found", "الرسالة غير موجودة");
    if (m.att_key) return apiError(c, 409, "exists", "الرسالة فيها ملف من قبل");
    if (Date.now() - m.created_at > 3_600_000) return apiError(c, 409, "too_late", "أرفق الملف مع رد جديد");
    const mime = (c.req.header("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
    const limit = attachLimit(mime);
    if (!limit) return apiError(c, 422, "type", "نوع الملف غير مدعوم: صورة (JPG / PNG / WEBP) أو فيديو (MP4 / MOV) أو PDF");
    const size = Number(c.req.header("Content-Length") ?? 0);
    if (!size || size > limit) return apiError(c, 422, "size", attachTooBig(mime));
    if (!c.req.raw.body) return apiError(c, 400, "empty", "الملف فاضي");
    const key = attachKey(m.tenant_id, id, m.id, randomToken(10), mime);
    const obj = await c.env.MEDIA.put(key, c.req.raw.body, { httpMetadata: { contentType: mime } });
    if (!obj || obj.size > limit) {
      await c.env.MEDIA.delete(key).catch(() => undefined);
      return apiError(c, 422, "size", "الملف أكبر من المسموح");
    }
    await run(c.env.DB, "UPDATE support_messages SET att_key = ?, att_mime = ?, att_size = ?, att_name = ? WHERE id = ?", key, mime, obj.size, fileNameHeader(c), m.id);
    return c.json({ ok: true });
  });
  // Emails a reply that was saved with defer_email (after its file was attached): the file goes as an email attachment.
  owner.post("/support/:id/messages/:mid/email", async (c) => {
    const id = idParam(c) ?? 0;
    const t = await first<{ id: number; subject: string; channel: string; email_from: string | null; email_last_message_id: string | null }>(c.env.DB, "SELECT id, subject, channel, email_from, email_last_message_id FROM support_threads WHERE id = ?", id);
    const m = await first<{ id: number; sender: string; body: string; att_key: string | null; att_mime: string | null; att_name: string | null }>(c.env.DB, "SELECT id, sender, body, att_key, att_mime, att_name FROM support_messages WHERE id = ? AND thread_id = ?", Number(c.req.param("mid")) || 0, id);
    if (!t || !m || m.sender !== "owner" || t.channel !== "email" || !t.email_from) return apiError(c, 404, "not_found", "الرسالة غير موجودة");
    // Claimed first, so two presses never email it twice; given back when the sending fails.
    const claimed = await first(c.env.DB, "UPDATE support_messages SET email_state = 'sent' WHERE id = ? AND email_state = 'pending' RETURNING id", m.id);
    if (!claimed) return apiError(c, 409, "already_sent", "الرسالة انرسلت بالإيميل من قبل");
    const release = () => run(c.env.DB, "UPDATE support_messages SET email_state = 'pending' WHERE id = ?", m.id);
    try {
      let file: { filename: string; content: string } | undefined;
      let link: { url: string; label: string } | undefined;
      if (m.att_key && c.env.MEDIA) {
        const head = await c.env.MEDIA.head(m.att_key);
        if (head && head.size > EMAIL_ATTACH_BYTES) link = { url: await signedMediaUrl(c.env, m.att_key, Date.now(), EMAIL_LINK_TTL_MS), label: (m.att_mime ?? "").startsWith("video/") ? "🎬 شاهد الفيديو" : "📎 افتح الملف" };
        else {
          const obj = head && (await c.env.MEDIA.get(m.att_key));
          if (obj) file = { filename: m.att_name || `attachment.${(m.att_mime ?? "").split("/")[1] || "bin"}`, content: bytesToB64(new Uint8Array(await obj.arrayBuffer())) };
        }
        if (!file && !link) throw new Error("file missing");
      }
      const fresh = !(await first(c.env.DB, "SELECT 1 FROM support_messages WHERE thread_id = ? AND id < ? LIMIT 1", id, m.id));
      const sent = await sendSupportReply(c.env, { id: t.id, subject: t.subject, email_from: t.email_from, email_last_message_id: t.email_last_message_id }, m.body, file, { fresh, link });
      if (!sent.ok) throw new Error(sent.error);
    } catch (e) {
      console.error("support email", String((e as Error)?.message ?? e).slice(0, 200));
      await release();
      return apiError(c, 503, "email_failed", "انحفظت الرسالة، بس ما قدرنا نرسلها بالإيميل الحين — اضغط «أعد الإرسال بالإيميل» بعد شوي");
    }
    return c.json({ ok: true });
  });
  // Drops a message that was held back and never emailed (its file did not upload); an empty ticket goes with it.
  owner.delete("/support/:id/messages/:mid", async (c) => {
    const id = idParam(c) ?? 0;
    const m = await first<{ id: number; att_key: string | null }>(c.env.DB, "DELETE FROM support_messages WHERE id = ? AND thread_id = ? AND sender = 'owner' AND email_state = 'pending' RETURNING id, att_key", Number(c.req.param("mid")) || 0, id);
    if (!m) return apiError(c, 404, "not_found", "الرسالة غير موجودة أو انرسلت");
    if (m.att_key) await c.env.MEDIA?.delete(m.att_key).catch(() => undefined);
    await run(c.env.DB, "DELETE FROM support_threads WHERE id = ? AND NOT EXISTS (SELECT 1 FROM support_messages WHERE thread_id = ?)", id, id);
    // The reply never went out: a ticket whose last word is the customer's is back with the team.
    await run(c.env.DB, "UPDATE support_threads SET last_from = 'customer', state = 'in_progress', status = 'open', closed_at = NULL WHERE id = ? AND (SELECT sender FROM support_messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1) = 'customer'", id, id);
    return c.json({ ok: true });
  });
  // The customers to pick from in «إيميل جديد»: names and the account's email only, newest first.
  owner.get("/support-contacts", async (c) =>
    c.json(
      await all(
        c.env.DB,
        `SELECT t.id, t.name, u.username, u.email, (u.email_verified_at IS NOT NULL) AS verified,
                (SELECT a.username FROM instagram_accounts a WHERE a.tenant_id = t.id AND a.is_demo = 0 ORDER BY (a.status = 'active') DESC, a.updated_at DESC LIMIT 1) AS ig_username
           FROM tenants t LEFT JOIN admin_users u ON u.id = (SELECT MIN(x.id) FROM admin_users x WHERE x.tenant_id = t.id)
          WHERE t.is_owner = 0 ORDER BY t.id DESC LIMIT 2000`,
      ),
    ),
  );
  // A new email the team starts (from support@): opens an email ticket, so the person's answer comes back to it.
  // With a file (defer_email) it is saved first; the app attaches the file and then calls …/email.
  owner.post("/support/compose", async (c) => {
    const p = await parseBody(c, z.object({ to: z.string().trim().max(200), subject: z.string().trim().min(2).max(150), body: z.string().trim().min(1).max(4000), defer_email: z.boolean().optional() }));
    if (!p.ok) return p.res;
    const to = parseAddress(p.data.to);
    if (!to || /[\s,;<>"]/.test(to.email)) return apiError(c, 422, "bad_email", "اكتب إيميل واحد صحيح");
    if (/@shayyek\.sa$/i.test(to.email)) return apiError(c, 422, "own_email", "هذا إيميل شيّك نفسه — اكتب إيميل الشخص اللي تبغى ترسل له");
    if (!c.env.RESEND_API_KEY) return apiError(c, 503, "email_off", "إرسال الإيميل غير مفعّل على الخادم");
    // The mail plan is shared with the password-recovery emails (100 a day): leave them room.
    if (!(await rateLimit(c.env.DB, "support_compose", 40, 86_400_000))) return apiError(c, 429, "rate_limited", "وصلت حد الإيميلات الجديدة اليوم (40) — جرّب بكرة");
    const now = Date.now();
    // A customer's confirmed address: the ticket is theirs, like an email they send us.
    const cust = await first<{ tenant_id: number }>(c.env.DB, "SELECT tenant_id FROM admin_users WHERE email = ? COLLATE NOCASE AND email_verified_at IS NOT NULL LIMIT 1", to.email);
    const tenantId = cust?.tenant_id ?? OWNER_TENANT;
    const t = await first<{ id: number }>(
      c.env.DB,
      `INSERT INTO support_threads (tenant_id, subject, status, last_from, owner_read_at, created_at, updated_at, category, state, priority, channel, email_from, email_name)
       VALUES (?, ?, 'open', 'owner', ?, ?, ?, 'question', 'waiting', 'normal', 'email', ?, ?) RETURNING id`,
      tenantId, p.data.subject, now, now, now, to.email, to.name,
    );
    const m = await first<{ id: number }>(c.env.DB, "INSERT INTO support_messages (thread_id, sender, body, created_at, email_state) VALUES (?, 'owner', ?, ?, ?) RETURNING id", t!.id, p.data.body, now, p.data.defer_email ? "pending" : "sent");
    if (!p.data.defer_email) {
      const sent = await sendSupportReply(c.env, { id: t!.id, subject: p.data.subject, email_from: to.email, email_last_message_id: null }, p.data.body, undefined, { fresh: true }).catch(() => ({ ok: false }));
      if (!sent.ok) {
        // Nothing is kept when it could not be sent.
        await run(c.env.DB, "DELETE FROM support_messages WHERE thread_id = ?", t!.id);
        await run(c.env.DB, "DELETE FROM support_threads WHERE id = ?", t!.id);
        return apiError(c, 503, "email_failed", "ما قدرنا نرسل الإيميل الحين — حاول بعد شوي");
      }
    }
    await audit(c.env.DB, T(c), c.get("session").username, "support.compose", String(t!.id));
    return c.json({ id: t!.id, number: ticketNo(t!.id), message_id: m!.id });
  });
  owner.get("/support/:id", async (c) => {
    const id = idParam(c);
    const t = await first(
      c.env.DB,
      `SELECT t.id, t.tenant_id, ${TICKET_NAME} AS tenant_name, t.channel, t.email_from, t.subject, t.category, t.state, t.priority, t.status, t.created_at, t.customer_read_at,
              (SELECT MAX(s.last_seen_at) FROM sessions s JOIN admin_users u ON u.id = s.user_id WHERE u.tenant_id = t.tenant_id) AS customer_seen_at, ${WHO}
         FROM support_threads t JOIN tenants n ON n.id = t.tenant_id WHERE t.id = ?`,
      id,
    );
    if (!t) return apiError(c, 404, "not_found", "الطلب غير موجود");
    await run(c.env.DB, "UPDATE support_threads SET owner_read_at = ? WHERE id = ?", Date.now(), id);
    return c.json({ thread: t, messages: await all(c.env.DB, `SELECT ${MSG_COLS} FROM support_messages WHERE thread_id = ? ORDER BY id LIMIT 500`, id) });
  });
  owner.post("/support/:id/reply", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ body: z.string().trim().min(1).max(4000), state: z.enum(["in_progress", "waiting", "resolved"]).optional(), close: z.boolean().optional(), defer_email: z.boolean().optional() }));
    if (!p.ok) return p.res;
    const t = await first<{ id: number; tenant_id: number; subject: string; channel: string; email_from: string | null; email_last_message_id: string | null }>(c.env.DB, "SELECT id, tenant_id, subject, channel, email_from, email_last_message_id FROM support_threads WHERE id = ?", id);
    if (!t) return apiError(c, 404, "not_found", "الطلب غير موجود");
    // An email ticket: the reply goes back by email first (nothing is saved if it could not be sent).
    if (t.channel === "email" && t.email_from && !p.data.defer_email) {
      const sent = await sendSupportReply(c.env, { id: t.id, subject: t.subject, email_from: t.email_from, email_last_message_id: t.email_last_message_id }, p.data.body);
      if (!sent.ok) return apiError(c, 503, "email_failed", "ما قدرنا نرسل الرد بالإيميل الحين — حاول بعد شوي");
    }
    const now = Date.now();
    const state = p.data.state ?? (p.data.close ? "resolved" : "waiting");
    const m = await first<{ id: number }>(c.env.DB, "INSERT INTO support_messages (thread_id, sender, body, created_at, email_state) VALUES (?, 'owner', ?, ?, ?) RETURNING id", id, p.data.body, now, p.data.defer_email && t.channel === "email" ? "pending" : null);
    await run(c.env.DB, "UPDATE support_threads SET last_from = 'owner', owner_read_at = ? WHERE id = ?", now, id);
    await setState(c.env.DB, t.id, state, now);
    if (!(t.channel === "email" && t.tenant_id === OWNER_TENANT)) await notify(c.env, t.tenant_id, "support_reply", `🎧 رد الدعم على طلبك رقم ${ticketNo(t.id)} (${STATES[state]}): ${t.subject}\n${p.data.body.slice(0, 300)}`, undefined, { link: `/support?thread=${t.id}` });
    return c.json({ ok: true, message_id: m!.id });
  });
  // State and priority set by the owner; a new state is told to the customer.
  owner.post("/support/:id/meta", async (c) => {
    const p = await parseBody(c, z.object({ state: z.enum(["new", "in_progress", "waiting", "resolved"]).optional(), priority: z.enum(["low", "normal", "high", "urgent"]).optional() }));
    if (!p.ok) return p.res;
    const t = await first<{ id: number; tenant_id: number; subject: string; state: string }>(c.env.DB, "SELECT id, tenant_id, subject, state FROM support_threads WHERE id = ?", idParam(c));
    if (!t) return apiError(c, 404, "not_found", "الطلب غير موجود");
    if (p.data.priority) await run(c.env.DB, "UPDATE support_threads SET priority = ? WHERE id = ?", p.data.priority, t.id);
    if (p.data.state && p.data.state !== t.state) {
      await setState(c.env.DB, t.id, p.data.state);
      await notifyState(c.env, t, p.data.state);
    }
    return c.json({ ok: true });
  });
  // A private message to one customer: their bell, and their Telegram when they set it up.
  owner.post("/tenants/:id/message", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ title: z.string().trim().min(3).max(200), body: z.string().trim().max(1000).optional(), link: z.enum(MESSAGE_LINK_PATHS).optional(), days: z.number().int().min(1).max(365).optional() }));
    if (!p.ok) return p.res;
    const t = id && (await first<{ id: number; is_owner: number }>(c.env.DB, "SELECT id, is_owner FROM tenants WHERE id = ?", id));
    if (!t || t.is_owner) return apiError(c, 404, "not_found", "العميل غير موجود");
    if (!(await rateLimit(c.env.DB, "owner_message", 60, 3_600_000))) return apiError(c, 429, "rate_limited", "أرسلت رسائل كثيرة — جرّب بعد شوي");
    await sendOwnerMessage(c.env, { tenantId: t.id, title: p.data.title, body: p.data.body ?? null, link: p.data.link ?? "/", days: p.data.days ?? 30 });
    const s = await getNotifySettings(c.env.DB, t.id);
    await audit(c.env.DB, T(c), c.get("session").username, "owner.message", String(t.id), { title: p.data.title });
    return c.json({ ok: true, telegram: !!s.enabled && !!s.chat_id });
  });
  owner.get("/tenants", async (c) => {
    const since = Date.now() - 30 * 86_400_000;
    const rows = await all<any>(
      c.env.DB,
      `SELECT t.id, t.name, t.is_owner, t.status, t.notes, t.created_at, t.plan_id, t.plan_expires_at, t.plan_started_at, t.phone, t.manual_pay,
              (SELECT p.name FROM plans p WHERE p.id = t.plan_id) AS plan_name,
              (SELECT p.free FROM plans p WHERE p.id = t.plan_id) AS plan_free,
              (SELECT u.messages FROM usage_counters u WHERE u.tenant_id = t.id
                  AND u.month = 'c' || CAST(COALESCE(t.plan_started_at, t.created_at) AS INTEGER) || '-' || CAST(MAX(0, (CAST(? AS INTEGER) - CAST(COALESCE(t.plan_started_at, t.created_at) AS INTEGER)) / ${CYCLE_MS}) AS INTEGER)) AS messages_month,
              (SELECT json_extract(p.limits, '$.monthly_messages') FROM plans p WHERE p.id = t.plan_id) AS messages_limit,
              (SELECT SUM(m.messages) FROM message_credits m WHERE m.tenant_id = t.id
                  AND m.cycle_key = 'c' || CAST(COALESCE(t.plan_started_at, t.created_at) AS INTEGER) || '-' || CAST(MAX(0, (CAST(? AS INTEGER) - CAST(COALESCE(t.plan_started_at, t.created_at) AS INTEGER)) / ${CYCLE_MS}) AS INTEGER)) AS messages_extra,
              t.ig_bound_username, t.ig_change_allowed, t.ig_change_request,
              t.fb_bound_name, t.fb_bound_id, t.fb_change_allowed, t.fb_change_request, t.wa_bound_name, t.wa_bound_id, t.wa_change_allowed, t.wa_change_request,
              (SELECT u.username FROM admin_users u WHERE u.tenant_id = t.id ORDER BY u.id LIMIT 1) AS username,
              (SELECT u.email FROM admin_users u WHERE u.tenant_id = t.id ORDER BY u.id LIMIT 1) AS email,
              (SELECT u.email_verified_at FROM admin_users u WHERE u.tenant_id = t.id ORDER BY u.id LIMIT 1) AS email_verified_at,
              (SELECT u.totp_enabled_at FROM admin_users u WHERE u.tenant_id = t.id ORDER BY u.id LIMIT 1) AS totp_enabled_at,
              (SELECT a.username FROM instagram_accounts a WHERE a.tenant_id = t.id AND a.is_demo = 0 ORDER BY (a.status = 'active') DESC, a.updated_at DESC LIMIT 1) AS ig_username,
              (SELECT a.status FROM instagram_accounts a WHERE a.tenant_id = t.id AND a.is_demo = 0 ORDER BY (a.status = 'active') DESC, a.updated_at DESC LIMIT 1) AS ig_status,
              (SELECT a.follow_gate_allowed FROM instagram_accounts a WHERE a.tenant_id = t.id AND a.is_demo = 0 ORDER BY (a.status = 'active') DESC, a.updated_at DESC LIMIT 1) AS follow_gate_allowed,
              (SELECT s.value = 'true' FROM app_settings s WHERE s.key = 't' || t.id || ':facebook_access') AS facebook_access,
              (SELECT s.value = 'true' FROM app_settings s WHERE s.key = 't' || t.id || ':whatsapp_access') AS whatsapp_access,
              (SELECT s.value = 'true' FROM app_settings s WHERE s.key = 't' || t.id || ':facebook_extras_access') AS facebook_extras_access,
              (SELECT s.value = 'true' FROM app_settings s WHERE s.key = 't' || t.id || ':ai_access') AS ai_access,
              (SELECT p.name FROM facebook_pages p WHERE p.tenant_id = t.id AND p.status != 'disconnected' ORDER BY p.updated_at DESC LIMIT 1) AS fb_page_name,
              (SELECT p.webhook_status FROM facebook_pages p WHERE p.tenant_id = t.id AND p.status != 'disconnected' ORDER BY p.updated_at DESC LIMIT 1) AS fb_status,
              (SELECT w.display_phone FROM whatsapp_accounts w WHERE w.tenant_id = t.id AND w.status = 'active' ORDER BY w.updated_at DESC LIMIT 1) AS wa_phone,
              (SELECT w.webhook_status FROM whatsapp_accounts w WHERE w.tenant_id = t.id AND w.status = 'active' ORDER BY w.updated_at DESC LIMIT 1) AS wa_status,
              (SELECT COUNT(*) FROM campaigns c WHERE c.tenant_id = t.id AND c.deleted_at IS NULL) AS campaigns,
              (SELECT COUNT(*) FROM campaigns c WHERE c.tenant_id = t.id AND c.deleted_at IS NULL AND c.status = 'active') AS active_campaigns,
              COALESCE(fl.n, 0) AS flows_30d,
              (SELECT MAX(s.last_seen_at) FROM sessions s JOIN admin_users u ON u.id = s.user_id WHERE u.tenant_id = t.id) AS last_seen_at,
              (SELECT COALESCE(s.client, CASE s.kind WHEN 'device' THEN 'app' ELSE 'web' END) FROM sessions s JOIN admin_users u ON u.id = s.user_id WHERE u.tenant_id = t.id ORDER BY s.last_seen_at DESC LIMIT 1) AS last_seen_kind,
              (SELECT COALESCE(s.client, CASE s.kind WHEN 'device' THEN 'app' ELSE 'web' END) FROM sessions s JOIN admin_users u ON u.id = s.user_id
                WHERE u.tenant_id = t.id AND s.revoked_at IS NULL AND s.last_seen_at > ? AND (s.left_at IS NULL OR s.left_at < s.last_seen_at)
                ORDER BY s.last_seen_at DESC LIMIT 1) AS online_kind,
              -- the phone app's version on its latest session in 30 days («old»: from before apps reported one)
              (SELECT COALESCE(s.app_version, 'old') FROM sessions s JOIN admin_users u ON u.id = s.user_id
                WHERE u.tenant_id = t.id AND COALESCE(s.client, CASE s.kind WHEN 'device' THEN 'app' ELSE 'web' END) = 'app'
                  AND s.last_seen_at > (CAST(strftime('%s','now') AS INTEGER) - 30 * 86400) * 1000
                ORDER BY s.last_seen_at DESC LIMIT 1) AS app_version
         FROM tenants t
         -- counted once for everyone, not again for each customer
         LEFT JOIN (SELECT a.tenant_id, SUM(x.n) AS n FROM (SELECT account_id, COUNT(*) AS n FROM conversation_flows WHERE is_demo = 0 AND created_at > ? GROUP BY account_id) x
                      JOIN instagram_accounts a ON a.id = x.account_id GROUP BY a.tenant_id) fl ON fl.tenant_id = t.id
        ORDER BY t.is_owner DESC, t.id DESC`,
      Date.now(),
      Date.now(),
      Date.now() - ONLINE_MS,
      since,
    );
    // Instagram accounts that already used the free plan with another customer.
    const dup = await duplicateIgFlags(c.env.DB);
    return c.json(rows.map((r) => ({ ...r, plan_free: !!r.plan_free, dup_ig: dup.get(r.id) ?? null, ig_change_allowed: !!r.ig_change_allowed, ig_change_request: r.ig_change_request ? JSON.parse(r.ig_change_request) : null, fb_change_request: r.fb_change_request ? JSON.parse(r.fb_change_request) : null, wa_change_request: r.wa_change_request ? JSON.parse(r.wa_change_request) : null })));
  });
  // Who is online / last seen, for the customer list's refresh every minute: sessions only, nothing else.
  owner.get("/presence", async (c) => {
    const now = Date.now();
    const rows = await all<{ id: number; last_seen_at: number; client: string | null; kind: string; online: number; app_version: string | null }>(
      c.env.DB,
      `SELECT u.tenant_id AS id, s.last_seen_at, s.client, s.kind, s.app_version,
              (s.revoked_at IS NULL AND s.last_seen_at > ? AND (s.left_at IS NULL OR s.left_at < s.last_seen_at)) AS online
         FROM sessions s JOIN admin_users u ON u.id = s.user_id
        WHERE s.last_seen_at > ?
        ORDER BY s.last_seen_at DESC`,
      now - ONLINE_MS,
      now - 30 * 86_400_000,
    );
    // app_version: the phone app's version on its latest session ("old" = an app from before it reported one).
    const out = new Map<number, { id: number; last_seen_at: number; last_seen_kind: string; online_kind: string | null; app_version: string | null }>();
    for (const r of rows) {
      const kind = r.client ?? (r.kind === "device" ? "app" : "web");
      const cur = out.get(r.id);
      const appV = kind === "app" ? r.app_version ?? "old" : null;
      if (!cur) out.set(r.id, { id: r.id, last_seen_at: r.last_seen_at, last_seen_kind: kind, online_kind: r.online ? kind : null, app_version: appV });
      else {
        if (!cur.online_kind && r.online) cur.online_kind = kind;
        if (!cur.app_version && appV) cur.app_version = appV;
      }
    }
    return c.json([...out.values()]);
  });
  owner.post("/tenants", async (c) => {
    const p = await parseBody(c, tenantCreateSchema);
    if (!p.ok) return p.res;
    if (await first(c.env.DB, "SELECT 1 FROM admin_users WHERE username = ? COLLATE NOCASE", p.data.username)) return apiError(c, 409, "username_taken", "اسم الحساب هذا مسجّل من قبل — اختر غيره");
    const now = Date.now();
    const hash = await hashPassword(p.data.password, c.env.PASSWORD_PEPPER, Number(c.env.PBKDF2_ITERATIONS || 100_000));
    const t = await first<{ id: number }>(c.env.DB, "INSERT INTO tenants (name, notes, created_at, updated_at) VALUES (?, ?, ?, ?) RETURNING id", p.data.name, p.data.notes ?? null, now, now);
    const tid = t!.id;
    try {
      await run(c.env.DB, "INSERT INTO admin_users (username, password_hash, tenant_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", p.data.username, hash, tid, now, now);
    } catch {
      await run(c.env.DB, "DELETE FROM tenants WHERE id = ?", tid);
      return apiError(c, 409, "username_taken", "اسم المستخدم مستخدم — اختر غيره");
    }
    await seedStarterTemplates(c.env.DB, tid, now);
    await audit(c.env.DB, T(c), c.get("session").username, "tenant.created", String(tid), { name: p.data.name, username: p.data.username });
    return c.json({ id: tid });
  });
  const tenantParam = async (c: C) => {
    const tid = Number(c.req.param("tid"));
    if (!Number.isInteger(tid) || tid < 1) return null;
    return first<{ id: number; is_owner: number; name: string }>(c.env.DB, "SELECT id, is_owner, name FROM tenants WHERE id = ?", tid);
  };
  owner.post("/tenants/:tid/status", async (c) => {
    const t = await tenantParam(c);
    if (!t) return apiError(c, 404, "not_found", "العميل غير موجود");
    if (t.is_owner) return apiError(c, 409, "owner", "لا يمكن إيقاف حساب المالك");
    const p = await parseBody(c, z.object({ status: z.enum(["active", "suspended"]) }));
    if (!p.ok) return p.res;
    const now = Date.now();
    await run(c.env.DB, "UPDATE tenants SET status = ?, updated_at = ? WHERE id = ?", p.data.status, now, t.id);
    if (p.data.status === "suspended") {
      // Logged-out immediately, and nothing more is sent for this customer.
      await run(c.env.DB, "UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM admin_users WHERE tenant_id = ?)", now, t.id);
      await cancelJobsWhere(c.env.DB, `kind != 'process_event' AND account_id IN ${TENANT_ACCOUNTS}`, now, t.id);
    }
    await audit(c.env.DB, T(c), c.get("session").username, `tenant.${p.data.status}`, String(t.id), { name: t.name });
    return c.json({ ok: true });
  });
  owner.post("/tenants/:tid/password", async (c) => {
    const t = await tenantParam(c);
    if (!t) return apiError(c, 404, "not_found", "العميل غير موجود");
    const p = await parseBody(c, z.object({ password: z.string().min(12, "كلمة المرور 12 حرفًا على الأقل").max(256) }));
    if (!p.ok) return p.res;
    const now = Date.now();
    const hash = await hashPassword(p.data.password, c.env.PASSWORD_PEPPER, Number(c.env.PBKDF2_ITERATIONS || 100_000));
    await run(c.env.DB, "UPDATE admin_users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE tenant_id = ?", hash, now, t.id);
    await run(c.env.DB, "UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM admin_users WHERE tenant_id = ?)", now, t.id);
    await audit(c.env.DB, T(c), c.get("session").username, "tenant.password_reset", String(t.id));
    return c.json({ ok: true });
  });
  // The follow REQUIREMENT stays an owner decision per account (Meta Spam policy — for the owner's own accounts).
  owner.post("/tenants/:tid/follow-gate", async (c) => {
    const t = await tenantParam(c);
    if (!t) return apiError(c, 404, "not_found", "العميل غير موجود");
    const p = await parseBody(c, z.object({ allowed: z.boolean() }));
    if (!p.ok) return p.res;
    await run(c.env.DB, "UPDATE instagram_accounts SET follow_gate_allowed = ?, updated_at = ? WHERE tenant_id = ? AND is_demo = 0", p.data.allowed ? 1 : 0, Date.now(), t.id);
    await audit(c.env.DB, T(c), c.get("session").username, p.data.allowed ? "follow_gate.allowed" : "follow_gate.disallowed", `tenant:${t.id}`);
    return c.json({ ok: true });
  });
  // Facebook for one chosen customer before it is opened to everyone (e.g. the account Meta's reviewers log in with).
  owner.post("/tenants/:tid/facebook", async (c) => {
    const t = await tenantParam(c);
    if (!t) return apiError(c, 404, "not_found", "العميل غير موجود");
    const p = await parseBody(c, z.object({ allowed: z.boolean() }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, t.id, "facebook_access", p.data.allowed);
    await audit(c.env.DB, T(c), c.get("session").username, p.data.allowed ? "facebook_access.allowed" : "facebook_access.removed", `tenant:${t.id}`);
    return c.json({ ok: true });
  });
  owner.post("/tenants/:tid/ai", async (c) => {
    const t = await tenantParam(c);
    if (!t) return apiError(c, 404, "not_found", "العميل غير موجود");
    const p = await parseBody(c, z.object({ allowed: z.boolean() }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, t.id, "ai_access", p.data.allowed);
    await audit(c.env.DB, T(c), c.get("session").username, p.data.allowed ? "ai_access.allowed" : "ai_access.removed", `tenant:${t.id}`);
    return c.json({ ok: true });
  });
  owner.put("/ai-model", async (c) => {
    const p = await parseBody(c, z.object({ model: z.enum(AI_MODELS) }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, T(c), "ai_model", p.data.model);
    await audit(c.env.DB, T(c), c.get("session").username, "ai_model.set", p.data.model);
    return c.json({ ok: true });
  });
  owner.post("/tenants/:tid/facebook-extras", async (c) => {
    const t = await tenantParam(c);
    if (!t) return apiError(c, 404, "not_found", "العميل غير موجود");
    const p = await parseBody(c, z.object({ allowed: z.boolean() }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, t.id, "facebook_extras_access", p.data.allowed);
    await audit(c.env.DB, T(c), c.get("session").username, p.data.allowed ? "facebook_extras_access.allowed" : "facebook_extras_access.removed", `tenant:${t.id}`);
    return c.json({ ok: true });
  });
  owner.post("/tenants/:tid/whatsapp", async (c) => {
    const t = await tenantParam(c);
    if (!t) return apiError(c, 404, "not_found", "العميل غير موجود");
    const p = await parseBody(c, z.object({ allowed: z.boolean() }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, t.id, "whatsapp_access", p.data.allowed);
    await audit(c.env.DB, T(c), c.get("session").username, p.data.allowed ? "whatsapp_access.allowed" : "whatsapp_access.removed", `tenant:${t.id}`);
    return c.json({ ok: true });
  });
  // Cloudflare free-plan usage (requests, database writes and size, R2 storage) for the owner.
  owner.get("/usage", async (c) => {
    const force = c.req.query("refresh") === "1" && (await rateLimit(c.env.DB, "cf_usage_refresh", 12, 3_600_000));
    const plan = await cfPlan(c.env.DB, Date.now(), c.env, force);
    const [cf, domain] = await Promise.all([cloudflareUsage(c.env, Date.now(), force, undefined, plan.cycleStart ?? undefined), domainInfo(c.env, Date.now(), force)]);
    return c.json({ ...(await platformUsage(c.env.DB, !!c.env.MEDIA, Date.now(), cf, plan.paid)), cf_connected: !!c.env.CF_ANALYTICS_TOKEN && !!c.env.CF_ACCOUNT_ID, domain, cycle_end: plan.cycleEnd, cf_plan: plan });
  });
  // Plan of one customer, set by hand (e.g. a payment received outside the codes).
  owner.post("/tenants/:tid/plan", async (c) => {
    const t = await tenantParam(c);
    if (!t) return apiError(c, 404, "not_found", "العميل غير موجود");
    if (t.is_owner) return apiError(c, 409, "owner", "حساب المالك لا يحتاج اشتراكًا");
    // days > 0 adds (after the current expiry if still running), days < 0 removes; expires_at sets an exact date;
    // neither keeps the current expiry (e.g. a plan change only).
    const p = await parseBody(c, z.object({ plan_id: z.string().max(20).nullable(), days: z.number().int().min(-3650).max(3650).optional(), expires_at: z.number().int().nullable().optional() }));
    if (!p.ok) return p.res;
    if (p.data.plan_id && !(await first(c.env.DB, "SELECT 1 FROM plans WHERE id = ?", p.data.plan_id))) return apiError(c, 422, "validation", "باقة غير موجودة");
    const now = Date.now();
    const cur = await first<{ plan_expires_at: number | null; plan_started_at: number | null }>(c.env.DB, "SELECT plan_expires_at, plan_started_at FROM tenants WHERE id = ?", t.id);
    const running = !!cur?.plan_expires_at && cur.plan_expires_at > now;
    let expires: number | null = cur?.plan_expires_at ?? null;
    if (p.data.expires_at !== undefined) expires = p.data.expires_at;
    else if (p.data.days !== undefined && p.data.days > 0) expires = (running ? cur!.plan_expires_at! : now) + p.data.days * 86_400_000;
    else if (p.data.days !== undefined && p.data.days < 0) expires = running ? Math.max(now, cur!.plan_expires_at! + p.data.days * 86_400_000) : expires;
    // A new period starts when the subscription was not running; extending keeps the original start.
    const started = expires && expires > now ? (running ? (cur!.plan_started_at ?? now) : now) : (cur?.plan_started_at ?? null);
    await withSchedulingNotice(c.env, t.id, () => run(c.env.DB, "UPDATE tenants SET plan_id = ?, plan_expires_at = ?, plan_started_at = ?, expiry_notice_at = NULL, updated_at = ? WHERE id = ?", p.data.plan_id, expires, started, now, t.id));
    await audit(c.env.DB, T(c), c.get("session").username, "tenant.plan_set", String(t.id), { plan: p.data.plan_id, expires_at: expires });
    return c.json({ ok: true, plan_id: p.data.plan_id, expires_at: expires });
  });
  // Everything of a customer, for good: Instagram webhooks stopped first, then files and rows.
  const wipeTenant = async (c: C, tenantId: number, actor: string) => {
    const accounts = await all<{ id: number }>(c.env.DB, "SELECT id FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 0", tenantId);
    for (const a of accounts) await disconnectAccount(c.env, a.id, { purge: true, actor }).catch(() => undefined);
    await deleteTenantSupportFiles(c.env, tenantId);
    await deleteTenantCardFonts(c.env, tenantId);
    await deleteTenantReceiptFiles(c.env, tenantId);
    await deleteTenantData(c.env.DB, tenantId);
  };
  // Deletes a customer and all of its data (irreversible; the customer's exact name must be typed).
  owner.delete("/tenants/:tid", async (c) => {
    const t = await tenantParam(c);
    if (!t) return apiError(c, 404, "not_found", "العميل غير موجود");
    if (t.is_owner) return apiError(c, 409, "owner", "لا يمكن حذف حساب المالك");
    const p = await parseBody(c, z.object({ confirm: z.string() }));
    if (!p.ok) return p.res;
    if (p.data.confirm.trim() !== t.name.trim()) return apiError(c, 422, "confirm", "اكتب اسم العميل كما هو للتأكيد");
    await wipeTenant(c, t.id, c.get("session").username);
    await audit(c.env.DB, T(c), c.get("session").username, "tenant.deleted", String(t.id), { name: t.name });
    return c.json({ ok: true });
  });

  owner.get("/plans", async (c) => c.json(await listPlans(c.env.DB)));
  // Card payments (Moyasar), newest first, with the paid total.
  owner.get("/card-payments", async (c) => {
    const rows = await all(
      c.env.DB,
      `SELECT k.id, k.tenant_id, t.name AS tenant_name, k.plan_id, p.name AS plan_name, k.days, k.amount, k.status, k.invoice_id, k.paid_at, k.created_at
         FROM card_payments k LEFT JOIN tenants t ON t.id = k.tenant_id LEFT JOIN plans p ON p.id = k.plan_id
        ORDER BY k.id DESC LIMIT 200`,
    );
    const total = await first<{ n: number; sum: number | null }>(c.env.DB, "SELECT COUNT(*) AS n, SUM(amount) AS sum FROM card_payments WHERE status = 'paid'");
    return c.json({ enabled: cardEnabled(c.env), test_mode: isTestKey(c.env), payments: rows, paid_count: total?.n ?? 0, paid_total: (total?.sum ?? 0) / 100 });
  });
  // Message top-up packs, their settings (incl. the out-of-messages window) and recent sales.
  owner.get("/topups", async (c) => {
    const since = Date.now() - 30 * 86_400_000;
    const [packs, settings, sales, totals] = await Promise.all([
      allPacks(c.env.DB),
      topupSettings(c.env.DB),
      all(
        c.env.DB,
        `SELECT m.id, m.tenant_id, t.name AS tenant_name, m.messages, m.amount, m.source, m.created_by, m.created_at
           FROM message_credits m LEFT JOIN tenants t ON t.id = m.tenant_id ORDER BY m.id DESC LIMIT 100`,
      ),
      all<{ pack_id: number; n: number }>(c.env.DB, "SELECT pack_id, COUNT(*) AS n FROM message_credits WHERE source IN ('card', 'manual') AND created_at > ? GROUP BY pack_id", since),
    ]);
    const sold = Object.fromEntries(totals.map((r) => [r.pack_id, r.n]));
    return c.json({ card: cardEnabled(c.env), packs: packs.map((p) => ({ ...p, sold_30d: sold[p.id] ?? 0 })), settings, sales, plans: await listPlans(c.env.DB) });
  });
  const packSchema = z.object({
    messages: z.number().int().min(100).max(10_000_000),
    price: z.number().min(1).max(100_000),
    badge: z.string().trim().max(30).nullable().optional(),
    plan_ids: z.array(z.string().max(20)).max(20).nullable().optional(),
    active: z.boolean().optional(),
    sort: z.number().int().min(0).max(1000).optional(),
  });
  owner.post("/topups/packs", async (c) => {
    const p = await parseBody(c, packSchema);
    if (!p.ok) return p.res;
    const now = Date.now();
    const d = p.data;
    const r = await run(
      c.env.DB,
      "INSERT INTO topup_packs (messages, price_halalas, badge, plan_ids, active, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      d.messages, Math.round(d.price * 100), d.badge || null, d.plan_ids?.length ? JSON.stringify(d.plan_ids) : null, d.active === false ? 0 : 1, d.sort ?? 0, now, now,
    );
    await audit(c.env.DB, T(c), c.get("session").username, "topup.pack_created", String(r.meta.last_row_id), d);
    return c.json({ ok: true, id: Number(r.meta.last_row_id) });
  });
  owner.put("/topups/packs/:id", async (c) => {
    const p = await parseBody(c, packSchema);
    if (!p.ok) return p.res;
    const d = p.data;
    const r = await run(
      c.env.DB,
      "UPDATE topup_packs SET messages = ?, price_halalas = ?, badge = ?, plan_ids = ?, active = ?, sort = ?, updated_at = ? WHERE id = ?",
      d.messages, Math.round(d.price * 100), d.badge || null, d.plan_ids?.length ? JSON.stringify(d.plan_ids) : null, d.active === false ? 0 : 1, d.sort ?? 0, Date.now(), idParam(c),
    );
    if (!r.meta.changes) return apiError(c, 404, "not_found", "الحزمة غير موجودة");
    await audit(c.env.DB, T(c), c.get("session").username, "topup.pack_updated", c.req.param("id"), d);
    return c.json({ ok: true });
  });
  owner.delete("/topups/packs/:id", async (c) => {
    const r = await run(c.env.DB, "DELETE FROM topup_packs WHERE id = ?", idParam(c));
    if (!r.meta.changes) return apiError(c, 404, "not_found", "الحزمة غير موجودة");
    await audit(c.env.DB, T(c), c.get("session").username, "topup.pack_deleted", c.req.param("id"));
    return c.json({ ok: true });
  });
  owner.put("/topups/settings", async (c) => {
    const p = await parseBody(
      c,
      z.object({
        max_per_cycle: z.number().int().min(0).max(100),
        show_at_pct: z.number().int().min(50).max(100),
        alert_steps: z.array(z.number().int().min(50).max(99)).max(10).optional(),
        popup: z.object({
          show_at: z.number().int().min(50).max(100).optional(),
          delay_min: z.number().int().min(0).max(240).optional(),
          enabled: z.boolean(),
          title: z.string().trim().min(2).max(80),
          body: z.string().trim().min(2).max(400),
          cta: z.string().trim().min(2).max(30),
          cancel: z.string().trim().min(2).max(20),
          icon: z.string().max(200_000, "الصورة كبيرة — اختر صورة أصغر").regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "صيغة الصورة غير مدعومة").nullable().optional(),
        }),
      }),
    );
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, OWNER_TENANT, "topup_settings", topupSettingsOf(p.data));
    await audit(c.env.DB, T(c), c.get("session").username, "topup.settings", undefined, p.data);
    return c.json({ ok: true });
  });
  // Add messages to (or take them off) one customer's current cycle.
  owner.post("/tenants/:id/credits", async (c) => {
    const p = await parseBody(c, z.object({ messages: z.number().int().min(-10_000_000).max(10_000_000).refine((v) => v !== 0, "اكتب عدد الرسائل") }));
    if (!p.ok) return p.res;
    const t = await first<{ id: number; is_owner: number }>(c.env.DB, "SELECT id, is_owner FROM tenants WHERE id = ?", idParam(c));
    if (!t || t.is_owner) return apiError(c, 404, "not_found", "العميل غير موجود");
    const e = await getEntitlement(c.env.DB, t.id);
    if (!e.active || e.limits.monthly_messages === null) return apiError(c, 409, "no_limit", "العميل ما عنده باقة فعّالة بحد رسائل");
    if (e.limits.monthly_messages + p.data.messages < 0) return apiError(c, 422, "too_low", `أقصى إنقاص الحين ${e.limits.monthly_messages.toLocaleString("en-US")} رسالة`);
    await applyTopup(c.env, { tenantId: t.id, messages: p.data.messages, actor: c.get("session").username });
    return c.json({ ok: true, limit: e.limits.monthly_messages + p.data.messages });
  });

  // Offers (side box with a countdown).
  const offerSchema = z
    .object({
      title: z.string().trim().min(2).max(60),
      body: z.string().trim().max(200).nullable().optional(),
      cta: z.string().trim().max(24).nullable().optional(),
      link: z.string().trim().max(300).refine(isOfferLink, "رابط غير مسموح"),
      theme: z.string().refine((v) => v in OFFER_THEMES, "تصميم غير معروف"),
      icon: z.string().trim().max(8).nullable().optional(),
      starts_at: z.number().int().nullable().optional(),
      ends_at: z.number().int(),
      audience: z.enum(["all", "tenants", "plans", "except_plans"]),
      tenant_ids: z.array(z.number().int().positive()).max(500).optional(),
      plan_ids: z.array(z.string().max(20)).max(20).optional(),
      discount_pct: z.number().int().min(1).max(90).nullable().optional(),
      discount_plans: z.array(z.string().max(20)).max(20).nullable().optional(),
      discount_scope: z.enum(["plans", "topups", "both"]).optional(),
      active: z.boolean().optional(),
    })
    .refine((d) => d.audience !== "tenants" || (d.tenant_ids?.length ?? 0) > 0, { message: "اختر عميل واحد على الأقل", path: ["tenant_ids"] })
    .refine((d) => !["plans", "except_plans"].includes(d.audience) || (d.plan_ids?.length ?? 0) > 0, { message: "اختر باقة واحدة على الأقل", path: ["plan_ids"] })
    .refine((d) => !d.starts_at || d.starts_at < d.ends_at, { message: "وقت الانتهاء لازم يكون بعد البداية", path: ["ends_at"] });
  const offerValues = (d: z.infer<typeof offerSchema>) => [
    d.title, d.body || null, d.cta || null, d.link, d.theme, d.icon || null, d.starts_at ?? null, d.ends_at, d.audience,
    d.audience === "tenants" ? JSON.stringify(d.tenant_ids ?? []) : null, d.active === false ? 0 : 1,
    ["plans", "except_plans"].includes(d.audience) ? JSON.stringify(d.plan_ids ?? []) : null,
    d.discount_pct ?? null, d.discount_pct && d.discount_plans?.length ? JSON.stringify(d.discount_plans) : null,
    d.discount_scope ?? "plans",
  ];
  owner.get("/offers", async (c) => c.json({ offers: await listOffers(c.env.DB), themes: OFFER_THEMES }));
  owner.get("/auto-offer", async (c) => {
    const made = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM offers WHERE auto_key IS NOT NULL");
    return c.json({ rule: await autoOfferRule(c.env.DB), made: made?.n ?? 0 });
  });
  owner.get("/auto-offer/log", async (c) => c.json(await autoOfferLog(c.env.DB)));
  owner.get("/renew-offer", async (c) => c.json({ rule: await renewOfferRule(c.env.DB) }));
  owner.put("/renew-offer", async (c) => {
    const p = await parseBody(
      c,
      z.object({
        enabled: z.boolean(),
        days_before: z.number().int().min(1).max(30),
        pct: z.number().int().min(1).max(90),
        hours: z.number().int().min(1).max(720),
        title: z.string().trim().min(2).max(60),
        body: z.string().trim().max(200),
        theme: z.string().refine((v) => v in OFFER_THEMES, "تصميم غير معروف"),
      }),
    );
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, OWNER_TENANT, "auto_renew_offer", p.data);
    await audit(c.env.DB, T(c), c.get("session").username, "offer.renew_rule", undefined, p.data);
    return c.json({ ok: true });
  });
  owner.put("/auto-offer", async (c) => {
    const p = await parseBody(
      c,
      z.object({
        enabled: z.boolean(),
        max_left: z.number().int().min(0).max(100_000),
        min_days: z.number().int().min(1).max(365),
        pct: z.number().int().min(1).max(90),
        scope: z.enum(["topups", "both"]),
        hours: z.number().int().min(1).max(720),
        title: z.string().trim().min(2).max(60),
        body: z.string().trim().max(200),
        theme: z.string().refine((v) => v in OFFER_THEMES, "تصميم غير معروف"),
      }),
    );
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, OWNER_TENANT, "auto_low_messages_offer", p.data);
    await audit(c.env.DB, T(c), c.get("session").username, "offer.auto_rule", undefined, p.data);
    return c.json({ ok: true });
  });
  owner.get("/offer-templates", async (c) => c.json({ templates: await getSetting<OfferTemplate[]>(c.env.DB, OWNER_TENANT, "offer_templates", DEFAULT_OFFER_TEMPLATES), defaults: DEFAULT_OFFER_TEMPLATES }));
  owner.put("/offer-templates", async (c) => {
    const p = await parseBody(
      c,
      z.array(
        z.object({
          label: z.string().trim().min(1).max(40),
          title: z.string().trim().min(2).max(60),
          body: z.string().trim().max(200),
          cta: z.string().trim().max(24),
          link: z.string().trim().max(300).refine(isOfferLink, "رابط غير مسموح"),
          theme: z.string().refine((v) => v in OFFER_THEMES, "تصميم غير معروف"),
          icon: z.string().trim().max(8),
          days: z.number().int().min(1).max(90),
        }),
      ).max(40),
    );
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, OWNER_TENANT, "offer_templates", p.data);
    return c.json({ ok: true });
  });
  owner.get("/offers/:id/stats", async (c) => {
    const st = await offerStats(c.env.DB, idParam(c) ?? 0);
    return st ? c.json(st) : apiError(c, 404, "not_found", "العرض غير موجود");
  });
  owner.post("/offers", async (c) => {
    const p = await parseBody(c, offerSchema);
    if (!p.ok) return p.res;
    const now = Date.now();
    const r = await run(
      c.env.DB,
      "INSERT INTO offers (title, body, cta, link, theme, icon, starts_at, ends_at, audience, tenant_ids, active, plan_ids, discount_pct, discount_plans, discount_scope, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ...offerValues(p.data), now, now,
    );
    await audit(c.env.DB, T(c), c.get("session").username, "offer.created", String(r.meta.last_row_id), { title: p.data.title, audience: p.data.audience });
    return c.json({ ok: true, id: Number(r.meta.last_row_id) });
  });
  owner.put("/offers/:id", async (c) => {
    const p = await parseBody(c, offerSchema);
    if (!p.ok) return p.res;
    const r = await run(
      c.env.DB,
      "UPDATE offers SET title = ?, body = ?, cta = ?, link = ?, theme = ?, icon = ?, starts_at = ?, ends_at = ?, audience = ?, tenant_ids = ?, active = ?, plan_ids = ?, discount_pct = ?, discount_plans = ?, discount_scope = ?, updated_at = ? WHERE id = ?",
      ...offerValues(p.data), Date.now(), idParam(c),
    );
    if (!r.meta.changes) return apiError(c, 404, "not_found", "العرض غير موجود");
    await audit(c.env.DB, T(c), c.get("session").username, "offer.updated", c.req.param("id"), { title: p.data.title });
    return c.json({ ok: true });
  });
  owner.delete("/offers/:id", async (c) => {
    const r = await run(c.env.DB, "DELETE FROM offers WHERE id = ?", idParam(c));
    if (!r.meta.changes) return apiError(c, 404, "not_found", "العرض غير موجود");
    await run(c.env.DB, "DELETE FROM offer_events WHERE offer_id = ?", idParam(c));
    await audit(c.env.DB, T(c), c.get("session").username, "offer.deleted", c.req.param("id"));
    return c.json({ ok: true });
  });

  // Payments report (the owner's PDF): paid card payments in a period, split by kind, plan, pack, offer, month, customer.
  owner.get("/payments-report", async (c) => {
    const days = Math.max(0, Math.min(3650, Number(c.req.query("days")) || 0));
    // A custom range: whole days (Riyadh) from–to, inclusive. Otherwise the last N days (0 = all time).
    const dayMs = (v: string | undefined, end: boolean) => {
      if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
      const t = Date.parse(`${v}T00:00:00+03:00`);
      return Number.isFinite(t) ? t + (end ? 86_400_000 - 1 : 0) : null;
    };
    const fromDay = dayMs(c.req.query("from"), false);
    const toDay = dayMs(c.req.query("to"), true);
    const ranged = fromDay !== null || toDay !== null;
    const to = ranged ? toDay ?? Date.now() : Date.now();
    const from = ranged ? fromDay ?? 0 : days ? to - days * 86_400_000 : 0;
    if (from > to) return apiError(c, 400, "bad_range", "تاريخ البداية بعد تاريخ النهاية");
    // Costs the owner enters before generating: the gateway's fee (a percentage plus a fixed amount per payment)
    // and VAT. Prices are VAT-inclusive, so the VAT inside a payment is amount × vat / (100 + vat).
    const num = (k: string, max: number) => Math.max(0, Math.min(max, Number(c.req.query(k)) || 0));
    const fees = { fee_pct: num("fee_pct", 50), fee_fixed: num("fee_fixed", 100), vat_pct: num("vat_pct", 50) };
    const rows = await all<{
      id: number; tenant_id: number; tenant_name: string | null; plan_id: string; plan_name: string | null; amount: number; paid_at: number;
      upgrade_id: number | null; topup_messages: number | null; offer_id: number | null; offer_title: string | null; offer_pct: number | null;
    }>(
      c.env.DB,
      `SELECT k.id, k.tenant_id, t.name AS tenant_name, k.plan_id, p.name AS plan_name, k.amount, k.paid_at, k.upgrade_id, k.topup_messages,
              k.offer_id, o.title AS offer_title, o.discount_pct AS offer_pct
         FROM card_payments k LEFT JOIN tenants t ON t.id = k.tenant_id LEFT JOIN plans p ON p.id = k.plan_id LEFT JOIN offers o ON o.id = k.offer_id
        WHERE k.status = 'paid' AND k.paid_at >= ? AND k.paid_at <= ? ORDER BY k.paid_at DESC`,
      from, to,
    );
    const other = await all<{ status: string; n: number }>(c.env.DB, "SELECT status, COUNT(*) AS n FROM card_payments WHERE status != 'paid' AND created_at >= ? AND created_at <= ? GROUP BY status", from, to);
    const kindOf = (r: (typeof rows)[number]) => (r.topup_messages ? "topup" : r.upgrade_id ? "upgrade" : "plan");
    const sar = (h: number) => Math.round(h) / 100;
    const group = <K extends string | number>(key: (r: (typeof rows)[number]) => K | null, label: (r: (typeof rows)[number]) => string) => {
      const m = new Map<K, { key: K; label: string; count: number; revenue: number }>();
      for (const r of rows) {
        const k = key(r);
        if (k === null) continue;
        const g = m.get(k) ?? { key: k, label: label(r), count: 0, revenue: 0 };
        g.count++;
        g.revenue += r.amount;
        m.set(k, g);
      }
      return [...m.values()].map((g) => ({ ...g, revenue: sar(g.revenue) })).sort((a, b) => b.revenue - a.revenue || b.count - a.count);
    };
    const month = (ms: number) => new Date(ms + 3 * 3_600_000).toISOString().slice(0, 7);
    // Per payment, in halalas: the VAT inside it, the gateway fee, and what is left.
    const split = (h: number) => {
      const vat = (h * fees.vat_pct) / (100 + fees.vat_pct);
      const fee = Math.min(h, (h * fees.fee_pct) / 100 + fees.fee_fixed * 100);
      return { vat, fee, net: h - vat - fee };
    };
    const sum = (k: "vat" | "fee" | "net") => sar(rows.reduce((x, r) => x + split(r.amount)[k], 0));
    return c.json({
      from, to, days: ranged ? 0 : days, ranged, fees, test_mode: isTestKey(c.env),
      total: { count: rows.length, revenue: sar(rows.reduce((x, r) => x + r.amount, 0)), customers: new Set(rows.map((r) => r.tenant_id)).size, vat: sum("vat"), fee: sum("fee"), net: sum("net") },
      by_kind: group(kindOf, (r) => ({ plan: "اشتراك باقة", upgrade: "ترقية", topup: "رسائل إضافية" })[kindOf(r)]),
      by_plan: group((r) => (kindOf(r) === "topup" ? null : r.plan_id), (r) => r.plan_name ?? r.plan_id),
      by_pack: group((r) => r.topup_messages ?? null, (r) => `${(r.topup_messages ?? 0).toLocaleString("en-US")} رسالة`),
      by_offer: group((r) => r.offer_id ?? null, (r) => `${r.offer_title ?? `عرض #${r.offer_id}`}${r.offer_pct ? ` (−${r.offer_pct}%)` : ""}`),
      without_offer: rows.filter((r) => !r.offer_id).length,
      by_month: group((r) => month(r.paid_at), (r) => month(r.paid_at)).sort((a, b) => String(a.key).localeCompare(String(b.key))),
      by_customer: group((r) => r.tenant_id, (r) => r.tenant_name ?? `#${r.tenant_id}`).slice(0, 10),
      not_paid: Object.fromEntries(other.map((o) => [o.status, o.n])),
      payments: rows.map((r) => ({
        id: r.id, at: r.paid_at, customer: r.tenant_name ?? `#${r.tenant_id}`, kind: kindOf(r),
        what: r.topup_messages ? `${r.topup_messages.toLocaleString("en-US")} رسالة إضافية` : r.upgrade_id ? `ترقية إلى ${r.plan_name ?? r.plan_id}` : `باقة ${r.plan_name ?? r.plan_id}`,
        amount: sar(r.amount), offer: r.offer_id ? r.offer_title ?? `#${r.offer_id}` : null,
        vat: sar(split(r.amount).vat), fee: sar(split(r.amount).fee), net: sar(split(r.amount).net),
      })),
    });
  });

  // Deletes the whole payments record (the report's source). Needs the owner's own password. Payments started in
  // the last two hours stay, so a customer paying right now still gets activated when the gateway confirms.
  owner.post("/payments/delete-all", async (c) => {
    const p = await parseBody(c, z.object({ password: z.string().min(1).max(200) }));
    if (!p.ok) return p.res;
    const s = c.get("session");
    if (!(await rateLimit(c.env.DB, `payments_delete:${s.user_id}`, 5, 15 * 60_000))) return apiError(c, 429, "rate_limited", "محاولات كثيرة، حاول بعد شوي");
    const u = await first<{ password_hash: string }>(c.env.DB, "SELECT password_hash FROM admin_users WHERE id = ?", s.user_id);
    if (!u || !(await verifyPassword(p.data.password, u.password_hash, c.env.PASSWORD_PEPPER))) return apiError(c, 403, "wrong_password", "كلمة المرور غير صحيحة");
    const keepFrom = Date.now() - 2 * 3_600_000;
    const r = await run(c.env.DB, "DELETE FROM card_payments WHERE NOT (status = 'initiated' AND created_at >= ?)", keepFrom);
    const deleted = r.meta.changes ?? 0;
    await audit(c.env.DB, T(c), s.username, "payments.deleted_all", String(deleted));
    return c.json({ ok: true, deleted });
  });

  // Upgrades (automatic), newest first: who moved from which plan to which, the usage then and the amount paid.
  owner.get("/upgrades", async (c) => {
    const rows = await all<any>(
      c.env.DB,
      `SELECT u.*, t.name AS tenant_name, f.name AS from_name, p.name AS to_name
         FROM plan_upgrades u LEFT JOIN tenants t ON t.id = u.tenant_id LEFT JOIN plans f ON f.id = u.from_plan LEFT JOIN plans p ON p.id = u.to_plan
        WHERE u.status IN ('paid', 'done') ORDER BY u.id DESC LIMIT 100`,
    );
    return c.json({ enabled: cardEnabled(c.env), upgrades: rows });
  });
  owner.put("/plans/:pid", async (c) => {
    const pid = c.req.param("pid");
    if (!(await first(c.env.DB, "SELECT 1 FROM plans WHERE id = ?", pid))) return apiError(c, 404, "not_found", "الباقة غير موجودة");
    const p = await parseBody(c, planUpdateSchema);
    if (!p.ok) return p.res;
    const currency = p.data.price_currency ?? "SAR";
    const period = p.data.price_period ?? "month";
    const free = !!p.data.free;
    // A free plan has no amount: its price is the owner's text (default «مجاناً»), without a currency.
    const amount = free ? null : p.data.price_amount ?? null;
    // A structured price wins; otherwise the free-text label (or nothing → "تواصل معنا").
    const label = free ? p.data.price_label?.trim() || "مجاناً" : amount !== null ? formatPrice(amount, currency, period) : (p.data.price_label ?? null);
    // The card price is the plan's own price (SAR); a free plan has none.
    const card = null;
    const before = amount !== null && p.data.price_before ? p.data.price_before : null;
    await run(
      c.env.DB,
      "UPDATE plans SET name = ?, price_label = ?, price_amount = ?, price_before = ?, price_currency = ?, price_period = ?, card_price_halalas = ?, description = ?, limits = ?, active = ?, free = ?, updated_at = ? WHERE id = ?",
      p.data.name, label, amount, free ? null : before, currency, period, card, p.data.description ?? null, JSON.stringify(p.data.limits), p.data.active ? 1 : 0, free ? 1 : 0, Date.now(), pid,
    );
    await audit(c.env.DB, T(c), c.get("session").username, "plan.updated", pid);
    return c.json({ ok: true });
  });

  // Fixed activation codes (a name the owner picks, many people, once each).
  owner.get("/fixed-codes", async (c) => c.json(await listFixedCodes(c.env.DB)));
  owner.post("/fixed-codes", async (c) => {
    const p = await parseBody(
      c,
      z.object({
        code: z.string().trim().min(3).max(30),
        plan_ids: z.array(z.string().max(20)).min(1).max(20),
        days: z.number().int().min(1).max(3650).nullable().optional(),
        expires_at: z.number().int().positive().nullable().optional(),
        max_uses: z.number().int().min(1).max(1_000_000).nullable().optional(),
        note: z.string().trim().max(120).nullable().optional(),
      }),
    );
    if (!p.ok) return p.res;
    const code = normCode(p.data.code);
    if (code.length < 3) return apiError(c, 422, "validation", "الكود: 3 حروف إنجليزية أو أرقام على الأقل");
    // Not in the one-person code format (XXXX-XXXX-XXXX, or the old HSN-…), so the two kinds never look alike.
    if (code.startsWith("HSN") || /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) return apiError(c, 422, "validation", "اختر اسم للكود (مثل RAMADAN) — شكل XXXX-XXXX-XXXX محجوز لأكواد الشخص الواحد");
    if ((await first(c.env.DB, "SELECT 1 FROM fixed_codes WHERE code = ?", code)) || (await first(c.env.DB, "SELECT 1 FROM sub_coupons WHERE code = ?", code)))
      return apiError(c, 409, "exists", "الاسم مستخدم لكود ثاني (تفعيل أو خصم) — اختر اسم ثاني");
    for (const pid of p.data.plan_ids) if (!(await first(c.env.DB, "SELECT 1 FROM plans WHERE id = ?", pid))) return apiError(c, 422, "validation", "باقة غير موجودة");
    await run(
      c.env.DB,
      "INSERT INTO fixed_codes (code, plan_ids, days, expires_at, max_uses, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      code,
      JSON.stringify(p.data.plan_ids),
      p.data.days ?? null,
      p.data.expires_at ?? null,
      p.data.max_uses ?? null,
      p.data.note ?? null,
      Date.now(),
    );
    await audit(c.env.DB, T(c), c.get("session").username, "fixed_code.created", code, { plans: p.data.plan_ids, days: p.data.days ?? null, max_uses: p.data.max_uses ?? null });
    return c.json({ ok: true, code });
  });
  owner.put("/fixed-codes/:id", async (c) => {
    const p = await parseBody(c, z.object({ active: z.boolean() }));
    if (!p.ok) return p.res;
    await run(c.env.DB, "UPDATE fixed_codes SET active = ? WHERE id = ?", p.data.active ? 1 : 0, idParam(c));
    return c.json({ ok: true });
  });
  owner.delete("/fixed-codes/:id", async (c) => {
    await run(c.env.DB, "DELETE FROM fixed_codes WHERE id = ?", idParam(c));
    await audit(c.env.DB, T(c), c.get("session").username, "fixed_code.deleted", String(idParam(c)));
    return c.json({ ok: true });
  });
  owner.get("/codes", async (c) =>
    c.json(
      await all(
        c.env.DB,
        `SELECT a.id, a.hint, a.plan_id, p.name AS plan_name, a.days, a.note, a.created_at, a.used_at, a.revoked_at, a.used_by_tenant,
                COALESCE(t.name, a.used_by_name) AS used_by, a.used_by_username, (t.id IS NOT NULL) AS customer_exists,
                t.plan_expires_at AS customer_expires_at
           FROM activation_codes a LEFT JOIN plans p ON p.id = a.plan_id LEFT JOIN tenants t ON t.id = a.used_by_tenant
          ORDER BY a.id DESC LIMIT 300`,
      ),
    ),
  );
  owner.post("/codes", async (c) => {
    const p = await parseBody(c, z.object({ plan_id: z.string().max(20), days: z.number().int().min(1).max(3650), count: z.number().int().min(1).max(50).default(1), note: z.string().trim().max(200).optional() }));
    if (!p.ok) return p.res;
    if (!(await first(c.env.DB, "SELECT 1 FROM plans WHERE id = ?", p.data.plan_id))) return apiError(c, 422, "validation", "باقة غير موجودة");
    const now = Date.now();
    const codes: string[] = [];
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < p.data.count; i++) {
      const code = newCode();
      codes.push(code);
      stmts.push(
        c.env.DB.prepare("INSERT INTO activation_codes (code_hash, hint, plan_id, days, note, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(await codeHash(code), code.slice(-4), p.data.plan_id, p.data.days, p.data.note ?? null, now),
      );
    }
    await c.env.DB.batch(stmts);
    await audit(c.env.DB, T(c), c.get("session").username, "codes.created", p.data.plan_id, { count: p.data.count, days: p.data.days });
    // The codes themselves are returned once and never stored.
    return c.json({ codes });
  });
  owner.post("/codes/:cid/revoke", async (c) => {
    const cid = Number(c.req.param("cid"));
    const r = await run(c.env.DB, "UPDATE activation_codes SET revoked_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL", Date.now(), cid);
    if (!r.meta.changes) return apiError(c, 409, "not_revocable", "الكود مستخدم أو ملغى مسبقًا");
    await audit(c.env.DB, T(c), c.get("session").username, "codes.revoked", String(cid));
    return c.json({ ok: true });
  });
  // Removes a code from the list (any state). A used code's subscription stays as it is.
  owner.delete("/codes/:cid", async (c) => {
    const cid = Number(c.req.param("cid"));
    const r = await run(c.env.DB, "DELETE FROM activation_codes WHERE id = ?", cid);
    if (!r.meta.changes) return apiError(c, 404, "not_found", "الكود غير موجود");
    await audit(c.env.DB, T(c), c.get("session").username, "codes.deleted", String(cid));
    return c.json({ ok: true });
  });

  // The login page banner images (data: URLs resized in the browser; null = back to the default design).
  owner.put("/login-banner", async (c) => {
    const p = await parseBody(c, z.object({
      variant: z.enum(["desktop", "mobile"]).default("desktop"),
      image: z.string().max(1_400_000, "الصورة كبيرة — اختر صورة أصغر").regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "صيغة الصورة غير مدعومة").nullable(),
    }));
    if (!p.ok) return p.res;
    const key = p.data.variant === "mobile" ? "login_banner_mobile" : "login_banner";
    await setSetting(c.env.DB, OWNER_TENANT, key, p.data.image ?? "");
    await setSetting(c.env.DB, OWNER_TENANT, `${key}_at`, p.data.image ? Date.now() : 0);
    return c.json({ ok: true });
  });
  // Banner texts and logo (null texts = the default texts).
  owner.put("/branding", async (c) => {
    const p = await parseBody(c, brandingSchema);
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, OWNER_TENANT, "login_texts", p.data.texts);
    await setSetting(c.env.DB, OWNER_TENANT, "login_logo", p.data.logo ?? "");
    if (p.data.app_icon !== undefined) await setSetting(c.env.DB, OWNER_TENANT, "login_app_icon", p.data.app_icon ?? "");
    return c.json({ ok: true });
  });
  // The highlighted plan and its badge text (plan_id null = no badge).
  owner.put("/featured-plan", async (c) => {
    const p = await parseBody(c, featuredSchema);
    if (!p.ok) return p.res;
    if (p.data.plan_id && !(await first(c.env.DB, "SELECT 1 FROM plans WHERE id = ?", p.data.plan_id))) return apiError(c, 422, "validation", "باقة غير موجودة");
    await setSetting(c.env.DB, OWNER_TENANT, "featured_plan", p.data);
    return c.json({ ok: true });
  });

  // The order of the plan points everywhere they are listed.
  owner.put("/feature-order", async (c) => {
    const p = await parseBody(c, featureOrderSchema);
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, OWNER_TENANT, "feature_order", orderFeatures(p.data.order));
    return c.json({ ok: true });
  });

  // ---- Transfer receipts: review (approve = activate / add messages, reject = with a reason)
  owner.get("/manual-payments/report", async (c) => {
    const to = Number(c.req.query("to")) || Date.now();
    const from = Number(c.req.query("from")) || 0;
    // from = 0 is «كل الفترة»; the list is capped at 5,000 receipts.
    if (from < 0 || to <= from) return apiError(c, 422, "invalid_range", "الفترة غير صحيحة");
    return c.json({ from, to, receipts: await receiptsReport(c.env.DB, from, to) });
  });
  owner.get("/manual-payments", async (c) => {
    const status = c.req.query("status") === "done" ? "done" : "pending";
    const [rows, pending, rates] = await Promise.all([receiptsForOwner(c.env.DB, status), first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM manual_payments m JOIN tenants t ON t.id = m.tenant_id WHERE m.status = 'pending' AND m.owner_deleted_at IS NULL"), lastRates(c.env.DB)]);
    return c.json({ receipts: rows, pending: pending?.n ?? 0, rates });
  });
  owner.get("/manual-payments/:id/file", async (c) => {
    const m = await first<{ file_key: string; file_mime: string }>(c.env.DB, "SELECT file_key, file_mime FROM manual_payments WHERE id = ? AND file_key != ''", Number(c.req.param("id")) || 0);
    const obj = m && c.env.MEDIA ? await c.env.MEDIA.get(m.file_key) : null;
    if (!obj) return c.text("not found", 404);
    return new Response(obj.body, { headers: { "Content-Type": m!.file_mime, "Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } });
  });
  const paidSchema = z.object({ currency: z.enum(PAID_CURRENCIES), amount: z.number().positive().max(1e12), rate: z.number().positive().max(1e7).nullish() });
  owner.post("/manual-payments/:id/approve", async (c) => {
    const p = await parseBody(c, z.object({ paid: paidSchema.nullish() }));
    if (!p.ok) return p.res;
    try {
      await approveReceipt(c.env, Number(c.req.param("id")) || 0, c.get("session").username, Date.now(), p.data.paid ?? null);
      return c.json({ ok: true });
    } catch (e) {
      if (e instanceof ManualPayError) return apiError(c, e.status as any, e.code, e.message);
      throw e;
    }
  });
  owner.put("/manual-payments/:id/paid", async (c) => {
    const p = await parseBody(c, paidSchema);
    if (!p.ok) return p.res;
    try {
      await setReceiptPaid(c.env, Number(c.req.param("id")) || 0, p.data, c.get("session").username);
      return c.json({ ok: true });
    } catch (e) {
      if (e instanceof ManualPayError) return apiError(c, e.status as any, e.code, e.message);
      throw e;
    }
  });
  owner.delete("/manual-payments/:id", async (c) => {
    try {
      await deleteReceipt(c.env, Number(c.req.param("id")) || 0, c.get("session").username);
      return c.json({ ok: true });
    } catch (e) {
      if (e instanceof ManualPayError) return apiError(c, e.status as any, e.code, e.message);
      throw e;
    }
  });
  owner.post("/manual-payments/:id/reject", async (c) => {
    const p = await parseBody(c, z.object({ reason: z.string().trim().min(3, "اكتب سبب الرفض — يوصل للعميل").max(300) }));
    if (!p.ok) return p.res;
    try {
      await rejectReceipt(c.env, Number(c.req.param("id")) || 0, p.data.reason, c.get("session").username);
      return c.json({ ok: true });
    } catch (e) {
      if (e instanceof ManualPayError) return apiError(c, e.status as any, e.code, e.message);
      throw e;
    }
  });
  // Who sees the transfer methods: by number (auto), always (on), never (off).
  owner.put("/tenants/:tid/manual-pay", async (c) => {
    const p = await parseBody(c, z.object({ mode: z.enum(MANUAL_MODES as [string, ...string[]]) }));
    if (!p.ok) return p.res;
    const r = await run(c.env.DB, "UPDATE tenants SET manual_pay = ?, updated_at = ? WHERE id = ? AND is_owner = 0", p.data.mode, Date.now(), Number(c.req.param("tid")) || 0);
    if (!r.meta.changes) return apiError(c, 404, "not_found", "العميل غير موجود");
    await audit(c.env.DB, T(c), c.get("session").username, "tenant.manual_pay", c.req.param("tid"), { mode: p.data.mode });
    return c.json({ ok: true });
  });
  // Opens them at once for every current customer still on «by number» (the owner's existing customers).
  owner.post("/manual-pay/open-all", async (c) => {
    const r = await run(c.env.DB, "UPDATE tenants SET manual_pay = 'on', updated_at = ? WHERE is_owner = 0 AND manual_pay = 'auto'", Date.now());
    await audit(c.env.DB, T(c), c.get("session").username, "tenant.manual_pay_all", "on", { count: r.meta.changes ?? 0 });
    return c.json({ ok: true, count: r.meta.changes ?? 0 });
  });

  // ---- Payment methods (banks / wallets and their accounts), shown to buyers
  owner.get("/payment-methods", async (c) => c.json(await listPaymentMethods(c.env.DB)));
  owner.post("/payment-providers", async (c) => {
    const p = await parseBody(c, paymentProviderSchema);
    if (!p.ok) return p.res;
    const max = await first<{ m: number | null }>(c.env.DB, "SELECT MAX(sort) AS m FROM payment_providers");
    const row = await first<{ id: number }>(c.env.DB, "INSERT INTO payment_providers (name, kind, logo, sort, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id", p.data.name, p.data.kind, p.data.logo ?? null, (max?.m ?? 0) + 1, Date.now());
    return c.json({ ok: true, id: row!.id });
  });
  owner.put("/payment-providers/:pid", async (c) => {
    const p = await parseBody(c, paymentProviderSchema);
    if (!p.ok) return p.res;
    const r = await run(c.env.DB, "UPDATE payment_providers SET name = ?, kind = ?, logo = ? WHERE id = ?", p.data.name, p.data.kind, p.data.logo ?? null, Number(c.req.param("pid")));
    if (!r.meta.changes) return apiError(c, 404, "not_found", "غير موجود");
    return c.json({ ok: true });
  });
  owner.post("/payment-providers/:pid/move", async (c) => {
    const p = await parseBody(c, z.object({ dir: z.enum(["up", "down"]) }));
    if (!p.ok) return p.res;
    const rows = await all<{ id: number }>(c.env.DB, "SELECT id FROM payment_providers ORDER BY sort, id");
    const i = rows.findIndex((r) => r.id === Number(c.req.param("pid")));
    const j = p.data.dir === "up" ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= rows.length) return c.json({ ok: true });
    [rows[i], rows[j]] = [rows[j], rows[i]];
    await c.env.DB.batch(rows.map((r, k) => c.env.DB.prepare("UPDATE payment_providers SET sort = ? WHERE id = ?").bind(k + 1, r.id)));
    return c.json({ ok: true });
  });
  owner.delete("/payment-providers/:pid", async (c) => {
    const pid = Number(c.req.param("pid"));
    await c.env.DB.batch([c.env.DB.prepare("DELETE FROM payment_accounts WHERE provider_id = ?").bind(pid), c.env.DB.prepare("DELETE FROM payment_providers WHERE id = ?").bind(pid)]);
    return c.json({ ok: true });
  });
  owner.post("/payment-providers/:pid/accounts", async (c) => {
    const pid = Number(c.req.param("pid"));
    if (!(await first(c.env.DB, "SELECT 1 FROM payment_providers WHERE id = ?", pid))) return apiError(c, 404, "not_found", "غير موجود");
    const p = await parseBody(c, paymentAccountSchema);
    if (!p.ok) return p.res;
    const max = await first<{ m: number | null }>(c.env.DB, "SELECT MAX(sort) AS m FROM payment_accounts WHERE provider_id = ?", pid);
    const row = await first<{ id: number }>(c.env.DB, "INSERT INTO payment_accounts (provider_id, holder, number, currency, note, sort) VALUES (?, ?, ?, ?, ?, ?) RETURNING id", pid, p.data.holder, p.data.number, p.data.currency ?? null, p.data.note ?? null, (max?.m ?? 0) + 1);
    return c.json({ ok: true, id: row!.id });
  });
  owner.put("/payment-accounts/:aid", async (c) => {
    const p = await parseBody(c, paymentAccountSchema);
    if (!p.ok) return p.res;
    const r = await run(c.env.DB, "UPDATE payment_accounts SET holder = ?, number = ?, currency = ?, note = ? WHERE id = ?", p.data.holder, p.data.number, p.data.currency ?? null, p.data.note ?? null, Number(c.req.param("aid")));
    if (!r.meta.changes) return apiError(c, 404, "not_found", "غير موجود");
    return c.json({ ok: true });
  });
  owner.delete("/payment-accounts/:aid", async (c) => {
    await run(c.env.DB, "DELETE FROM payment_accounts WHERE id = ?", Number(c.req.param("aid")));
    return c.json({ ok: true });
  });

  owner.get("/settings", async (c) =>
    c.json({
      sales_contact: await getSetting<string>(c.env.DB, OWNER_TENANT, "sales_contact", ""),
      app_download_url: await getSetting<string>(c.env.DB, OWNER_TENANT, "app_download_url", ""),
      card_button_label: await getSetting<string>(c.env.DB, OWNER_TENANT, "card_button_label", ""),
      silence_alert: await getSetting<boolean>(c.env.DB, OWNER_TENANT, "silence_alert", true),
      price_note: (await getSetting<string | null>(c.env.DB, OWNER_TENANT, "price_note", null)) ?? DEFAULT_PRICE_NOTE,
      exchange_rates: knownRates(await getSetting<ExchangeRates>(c.env.DB, OWNER_TENANT, "exchange_rates", DEFAULT_RATES)),
      code_box: await codeBoxOf(c.env.DB),
      follow_step_customers: await getSetting<boolean>(c.env.DB, OWNER_TENANT, FOLLOW_STEP_SWITCH, true),
      human_agent: await humanAgentOn(c.env.DB),
      facebook_customers: (await getSetting<boolean>(c.env.DB, OWNER_TENANT, "facebook_customers", false)) === true,
      whatsapp_customers: (await getSetting<boolean>(c.env.DB, OWNER_TENANT, "whatsapp_customers", false)) === true,
      facebook_extras_customers: (await getSetting<boolean>(c.env.DB, OWNER_TENANT, "facebook_extras_customers", false)) === true,
      wa_config_id: (await waConfigId(c.env.DB)) ?? "",
    }),
  );
  owner.put("/settings", async (c) => {
    const httpsOrEmpty = z.string().trim().max(300).refine((v) => v === "" || /^https:\/\//.test(v), "الرابط يجب أن يبدأ بـ https://");
    const p = await parseBody(c, z.object({ sales_contact: httpsOrEmpty.optional(), app_download_url: httpsOrEmpty.optional(), card_button_label: z.string().trim().max(40).optional(), silence_alert: z.boolean().optional(), price_note: z.string().trim().max(60).optional(), exchange_rates: exchangeRatesSchema.optional(), follow_step_customers: z.boolean().optional(), human_agent: z.boolean().optional(), facebook_customers: z.boolean().optional(), whatsapp_customers: z.boolean().optional(), facebook_extras_customers: z.boolean().optional(), wa_config_id: z.string().trim().regex(/^(\d{5,30})?$/, "رقم الإعداد أرقام فقط").optional(),
      code_box: z.object({
        enabled: z.boolean(),
        title: z.string().trim().max(60),
        text: z.string().trim().max(400),
        button_label: z.string().trim().max(40),
        // WhatsApp / Instagram / any https link, or an email (mailto:).
        button_url: z.string().trim().max(300).refine((v) => v === "" || /^(https:\/\/|mailto:)/.test(v), "الرابط يبدأ بـ https:// أو mailto:"),
      }).optional() }));
    if (!p.ok) return p.res;
    if (p.data.exchange_rates) await setSetting(c.env.DB, OWNER_TENANT, "exchange_rates", { USD: 1, ...p.data.exchange_rates });
    if (p.data.sales_contact !== undefined) await setSetting(c.env.DB, OWNER_TENANT, "sales_contact", p.data.sales_contact);
    if (p.data.app_download_url !== undefined) await setSetting(c.env.DB, OWNER_TENANT, "app_download_url", p.data.app_download_url);
    if (p.data.card_button_label !== undefined) await setSetting(c.env.DB, OWNER_TENANT, "card_button_label", p.data.card_button_label);
    if (p.data.silence_alert !== undefined) await setSetting(c.env.DB, OWNER_TENANT, "silence_alert", p.data.silence_alert);
    if (p.data.price_note !== undefined) await setSetting(c.env.DB, OWNER_TENANT, "price_note", p.data.price_note);
    if (p.data.code_box) await setSetting(c.env.DB, OWNER_TENANT, "code_box", p.data.code_box);
    if (p.data.facebook_customers !== undefined) {
      await setSetting(c.env.DB, OWNER_TENANT, "facebook_customers", p.data.facebook_customers);
      await audit(c.env.DB, T(c), c.get("session").username, "facebook_customers.updated", undefined, { enabled: p.data.facebook_customers });
    }
    if (p.data.whatsapp_customers !== undefined) {
      await setSetting(c.env.DB, OWNER_TENANT, "whatsapp_customers", p.data.whatsapp_customers);
      await audit(c.env.DB, T(c), c.get("session").username, "whatsapp_customers.updated", undefined, { enabled: p.data.whatsapp_customers });
    }
    if (p.data.facebook_extras_customers !== undefined) {
      await setSetting(c.env.DB, OWNER_TENANT, "facebook_extras_customers", p.data.facebook_extras_customers);
      await audit(c.env.DB, T(c), c.get("session").username, "facebook_extras_customers.updated", undefined, { enabled: p.data.facebook_extras_customers });
    }
    if (p.data.wa_config_id !== undefined) await setSetting(c.env.DB, OWNER_TENANT, "wa_config_id", p.data.wa_config_id);
    if (p.data.human_agent !== undefined) {
      // Replies after the 24 hours (Meta's Human Agent tag): turned on once Meta has approved the feature.
      await setSetting(c.env.DB, OWNER_TENANT, "human_agent", p.data.human_agent);
      await audit(c.env.DB, T(c), c.get("session").username, "human_agent.updated", undefined, { enabled: p.data.human_agent });
    }
    if (p.data.follow_step_customers !== undefined) {
      await setSetting(c.env.DB, OWNER_TENANT, FOLLOW_STEP_SWITCH, p.data.follow_step_customers);
      await audit(c.env.DB, T(c), c.get("session").username, "follow_step.updated", undefined, { customers: p.data.follow_step_customers });
    }
    return c.json({ ok: true });
  });

  api.route("/owner", owner);

  // ---- Dashboard
  api.get("/dashboard", async (c) => {
    const db = c.env.DB;
    const since = Date.now() - Number(c.req.query("days") ?? 30) * 86_400_000;
    const t = T(c);
    const [account, campaigns, events, jobs, flows, follows, automation] = await Promise.all([
      currentAccount(db, t),
      first(db, "SELECT SUM(status='active') AS active, SUM(status='paused') AS paused, SUM(status='draft') AS draft FROM campaigns WHERE tenant_id = ? AND deleted_at IS NULL", t),
      all(db, `SELECT event_type, status, COUNT(*) AS n FROM webhook_events WHERE account_ig_id IN ${TENANT_IG_IDS} AND is_demo = 0 AND received_at > ? GROUP BY event_type, status`, t, since),
      all(db, `SELECT kind, purpose, status, COUNT(*) AS n FROM action_jobs WHERE account_id IN ${TENANT_ACCOUNTS} AND is_demo = 0 AND created_at > ? AND kind != 'process_event' GROUP BY kind, purpose, status`, t, since),
      all(db, `SELECT state, COUNT(*) AS n FROM conversation_flows WHERE account_id IN ${TENANT_ACCOUNTS} AND is_demo = 0 AND created_at > ? GROUP BY state`, t, since),
      // New followers: people Meta first reported as not following who were following at a later check in the period.
      first(
        db,
        `SELECT COUNT(DISTINCT fc.participant_id) AS verified,
                COUNT(DISTINCT CASE WHEN EXISTS (
                  SELECT 1 FROM follow_checks f0 WHERE f0.participant_id = fc.participant_id AND f0.is_demo = 0
                     AND f0.result = 'not_following' AND f0.checked_at < fc.checked_at) THEN fc.participant_id END) AS new_followers
           FROM follow_checks fc JOIN participants p ON p.id = fc.participant_id
          WHERE p.account_id IN ${TENANT_ACCOUNTS} AND fc.is_demo = 0 AND fc.result = 'following' AND fc.checked_at > ?`,
        t,
        since,
      ),
      getSetting(db, t, "automation_enabled", true),
    ]);
    // Daily series (UTC days) for the activity chart, best campaigns and the latest activity.
    const [sComments, sDelivered, top, recent] = await Promise.all([
      all<{ d: number; n: number }>(db, `SELECT CAST(received_at / 86400000 AS INTEGER) AS d, COUNT(*) AS n FROM webhook_events WHERE account_ig_id IN ${TENANT_IG_IDS} AND is_demo = 0 AND event_type IN ('comment','story_reply','story_mention') AND received_at > ? GROUP BY d`, t, since),
      cachedRead(db, `t${t}:delivered:${Math.round((Date.now() - since) / 86_400_000)}`, 10 * 60_000, () =>
        all<{ d: number; n: number }>(db, `SELECT CAST(updated_at / 86400000 AS INTEGER) AS d, COUNT(*) AS n FROM action_jobs INDEXED BY action_jobs_account_created WHERE account_id IN ${TENANT_ACCOUNTS} AND is_demo = 0 AND kind = 'send_message' AND purpose = 'content' AND status = 'accepted' AND created_at > ? GROUP BY d`, t, since),
        (v) => v.reduce((a, x) => a + x.n, 0) > MANY / 4),
      all(
        db,
        `SELECT c.id, c.name, c.type, c.status, COUNT(f.id) AS triggers, SUM(f.state = 'content_sent') AS delivered
           FROM campaigns c JOIN conversation_flows f ON f.campaign_id = c.id AND f.is_demo = 0 AND f.created_at > ?
          WHERE c.tenant_id = ? AND c.deleted_at IS NULL GROUP BY c.id ORDER BY triggers DESC LIMIT 4`,
        since,
        t,
      ),
      all(
        db,
        `SELECT f.id, f.state, f.updated_at, p.username, p.profile_pic_url, c.name AS campaign
           FROM conversation_flows f JOIN participants p ON p.id = f.participant_id JOIN campaigns c ON c.id = f.campaign_id
          WHERE c.tenant_id = ? AND f.is_demo = 0 ORDER BY f.updated_at DESC LIMIT 6`,
        t,
      ),
    ]);
    return c.json({ account: publicAccount(account), campaigns, events, jobs, flows, follows, automation_enabled: automation, series: { comments: sComments, delivered: sDelivered }, top_campaigns: top, recent });
  });

  api.post("/automation", async (c) => {
    const p = await parseBody(c, z.object({ enabled: z.boolean() }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, T(c), "automation_enabled", p.data.enabled);
    if (!p.data.enabled) await cancelJobsWhere(c.env.DB, `is_demo = 0 AND kind != 'process_event' AND account_id IN ${TENANT_ACCOUNTS}`, Date.now(), T(c));
    await audit(c.env.DB, T(c), c.get("session").username, p.data.enabled ? "automation.enabled" : "automation.disabled");
    return c.json({ ok: true, enabled: p.data.enabled });
  });

  // ---- Instagram account connection
  // The stored profile picture link expired (the app saw a broken image): read the profile again.
  api.post("/account/refresh-profile", async (c) => {
    if (!(await rateLimit(c.env.DB, `profile:${c.get("session").username}`, 6, 3_600_000))) return c.json({ ok: false });
    await refreshAccountProfiles(c.env, T(c));
    return c.json({ ok: true, account: publicAccount(await currentAccount(c.env.DB, T(c))) });
  });
  // Owner-only switch: allow the follow REQUIREMENT on this account (everyone else gets the optional invitation).
  api.post("/account/follow-gate", async (c) => {
    if (!c.get("session").is_owner) return apiError(c, 403, "owner_only", "هذا الإعداد متاح لإدارة الخدمة فقط");
    const p = await parseBody(c, z.object({ allowed: z.boolean() }));
    if (!p.ok) return p.res;
    const a = await currentAccount(c.env.DB, T(c));
    if (!a) return apiError(c, 404, "not_found", "لا يوجد حساب متصل");
    await run(c.env.DB, "UPDATE instagram_accounts SET follow_gate_allowed = ?, updated_at = ? WHERE id = ?", p.data.allowed ? 1 : 0, Date.now(), a.id);
    await audit(c.env.DB, T(c), c.get("session").username, p.data.allowed ? "follow_gate.allowed" : "follow_gate.disallowed", String(a.id));
    return c.json({ ok: true });
  });
  api.get("/account", async (c) => {
    const [a, fb, wa] = await Promise.all([currentAccount(c.env.DB, T(c)), tenantPage(c.env.DB, T(c)), tenantWhatsapp(c.env.DB, T(c))]);
    return c.json({
      account: publicAccount(a),
      // The connected Facebook Page (for the sidebar's «تم الربط» badge), or null.
      facebook: fb ? { name: fb.name, picture_url: fb.picture_url, connected: fb.webhook_status === "subscribed" } : null,
      whatsapp: wa ? { name: wa.verified_name, phone: wa.display_phone, connected: wa.webhook_status === "subscribed" } : null,
      required_scopes: INSTAGRAM_SCOPES,
      webhook_fields: WEBHOOK_FIELDS,
      api_version: c.env.META_API_VERSION || DEFAULT_API_VERSION,
      api_version_verified_at: c.env.META_API_VERIFIED_AT || null,
      redirect_uri: redirectUri(c.env),
      webhook_url: `${c.env.PUBLIC_BASE_URL}/webhooks/instagram`,
      configured: !!c.env.INSTAGRAM_APP_ID && !!c.env.INSTAGRAM_APP_SECRET,
      follow_step: await followStepShown(c.env.DB, c.get("session").is_owner),
    });
  });

  api.post("/account/connect", async (c) => {
    const p = await parseBody(c, z.object({ client: z.enum(["web", "app"]).default("web") }));
    if (!p.ok) return p.res;
    if (!c.env.INSTAGRAM_APP_ID || !c.env.INSTAGRAM_APP_SECRET) return apiError(c, 503, "not_configured", "لم يتم إعداد INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET على الخادم");
    const state = randomToken(32);
    const now = Date.now();
    await run(c.env.DB, "DELETE FROM oauth_states WHERE expires_at < ?", now);
    await run(
      c.env.DB,
      "INSERT INTO oauth_states (state_hash, user_id, client, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
      await sha256Hex(state),
      c.get("session").user_id,
      p.data.client,
      now,
      now + 10 * 60_000,
    );
    const extra = await optionalScopes(c.env.DB, T(c));
    return c.json({ url: metaClient(c.env).authorizeUrl(redirectUri(c.env), state, extra) });
  });

  // ---- Facebook Page of this customer (top plan)
  // Customers see Facebook only once the owner turns it on (after Meta approves the permissions); the owner always does.
  // Open for the owner, for everyone once the owner turns it on, or for a customer the owner chose.
  const facebookOpen = async (c: C) =>
    c.get("session").is_owner ||
    (await getSetting<boolean>(c.env.DB, OWNER_TENANT, "facebook_customers", false)) === true ||
    (await getSetting<boolean>(c.env.DB, T(c), "facebook_access", false)) === true;
  api.get("/facebook", async (c) => {
    const e = await ENT(c);
    const open = await facebookOpen(c);
    const page = await tenantPage(c.env.DB, T(c));
    const extrasOpen = open && (await fbExtrasOpen(c.env.DB, T(c), c.get("session").is_owner));
    const scopes = page ? (await first<{ scopes: string | null }>(c.env.DB, "SELECT scopes FROM facebook_pages WHERE page_id = ?", page.page_id))?.scopes : null;
    return c.json({
      configured: facebookConfigured(c.env),
      open,
      allowed: open && !!e.active && !!e.limits.facebook,
      page,
      // Posting and Page insights: open (owner until Meta approves) and granted by the person when connecting.
      extras: { open: extrasOpen, posts: extrasOpen && pageHasScope(scopes, "pages_manage_posts"), insights: extrasOpen && pageHasScope(scopes, "read_insights") },
      redirect_uri: facebookRedirectUri(c.env),
      webhook_url: `${c.env.PUBLIC_BASE_URL}/webhooks/facebook`,
    });
  });
  api.post("/facebook/connect", async (c) => {
    if (!(await facebookOpen(c))) return apiError(c, 403, "not_available", "ربط فيسبوك غير متاح بعد");
    const blocked = await planBlock(c, "facebook");
    if (blocked) return blocked;
    if (!facebookConfigured(c.env)) return apiError(c, 503, "not_configured", "ربط فيسبوك غير مفعّل على الخادم بعد");
    const p = await parseBody(c, z.object({ client: z.enum(["web", "app"]).default("web") }));
    if (!p.ok) return p.res;
    const state = randomToken(32);
    const now = Date.now();
    await run(c.env.DB, "DELETE FROM oauth_states WHERE expires_at < ?", now);
    // Prefixed so an Instagram state can never complete a Facebook login, and the other way round.
    await run(c.env.DB, "INSERT INTO oauth_states (state_hash, user_id, client, created_at, expires_at) VALUES (?, ?, ?, ?, ?)", await sha256Hex(`fb:${state}`), c.get("session").user_id, p.data.client, now, now + 10 * 60_000);
    return c.json({ url: facebookAuthorizeUrl(c.env, state, await fbExtrasOpen(c.env.DB, T(c), c.get("session").is_owner)) });
  });
  api.get("/facebook/pending/:pid", async (c) => {
    const pages = await pendingPages(c.env, c.req.param("pid"), T(c));
    if (!pages) return apiError(c, 404, "expired", "انتهت مهلة اختيار الصفحة — ابدأ الربط من جديد");
    return c.json({ pages });
  });
  api.post("/facebook/pending/:pid/choose", async (c) => {
    if (!(await facebookOpen(c))) return apiError(c, 403, "not_available", "ربط فيسبوك غير متاح بعد");
    const blocked = await planBlock(c, "facebook");
    if (blocked) return blocked;
    const p = await parseBody(c, z.object({ page_id: z.string().regex(/^\d{1,30}$/) }));
    if (!p.ok) return p.res;
    try {
      const r = await choosePage(c.env, c.req.param("pid"), T(c), p.data.page_id);
      await audit(c.env.DB, T(c), c.get("session").username, "facebook.connected", r.page_id);
      return c.json({ ok: true, ...r });
    } catch (e) {
      if (e instanceof FbConnectError) return apiError(c, e.code === "expired" || e.code === "not_found" ? 404 : 409, e.code, e.message);
      throw e;
    }
  });
  // ---- Facebook comment auto-replies (rules + activity). Same access as connecting a page.
  const fbRuleSchema = z
    .object({
      name: z.string().trim().min(1).max(60),
      kind: z.enum(["comment", "message", "welcome"]).default("comment"),
      status: z.enum(["active", "paused"]).default("active"),
      match_all: z.boolean().default(false),
      keywords: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
      public_reply_text: z.string().trim().max(500).nullable().optional(),
      dm_text: z.string().trim().max(1000).nullable().optional(),
      dm_url: z.string().trim().max(300).refine((v) => v === "" || /^https:\/\//.test(v), "الرابط يجب أن يبدأ بـ https://").nullable().optional(),
      post_ids: z.array(z.string().regex(/^\d{1,30}_\d{1,30}$/)).max(30).default([]),
    })
    .refine((d) => d.kind === "welcome" || d.match_all || d.keywords.length > 0, { message: "أضف كلمة واحدة على الأقل، أو اختر «الكل»" })
    .refine((d) => !!d.dm_text || (d.kind === "comment" && !!d.public_reply_text), { message: "اكتب نص الرد" });
  const fbRulesGate = async (c: C) => {
    if (!(await facebookOpen(c))) return apiError(c, 403, "not_available", "ربط فيسبوك غير متاح بعد");
    return planBlock(c, "facebook");
  };
  const fbRuleOut = (r: FbRule) => ({ id: r.id, kind: r.kind ?? "comment", name: r.name, status: r.status, match_all: r.match_all === 1, keywords: ruleKeywords(r), public_reply_text: r.public_reply_text, dm_text: r.dm_text, dm_url: r.dm_url, post_ids: rulePosts(r) });
  api.get("/facebook/rules", async (c) => {
    const blocked = await fbRulesGate(c);
    if (blocked) return blocked;
    const rules = await all<FbRule>(c.env.DB, "SELECT * FROM facebook_rules WHERE tenant_id = ? ORDER BY id", T(c));
    const replies = await all(
      c.env.DB,
      "SELECT r.id, r.rule_id, f.name AS rule_name, r.keyword, r.public_status, r.dm_status, r.error, r.created_at FROM facebook_replies r LEFT JOIN facebook_rules f ON f.id = r.rule_id AND f.tenant_id = r.tenant_id WHERE r.tenant_id = ? ORDER BY r.id DESC LIMIT 20",
      T(c),
    );
    // Replies sent per rule (people answered), for the automation cards.
    const counts = await all<{ rule_id: number; n: number }>(c.env.DB, "SELECT rule_id, COUNT(*) AS n FROM facebook_replies WHERE tenant_id = ? AND rule_id IS NOT NULL AND (dm_status = 'sent' OR public_status = 'sent') GROUP BY rule_id", T(c));
    const sent = new Map(counts.map((x) => [x.rule_id, x.n]));
    return c.json({ rules: rules.map((r) => ({ ...fbRuleOut(r), sent: sent.get(r.id) ?? 0 })), replies, max: FB_RULES_MAX });
  });
  const saveFbRule = async (c: C, id: number | null) => {
    const blocked = await fbRulesGate(c);
    if (blocked) return blocked;
    const p = await parseBody(c, fbRuleSchema);
    if (!p.ok) return p.res;
    const d = p.data;
    const now = Date.now();
    // A welcome message answers anyone, has no public reply; a Messenger keyword reply has no public reply either.
    const welcome = d.kind === "welcome";
    const posts = d.kind === "comment" ? [...new Set(d.post_ids)] : [];
    const vals = [d.name, d.kind, d.status, welcome ? 0 : d.match_all ? 1 : 0, JSON.stringify(welcome ? [] : [...new Set(d.keywords)]), d.kind === "comment" ? d.public_reply_text || null : null, d.dm_text || null, d.dm_url || null, posts.length ? JSON.stringify(posts) : null, now];
    if (welcome) {
      const other = await first<{ id: number }>(c.env.DB, "SELECT id FROM facebook_rules WHERE tenant_id = ? AND kind = 'welcome' AND id != ?", T(c), id ?? 0);
      if (other) return apiError(c, 409, "welcome_exists", "عندك رسالة ترحيب — عدّلها بدل ما تضيف ثانية");
    }
    if (id === null) {
      const n = (await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM facebook_rules WHERE tenant_id = ?", T(c)))?.n ?? 0;
      if (n >= FB_RULES_MAX) return apiError(c, 409, "limit", `الحد ${FB_RULES_MAX} ردود تلقائية`);
      const r = await first<{ id: number }>(c.env.DB, "INSERT INTO facebook_rules (tenant_id, name, kind, status, match_all, keywords, public_reply_text, dm_text, dm_url, post_ids, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id", T(c), ...vals, now);
      await audit(c.env.DB, T(c), c.get("session").username, "facebook_rule.created", String(r!.id));
      return c.json({ ok: true, id: r!.id });
    }
    const r = await first<{ id: number }>(c.env.DB, "UPDATE facebook_rules SET name = ?, kind = ?, status = ?, match_all = ?, keywords = ?, public_reply_text = ?, dm_text = ?, dm_url = ?, post_ids = ?, updated_at = ? WHERE id = ? AND tenant_id = ? RETURNING id", ...vals, id, T(c));
    if (!r) return apiError(c, 404, "not_found", "غير موجود");
    await audit(c.env.DB, T(c), c.get("session").username, "facebook_rule.updated", String(id));
    return c.json({ ok: true, id });
  };
  api.post("/facebook/rules", (c) => saveFbRule(c, null));
  // Simulator: what the Facebook automation would answer (nothing is sent or stored).
  api.post("/facebook/simulate", async (c) => {
    const blocked = await fbRulesGate(c);
    if (blocked) return blocked;
    const p = await parseBody(c, z.object({ event: z.enum(["comment", "message"]), text: z.string().max(1000).default(""), rule_id: z.number().int().positive().nullable().optional(), first_time: z.boolean().default(false), payload: z.string().max(100).nullable().optional(), mode: z.enum(["all", "rules", "menu"]).default("all") }));
    if (!p.ok) return p.res;
    return c.json(await simulateFb(c.env.DB, T(c), { event: p.data.event, text: p.data.text, ruleId: p.data.rule_id ?? null, firstTime: p.data.first_time, payload: p.data.payload ?? null, mode: p.data.mode }));
  });
  // The page's latest posts, to pick which posts a comment rule answers.
  api.get("/facebook/posts", async (c) => {
    const blocked = await fbRulesGate(c);
    if (blocked) return blocked;
    const page = await tenantPage(c.env.DB, T(c));
    const token = page ? await pageToken(c.env, page.page_id) : null;
    if (!page || !token) return apiError(c, 409, "no_page", "اربط صفحة فيسبوك أول");
    try {
      const r = await fetch(`https://graph.facebook.com/${c.env.META_API_VERSION || "v26.0"}/${encodeURIComponent(page.page_id)}/posts?fields=id,message,full_picture,created_time&limit=30`, { headers: { Authorization: `Bearer ${token}` } });
      const j: any = await r.json().catch(() => ({}));
      if (!r.ok || j?.error) return apiError(c, 502 as any, "meta_error", "تعذّر جلب منشورات الصفحة — حاول بعد شوي");
      return c.json({
        posts: (j.data ?? []).map((p: any) => ({ id: String(p.id), text: p.message ? String(p.message).slice(0, 120) : null, picture: p.full_picture ?? null, created_at: p.created_time ? Date.parse(p.created_time) : null })),
      });
    } catch {
      return apiError(c, 502 as any, "meta_error", "تعذّر جلب منشورات الصفحة — حاول بعد شوي");
    }
  });
  api.put("/facebook/rules/:id", (c) => {
    const id = idParam(c);
    return id ? saveFbRule(c, id) : apiError(c, 404, "not_found", "غير موجود");
  });
  // One Facebook automation's numbers (period: ?days=1|7|30, 0 = all), per post for comment automations, and its
  // latest replies. Comment ids start with the post's number ("<post>_<comment>"), which gives the post of each reply.
  api.get("/facebook/rules/:id/stats", async (c) => {
    const blocked = await fbRulesGate(c);
    if (blocked) return blocked;
    const id = idParam(c);
    const r = id && (await first<FbRule>(c.env.DB, "SELECT * FROM facebook_rules WHERE id = ? AND tenant_id = ?", id, T(c)));
    if (!r) return apiError(c, 404, "not_found", "غير موجود");
    const days = Math.max(0, Math.min(365, Number(c.req.query("days") ?? 0) || 0));
    const since = days ? Date.now() - days * 86_400_000 : 0;
    const totals = await first<{ triggers: number; people: number; reached: number; dm: number; pub: number; failed: number; cooldown: number; quota: number; last_at: number | null }>(
      c.env.DB,
      `SELECT COUNT(*) AS triggers,
              COUNT(DISTINCT CASE WHEN dm_status = 'sent' OR public_status = 'sent' THEN from_id END) AS people,
              COUNT(DISTINCT CASE WHEN dm_status = 'sent' THEN from_id END) AS reached,
              COALESCE(SUM(dm_status = 'sent'), 0) AS dm, COALESCE(SUM(public_status = 'sent'), 0) AS pub,
              COALESCE(SUM(dm_status = 'failed' OR public_status = 'failed'), 0) AS failed,
              COALESCE(SUM(error = 'cooldown'), 0) AS cooldown, COALESCE(SUM(error = 'quota'), 0) AS quota, MAX(created_at) AS last_at
         FROM facebook_replies WHERE rule_id = ? AND tenant_id = ? AND created_at >= ?`,
      id, T(c), since,
    );
    let comments = 0;
    let posts: any[] = [];
    if ((r.kind ?? "comment") === "comment") {
      const page = await tenantPage(c.env.DB, T(c));
      const chosen = rulePosts(r);
      if (page) {
        // Every new comment that reached us on the automation's posts (all posts when none are chosen), not the page's own.
        const rows = await all<{ post_id: string; n: number }>(
          c.env.DB,
          `SELECT json_extract(payload, '$.value.post_id') AS post_id, COUNT(*) AS n FROM facebook_events
            WHERE page_id = ? AND kind = 'feed' AND received_at >= ? AND json_extract(payload, '$.value.item') = 'comment' AND json_extract(payload, '$.value.verb') = 'add'
              AND COALESCE(json_extract(payload, '$.value.from.id'), '') != ? GROUP BY post_id`,
          page.page_id, since, page.page_id,
        );
        const byPost = new Map(rows.filter((x) => !chosen.length || chosen.includes(x.post_id)).map((x) => [x.post_id, x.n]));
        comments = [...byPost.values()].reduce((a, b) => a + b, 0);
        const per = await all<{ post_no: string; matched: number; people: number; reached: number; pub: number; failed: number; last_at: number }>(
          c.env.DB,
          `SELECT substr(comment_id, 1, instr(comment_id, '_') - 1) AS post_no, COUNT(*) AS matched,
                  COUNT(DISTINCT CASE WHEN dm_status = 'sent' OR public_status = 'sent' THEN from_id END) AS people,
                  COUNT(DISTINCT CASE WHEN dm_status = 'sent' THEN from_id END) AS reached,
                  COALESCE(SUM(public_status = 'sent'), 0) AS pub, COALESCE(SUM(dm_status = 'failed' OR public_status = 'failed'), 0) AS failed, MAX(created_at) AS last_at
             FROM facebook_replies WHERE rule_id = ? AND tenant_id = ? AND created_at >= ? AND instr(comment_id, '_') > 0 AND comment_id NOT LIKE 'm:%' AND comment_id NOT LIKE 'menu:%'
            GROUP BY post_no`,
          id, T(c), since,
        );
        const ids = new Set<string>([...chosen, ...byPost.keys(), ...per.map((x) => `${page.page_id}_${x.post_no}`)]);
        posts = [...ids].map((pid) => {
          const x = per.find((y) => `${page.page_id}_${y.post_no}` === pid);
          return { post_id: pid, comments: byPost.get(pid) ?? 0, matched: x?.matched ?? 0, people: x?.people ?? 0, reached: x?.reached ?? 0, pub: x?.pub ?? 0, failed: x?.failed ?? 0, last_at: x?.last_at ?? null };
        }).sort((a, b) => (b.last_at ?? 0) - (a.last_at ?? 0));
      }
    }
    const replies = await all(c.env.DB, "SELECT id, keyword, public_status, dm_status, error, created_at FROM facebook_replies WHERE rule_id = ? AND tenant_id = ? AND created_at >= ? ORDER BY id DESC LIMIT 50", id, T(c), since);
    return c.json({ rule: { ...fbRuleOut(r), sent: 0 }, totals: { ...totals, comments }, posts, replies });
  });
  // A paused copy («نسخ كمسودة»). The welcome message is one per page, so it is not copied.
  api.post("/facebook/rules/:id/duplicate", async (c) => {
    const blocked = await fbRulesGate(c);
    if (blocked) return blocked;
    const id = idParam(c);
    const r = id && (await first<FbRule>(c.env.DB, "SELECT * FROM facebook_rules WHERE id = ? AND tenant_id = ?", id, T(c)));
    if (!r) return apiError(c, 404, "not_found", "غير موجود");
    if (r.kind === "welcome") return apiError(c, 409, "welcome_exists", "رسالة الترحيب وحدة بس — عدّلها بدل ما تنسخها");
    const n = (await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM facebook_rules WHERE tenant_id = ?", T(c)))?.n ?? 0;
    if (n >= FB_RULES_MAX) return apiError(c, 409, "limit", `الحد ${FB_RULES_MAX} أتمتة فيسبوك`);
    const now = Date.now();
    const copy = await first<{ id: number }>(
      c.env.DB,
      `INSERT INTO facebook_rules (tenant_id, name, kind, status, match_all, keywords, public_reply_text, dm_text, dm_url, post_ids, created_at, updated_at)
       VALUES (?, ?, ?, 'paused', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      T(c), `${r.name} (نسخة)`.slice(0, 60), r.kind ?? "comment", r.match_all, r.keywords, r.public_reply_text, r.dm_text, r.dm_url, r.post_ids ?? null, now, now,
    );
    await audit(c.env.DB, T(c), c.get("session").username, "facebook_rule.duplicated", String(copy!.id));
    return c.json({ ok: true, id: copy!.id });
  });
  api.delete("/facebook/rules/:id", async (c) => {
    const id = idParam(c);
    if (!id) return apiError(c, 404, "not_found", "غير موجود");
    const r = await first<{ id: number }>(c.env.DB, "DELETE FROM facebook_rules WHERE id = ? AND tenant_id = ? RETURNING id", id, T(c));
    if (!r) return apiError(c, 404, "not_found", "غير موجود");
    await audit(c.env.DB, T(c), c.get("session").username, "facebook_rule.deleted", String(id));
    return c.json({ ok: true });
  });
  api.delete("/facebook", async (c) => {
    const ok = await disconnectPage(c.env, T(c));
    if (ok) await audit(c.env.DB, T(c), c.get("session").username, "facebook.disconnected");
    return c.json({ ok });
  });

  // ---- WhatsApp Business (phase 1): connection, automatic replies, simulator.
  const whatsappOpen = async (c: C) => whatsappOpenFor(c.env.DB, T(c), c.get("session").is_owner);
  const waGate = async (c: C) => {
    if (!(await whatsappOpen(c))) return apiError(c, 403, "not_available", "ربط واتساب غير متاح بعد");
    return planBlock(c, "whatsapp");
  };
  api.get("/whatsapp", async (c) => {
    const e = await ENT(c);
    const open = await whatsappOpen(c);
    return c.json({
      configured: !!c.env.FACEBOOK_APP_ID && !!c.env.FACEBOOK_APP_SECRET && !!(await waConfigId(c.env.DB)),
      open,
      allowed: open && !!e.active && !!e.limits.whatsapp,
      manual: c.get("session").role !== "staff" && (c.get("session").is_owner || (await isReviewAccount(c.env.DB, T(c)))),
      account: await tenantWhatsapp(c.env.DB, T(c)),
      webhook_url: `${c.env.PUBLIC_BASE_URL}/webhooks/whatsapp`,
    });
  });
  api.post("/whatsapp/signup", async (c) => {
    const blocked = await waGate(c);
    if (blocked) return blocked;
    if (!(await waConfigId(c.env.DB)) || !c.env.FACEBOOK_APP_ID) return apiError(c, 503, "not_configured", "ربط واتساب غير مفعّل على الخادم بعد");
    const state = randomToken(32);
    const now = Date.now();
    await run(c.env.DB, "DELETE FROM whatsapp_signup_states WHERE expires_at < ?", now);
    await run(c.env.DB, "INSERT INTO whatsapp_signup_states (state_hash, tenant_id, user_id, expires_at) VALUES (?, ?, ?, ?)", await sha256Hex(`wa:${state}`), T(c), c.get("session").user_id, now + 30 * 60_000);
    return c.json({ url: `${c.env.PUBLIC_BASE_URL.replace(/\/$/, "")}/wa/signup?state=${encodeURIComponent(state)}` });
  });
  api.delete("/whatsapp", async (c) => {
    const ok = await disconnectWhatsapp(c.env, T(c));
    if (ok) await audit(c.env.DB, T(c), c.get("session").username, "whatsapp.disconnected");
    return c.json({ ok });
  });
  // The owner, or the Meta review account: connect Meta's test number (or any number) by hand with a token, while
  // Embedded Signup waits on review.
  api.post("/whatsapp/manual", async (c) => {
    const s = c.get("session");
    if (s.role === "staff" || !(s.is_owner || (await isReviewAccount(c.env.DB, T(c))))) return apiError(c, 403, "forbidden", "للمالك فقط");
    const p = await parseBody(c, z.object({ waba_id: z.string().trim().regex(/^\d{5,30}$/, "أرقام فقط"), phone_number_id: z.string().trim().regex(/^\d{5,30}$/, "أرقام فقط"), access_token: z.string().trim().min(20).max(1000).regex(/^[A-Za-z0-9_\-.|]+$/, "الرمز غير صحيح") }));
    if (!p.ok) return p.res;
    try {
      const r = await waManualConnect(c.env, T(c), p.data);
      await audit(c.env.DB, T(c), s.username, "whatsapp.connected_manual", r.phone_number_id);
      return c.json({ ok: true, ...r });
    } catch (e) {
      if (e instanceof WaConnectError) return apiError(c, 409, e.code, e.message);
      throw e;
    }
  });
  const waTplError = (c: C, e: unknown) => {
    if (e instanceof WaConnectError) return apiError(c, e.code === "not_connected" || e.code === "reconnect" ? 409 : 422, e.code, e.message);
    throw e;
  };
  api.get("/whatsapp/templates", async (c) => {
    const blocked = await waGate(c);
    if (blocked) return blocked;
    try {
      return c.json({ templates: await listWaTemplates(c.env, T(c)) });
    } catch (e) {
      if (e instanceof WaConnectError) return waTplError(c, e);
      return apiError(c, 422, "meta", `تعذّر جلب القوالب: ${sanitize(String((e as Error).message)).slice(0, 160)}`);
    }
  });
  api.post("/whatsapp/templates", async (c) => {
    const blocked = await waGate(c);
    if (blocked) return blocked;
    const p = await parseBody(c, z.object({
      name: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, "الاسم بالإنجليزي الصغير وأرقام و _ فقط"),
      category: z.enum(["MARKETING", "UTILITY"]),
      language: z.enum(["ar", "en", "en_US"]).default("ar"),
      header: z.string().trim().max(60).nullable().optional(),
      body: z.string().trim().min(1).max(1024),
      footer: z.string().trim().max(60).nullable().optional(),
      examples: z.array(z.string().trim().max(200)).max(10).optional(),
    }));
    if (!p.ok) return p.res;
    try {
      const r = await createWaTemplate(c.env, T(c), p.data);
      await audit(c.env.DB, T(c), c.get("session").username, "whatsapp.template_created", p.data.name);
      return c.json({ ok: true, ...r });
    } catch (e) {
      return waTplError(c, e);
    }
  });
  api.post("/whatsapp/templates/send", async (c) => {
    const blocked = await waGate(c);
    if (blocked) return blocked;
    const p = await parseBody(c, z.object({ name: z.string().trim().regex(/^[a-z0-9_]{1,512}$/), language: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/), to: z.string().trim().regex(/^\+?\d{8,15}$/, "رقم جوال دولي مثل 9665xxxxxxxx"), params: z.array(z.string().trim().min(1).max(200)).max(10).default([]) }));
    if (!p.ok) return p.res;
    const a = await tenantWhatsapp(c.env.DB, T(c));
    const token = a && (await waToken(c.env, a.phone_number_id));
    if (!a || !token) return apiError(c, 409, "not_connected", "اربط رقم واتساب أول");
    const template: Record<string, unknown> = { name: p.data.name, language: { code: p.data.language } };
    if (p.data.params.length) template.components = [{ type: "body", parameters: p.data.params.map((t) => ({ type: "text", text: t })) }];
    const r = await sendWhatsapp(c.env, a.phone_number_id, `wa:${p.data.to.replace(/^\+/, "")}`, { type: "template", template }, token, (i, init) => fetch(i, init));
    if (!r.ok && r.expired) return apiError(c, 409, "wa_expired", WA_EXPIRED);
    if (!r.ok) return apiError(c, 422, "meta", `رفضت Meta الإرسال: ${sanitize(r.error).slice(0, 160)}`);
    await countMessage(c.env.DB, T(c));
    await audit(c.env.DB, T(c), c.get("session").username, "whatsapp.template_sent", p.data.name);
    return c.json({ ok: true, mid: r.mid });
  });
  api.delete("/whatsapp/templates/:name", async (c) => {
    const blocked = await waGate(c);
    if (blocked) return blocked;
    const name = c.req.param("name");
    if (!/^[a-z0-9_]{1,512}$/.test(name)) return apiError(c, 400, "bad_name", "اسم غير صحيح");
    try {
      await deleteWaTemplate(c.env, T(c), name);
      await audit(c.env.DB, T(c), c.get("session").username, "whatsapp.template_deleted", name);
      return c.json({ ok: true });
    } catch (e) {
      return waTplError(c, e);
    }
  });
  const waRuleSchema = z
    .object({
      name: z.string().trim().min(1).max(60),
      kind: z.enum(["message", "welcome"]).default("message"),
      status: z.enum(["active", "paused"]).default("active"),
      match_all: z.boolean().default(false),
      keywords: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
      reply_text: z.string().trim().min(1).max(1000),
      reply_url: z.string().trim().max(500).refine((v) => /^https:\/\//.test(v), "الرابط يبدأ بـ https://").nullable().optional(),
      buttons: z.array(z.object({ title: z.string().trim().min(1).max(20), reply: z.string().trim().min(1).max(1000) })).max(3).default([]),
    })
    .refine((r) => r.kind === "welcome" || r.match_all || r.keywords.length > 0, { message: "أضف كلمة واحدة على الأقل", path: ["keywords"] })
    .refine((r) => new Set(r.buttons.map((b) => b.title)).size === r.buttons.length, { message: "أسماء الأزرار لازم تكون مختلفة", path: ["buttons"] });
  const waRuleOut = (r: WaRule) => ({ id: r.id, kind: r.kind, name: r.name, status: r.status, match_all: r.match_all === 1, keywords: waRuleKeywords(r), reply_text: r.reply_text, reply_url: r.reply_url, buttons: waRuleButtons(r) });
  api.get("/whatsapp/rules", async (c) => {
    const blocked = await waGate(c);
    if (blocked) return blocked;
    const rules = await all<WaRule>(c.env.DB, "SELECT * FROM whatsapp_rules WHERE tenant_id = ? ORDER BY id", T(c));
    const sent = new Map((await all<{ rule_id: number; n: number }>(c.env.DB, "SELECT rule_id, COUNT(*) AS n FROM whatsapp_replies WHERE tenant_id = ? AND status = 'sent' AND rule_id IS NOT NULL GROUP BY rule_id", T(c))).map((x) => [x.rule_id, x.n]));
    const replies = await all(c.env.DB, "SELECT r.id, r.rule_id, r.keyword, r.status, r.error, r.created_at, w.name AS rule_name FROM whatsapp_replies r LEFT JOIN whatsapp_rules w ON w.id = r.rule_id WHERE r.tenant_id = ? ORDER BY r.id DESC LIMIT 50", T(c));
    return c.json({ rules: rules.map((r) => ({ ...waRuleOut(r), sent: sent.get(r.id) ?? 0 })), replies, max: WA_RULES_MAX });
  });
  const saveWaRule = async (c: C, id: number | null) => {
    const blocked = await waGate(c);
    if (blocked) return blocked;
    const p = await parseBody(c, waRuleSchema);
    if (!p.ok) return p.res;
    const d = p.data;
    const db = c.env.DB;
    if (d.kind === "welcome") {
      // One welcome message per number.
      const other = await first(db, "SELECT 1 FROM whatsapp_rules WHERE tenant_id = ? AND kind = 'welcome' AND id != ?", T(c), id ?? 0);
      if (other) return apiError(c, 409, "welcome_exists", "عندك رسالة ترحيب واتساب — عدّلها بدل ما تضيف ثانية");
    }
    const now = Date.now();
    const vals = [d.name, d.kind, d.status, d.match_all ? 1 : 0, JSON.stringify(d.keywords), d.reply_text, d.reply_url ?? null, JSON.stringify(d.buttons)];
    if (id) {
      const r = await first<{ id: number }>(db, "UPDATE whatsapp_rules SET name = ?, kind = ?, status = ?, match_all = ?, keywords = ?, reply_text = ?, reply_url = ?, buttons = ?, updated_at = ? WHERE id = ? AND tenant_id = ? RETURNING id", ...vals, now, id, T(c));
      if (!r) return apiError(c, 404, "not_found", "غير موجود");
      await audit(db, T(c), c.get("session").username, "whatsapp_rule.updated", String(id));
      return c.json({ id });
    }
    const n = await first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM whatsapp_rules WHERE tenant_id = ?", T(c));
    if ((n?.n ?? 0) >= WA_RULES_MAX) return apiError(c, 409, "limit", `الحد ${WA_RULES_MAX} أتمتة واتساب`);
    const r = await first<{ id: number }>(db, "INSERT INTO whatsapp_rules (tenant_id, name, kind, status, match_all, keywords, reply_text, reply_url, buttons, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id", T(c), ...vals, now, now);
    await audit(db, T(c), c.get("session").username, "whatsapp_rule.created", String(r!.id));
    return c.json({ id: r!.id });
  };
  api.post("/whatsapp/rules", (c) => saveWaRule(c, null));
  api.put("/whatsapp/rules/:id", (c) => saveWaRule(c, idParam(c)));
  api.post("/whatsapp/rules/:id/status", async (c) => {
    const blocked = await waGate(c);
    if (blocked) return blocked;
    const p = await parseBody(c, z.object({ status: z.enum(["active", "paused"]) }));
    if (!p.ok) return p.res;
    const r = await first<{ id: number }>(c.env.DB, "UPDATE whatsapp_rules SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ? RETURNING id", p.data.status, Date.now(), idParam(c), T(c));
    return r ? c.json({ ok: true }) : apiError(c, 404, "not_found", "غير موجود");
  });
  api.delete("/whatsapp/rules/:id", async (c) => {
    const r = await first<{ id: number }>(c.env.DB, "DELETE FROM whatsapp_rules WHERE id = ? AND tenant_id = ? RETURNING id", idParam(c), T(c));
    if (!r) return apiError(c, 404, "not_found", "غير موجود");
    await audit(c.env.DB, T(c), c.get("session").username, "whatsapp_rule.deleted", String(r.id));
    return c.json({ ok: true });
  });
  api.post("/whatsapp/simulate", async (c) => {
    const blocked = await waGate(c);
    if (blocked) return blocked;
    const p = await parseBody(c, z.object({ text: z.string().max(1000).default(""), first_time: z.boolean().default(false), rule_id: z.number().int().positive().nullable().optional() }));
    if (!p.ok) return p.res;
    return c.json(await simulateWa(c.env.DB, T(c), { text: p.data.text, firstTime: p.data.first_time, ruleId: p.data.rule_id ?? null }));
  });

  // ---- Facebook extras (owner-only until Meta approves): posts on the Page, now or scheduled, and Page insights.
  const fbExtrasGate = async (c: C, scope: "pages_manage_posts" | "read_insights") => {
    const blocked = await fbRulesGate(c);
    if (blocked) return { res: blocked };
    if (!(await fbExtrasOpen(c.env.DB, T(c), c.get("session").is_owner))) return { res: apiError(c, 403, "not_available", "قريبًا — تحتاج موافقة Meta") };
    const page = await first<{ page_id: string; scopes: string | null }>(c.env.DB, "SELECT page_id, scopes FROM facebook_pages WHERE tenant_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1", T(c));
    if (!page) return { res: apiError(c, 409, "no_page", "اربط صفحة فيسبوك أولًا") };
    if (!pageHasScope(page.scopes, scope)) return { res: apiError(c, 409, "scope_missing", "أعد ربط صفحة فيسبوك ووافق على الصلاحية الجديدة") };
    return { page_id: page.page_id };
  };
  const fbPostOut = (p: any) => ({ id: p.id, message: p.message, link: p.link, images: postImages(p).length, publish_at: p.publish_at, status: p.status, fb_post_id: p.fb_post_id, error: p.error, created_at: p.created_at });
  api.get("/facebook/compose", async (c) => {
    const g = await fbExtrasGate(c, "pages_manage_posts");
    if ("res" in g) return g.res;
    const from = Number(c.req.query("from")) || Date.now() - 31 * 86_400_000;
    const to = Number(c.req.query("to")) || Date.now() + 80 * 86_400_000;
    return c.json({ items: (await listFbPosts(c.env.DB, T(c), from, to)).map(fbPostOut) });
  });
  api.post("/facebook/compose", async (c) => {
    const g = await fbExtrasGate(c, "pages_manage_posts");
    if ("res" in g) return g.res;
    const p = await parseBody(c, z.object({ message: z.string().trim().max(5000).nullable().optional(), link: z.string().trim().max(1000).refine((v) => /^https?:\/\//.test(v), "الرابط يبدأ بـ https://").nullable().optional() }));
    if (!p.ok) return p.res;
    const now = Date.now();
    const r = await first<{ id: number }>(c.env.DB, "INSERT INTO fb_posts (tenant_id, page_id, message, link, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id", T(c), g.page_id, p.data.message || null, p.data.link || null, now, now);
    return c.json({ id: r!.id });
  });
  api.put("/facebook/compose/:id/image", async (c) => {
    const g = await fbExtrasGate(c, "pages_manage_posts");
    if ("res" in g) return g.res;
    if (!c.env.MEDIA) return apiError(c, 503, "no_storage", "مساحة حفظ الملفات غير مفعّلة على الخادم");
    const post = await fbPostById(c.env.DB, T(c), idParam(c) ?? 0);
    if (!post || post.status !== "draft") return apiError(c, 404, "not_found", "المنشور غير موجود");
    const mime = (c.req.header("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
    const size = Number(c.req.header("Content-Length") ?? 0);
    if (mime !== "image/jpeg") return apiError(c, 422, "type", "الصور JPEG فقط");
    if (!size || size > 8 * 1024 * 1024) return apiError(c, 422, "size", "الصورة أكبر من 8 ميجا");
    const imgs = postImages(post);
    if (imgs.length >= FB_POST_IMAGES_MAX) return apiError(c, 409, "too_many", `الحد ${FB_POST_IMAGES_MAX} صور`);
    if (!(await rateLimit(c.env.DB, `upload:${T(c)}`, 120, 3_600_000))) return apiError(c, 429, "rate_limited", "رفعت ملفات كثيرة — جرّب بعد شوي");
    const body = c.req.raw.body;
    if (!body) return apiError(c, 400, "empty", "الملف فاضي");
    const key = `t${T(c)}-fbp${post.id}-${randomToken(12)}.jpg`;
    await c.env.MEDIA.put(key, body, { httpMetadata: { contentType: mime } });
    await run(c.env.DB, "UPDATE fb_posts SET media = ?, updated_at = ? WHERE id = ?", JSON.stringify([...imgs, key]), Date.now(), post.id);
    return c.json({ ok: true, images: imgs.length + 1 });
  });
  api.post("/facebook/compose/:id/send", async (c) => {
    const g = await fbExtrasGate(c, "pages_manage_posts");
    if ("res" in g) return g.res;
    const p = await parseBody(c, z.object({ publish_at: z.number().int().positive().nullable() }));
    if (!p.ok) return p.res;
    const post = await fbPostById(c.env.DB, T(c), idParam(c) ?? 0);
    if (!post || post.status !== "draft") return apiError(c, 404, "not_found", "المنشور غير موجود");
    const bad = validateFbPost({ message: post.message, link: post.link, publish_at: p.data.publish_at }, postImages(post).length);
    if (bad) return apiError(c, 422, "validation", bad);
    const r = await sendFbPost(c.env, { ...post, publish_at: p.data.publish_at });
    const now = Date.now();
    if (!r.ok) {
      await run(c.env.DB, "UPDATE fb_posts SET error = ?, updated_at = ? WHERE id = ?", r.error, now, post.id);
      return apiError(c, 502 as any, "meta_error", `فيسبوك رفض المنشور: ${r.error}`);
    }
    await run(c.env.DB, "UPDATE fb_posts SET status = ?, fb_post_id = ?, publish_at = ?, error = NULL, media = '[]', updated_at = ? WHERE id = ?", r.status, r.fb_post_id, p.data.publish_at, now, post.id);
    // Meta has the images now: our copies go.
    for (const k of postImages(post)) await c.env.MEDIA?.delete(k).catch(() => undefined);
    await audit(c.env.DB, T(c), c.get("session").username, r.status === "scheduled" ? "facebook_post.scheduled" : "facebook_post.published", r.fb_post_id);
    return c.json({ ok: true, status: r.status });
  });
  api.put("/facebook/compose/:id", async (c) => {
    const g = await fbExtrasGate(c, "pages_manage_posts");
    if ("res" in g) return g.res;
    const p = await parseBody(c, z.object({ message: z.string().trim().min(1, "اكتب نص المنشور").max(5000) }));
    if (!p.ok) return p.res;
    const post = await fbPostById(c.env.DB, T(c), idParam(c) ?? 0);
    if (!post || !post.fb_post_id || !["published", "scheduled"].includes(post.status)) return apiError(c, 404, "not_found", "المنشور غير موجود");
    const r = await editFbPost(c.env, post, p.data.message);
    if (!r.ok) return apiError(c, 502 as any, "meta_error", `فيسبوك رفض التعديل: ${r.error}`);
    await run(c.env.DB, "UPDATE fb_posts SET message = ?, updated_at = ? WHERE id = ?", p.data.message, Date.now(), post.id);
    await audit(c.env.DB, T(c), c.get("session").username, "facebook_post.edited", String(post.id));
    return c.json({ ok: true });
  });
  api.delete("/facebook/compose/:id", async (c) => {
    const g = await fbExtrasGate(c, "pages_manage_posts");
    if ("res" in g) return g.res;
    const post = await fbPostById(c.env.DB, T(c), idParam(c) ?? 0);
    if (!post || post.status === "canceled") return apiError(c, 404, "not_found", "المنشور غير موجود");
    if (post.fb_post_id) {
      const r = await deleteFbPost(c.env, post);
      if (!r.ok) return apiError(c, 502 as any, "meta_error", `تعذّر الحذف من فيسبوك: ${r.error}`);
    }
    for (const k of postImages(post)) await c.env.MEDIA?.delete(k).catch(() => undefined);
    await run(c.env.DB, "UPDATE fb_posts SET status = 'canceled', media = '[]', updated_at = ? WHERE id = ?", Date.now(), post.id);
    await audit(c.env.DB, T(c), c.get("session").username, "facebook_post.deleted", String(post.id));
    return c.json({ ok: true });
  });
  api.get("/facebook/insights", async (c) => {
    const g = await fbExtrasGate(c, "read_insights");
    if ("res" in g) return g.res;
    const now = Date.now();
    const from = Number(c.req.query("from")) || now - 28 * 86_400_000;
    const to = Math.min(Number(c.req.query("to")) || now, now);
    const r = await pageInsights(c.env, g.page_id, from, to);
    if (!r.ok) return apiError(c, 502 as any, "meta_error", `فيسبوك ما أرجع الأرقام: ${r.error}`);
    return c.json(r);
  });

  api.post("/account/resubscribe", async (c) => {
    const a = await currentAccount(c.env.DB, T(c));
    if (!a || a.status === "disconnected") return apiError(c, 404, "no_account", "لا يوجد حساب متصل");
    const r = await subscribeWebhooks(c.env, a.id);
    return r.ok ? c.json({ ok: true }) : apiError(c, 502 as any, "meta_error", r.error ?? "فشل الاشتراك");
  });

  api.post("/account/refresh-token", async (c) => {
    const a = await currentAccount(c.env.DB, T(c));
    if (!a || a.status === "disconnected") return apiError(c, 404, "no_account", "لا يوجد حساب متصل");
    const r = await refreshToken(c.env, a);
    return r.ok ? c.json({ ok: true }) : apiError(c, 502 as any, "meta_error", r.error ?? "فشل التجديد");
  });

  api.get("/account/diagnostics", async (c) => {
    const a = await currentAccount(c.env.DB, T(c));
    const checks: Array<{ name: string; ok: boolean | null; detail?: string }> = [];
    const miss = missingSecrets(c.env);
    checks.push({ name: "أسرار الخادم", ok: miss.length === 0, detail: miss.length ? `ناقص: ${miss.join(", ")}` : undefined });
    checks.push({ name: "INSTAGRAM_APP_ID", ok: !!c.env.INSTAGRAM_APP_ID });
    checks.push({ name: "PUBLIC_BASE_URL (HTTPS)", ok: c.env.PUBLIC_BASE_URL?.startsWith("https://") ?? false, detail: c.env.PUBLIC_BASE_URL });
    if (T(c) === 1 && emailEnabled(c.env)) {
      const e = await lastEmailError(c.env);
      checks.push({ name: "الإيميل (Resend) — آخر خطأ", ok: e ? null : true, detail: e ? `${new Date(e.at).toISOString()} — ${e.error}` : "لا أخطاء مسجّلة" });
    }
    if (!a || a.status === "disconnected") {
      checks.push({ name: "حساب متصل", ok: false });
      return c.json({ checks });
    }
    checks.push({ name: "حالة التفويض", ok: a.status === "active", detail: a.status });
    const token = await getAccessToken(c.env, c.env.DB, a);
    checks.push({ name: "فك تشفير التوكن", ok: !!token });
    if (token) {
      const meta = metaClient(c.env);
      const me = await meta.getMe(token);
      checks.push({ name: "استدعاء /me", ok: me.ok, detail: me.ok ? `@${me.data.username}` : me.error.message });
      const subs = await meta.getSubscriptions(token);
      const fields = subs.ok ? (subs.data.data?.[0]?.subscribed_fields ?? []) : [];
      checks.push({ name: "اشتراك Webhooks", ok: subs.ok && WEBHOOK_FIELDS.every((f) => fields.includes(f)), detail: subs.ok ? fields.join(", ") || "لا حقول" : subs.error.message });
    }
    checks.push({ name: "آخر حدث Webhook", ok: a.last_webhook_at ? true : null, detail: a.last_webhook_at ? new Date(a.last_webhook_at).toISOString() : "لم يصل أي حدث بعد" });
    checks.push({ name: "التحقق من المتابعة", ok: a.follow_check_support === "supported" ? true : a.follow_check_support === "unsupported" ? false : null, detail: a.follow_check_note ?? a.follow_check_support });
    return c.json({ checks });
  });

  api.post("/account/disconnect", async (c) => {
    const p = await parseBody(c, z.object({ purge: z.boolean().default(false) }));
    if (!p.ok) return p.res;
    const a = await currentAccount(c.env.DB, T(c));
    if (!a) return apiError(c, 404, "no_account", "لا يوجد حساب");
    await disconnectAccount(c.env, a.id, { purge: p.data.purge, actor: c.get("session").username });
    return c.json({ ok: true });
  });

  // ---- Media & stories
  api.get("/media", async (c) => {
    const a = await currentAccount(c.env.DB, T(c));
    if (!a) return c.json({ items: [] });
    const kind = c.req.query("kind") === "story" ? "story" : "media";
    const items = await all(c.env.DB, "SELECT * FROM media_cache WHERE account_id = ? AND kind = ? ORDER BY posted_at DESC LIMIT 1000", a.id, kind);
    return c.json({ items, now: Date.now() });
  });

  api.post("/media/refresh", async (c) => {
    const p = await parseBody(c, z.object({ kind: z.enum(["media", "story"]), after: z.string().max(500).optional(), all: z.boolean().default(true) }));
    if (!p.ok) return p.res;
    const a = await currentAccount(c.env.DB, T(c));
    if (!a || a.status !== "active") return apiError(c, 409, "no_account", "اربط الحساب أولًا");
    const token = await getAccessToken(c.env, c.env.DB, a);
    if (!token) return apiError(c, 409, "no_token", "التفويض غير متاح — أعد الربط");
    const meta = metaClient(c.env);
    // Follow pagination to fetch every post/reel (bounded: max 12 pages × 50 = 600 items per refresh,
    // well inside the Workers Free limit of 50 external requests per invocation).
    const items: MediaItem[] = [];
    let after = p.data.after;
    let next: string | null = null;
    for (let page = 0; page < (p.data.kind === "story" ? 1 : 12); page++) {
      const r = p.data.kind === "story" ? await meta.listStories(token) : await meta.listMedia(token, after);
      if (!r.ok) {
        if (r.error.kind === "auth") await engineContext(c.env).onAuthError?.(a, r.error.message);
        if (!items.length) return apiError(c, 502 as any, "meta_error", r.error.message);
        break;
      }
      items.push(...r.data.data);
      next = r.data.paging?.next ? r.data.paging?.cursors?.after ?? null : null;
      if (!next || !p.data.all) break;
      after = next;
    }
    const now = Date.now();
    const stmts = items.map((m) => cacheMediaStmt(c.env.DB, a.id, m, p.data.kind, now));
    if (stmts.length) await c.env.DB.batch(stmts);
    return c.json({ count: stmts.length, next });
  });

  // A post's stored image link expired: ask Meta for a fresh one (own cached posts only, at most every 10 minutes per post).
  api.post("/media/:id/thumb", async (c) => {
    const id = c.req.param("id");
    if (!/^\d{3,40}$/.test(id)) return apiError(c, 400, "bad_id", "معرّف غير صالح");
    const a = await currentAccount(c.env.DB, T(c));
    if (!a || a.status !== "active") return c.json({ url: null });
    let tokenFailed = false;
    const r = await refreshMediaThumb(c.env.DB, a.id, id, async (mid) => {
      const token = await getAccessToken(c.env, c.env.DB, a);
      if (!token) {
        tokenFailed = true;
        return { ok: false, error: { kind: "auth", httpStatus: 401, message: "no token" } } as any;
      }
      const res = await metaClient(c.env).getMedia(token, mid);
      if (!res.ok && res.error.kind === "auth") await engineContext(c.env).onAuthError?.(a, res.error.message);
      return res;
    });
    return c.json({ url: tokenFailed ? null : r.url });
  });

  // ---- «الردود الذكية» (Claude): the customer's switch and business description; a «جرّب» preview.
  api.get("/ai", async (c) => {
    const open = await aiOpen(c.env.DB, T(c));
    const s = await getSetting<AiSettings | null>(c.env.DB, T(c), AI_SETTING, null);
    return c.json({ open, configured: !!c.env.ANTHROPIC_API_KEY, model: open ? await aiModel(c.env.DB) : null, settings: { enabled: !!s?.enabled, business: s?.business ?? "" } });
  });
  api.put("/ai", async (c) => {
    if (!(await aiOpen(c.env.DB, T(c)))) return apiError(c, 403, "not_available", "الردود الذكية غير متاحة لحسابك بعد");
    const p = await parseBody(c, z.object({ enabled: z.boolean(), business: z.string().trim().max(1500).default("") }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, T(c), AI_SETTING, p.data);
    await audit(c.env.DB, T(c), c.get("session").username, p.data.enabled ? "ai_replies.on" : "ai_replies.off");
    return c.json({ ok: true });
  });
  api.post("/ai/try", async (c) => {
    if (!(await aiOpen(c.env.DB, T(c)))) return apiError(c, 403, "not_available", "الردود الذكية غير متاحة لحسابك بعد");
    if (!c.env.ANTHROPIC_API_KEY) return apiError(c, 503, "not_configured", "مفتاح Claude غير مضاف على الخادم بعد");
    if (!(await rateLimit(c.env.DB, `ai_try:${T(c)}`, 30, 3_600_000))) return apiError(c, 429, "rate_limited", "جربت كثير — حاول بعد ساعة");
    const p = await parseBody(c, z.object({ comment: z.string().trim().min(1).max(300), business: z.string().trim().max(1500).default(""), example: z.string().trim().max(300).default("") }));
    if (!p.ok) return p.res;
    const reply = await smartPublicReply(c.env, c.env.DB, T(c), { comment: p.data.comment, examples: p.data.example ? [p.data.example] : [], dmSent: true, platform: "instagram" }, undefined, { preview: { enabled: true, business: p.data.business } });
    if (!reply) return apiError(c, 422, "ai_failed", "ما قدر Claude يكتب رد لهذا التعليق — جرّب تعليق ثاني");
    return c.json({ reply });
  });

  // ---- «عجلة الحظ»: one wheel per Instagram automation (its content link becomes the wheel link).
  const wheelAllowed = async (c: C) => {
    const e = await ENT(c);
    return e.owner || (e.active && !!e.limits.wheel);
  };
  api.get("/wheels", async (c) => {
    const campaigns = await all<{ id: number; name: string; status: string; type: string }>(c.env.DB, "SELECT id, name, status, type FROM campaigns WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY id DESC", T(c));
    return c.json({ allowed: await wheelAllowed(c), wheels: await wheelStats(c.env.DB, T(c)), campaigns });
  });
  const wheelCampaign = (c: C) => first<{ id: number; final_url: string | null }>(c.env.DB, "SELECT id, final_url FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", Number(c.req.param("cid")), T(c));
  api.get("/wheels/campaign/:cid", async (c) => {
    if (!(await wheelCampaign(c))) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const w = await first<any>(c.env.DB, "SELECT * FROM wheels WHERE campaign_id = ? AND tenant_id = ?", Number(c.req.param("cid")), T(c));
    return c.json({ wheel: w ? { ...w, prizes: parsePrizes(w.prizes) } : null, usage: w ? await prizeUsage(c.env.DB, w.id) : {} });
  });
  api.put("/wheels/campaign/:cid", async (c) => {
    if (!(await wheelAllowed(c))) return apiError(c, 403, "plan_feature", "باقتك لا تشمل: عجلة الحظ — رقِّ باقتك من صفحة «اشتراكي»");
    const camp = await wheelCampaign(c);
    if (!camp) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const p = await parseBody(c, z.object({
      enabled: z.boolean().default(true),
      title: z.string().trim().max(60).nullable().optional(),
      message: z.string().trim().max(600).nullable().optional(),
      shop_url: z.string().trim().url("رابط المتجر غير صحيح").max(500).nullable().optional().or(z.literal("")),
      ends_at: z.number().int().positive().nullable().optional(),
      link_hours: z.number().int().min(1, "مدة الرابط من ساعة وفوق").max(720, "مدة الرابط أقصاها 30 يوم (720 ساعة)").nullable().optional(),
      code_valid_until: z.number().int().positive().nullable().optional(),
      prizes: z.array(z.object({
        id: z.string().max(20).optional(), label: z.string().max(40), code: z.string().max(60).optional(), weight: z.number(), color: z.string().max(10).optional(), lose: z.boolean().optional(),
        max: z.number().int().nullable().optional(), unique: z.boolean().optional(),
        new_codes: z.string().max(200_000).optional(), // unique codes to add, one per line
      })).max(8),
    }));
    if (!p.ok) return p.res;
    const prizes = cleanPrizes(p.data.prizes);
    if (typeof prizes === "string") return apiError(c, 422, "validation", prizes);
    const now = Date.now();
    const shop = p.data.shop_url || null;
    if (shop && !/^https:\/\//i.test(shop)) return apiError(c, 422, "validation", "رابط المتجر لازم يبدأ بـ https://");
    // Unique codes pasted in this save, by prize (the ids cleanPrizes kept or gave).
    const pasted = prizes.map((pr, i) => (pr.unique ? parseCodes(p.data.prizes[i].new_codes ?? "") : { codes: [], skipped: 0 }));
    if (pasted.reduce((a, x) => a + x.codes.length, 0) > 5000) return apiError(c, 422, "validation", "أقصى شي 5000 كود في الحفظة الوحدة");
    const old = await first<{ id: number }>(c.env.DB, "SELECT id FROM wheels WHERE campaign_id = ? AND tenant_id = ?", camp.id, T(c));
    const usage = old ? await prizeUsage(c.env.DB, old.id) : {};
    for (const [i, pr] of prizes.entries()) {
      if (pr.unique && (usage[pr.id]?.free ?? 0) + pasted[i].codes.length === 0) return apiError(c, 422, "validation", `ارفع أكواد «${pr.label}» — كود لكل فائز`);
    }
    const w = await first<{ id: number }>(
      c.env.DB,
      `INSERT INTO wheels (tenant_id, campaign_id, enabled, title, message, prizes, shop_url, ends_at, link_hours, code_valid_until, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(campaign_id) DO UPDATE SET enabled = excluded.enabled, title = excluded.title, message = excluded.message, prizes = excluded.prizes, shop_url = excluded.shop_url,
         ends_at = excluded.ends_at, link_hours = excluded.link_hours, code_valid_until = excluded.code_valid_until, alerts = '', updated_at = excluded.updated_at RETURNING id`,
      T(c), camp.id, p.data.enabled ? 1 : 0, p.data.title || null, p.data.message || null, JSON.stringify(prizes), shop, p.data.ends_at ?? null, p.data.link_hours ?? null, p.data.code_valid_until ?? null, now, now,
    );
    // Free codes of prizes that are gone or no longer unique are dropped; codes already won stay with their winners.
    const keep = prizes.filter((pr) => pr.unique).map((pr) => pr.id);
    await run(c.env.DB, `DELETE FROM wheel_codes WHERE wheel_id = ? AND spin_id IS NULL${keep.length ? ` AND prize_id NOT IN (${keep.map(() => "?").join(",")})` : ""}`, w!.id, ...keep);
    let added = 0;
    let skipped = pasted.reduce((a, x) => a + x.skipped, 0);
    const inserts = prizes.flatMap((pr, i) => pasted[i].codes.map((code) => c.env.DB.prepare("INSERT INTO wheel_codes (wheel_id, tenant_id, prize_id, code, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(wheel_id, code) DO NOTHING RETURNING id").bind(w!.id, T(c), pr.id, code, now)));
    for (let i = 0; i < inserts.length; i += 100) {
      for (const r of await c.env.DB.batch(inserts.slice(i, i + 100))) (r.results?.length ? added++ : skipped++);
    }
    await audit(c.env.DB, T(c), c.get("session").username, "wheel.saved", `campaign:${camp.id}`, { enabled: p.data.enabled, prizes: prizes.length, codes_added: added });
    return c.json({ ok: true, codes_added: added, codes_skipped: skipped });
  });
  // Move a wheel to another automation of the same account that has none (its prizes, codes and spins go with it;
  // links already sent keep working). The old automation sends its own message again.
  api.post("/wheels/campaign/:cid/move", async (c) => {
    const camp = await wheelCampaign(c);
    if (!camp) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const p = await parseBody(c, z.object({ to: z.number().int().positive() }));
    if (!p.ok) return p.res;
    const to = await first<{ id: number }>(c.env.DB, "SELECT id FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", p.data.to, T(c));
    if (!to) return apiError(c, 404, "not_found", "الأتمتة الجديدة غير موجودة");
    if (await first(c.env.DB, "SELECT 1 FROM wheels WHERE campaign_id = ?", to.id)) return apiError(c, 409, "conflict", "هالأتمتة مربوطة بعجلة ثانية");
    const moved = await c.env.DB.prepare("UPDATE wheels SET campaign_id = ?, updated_at = ? WHERE campaign_id = ? AND tenant_id = ?").bind(to.id, Date.now(), camp.id, T(c)).run();
    if (!moved.meta.changes) return apiError(c, 404, "not_found", "ما فيه عجلة على هالأتمتة");
    await audit(c.env.DB, T(c), c.get("session").username, "wheel.moved", `campaign:${camp.id}`, { to: to.id });
    return c.json({ ok: true });
  });
  // Who spun and what they got (the Instagram username only — no other personal data).
  api.get("/wheels/campaign/:cid/winners", async (c) => {
    const camp = await wheelCampaign(c);
    if (!camp) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const w = await first<{ id: number; prizes: string }>(c.env.DB, "SELECT id, prizes FROM wheels WHERE campaign_id = ? AND tenant_id = ?", camp.id, T(c));
    if (!w) return c.json({ rows: [] });
    const prizes = parsePrizes(w.prizes);
    // «used»: only for a unique code (its own winner) — an order in the connected store that used it after the win.
    const rows = await all<{ username: string | null; prize_index: number | null; prize_label: string | null; code: string | null; spun_at: number; unique_code: number; used: number }>(
      c.env.DB,
      `SELECT p.username, s.prize_index, s.prize_label, s.code, s.spun_at,
              EXISTS (SELECT 1 FROM wheel_codes k WHERE k.spin_id = s.id) AS unique_code,
              EXISTS (SELECT 1 FROM store_orders o JOIN stores st ON st.id = o.store_id
                       WHERE st.tenant_id = s.tenant_id AND o.deleted = 0 AND s.code IS NOT NULL AND UPPER(o.coupon) = UPPER(s.code) AND o.ordered_at >= s.spun_at) AS used
         FROM wheel_spins s LEFT JOIN participants p ON p.id = s.participant_id
        WHERE s.wheel_id = ? AND s.tenant_id = ? AND s.test = 0 AND s.spun_at IS NOT NULL ORDER BY s.spun_at DESC LIMIT 2000`,
      w.id, T(c),
    );
    return c.json({ rows: rows.map((r) => ({ username: r.username, prize: r.prize_label ?? prizes[r.prize_index ?? -1]?.label ?? "—", code: r.code ?? "", won: !isLose(prizes[r.prize_index ?? -1] ?? { label: r.prize_label ?? "", code: r.code ?? "" }), at: r.spun_at, used: r.unique_code ? r.used === 1 : null })) });
  });
  // «جرّب العجلة»: the account holder's own link (an hour), to see the wheel before posting — no code from the list,
  // no cap, counted nowhere. Each test replaces the last.
  api.post("/wheels/campaign/:cid/test", async (c) => {
    if (!(await wheelAllowed(c))) return apiError(c, 403, "plan_feature", "باقتك لا تشمل: عجلة الحظ — رقِّ باقتك من صفحة «اشتراكي»");
    const camp = await wheelCampaign(c);
    if (!camp) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const w = await first<{ id: number }>(c.env.DB, "SELECT id FROM wheels WHERE campaign_id = ? AND tenant_id = ?", camp.id, T(c));
    if (!w) return apiError(c, 404, "not_found", "احفظ العجلة أول");
    await run(c.env.DB, "DELETE FROM wheel_spins WHERE wheel_id = ? AND test = 1", w.id);
    const token = randomToken(18);
    // A test has no person behind it: a negative id that no participant has.
    await run(c.env.DB, "INSERT INTO wheel_spins (wheel_id, tenant_id, participant_id, flow_id, token, created_at, test) VALUES (?, ?, ?, NULL, ?, ?, 1)", w.id, T(c), -Date.now(), token, Date.now());
    const base = (c.env.PUBLIC_BASE_URL || new URL(c.req.url).origin).replace(/\/+$/, "");
    return c.json({ url: `${base}/w/${token}` });
  });
  api.delete("/wheels/campaign/:cid", async (c) => {
    const camp = await wheelCampaign(c);
    if (!camp) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    await run(c.env.DB, "DELETE FROM wheel_codes WHERE wheel_id IN (SELECT id FROM wheels WHERE campaign_id = ? AND tenant_id = ?)", camp.id, T(c));
    await run(c.env.DB, "DELETE FROM wheel_spins WHERE wheel_id IN (SELECT id FROM wheels WHERE campaign_id = ? AND tenant_id = ?)", camp.id, T(c));
    await run(c.env.DB, "DELETE FROM wheels WHERE campaign_id = ? AND tenant_id = ?", camp.id, T(c));
    await audit(c.env.DB, T(c), c.get("session").username, "wheel.deleted", `campaign:${camp.id}`);
    return c.json({ ok: true });
  });

  // ---- Campaigns
  api.get("/campaigns", async (c) => {
    const q = (c.req.query("q") ?? "").slice(0, 100);
    const status = c.req.query("status");
    const type = c.req.query("type");
    const where = ["c.tenant_id = ?", "deleted_at IS NULL"];
    const params: unknown[] = [T(c)];
    if (q) {
      where.push("name LIKE ? ESCAPE '\\'");
      params.push(`%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`);
    }
    if (status && ["draft", "active", "paused", "archived"].includes(status)) {
      where.push("status = ?");
      params.push(status);
    }
    if (type && ["comment", "story_reply", "story_mention"].includes(type)) {
      where.push("type = ?");
      params.push(type);
    }
    const rows = await all(
      c.env.DB,
      `SELECT c.*, (SELECT COUNT(*) FROM conversation_flows f WHERE f.campaign_id = c.id AND f.is_demo = 0) AS flows_count,
              (SELECT COUNT(DISTINCT f.participant_id) FROM conversation_flows f WHERE f.campaign_id = c.id AND f.is_demo = 0) AS people_count,
              (SELECT COUNT(DISTINCT f.participant_id) FROM conversation_flows f WHERE f.campaign_id = c.id AND f.is_demo = 0 AND f.state = 'content_sent') AS delivered_count,
              (SELECT m.thumbnail_url FROM campaign_media cm JOIN media_cache m ON m.media_id = cm.media_id WHERE cm.campaign_id = c.id AND m.thumbnail_url IS NOT NULL LIMIT 1) AS cover_url,
              (SELECT m.media_id FROM campaign_media cm JOIN media_cache m ON m.media_id = cm.media_id WHERE cm.campaign_id = c.id AND m.thumbnail_url IS NOT NULL LIMIT 1) AS cover_media_id,
              (SELECT COUNT(*) FROM campaign_media cm WHERE cm.campaign_id = c.id) AS media_count,
              CASE WHEN c.lamma = 1 THEN ${LAMMA_COUNT_SQL} END AS lamma_count
         FROM campaigns c WHERE ${where.join(" AND ")} ORDER BY id DESC`,
      ...params,
    );
    return c.json(rows);
  });

  api.get("/campaigns/:id", async (c) => {
    const id = idParam(c);
    const row = id && (await first(c.env.DB, "SELECT * FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", id, T(c)));
    if (!row) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const [keywords, media] = await Promise.all([
      all(c.env.DB, "SELECT keyword, kind, match_type FROM campaign_keywords WHERE campaign_id = ? ORDER BY id", id),
      all<{ media_id: string }>(c.env.DB, "SELECT media_id FROM campaign_media WHERE campaign_id = ?", id),
    ]);
    // The scheduled post this campaign waits for (until it is published and gets its id).
    const scheduled_post = await first(
      c.env.DB,
      "SELECT id, kind, publish_at, status FROM scheduled_posts WHERE campaign_id = ? AND tenant_id = ? AND status NOT IN ('published','cancelled') ORDER BY publish_at LIMIT 1",
      id,
      T(c),
    );
    return c.json({ ...row, keywords, media_ids: media.map((m) => m.media_id), scheduled_post });
  });

  // Per-post performance of one campaign: comments, people reached, follow conversions, deliveries.
  // «الأسرع يكسب»: who won what, in order (gifts are handed out by hand, so this is part of every plan).
  api.get("/campaigns/:id/winners", async (c) => {
    const id = idParam(c);
    const row = id && (await first(c.env.DB, "SELECT id FROM campaigns WHERE id = ? AND tenant_id = ? AND race = 1 AND deleted_at IS NULL", id, T(c)));
    if (!row) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    // Someone whose message failed and who commented again has two rows with one place: the last one counts.
    const items = await all(
      c.env.DB,
      `SELECT f.race_rank AS rank, f.race_prize AS prize, f.race_code AS code, f.state, f.created_at AS at, p.username
         FROM conversation_flows f JOIN participants p ON p.id = f.participant_id
        WHERE f.campaign_id = ? AND f.is_demo = 0 AND f.race_prize IS NOT NULL
          AND f.id = (SELECT MAX(x.id) FROM conversation_flows x WHERE x.campaign_id = f.campaign_id AND x.is_demo = 0 AND x.race_rank = f.race_rank)
        ORDER BY f.race_rank LIMIT 1000`,
      id,
    );
    return c.json({ items });
  });

  api.get("/campaigns/:id/stats", async (c) => {
    const blocked = await planBlock(c, "campaign_stats");
    if (blocked) return blocked;
    const id = idParam(c);
    const campaign = id && (await first<{ id: number; type: string; require_follow: number }>(c.env.DB, "SELECT id, type, require_follow FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", id, T(c)));
    if (!campaign) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const days = Number(c.req.query("days") ?? 0);
    const since = days > 0 ? Date.now() - Math.min(days, 3650) * 86_400_000 : 0;
    const db = c.env.DB;
    // One row per flow with the facts we aggregate on (first follow result, did we reach them, did they convert).
    const perFlow = `
      SELECT f.id, f.participant_id, COALESCE(f.source_media_id, '') AS media_id, f.state, f.public_reply_status, f.created_at, f.link_clicks, f.link_first_click_at, f.link_reminded_at,
             (SELECT fc.result FROM follow_checks fc WHERE fc.flow_id = f.id AND fc.result IN ('following','not_following') ORDER BY fc.id LIMIT 1) AS first_follow,
             EXISTS (SELECT 1 FROM follow_checks fc WHERE fc.flow_id = f.id AND fc.result <> 'needs_interaction') AS checked,
             EXISTS (SELECT 1 FROM follow_checks fc WHERE fc.flow_id = f.id AND fc.result = 'not_following') AS saw_not_following,
             EXISTS (SELECT 1 FROM follow_checks fc WHERE fc.flow_id = f.id AND fc.result = 'following') AS saw_following,
             (f.private_reply_status = 'accepted' OR EXISTS (
                SELECT 1 FROM action_jobs j WHERE j.flow_id = f.id AND j.kind = 'send_message' AND j.status = 'accepted')) AS reached
        FROM conversation_flows f
       WHERE f.campaign_id = ? AND f.is_demo = 0 AND f.created_at >= ?`;
    const agg = `
      COUNT(*) AS triggers,
      COUNT(DISTINCT participant_id) AS people,
      COUNT(DISTINCT CASE WHEN reached THEN participant_id END) AS reached,
      COUNT(DISTINCT CASE WHEN checked THEN participant_id END) AS interacted,
      COUNT(DISTINCT CASE WHEN first_follow = 'following' THEN participant_id END) AS already_following,
      COUNT(DISTINCT CASE WHEN saw_not_following AND saw_following THEN participant_id END) AS new_followers,
      COUNT(DISTINCT CASE WHEN saw_not_following AND NOT saw_following THEN participant_id END) AS not_followed,
      COUNT(DISTINCT CASE WHEN state = 'content_sent' THEN participant_id END) AS delivered,
      SUM(state IN ('awaiting_user_interaction','awaiting_follow','checking_follow','ready_to_deliver','delivering','trigger_received')) AS waiting,
      SUM(state IN ('expired','failed','cancelled','verification_unavailable')) AS dropped,
      SUM(public_reply_status = 'accepted') AS public_replies,
      COUNT(DISTINCT CASE WHEN link_clicks > 0 THEN participant_id END) AS clicked,
      COALESCE(SUM(link_clicks), 0) AS clicks_total,
      COUNT(DISTINCT CASE WHEN link_reminded_at IS NOT NULL THEN participant_id END) AS reminded,
      COUNT(DISTINCT CASE WHEN link_first_click_at >= link_reminded_at THEN participant_id END) AS reminded_clicked,
      MAX(created_at) AS last_at`;
    const [rows, totals, comments] = await Promise.all([
      all<any>(db, `SELECT media_id, ${agg} FROM (${perFlow}) GROUP BY media_id`, id, since),
      first<any>(db, `SELECT ${agg} FROM (${perFlow})`, id, since),
      all<{ media_id: string; total: number; matched: number }>(
        db,
        `SELECT media_id, COUNT(*) AS total, SUM(campaign_id = ?) AS matched FROM webhook_events
          WHERE account_ig_id IN ${TENANT_IG_IDS} AND event_type = 'comment' AND is_demo = 0 AND received_at >= ? AND media_id IS NOT NULL
            AND (media_id IN (SELECT media_id FROM campaign_media WHERE campaign_id = ?) OR campaign_id = ?)
          GROUP BY media_id`,
        id, T(c), since, id, id,
      ),
    ]);
    const mediaIds = new Set<string>([...rows.map((r) => r.media_id), ...comments.map((r) => r.media_id)].filter(Boolean));
    for (const m of await all<{ media_id: string }>(db, "SELECT media_id FROM campaign_media WHERE campaign_id = ?", id)) mediaIds.add(m.media_id);
    const meta = mediaIds.size
      ? await all<any>(db, `SELECT media_id, caption, permalink, thumbnail_url, media_product_type, posted_at FROM media_cache WHERE account_id IN ${TENANT_ACCOUNTS} AND media_id IN (${[...mediaIds].map(() => "?").join(",")})`, T(c), ...mediaIds)
      : [];
    const byId = new Map(meta.map((m) => [m.media_id, m]));
    const empty = { triggers: 0, people: 0, reached: 0, interacted: 0, already_following: 0, new_followers: 0, not_followed: 0, delivered: 0, clicked: 0, clicks_total: 0, reminded: 0, reminded_clicked: 0, waiting: 0, dropped: 0, public_replies: 0, last_at: null };
    const commentsBy = new Map(comments.map((r) => [r.media_id, r]));
    const media = [...new Set<string>([...mediaIds, ...rows.map((r) => r.media_id)])].map((mid) => ({
      ...empty,
      ...(rows.find((r) => r.media_id === mid) ?? {}),
      media_id: mid || null,
      comments_total: commentsBy.get(mid)?.total ?? 0,
      comments_matched: commentsBy.get(mid)?.matched ?? 0,
      media: byId.get(mid) ?? null,
    }));
    media.sort((a, b) => b.people - a.people || b.comments_total - a.comments_total);
    return c.json({
      campaign,
      since,
      totals: { ...empty, ...(totals ?? {}), comments_total: comments.reduce((n, r) => n + r.total, 0), comments_matched: comments.reduce((n, r) => n + (r.matched ?? 0), 0) },
      media,
    });
  });

  // Who interacted with a campaign: one row per person (latest interaction), with the same flags as the stats.
  // Comment check: every comment Instagram has on the campaign's posts vs what we recorded and answered.
  // import=true also queues the ones we never received (still inside Meta's 7-day private-reply window).
  api.post("/campaigns/:id/audit", async (c) => {
    const blocked = await planBlock(c, "campaign_stats");
    if (blocked) return blocked;
    const id = idParam(c);
    if (!id) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const body = await c.req.json().catch(() => ({}));
    const importMissing = (body as any)?.import === true;
    if (importMissing) {
      const b = await planBlock(c, "recover");
      if (b) return b;
    }
    if (!(await rateLimit(c.env.DB, `audit:${T(c)}`, 20, 3_600_000))) return apiError(c, 429, "rate_limited", "انتظر قليلًا قبل فحص التعليقات مرة أخرى");
    let used = 0;
    const ctx = engineContext(c.env, () => used++);
    const mediaId = typeof (body as any)?.media_id === "string" && (body as any).media_id.length <= 64 ? (body as any).media_id : undefined;
    const r = await auditCampaignComments(ctx, T(c), id, { importMissing, mediaId });
    if (!r) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    if (r.imported > 0) {
      await audit(c.env.DB, T(c), c.get("session").username, "comments.recovered", String(id), { imported: r.imported, via: "campaign_audit" });
      c.executionCtx.waitUntil(
        runQueue(ctx, { maxJobs: 20, includeDemo: false, deadlineMs: 25_000, budget: { used: () => used, limit: 44 } }).catch((e) => console.error("audit queue", sanitize(String(e)))),
      );
    }
    return c.json(r);
  });

  // ---- Analytics (from what the system recorded; Instagram's own metrics need the insights permission)
  const analyticsFilter = async (c: C): Promise<AnalyticsFilter | null> => {
    const now = Date.now();
    const from = Number(c.req.query("from"));
    const to = Number(c.req.query("to"));
    if (!Number.isFinite(from) || !Number.isFinite(to) || from <= 0 || to <= from || to - from > 400 * 86_400_000) return null;
    const type = c.req.query("type");
    const tz = await getSetting<string>(c.env.DB, T(c), "timezone", "Asia/Riyadh");
    return {
      from,
      to: Math.min(to, now + 60_000),
      campaignId: Number(c.req.query("campaign_id")) || undefined,
      mediaId: (c.req.query("media_id") || "").slice(0, 64) || undefined,
      type: type === "comment" || type === "story_reply" || type === "story_mention" ? (type as EventType) : undefined,
      tzOffsetMin: tzOffsetMinutes(tz || "Asia/Riyadh"),
    };
  };
  // Facebook in «التحليلات»: from Shayyek's own records of the connected Page (comments, automatic replies, Messenger).
  api.get("/facebook/analytics", async (c) => {
    const blocked = await fbRulesGate(c);
    if (blocked) return blocked;
    const f = await analyticsFilter(c);
    if (!f) return apiError(c, 422, "validation", "فترة غير صحيحة");
    return c.json({ generated_at: Date.now(), filter: { from: f.from, to: f.to, tz_offset_min: f.tzOffsetMin }, ...(await facebookAnalytics(c.env.DB, T(c), f)) });
  });
  api.get("/analytics", async (c) => {
    const blocked = await planBlock(c, "campaign_stats");
    if (blocked) return blocked;
    const f = await analyticsFilter(c);
    if (!f) return apiError(c, 422, "validation", "فترة غير صحيحة");
    const heat = (["comments", "messages", "clicks"] as const).includes(c.req.query("heat") as HeatKind) ? (c.req.query("heat") as HeatKind) : "comments";
    const db = c.env.DB;
    const [overview, campaigns, posts, heatmap, devices, follow, retention, recheck_enabled, recheck_days, instagram] = await Promise.all([
      analyticsOverview(db, T(c), f),
      analyticsByCampaign(db, T(c), f),
      analyticsByPost(db, T(c), f),
      analyticsHeatmap(db, T(c), f, heat),
      analyticsDevices(db, T(c), f),
      analyticsFollow(db, T(c), f),
      analyticsRetention(db, T(c), f),
      getSetting(db, T(c), "follow_recheck_enabled", false),
      getSetting(db, T(c), "follow_recheck_days", 7),
      insightsSummary(db, T(c), f),
    ]);
    return c.json({
      generated_at: Date.now(),
      filter: { from: f.from, to: f.to, campaign_id: f.campaignId ?? null, media_id: f.mediaId ?? null, type: f.type ?? null, tz_offset_min: f.tzOffsetMin },
      overview,
      campaigns,
      posts,
      heatmap,
      devices,
      follow,
      retention,
      recheck: { enabled: !!recheck_enabled, days: Number(recheck_days) || 7 },
      instagram: { ...instagram, scope_mode: c.get("session").is_owner ? await insightsScopeMode(db) : undefined },
    });
  });
  // Every stored reading of one post (lifetime values over time).
  api.get("/analytics/media/:mid/insights", async (c) => {
    const blocked = await planBlock(c, "campaign_stats");
    if (blocked) return blocked;
    return c.json({ items: await mediaInsightsSeries(c.env.DB, T(c), c.req.param("mid").slice(0, 64)) });
  });
  // Manual refresh of Instagram metrics (a few times an hour; the hourly job does the rest).
  api.post("/analytics/insights/refresh", async (c) => {
    const blocked = await planBlock(c, "campaign_stats");
    if (blocked) return blocked;
    const account = await insightsAccount(c.env.DB, T(c));
    if (!account) return apiError(c, 409, "no_permission", "صلاحية الإحصاءات غير مفعّلة على الحساب المربوط");
    if (!(await rateLimit(c.env.DB, `insights:${T(c)}`, 4, 3_600_000))) return apiError(c, 429, "rate_limited", "حدّثت كثير — جرّب بعد شوي (4 مرات بالساعة)");
    const token = await getAccessToken(c.env, c.env.DB, account);
    if (!token) return apiError(c, 409, "no_token", "أعد ربط الحساب");
    const summary = await captureInsights(c.env.DB, metaClient(c.env), account, token, T(c), { left: 14 });
    return c.json({ ok: !summary.stopped || summary.stopped === "budget", summary });
  });
  // Owner: who is asked for the insights permission when connecting (it must be added to the Meta app first).
  api.put("/analytics/insights-scope", async (c) => {
    if (!c.get("session").is_owner) return apiError(c, 403, "owner_only", "هذا الإعداد متاح لإدارة الخدمة فقط");
    const p = await parseBody(c, z.object({ mode: z.enum(["off", "owner", "all"]) }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, OWNER_TENANT, "insights_scope", p.data.mode);
    await audit(c.env.DB, T(c), c.get("session").username, "insights_scope.updated", undefined, p.data);
    return c.json({ ok: true });
  });
  api.put("/analytics/recheck", async (c) => {
    const p = await parseBody(c, z.object({ enabled: z.boolean(), days: z.number().int().min(1).max(90) }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, T(c), "follow_recheck_enabled", p.data.enabled);
    await setSetting(c.env.DB, T(c), "follow_recheck_days", p.data.days);
    await audit(c.env.DB, T(c), c.get("session").username, "follow_recheck.updated", undefined, p.data);
    return c.json({ ok: true });
  });


  // ---- Scheduled publishing (official Content Publishing API; files in the private R2 bucket until published)
  const POST_EDITABLE = ["draft", "scheduled", "failed", "cancelled"];
  const schedAccount = async (c: C) =>
    first<{ id: number; scopes: string | null; status: string }>(c.env.DB, "SELECT id, scopes, status FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 0 ORDER BY (status = 'active') DESC, id LIMIT 1", T(c));
  const ownPost = async (c: C) => {
    const id = idParam(c);
    return id ? first<any>(c.env.DB, "SELECT * FROM scheduled_posts WHERE id = ? AND tenant_id = ?", id, T(c)) : null;
  };
  const postBody = z.object({
    kind: z.enum(["IMAGE", "CAROUSEL", "REELS", "STORY"]),
    caption: z.string().max(LIMITS.captionChars).optional().nullable(),
    publish_at: z.number().int().positive(),
    share_to_feed: z.boolean().optional(),
    campaign_id: z.number().int().positive().optional().nullable(),
  });
  const checkCampaign = async (c: C, id: number | null | undefined) =>
    !id || !!(await first(c.env.DB, "SELECT id FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", id, T(c)));

  api.get("/schedule/meta", async (c) => {
    const a = await schedAccount(c);
    const e = await ENT(c);
    return c.json({
      plan: !!e.active && !!e.limits.scheduling,
      connected: !!a && a.status === "active",
      granted: !!a && hasPublishScope(a.scopes),
      requested: await wantsPublishScope(c.env.DB, T(c)),
      storage: !!c.env.MEDIA,
      limits: LIMITS,
      tz_offset_min: tzOffsetMinutes((await getSetting<string>(c.env.DB, T(c), "timezone", "Asia/Riyadh")) || "Asia/Riyadh"),
    });
  });
  api.get("/schedule", async (c) => {
    const blocked = await planBlock(c, "scheduling");
    if (blocked) return blocked;
    const from = Number(c.req.query("from")) || Date.now() - 31 * 86_400_000;
    const to = Number(c.req.query("to")) || Date.now() + 62 * 86_400_000;
    const items = await all<any>(
      c.env.DB,
      `SELECT p.id, p.kind, p.caption, p.publish_at, p.status, p.campaign_id, p.media_id, p.permalink, p.last_error, p.published_at, p.share_to_feed,
              (SELECT c2.name FROM campaigns c2 WHERE c2.id = p.campaign_id) AS campaign_name,
              (SELECT m.id FROM scheduled_media m WHERE m.post_id = p.id AND m.role = 'item' AND m.deleted_at IS NULL ORDER BY m.position LIMIT 1) AS thumb_id,
              (SELECT m.mime FROM scheduled_media m WHERE m.post_id = p.id AND m.role = 'item' ORDER BY m.position LIMIT 1) AS thumb_mime,
              (SELECT COUNT(*) FROM scheduled_media m WHERE m.post_id = p.id AND m.role = 'item') AS files,
              (SELECT mc.thumbnail_url FROM media_cache mc WHERE mc.media_id = p.media_id AND mc.account_id = p.account_id) AS published_thumb
         FROM scheduled_posts p WHERE p.tenant_id = ? AND p.publish_at >= ? AND p.publish_at < ? ORDER BY p.publish_at LIMIT 500`,
      T(c),
      from,
      to,
    );
    return c.json({ items });
  });
  api.get("/schedule/:id", async (c) => {
    const blocked = await planBlock(c, "scheduling");
    if (blocked) return blocked;
    const post = await ownPost(c);
    if (!post) return apiError(c, 404, "not_found", "المنشور غير موجود");
    post.campaign_name = post.campaign_id ? (await first<{ name: string }>(c.env.DB, "SELECT name FROM campaigns WHERE id = ? AND tenant_id = ?", post.campaign_id, T(c)))?.name ?? null : null;
    const [media, log] = await Promise.all([
      all(c.env.DB, "SELECT id, position, role, mime, size, width, height, deleted_at FROM scheduled_media WHERE post_id = ? ORDER BY role DESC, position", post.id),
      all(c.env.DB, "SELECT at, step, ok, detail FROM publish_log WHERE post_id = ? ORDER BY at, id LIMIT 200", post.id),
    ]);
    return c.json({ post, media, log });
  });
  api.post("/schedule", async (c) => {
    const blocked = await planBlock(c, "scheduling");
    if (blocked) return blocked;
    const p = await parseBody(c, postBody);
    if (!p.ok) return p.res;
    const a = await schedAccount(c);
    if (!a || a.status !== "active") return apiError(c, 409, "no_account", "اربط حساب إنستقرام أولًا");
    if (!hasPublishScope(a.scopes)) return apiError(c, 409, "no_permission", "صلاحية النشر غير مفعّلة على الحساب — أعد الربط ووافق عليها");
    if (!c.env.MEDIA) return apiError(c, 503, "no_storage", "مساحة حفظ الملفات غير مفعّلة على الخادم");
    if (!(await checkCampaign(c, p.data.campaign_id))) return apiError(c, 404, "campaign", "الأتمتة غير موجودة");
    if ((await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM scheduled_posts WHERE tenant_id = ? AND status IN ('draft','scheduled','publishing','uncertain')", T(c)))!.n >= 100)
      return apiError(c, 409, "too_many", "عندك 100 منشور مجدول أو مسودة — احذف بعضها أولًا");
    const now = Date.now();
    const r = await first<{ id: number }>(
      c.env.DB,
      `INSERT INTO scheduled_posts (tenant_id, account_id, kind, caption, publish_at, status, share_to_feed, campaign_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?) RETURNING id`,
      T(c), a.id, p.data.kind, p.data.caption?.trim() || null, p.data.publish_at, p.data.share_to_feed === false ? 0 : 1, p.data.campaign_id ?? null, now, now,
    );
    return c.json({ id: r!.id });
  });
  api.patch("/schedule/:id", async (c) => {
    const blocked = await planBlock(c, "scheduling");
    if (blocked) return blocked;
    const post = await ownPost(c);
    if (!post) return apiError(c, 404, "not_found", "المنشور غير موجود");
    if (!POST_EDITABLE.includes(post.status)) return apiError(c, 409, "locked", "المنشور قيد النشر أو منشور — ما يتعدّل");
    const p = await parseBody(c, postBody.partial());
    if (!p.ok) return p.res;
    if (!(await checkCampaign(c, p.data.campaign_id))) return apiError(c, 404, "campaign", "الأتمتة غير موجودة");
    const d = p.data;
    await run(
      c.env.DB,
      `UPDATE scheduled_posts SET kind = COALESCE(?, kind), caption = CASE WHEN ? THEN ? ELSE caption END, publish_at = COALESCE(?, publish_at),
         share_to_feed = COALESCE(?, share_to_feed), campaign_id = CASE WHEN ? THEN ? ELSE campaign_id END,
         status = 'draft', updated_at = ? WHERE id = ?`,
      d.kind ?? null, d.caption !== undefined ? 1 : 0, d.caption?.trim() || null, d.publish_at ?? null,
      d.share_to_feed === undefined ? null : d.share_to_feed ? 1 : 0, d.campaign_id !== undefined ? 1 : 0, d.campaign_id ?? null, Date.now(), post.id,
    );
    return c.json({ ok: true });
  });
  // Raw file upload (body = the file). Images must already be JPEG (the app converts them before uploading).
  api.put("/schedule/:id/media", async (c) => {
    const blocked = await planBlock(c, "scheduling");
    if (blocked) return blocked;
    if (!c.env.MEDIA) return apiError(c, 503, "no_storage", "مساحة حفظ الملفات غير مفعّلة على الخادم");
    const post = await ownPost(c);
    if (!post) return apiError(c, 404, "not_found", "المنشور غير موجود");
    if (!POST_EDITABLE.includes(post.status)) return apiError(c, 409, "locked", "المنشور قيد النشر أو منشور — ما يتعدّل");
    const mime = (c.req.header("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
    const size = Number(c.req.header("Content-Length") ?? 0);
    if (!isImage(mime) && !isVideo(mime)) return apiError(c, 422, "type", "نوع ملف غير مدعوم: الصور JPEG والفيديو MP4");
    if (!size || size > (isVideo(mime) ? LIMITS.singleUploadBytes : LIMITS.imageBytes)) return apiError(c, 422, "size", isVideo(mime) ? "الفيديو كبير — يُرفع على أجزاء" : "الصورة أكبر من 8 ميجا");
    const role = c.req.query("role") === "cover" ? "cover" : "item";
    const count = (await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM scheduled_media WHERE post_id = ? AND deleted_at IS NULL", post.id))!.n;
    if (count >= LIMITS.carouselMax + 1) return apiError(c, 409, "too_many", "وصلت للحد الأعلى من الملفات");
    if (!(await rateLimit(c.env.DB, `upload:${T(c)}`, 120, 3_600_000))) return apiError(c, 429, "rate_limited", "رفعت ملفات كثيرة — جرّب بعد شوي");
    const key = `t${T(c)}-p${post.id}-${randomToken(12)}.${isVideo(mime) ? (mime === "video/quicktime" ? "mov" : "mp4") : "jpg"}`;
    const body = c.req.raw.body;
    if (!body) return apiError(c, 400, "empty", "الملف فاضي");
    await c.env.MEDIA.put(key, body, { httpMetadata: { contentType: mime } });
    const pos = Number(c.req.query("position"));
    const r = await first<{ id: number }>(
      c.env.DB,
      "INSERT INTO scheduled_media (post_id, position, role, r2_key, mime, size, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
      post.id, Number.isFinite(pos) ? pos : count, role, key, mime, size, Number(c.req.query("w")) || null, Number(c.req.query("h")) || null, Date.now(),
    );
    await run(c.env.DB, "UPDATE scheduled_posts SET status = 'draft', updated_at = ? WHERE id = ? AND status != 'draft'", Date.now(), post.id);
    return c.json({ id: r!.id });
  });

  // Large videos (over the 100 MB request limit) go up in parts: start → parts (≤ 95 MB each) → complete.
  const partKeyOk = (c: C, postId: number, key: string) => new RegExp(`^t${T(c)}-p${postId}-[A-Za-z0-9_-]{8,40}\\.(mp4|mov)$`).test(key);
  api.post("/schedule/:id/media/multipart", async (c) => {
    const blocked = await planBlock(c, "scheduling");
    if (blocked) return blocked;
    if (!c.env.MEDIA) return apiError(c, 503, "no_storage", "مساحة حفظ الملفات غير مفعّلة على الخادم");
    const post = await ownPost(c);
    if (!post) return apiError(c, 404, "not_found", "المنشور غير موجود");
    if (!POST_EDITABLE.includes(post.status)) return apiError(c, 409, "locked", "المنشور قيد النشر أو منشور — ما يتعدّل");
    const p = await parseBody(c, z.object({ mime: z.enum(["video/mp4", "video/quicktime"]), size: z.number().int().positive() }));
    if (!p.ok) return p.res;
    const max = post.kind === "REELS" ? LIMITS.reelBytes : LIMITS.videoBytes;
    if (p.data.size > max) return apiError(c, 422, "size", post.kind === "REELS" ? "فيديو الريل أكبر من 300 ميجا (حد Meta)" : "الفيديو أكبر من 100 ميجا (حد Meta)");
    if (!(await rateLimit(c.env.DB, `upload:${T(c)}`, 120, 3_600_000))) return apiError(c, 429, "rate_limited", "رفعت ملفات كثيرة — جرّب بعد شوي");
    const key = `t${T(c)}-p${post.id}-${randomToken(12)}.${p.data.mime === "video/quicktime" ? "mov" : "mp4"}`;
    const up = await c.env.MEDIA.createMultipartUpload(key, { httpMetadata: { contentType: p.data.mime } });
    return c.json({ key, upload_id: up.uploadId, part_bytes: LIMITS.partBytes });
  });
  api.put("/schedule/:id/media/multipart/part", async (c) => {
    if (!c.env.MEDIA) return apiError(c, 503, "no_storage", "مساحة حفظ الملفات غير مفعّلة على الخادم");
    const post = await ownPost(c);
    const key = c.req.query("key") ?? "";
    const n = Number(c.req.query("n"));
    const size = Number(c.req.header("Content-Length") ?? 0);
    if (!post || !partKeyOk(c, post.id, key) || !(n >= 1 && n <= 100)) return apiError(c, 404, "not_found", "الرفع غير موجود");
    if (!size || size > LIMITS.singleUploadBytes || !c.req.raw.body) return apiError(c, 422, "size", "جزء غير صالح");
    const part = await c.env.MEDIA.resumeMultipartUpload(key, c.req.query("upload_id") ?? "").uploadPart(n, c.req.raw.body);
    return c.json({ n: part.partNumber, etag: part.etag });
  });
  api.post("/schedule/:id/media/multipart/complete", async (c) => {
    if (!c.env.MEDIA) return apiError(c, 503, "no_storage", "مساحة حفظ الملفات غير مفعّلة على الخادم");
    const post = await ownPost(c);
    const p = await parseBody(c, z.object({
      key: z.string().max(120), upload_id: z.string().min(1).max(2000), parts: z.array(z.object({ n: z.number().int().min(1).max(100), etag: z.string().min(1).max(200) })).min(1).max(100),
      position: z.number().int().min(0).max(20).optional(), w: z.number().int().optional(), h: z.number().int().optional(),
    }));
    if (!p.ok) return p.res;
    if (!post || !partKeyOk(c, post.id, p.data.key)) return apiError(c, 404, "not_found", "الرفع غير موجود");
    if (!POST_EDITABLE.includes(post.status)) return apiError(c, 409, "locked", "المنشور قيد النشر أو منشور — ما يتعدّل");
    const up = c.env.MEDIA.resumeMultipartUpload(p.data.key, p.data.upload_id);
    const obj = await up.complete(p.data.parts.map((x) => ({ partNumber: x.n, etag: x.etag })));
    const max = post.kind === "REELS" ? LIMITS.reelBytes : LIMITS.videoBytes;
    if (obj.size > max) {
      await c.env.MEDIA.delete(p.data.key);
      return apiError(c, 422, "size", "الفيديو أكبر من حد Meta");
    }
    const count = (await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM scheduled_media WHERE post_id = ? AND deleted_at IS NULL", post.id))!.n;
    const r = await first<{ id: number }>(
      c.env.DB,
      "INSERT INTO scheduled_media (post_id, position, role, r2_key, mime, size, width, height, created_at) VALUES (?, ?, 'item', ?, ?, ?, ?, ?, ?) RETURNING id",
      post.id, p.data.position ?? count, p.data.key, obj.httpMetadata?.contentType ?? "video/mp4", obj.size, p.data.w ?? null, p.data.h ?? null, Date.now(),
    );
    await run(c.env.DB, "UPDATE scheduled_posts SET status = 'draft', updated_at = ? WHERE id = ? AND status != 'draft'", Date.now(), post.id);
    return c.json({ id: r!.id });
  });
  // Preview of an uploaded file for its owner (the bucket is private).
  api.get("/schedule/media/:mid", async (c) => {
    const mid = Number(c.req.param("mid"));
    const m = mid ? await first<{ r2_key: string }>(c.env.DB, "SELECT m.r2_key FROM scheduled_media m JOIN scheduled_posts p ON p.id = m.post_id WHERE m.id = ? AND p.tenant_id = ? AND m.deleted_at IS NULL", mid, T(c)) : null;
    const obj = m && c.env.MEDIA ? await c.env.MEDIA.get(m.r2_key) : null;
    if (!obj) return c.text("not found", 404);
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream", "Cache-Control": "private, max-age=600" } });
  });
  api.delete("/schedule/:id/media/:mid", async (c) => {
    const post = await ownPost(c);
    if (!post) return apiError(c, 404, "not_found", "المنشور غير موجود");
    if (!POST_EDITABLE.includes(post.status)) return apiError(c, 409, "locked", "المنشور قيد النشر أو منشور — ما يتعدّل");
    const m = await first<{ id: number; r2_key: string }>(c.env.DB, "SELECT id, r2_key FROM scheduled_media WHERE id = ? AND post_id = ?", Number(c.req.param("mid")), post.id);
    if (!m) return apiError(c, 404, "not_found", "الملف غير موجود");
    await c.env.MEDIA?.delete(m.r2_key).catch(() => undefined);
    await run(c.env.DB, "DELETE FROM scheduled_media WHERE id = ?", m.id);
    await run(c.env.DB, "UPDATE scheduled_posts SET status = 'draft', updated_at = ? WHERE id = ?", Date.now(), post.id);
    return c.json({ ok: true });
  });
  // Draft → scheduled, after the same checks Meta applies (type, count, JPEG, sizes, caption).
  api.post("/schedule/:id/submit", async (c) => {
    const blocked = await planBlock(c, "scheduling");
    if (blocked) return blocked;
    const post = await ownPost(c);
    if (!post) return apiError(c, 404, "not_found", "المنشور غير موجود");
    if (!POST_EDITABLE.includes(post.status)) return apiError(c, 409, "locked", "المنشور قيد النشر أو منشور");
    const a = await schedAccount(c);
    if (!a || a.status !== "active" || !hasPublishScope(a.scopes)) return apiError(c, 409, "no_permission", "صلاحية النشر غير مفعّلة على الحساب — أعد الربط ووافق عليها");
    const media = await all<any>(c.env.DB, "SELECT role, mime, size FROM scheduled_media WHERE post_id = ? AND deleted_at IS NULL", post.id);
    const err = validatePost({ kind: post.kind as PostKind, caption: post.caption, publish_at: post.publish_at }, media);
    if (err) return apiError(c, 422, "validation", err);
    await run(
      c.env.DB,
      `UPDATE scheduled_posts SET status = 'scheduled', account_id = ?, container_id = NULL, children = NULL, publish_requested_at = NULL, attempts = 0,
         next_attempt_at = NULL, last_error = NULL, updated_at = ? WHERE id = ?`,
      a.id, Date.now(), post.id,
    );
    await audit(c.env.DB, T(c), c.get("session").username, "schedule.scheduled", String(post.id), { kind: post.kind, publish_at: post.publish_at });
    return c.json({ ok: true });
  });
  api.post("/schedule/:id/cancel", async (c) => {
    const post = await ownPost(c);
    if (!post) return apiError(c, 404, "not_found", "المنشور غير موجود");
    if (post.publish_requested_at || ["published", "uncertain"].includes(post.status)) return apiError(c, 409, "locked", "طلب النشر انرسل لـ Meta — ما نقدر نلغيه");
    await run(c.env.DB, "UPDATE scheduled_posts SET status = 'cancelled', next_attempt_at = NULL, updated_at = ? WHERE id = ?", Date.now(), post.id);
    await audit(c.env.DB, T(c), c.get("session").username, "schedule.cancelled", String(post.id));
    return c.json({ ok: true });
  });
  api.delete("/schedule/:id", async (c) => {
    const post = await ownPost(c);
    if (!post) return apiError(c, 404, "not_found", "المنشور غير موجود");
    if (["publishing", "uncertain"].includes(post.status)) return apiError(c, 409, "locked", "المنشور قيد النشر — انتظر لين يخلص");
    await removeFiles({ db: c.env.DB, now: () => Date.now(), deleteObject: c.env.MEDIA ? (k) => c.env.MEDIA!.delete(k) : undefined }, post.id);
    await run(c.env.DB, "DELETE FROM scheduled_posts WHERE id = ?", post.id);
    await audit(c.env.DB, T(c), c.get("session").username, "schedule.deleted", String(post.id));
    return c.json({ ok: true });
  });


  // ---- Online store (Salla): connect, products, store analytics
  const publicStore = (s: any) => s && { id: s.id, platform: s.platform, name: s.name, domain: s.domain, avatar_url: s.avatar_url, status: s.status, last_error: s.last_error, products_synced_at: s.products_synced_at, connected_at: s.connected_at, api_key_hint: s.api_key_hint ?? null, last_event_at: s.last_event_at ?? null };
  // «متجر خاص»: the key the account holder's own store sends its orders with (shown once).
  api.get("/stores/custom", async (c) => {
    const s = await customStoreOf(c.env.DB, T(c));
    return c.json({ store: s, endpoint: `${c.env.PUBLIC_BASE_URL.replace(/\/$/, "")}/webhooks/store` });
  });
  api.post("/stores/custom", async (c) => {
    const blocked = await planBlock(c, "store");
    if (blocked) return blocked;
    if (c.get("session").role === "staff") return apiError(c, 403, "forbidden", "لصاحب الحساب فقط");
    const p = await parseBody(c, z.object({ name: z.string().trim().max(60).optional() }));
    if (!p.ok) return p.res;
    if (!(await rateLimit(c.env.DB, `custom_key:${T(c)}`, 10, 3_600_000))) return apiError(c, 429, "rate_limited", "جرّب بعد شوي");
    const r = await issueCustomStoreKey(c.env.DB, T(c), p.data.name || null);
    await audit(c.env.DB, T(c), c.get("session").username, "store.custom_key", `store:${r.store_id}`);
    return c.json({ ok: true, key: r.key });
  });
  api.get("/stores/custom/log", async (c) => c.json({ items: await hookLog(c.env.DB, T(c)) }));
  api.put("/stores/custom", async (c) => {
    if (c.get("session").role === "staff") return apiError(c, 403, "forbidden", "لصاحب الحساب فقط");
    const p = await parseBody(c, z.object({
      name: z.string().trim().min(1).max(60).optional(),
      domain: z.string().trim().max(200).nullable().optional().refine((v) => v == null || v === "" || /^(https:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(v), "رابط المتجر غير صحيح"),
      // A small logo made on the device (resized to 128 px): a PNG/JPEG/WebP data URL, or null to remove it.
      logo: z.string().max(120_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "الشعار لازم يكون صورة").nullable().optional(),
    }));
    if (!p.ok) return p.res;
    const domain = p.data.domain === undefined ? undefined : p.data.domain ? p.data.domain.replace(/^https:\/\//i, "").replace(/\/.*$/, "").toLowerCase() : null;
    if (!(await setCustomStoreInfo(c.env.DB, T(c), { name: p.data.name ?? null, domain, logo: p.data.logo }))) return apiError(c, 404, "not_found", "اربط المتجر الخاص أول");
    return c.json({ ok: true });
  });
  api.delete("/stores/custom", async (c) => {
    if (c.get("session").role === "staff") return apiError(c, 403, "forbidden", "لصاحب الحساب فقط");
    const ok = await disconnectCustomStore(c.env.DB, T(c));
    if (ok) await audit(c.env.DB, T(c), c.get("session").username, "store.custom_disconnected");
    return c.json({ ok });
  });
  api.get("/stores", async (c) => {
    const rows = await all(c.env.DB, "SELECT * FROM stores WHERE tenant_id = ? AND status != 'disconnected' ORDER BY id DESC", T(c));
    const e = await ENT(c);
    return c.json({ stores: rows.map(publicStore), salla_configured: sallaConfigured(c.env), plan: !!e.active && !!e.limits.store, plan_active: !!e.active, plan_needed: await storePlanName(c.env.DB) });
  });
  api.post("/stores/salla/connect", async (c) => {
    const blocked = await planBlock(c, "store");
    if (blocked) return blocked;
    if (!sallaConfigured(c.env)) return apiError(c, 503, "not_configured", "ربط سلة غير مفعّل على الخادم بعد");
    const p = await parseBody(c, z.object({ client: z.enum(["web", "app"]).default("web") }));
    if (!p.ok) return p.res;
    const state = randomToken(32);
    const now = Date.now();
    await run(c.env.DB, "DELETE FROM store_oauth_states WHERE expires_at < ?", now);
    await run(
      c.env.DB,
      "INSERT INTO store_oauth_states (state_hash, tenant_id, user_id, platform, client, created_at, expires_at) VALUES (?, ?, ?, 'salla', ?, ?, ?)",
      await sha256Hex(state),
      T(c),
      c.get("session").user_id,
      p.data.client,
      now,
      now + 15 * 60_000,
    );
    return c.json({ url: sallaAuthorizeUrl(c.env, state) });
  });
  // Finish a store installed from Salla's side: the one-time token from the callback ties it to this customer.
  api.post("/stores/claim", async (c) => {
    const blocked = await planBlock(c, "store");
    if (blocked) return blocked;
    const p = await parseBody(c, z.object({ token: z.string().min(16).max(80) }));
    if (!p.ok) return p.res;
    const now = Date.now();
    const st = await first<{ user_id: number }>(
      c.env.DB,
      "UPDATE store_oauth_states SET used_at = ? WHERE state_hash = ? AND platform = 'salla_claim' AND used_at IS NULL AND expires_at > ? RETURNING user_id",
      now,
      await sha256Hex(p.data.token),
      now,
    );
    if (!st || !(await claimStore(c.env, st.user_id, T(c), now))) return apiError(c, 404, "not_found", "رابط إكمال الربط غير صالح أو منتهي — ابدأ الربط من جديد");
    return c.json({ ok: true });
  });
  api.post("/stores/:id/sync", async (c) => {
    const id = idParam(c);
    const s = id && (await first<{ id: number }>(c.env.DB, "SELECT id FROM stores WHERE id = ? AND tenant_id = ? AND status = 'active'", id, T(c)));
    if (!s) return apiError(c, 404, "not_found", "المتجر غير موجود");
    if (!(await rateLimit(c.env.DB, `store_sync:${T(c)}`, 6, 3_600_000))) return apiError(c, 429, "rate_limited", "حدّثت كثير — جرّب بعد شوي");
    return c.json({ ok: true, products: await syncProducts(c.env, s.id) });
  });
  api.delete("/stores/:id", async (c) => {
    const id = idParam(c);
    const s = id && (await first<{ id: number; merchant_id: string }>(c.env.DB, "SELECT id, merchant_id FROM stores WHERE id = ? AND tenant_id = ?", id, T(c)));
    if (!s) return apiError(c, 404, "not_found", "المتجر غير موجود");
    await run(c.env.DB, "UPDATE stores SET status = 'disconnected', token_ciphertext = NULL, token_iv = NULL, refresh_ciphertext = NULL, refresh_iv = NULL, api_key_hash = NULL, updated_at = ? WHERE id = ?", Date.now(), s.id);
    await audit(c.env.DB, T(c), c.get("session").username, "store.disconnected", s.merchant_id);
    return c.json({ ok: true });
  });
  api.get("/store/products", async (c) => c.json({ items: await storeProducts(c.env.DB, T(c)) }));
  // ---- Growth: posts by sales, best time to post, weekly report
  api.get("/growth/posts", async (c) => {
    const blocked = await planBlock(c, "campaign_stats");
    if (blocked) return blocked;
    const f = await analyticsFilter(c);
    if (!f) return apiError(c, 422, "validation", "فترة غير صحيحة");
    return c.json({ generated_at: Date.now(), ...(await postSales(c.env.DB, T(c), f, { storeOnly: c.req.query("store_only") === "1" })) });
  });
  api.get("/growth/best-times", async (c) => {
    const tz = await getSetting<string>(c.env.DB, T(c), "timezone", "Asia/Riyadh");
    return c.json(await bestTimes(c.env.DB, T(c), tzOffsetMinutes(tz || "Asia/Riyadh")));
  });
  // «كم جابت لك شيّك»: this month (back=0) or the one before (back=1), in the customer's time zone.
  api.get("/growth/value", async (c) => {
    const back = c.req.query("back") === "1" ? 1 : 0;
    const tz = await getSetting<string>(c.env.DB, T(c), "timezone", "Asia/Riyadh");
    return c.json({ generated_at: Date.now(), ...(await valueReport(c.env.DB, T(c), tzOffsetMinutes(tz || "Asia/Riyadh"), back)) });
  });
  api.get("/growth/weekly", async (c) => {
    const blocked = await planBlock(c, "campaign_stats");
    if (blocked) return blocked;
    const tz = await getSetting<string>(c.env.DB, T(c), "timezone", "Asia/Riyadh");
    return c.json({ generated_at: Date.now(), timezone: tz, ...(await weeklyReport(c.env.DB, T(c), tzOffsetMinutes(tz || "Asia/Riyadh"))) });
  });
  api.get("/store/campaigns/:id", async (c) => {
    const blocked = await planBlock(c, "store");
    if (blocked) return blocked;
    const id = idParam(c);
    const f = await analyticsFilter(c);
    if (!id || !f) return apiError(c, 422, "validation", "طلب غير صحيح");
    const d = await storeCampaignDetail(c.env.DB, T(c), id, f);
    if (!d) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    return c.json({ generated_at: Date.now(), filter: { from: f.from, to: f.to, tz_offset_min: f.tzOffsetMin }, ...d });
  });
  // Product costs for profit: per product (entered here wins over Salla's cost price) and a default % of the price.
  api.get("/store/costs", async (c) => {
    const s = await first<{ default_cost_pct: number | null }>(c.env.DB, "SELECT default_cost_pct FROM stores WHERE tenant_id = ? AND status != 'disconnected' ORDER BY id DESC LIMIT 1", T(c));
    return c.json({ default_pct: s?.default_cost_pct ?? null, items: await storeProductCosts(c.env.DB, T(c)) });
  });
  api.put("/store/costs", async (c) => {
    const blocked = await planBlock(c, "store");
    if (blocked) return blocked;
    const p = await parseBody(
      c,
      z.object({
        default_pct: z.number().min(0).max(100).nullable().optional(),
        items: z.array(z.object({ product_id: z.string().min(1).max(64), cost: z.number().min(0).max(10_000_000).nullable() })).max(1000).optional(),
      }),
    );
    if (!p.ok) return p.res;
    const s = await first<{ id: number }>(c.env.DB, "SELECT id FROM stores WHERE tenant_id = ? AND status != 'disconnected' ORDER BY id DESC LIMIT 1", T(c));
    if (!s) return apiError(c, 404, "not_found", "ما فيه متجر مربوط");
    const now = Date.now();
    const stmts: D1PreparedStatement[] = [];
    if (p.data.default_pct !== undefined) stmts.push(c.env.DB.prepare("UPDATE stores SET default_cost_pct = ?, updated_at = ? WHERE id = ?").bind(p.data.default_pct, now, s.id));
    for (const i of p.data.items ?? []) stmts.push(c.env.DB.prepare("UPDATE store_products SET cost_manual = ? WHERE store_id = ? AND product_id = ?").bind(i.cost, s.id, i.product_id));
    if (stmts.length) await c.env.DB.batch(stmts);
    await audit(c.env.DB, T(c), c.get("session").username, "store.costs", String(s.id), { items: p.data.items?.length ?? 0, default_pct: p.data.default_pct });
    return c.json({ ok: true });
  });
  // «وين طلبي؟»: answer «وين طلبي» / an order number in DMs with the order status (account holder's switch).
  api.get("/store/order-replies", async (c) =>
    c.json({
      enabled: await getSetting(c.env.DB, T(c), ORDER_REPLY_SETTING, false),
      texts: await orderTexts(c.env.DB, T(c)),
      defaults: DEFAULT_ORDER_TEXTS,
      store: !!(await first(c.env.DB, "SELECT 1 FROM stores WHERE tenant_id = ? AND platform IN ('salla','custom') AND status != 'disconnected'", T(c))),
    }),
  );
  api.put("/store/order-replies", async (c) => {
    const p = await parseBody(c, z.object({
      enabled: z.boolean(),
      texts: z.object({ ask: z.string().trim().max(500), found: z.string().trim().max(500), missing: z.string().trim().max(500) }).optional(),
    }));
    if (!p.ok) return p.res;
    if (p.data.texts) {
      if (p.data.texts.found && !p.data.texts.found.includes("{الحالة}")) return apiError(c, 422, "validation", "رد «لقينا الطلب» لازم يكون فيه {الحالة}");
      await setSetting(c.env.DB, T(c), ORDER_TEXTS_SETTING, p.data.texts);
    }
    await setSetting(c.env.DB, T(c), ORDER_REPLY_SETTING, p.data.enabled);
    await audit(c.env.DB, T(c), c.get("session").username, p.data.enabled ? "order_replies.on" : "order_replies.off");
    return c.json({ enabled: p.data.enabled });
  });
  api.get("/store/analytics", async (c) => {
    const blocked = await planBlock(c, "store");
    if (blocked) return blocked;
    const f = await analyticsFilter(c);
    if (!f) return apiError(c, 422, "validation", "فترة غير صحيحة");
    return c.json({ generated_at: Date.now(), filter: { from: f.from, to: f.to, tz_offset_min: f.tzOffsetMin }, ...(await storeAnalytics(c.env.DB, T(c), f)) });
  });

  api.get("/campaigns/:id/people", async (c) => {
    const blocked = await planBlock(c, "campaign_stats");
    if (blocked) return blocked;
    const id = idParam(c);
    const campaign = id && (await first(c.env.DB, "SELECT id FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", id, T(c)));
    if (!campaign) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const days = Number(c.req.query("days") ?? 0);
    const since = days > 0 ? Date.now() - Math.min(days, 3650) * 86_400_000 : 0;
    const media = c.req.query("media_id");
    const params: unknown[] = [id, since];
    let mediaSql = "";
    if (media !== undefined) {
      mediaSql = "AND COALESCE(f.source_media_id, '') = ?";
      params.push(media.slice(0, 64));
    }
    const rows = await all<any>(
      c.env.DB,
      `SELECT f.id, f.participant_id, p.username, f.trigger_type, COALESCE(f.source_media_id, '') AS media_id, f.state, f.state_reason,
              f.created_at, f.updated_at, f.content_delivered_at, e.text AS trigger_text, p.last_follow_status, f.link_clicks, f.link_first_click_at,
              (SELECT fc.result FROM follow_checks fc WHERE fc.flow_id = f.id AND fc.result IN ('following','not_following') ORDER BY fc.id LIMIT 1) AS first_follow,
             EXISTS (SELECT 1 FROM follow_checks fc WHERE fc.flow_id = f.id AND fc.result <> 'needs_interaction') AS checked,
              EXISTS (SELECT 1 FROM follow_checks fc WHERE fc.flow_id = f.id AND fc.result = 'not_following') AS saw_not_following,
              EXISTS (SELECT 1 FROM follow_checks fc WHERE fc.flow_id = f.id AND fc.result = 'following') AS saw_following,
              (f.private_reply_status = 'accepted' OR EXISTS (
                 SELECT 1 FROM action_jobs j WHERE j.flow_id = f.id AND j.kind = 'send_message' AND j.status = 'accepted')) AS reached
         FROM conversation_flows f
         JOIN participants p ON p.id = f.participant_id
         LEFT JOIN webhook_events e ON e.id = f.trigger_event_id
        WHERE f.campaign_id = ? AND f.is_demo = 0 AND f.created_at >= ? ${mediaSql}
        ORDER BY f.id DESC LIMIT 3000`,
      ...params,
    );
    const WAITING = ["trigger_received", "awaiting_user_interaction", "checking_follow", "awaiting_follow", "ready_to_deliver", "delivering"];
    const people = new Map<number, any>();
    for (const r of rows) {
      let p = people.get(r.participant_id);
      if (!p) {
        // Rows are newest first: the first one seen is the person's latest interaction.
        p = {
          participant_id: r.participant_id, username: r.username, state: r.state, state_reason: r.state_reason,
          last_at: r.updated_at, first_at: r.created_at, follow_status: r.last_follow_status, interactions: [],
          reached: false, interacted: false, already_following: false, new_follower: false, not_followed: false,
          delivered: false, waiting: WAITING.includes(r.state), delivered_at: null, clicks: 0, clicked_at: null,
        };
        people.set(r.participant_id, p);
      }
      p.first_at = Math.min(p.first_at, r.created_at);
      p.reached ||= !!r.reached;
      p.interacted ||= !!r.checked;
      p.already_following ||= r.first_follow === "following";
      p.new_follower ||= !!(r.saw_not_following && r.saw_following);
      p.delivered ||= r.state === "content_sent";
      p.clicks += r.link_clicks ?? 0;
      if (r.link_first_click_at) p.clicked_at = p.clicked_at ? Math.min(p.clicked_at, r.link_first_click_at) : r.link_first_click_at;
      if (r.content_delivered_at) p.delivered_at = Math.max(p.delivered_at ?? 0, r.content_delivered_at);
      p.not_followed ||= !!(r.saw_not_following && !r.saw_following);
      if (p.interactions.length < 10) p.interactions.push({ type: r.trigger_type, text: r.trigger_text, media_id: r.media_id || null, at: r.created_at, state: r.state });
    }
    for (const p of people.values()) if (p.new_follower || p.delivered) p.not_followed = false;
    return c.json({ people: [...people.values()], truncated: rows.length >= 3000 });
  });

  async function saveCampaign(c: C, id: number | null) {
    const p = await parseBody(c, campaignInputSchema);
    if (!p.ok) return p.res;
    const d = p.data;
    const now = Date.now();
    const warnings: string[] = [];
    // The «المتابعة» step hidden from customers by the owner: saved without an invitation or a requirement.
    if (!(await followStepShown(c.env.DB, c.get("session").is_owner))) {
      d.follow_invite = false;
      d.require_follow = false;
    }
    // Plan: features the plan does not include are saved switched off (with a note).
    const ent = await ENT(c);
    if (d.public_reply_enabled && !ent.limits.public_reply) {
      d.public_reply_enabled = false;
      warnings.push("الرد العام غير متاح في باقتك — حُفظت الأتمتة بدونه.");
    }
    if (d.track_clicks && !ent.limits.link_tracking) d.track_clicks = false;
    // «لمّة»: its own message to everyone at once; the options that change who gets what do not apply to it.
    if (d.lamma) {
      lammaOnly(d);
      if (d.lamma_public && !ent.limits.public_reply) {
        d.lamma_public = false;
        warnings.push("الرد العام غير متاح في باقتك — حُفظت اللمّة بدون «وصلنا كم».");
      }
      if (d.lamma_done_public && !ent.limits.public_reply) {
        d.lamma_done_public = false;
        warnings.push("الرد العام غير متاح في باقتك — حُفظت اللمّة بدون الرد لما تكتمل.");
      }
    }
    // «الأسرع يكسب»: the same, by order of commenting.
    if (d.race) {
      raceOnly(d);
      if (d.race_public && !ent.limits.public_reply) {
        d.race_public = false;
        warnings.push("الرد العام غير متاح في باقتك — حُفظت الأتمتة بدون إعلان «خلصت الجائزة».");
      }
      // Edited while it runs: a code someone already got must not wait for another place.
      const old = id !== null ? await first<{ race_count: number; race_tiers: string | null }>(c.env.DB, "SELECT race_count, race_tiers FROM campaigns WHERE id = ? AND tenant_id = ? AND race = 1 AND race_count > 0", id, T(c)) : null;
      if (old) {
        const sent = new Set(codesOfPlaces(parseTiers(old.race_tiers), 1, old.race_count));
        for (const r of await all<{ code: string }>(c.env.DB, "SELECT DISTINCT race_code AS code FROM conversation_flows WHERE campaign_id = ? AND is_demo = 0 AND race_code IS NOT NULL", id)) sent.add(r.code);
        const again = codesOfPlaces(d.race_tiers, old.race_count + 1, racePlaces(d.race_tiers)).find((x) => sent.has(x));
        if (again) return apiError(c, 400, "race_code", `الكود ${again} انرسل لشخص قبل. حط بداله كود جديد`);
      }
    }
    // «ذكّر اللي ما ضغط الرابط»: only click tracking tells who opened the link.
    if (d.link_reminder_minutes > 0 && (!d.track_clicks || d.send_menu)) {
      d.link_reminder_minutes = 0;
      if (!d.send_menu) warnings.push(ent.limits.link_tracking ? "تذكير الرابط يحتاج «تتبّع الضغط على الرابط» — حُفظت الأتمتة بدونه." : "تذكير الرابط غير متاح في باقتك — حُفظت الأتمتة بدونه.");
    }
    // «قائمة تفاعلية»: needs the menu in the plan and a complete tree with at least one button.
    if (d.send_menu) {
      if (!ent.owner && !ent.limits.dm_menu) return apiError(c, 403, "plan", "القائمة التفاعلية غير متاحة في باقتك — تحتاج باقة فيها «الردود السريعة».");
      const root = d.menu_root!;
      const problem = menuProblem(root) ?? (!root.children.length && !root.link ? "أضف زر واحد على الأقل تحت الرسالة الأولى" : null);
      if (problem) return apiError(c, 400, "menu", problem);
    }
    if (d.utm && !ent.limits.utm) d.utm = false;
    if (d.require_follow && !(await followGateAllowed(c.env.DB, T(c)))) {
      warnings.push("شرط المتابعة غير مسموح لهذا الحساب — حُفظت الأتمتة بدونه. يمكنك إضافة دعوة اختيارية للمتابعة.");
    }
    if (d.require_follow && d.public_reply_enabled && publicReplyVariants(d.public_reply_text).some((v) => claimsDelivery(v))) {
      warnings.push("بعض صيغ الرد العام تدّعي الإرسال قبل التسليم الفعلي؛ لن تُستخدم قبل التسليم (تُستخدم الصيغ الأخرى أو صيغ محايدة تلقائيًا).");
    }
    if (d.follow_invite && d.follow_invite_text && claimsFollowRequired(d.follow_invite_text)) {
      warnings.push("نص الدعوة يوحي أن المتابعة شرط للحصول على المحتوى — سياسة Meta تمنع ذلك. اجعلها دعوة اختيارية (المحتوى يُرسل للجميع).");
    }
    // «المنشور القادم فقط»: the one item it attached to belongs to the server (a form opened before it attached must
    // not drop it); it waits again only when asked, or when the event type changes.
    const nextOnly = d.next_media_only && d.type !== "story_mention" && !d.for_scheduled_post;
    let nextSince = now;
    if (nextOnly) {
      d.scope = "selected";
      d.auto_new_media = false;
      d.media_ids = [];
      const prev = id !== null ? await first<{ since: number | null }>(c.env.DB, "SELECT auto_new_since AS since FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL AND next_media_only = 1 AND type = ?", id, T(c), d.type) : null;
      if (prev && !d.next_media_reset) {
        nextSince = prev.since ?? now;
        d.media_ids = (await all<{ media_id: string }>(c.env.DB, "SELECT media_id FROM campaign_media WHERE campaign_id = ?", id)).map((m) => m.media_id);
      }
    }
    const cols = {
      name: d.name, type: d.type, priority: d.priority, scope: d.scope, match_all: d.match_all ? 1 : 0, unify_alef: d.unify_alef ? 1 : 0,
      // The follow requirement only on accounts the owner allowed (Meta Spam policy); others get the optional invitation.
      include_replies: d.include_replies ? 1 : 0, require_follow: d.require_follow && (await followGateAllowed(c.env.DB, T(c))) ? 1 : 0, follow_invite: d.follow_invite ? 1 : 0, follow_invite_text: d.follow_invite_text ?? null,
      opening_text: d.opening_text ?? null,
      follow_request_text: d.follow_request_text ?? null, follow_reminder_text: d.follow_reminder_text ?? null, verify_error_text: d.verify_error_text ?? null,
      final_text: d.final_text, final_url: d.final_url || null, public_reply_enabled: d.public_reply_enabled ? 1 : 0, public_reply_text: d.public_reply_text ?? null,
      public_reply_on_dm_fail: d.public_reply_on_dm_fail, public_reply_fallback_text: d.public_reply_fallback_text ?? null,
      schedule_start: d.schedule_start ?? null, schedule_end: d.schedule_end ?? null, timezone: d.timezone,
      per_user_cooldown_hours: d.per_user_cooldown_hours, max_deliveries_per_user: d.max_deliveries_per_user,
      max_verify_attempts: d.max_verify_attempts, verify_cooldown_seconds: d.verify_cooldown_seconds, process_old_events: d.process_old_events ? 1 : 0,
      track_clicks: d.track_clicks ? 1 : 0, follow_reminder_minutes: d.follow_reminder_minutes,
      link_reminder_minutes: d.link_reminder_minutes, link_reminder_text: d.link_reminder_text || null,
      link_ask_text: d.link_ask_text || null, link_ask_button: d.link_ask_button || null,
      auto_new_media: d.auto_new_media && d.type === "comment" ? 1 : 0, auto_new_reels_only: d.auto_new_reels_only ? 1 : 0,
      store_coupon: d.store_coupon ? d.store_coupon.toUpperCase() : null,
      stock_action: d.stock_action ?? "notify",
      utm: d.utm === false ? 0 : 1,
      out_of_stock_text: d.out_of_stock_text || null,
      send_menu: d.send_menu ? 1 : 0,
      menu_root: d.send_menu && d.menu_root ? JSON.stringify(d.menu_root) : null,
      ...lammaCols(d),
      ...raceCols(d),
      // "New posts from now on": the starting point is kept once set (or taken from the request), else it is now.
      next_media_only: nextOnly ? 1 : 0,
      auto_new_since: nextOnly ? nextSince : d.auto_new_media && d.type === "comment"
        ? d.auto_new_since ?? (id !== null ? (await first<{ v: number | null }>(c.env.DB, "SELECT auto_new_since AS v FROM campaigns WHERE id = ? AND tenant_id = ?", id, T(c)))?.v : null) ?? now
        : null,
    };
    // A campaign for a scheduled post: the post must be the customer's and not live yet; the post's id is attached
    // when it is published (see services/publish.ts).
    const forPost = d.for_scheduled_post
      ? await first<{ id: number }>(c.env.DB, "SELECT id FROM scheduled_posts WHERE id = ? AND tenant_id = ? AND status IN ('draft','scheduled','failed','cancelled') AND kind != 'STORY'", d.for_scheduled_post, T(c))
      : null;
    if (d.for_scheduled_post && !forPost) return apiError(c, 404, "post", "المنشور المجدول غير موجود أو انتشر");
    if (forPost) {
      cols.type = "comment";
      cols.scope = "selected";
    }
    const keys = Object.keys(cols);
    const before = id !== null ? await campaignSnapshot(c.env.DB, id) : null;
    let campaignId: number;
    if (id === null) {
      const r = await first<{ id: number }>(
        c.env.DB,
        `INSERT INTO campaigns (${keys.join(",")}, tenant_id, status, created_at, updated_at) VALUES (${keys.map(() => "?").join(",")}, ?, 'draft', ?, ?) RETURNING id`,
        ...Object.values(cols),
        T(c),
        now,
        now,
      );
      campaignId = r!.id;
    } else {
      const exists = await first<{ id: number; final_url: string | null }>(c.env.DB, "SELECT id, final_url FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", id, T(c));
      if (!exists) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
      const prevUrl = exists.final_url;
      await run(c.env.DB, `UPDATE campaigns SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ? AND tenant_id = ?`, ...Object.values(cols), now, id, T(c));
      // A running «لمّة» with another number of days ends that many days after it started.
      if (d.lamma) await run(c.env.DB, "UPDATE campaigns SET lamma_ends_at = lamma_started_at + lamma_days * 86400000 WHERE id = ? AND tenant_id = ? AND lamma_started_at IS NOT NULL AND lamma_closed_at IS NULL", id, T(c));
      // Another product (or none): the old product's stock state no longer applies.
      await run(c.env.DB, "UPDATE campaigns SET stock_out_at = NULL, stock_paused = 0 WHERE id = ? AND tenant_id = ? AND stock_out_at IS NOT NULL AND COALESCE(final_url, '') != ?", id, T(c), prevUrl ?? "");
      campaignId = id;
    }
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM campaign_keywords WHERE campaign_id = ?").bind(campaignId),
      c.env.DB.prepare("DELETE FROM campaign_media WHERE campaign_id = ?").bind(campaignId),
      ...d.keywords.map((k) => c.env.DB.prepare("INSERT INTO campaign_keywords (campaign_id, keyword, kind, match_type) VALUES (?, ?, ?, ?)").bind(campaignId, k.keyword, k.kind, k.match_type)),
      ...[...new Set(d.media_ids)].map((m) => c.env.DB.prepare("INSERT INTO campaign_media (campaign_id, media_id) VALUES (?, ?)").bind(campaignId, m)),
    ]);
    if (forPost) await run(c.env.DB, "UPDATE scheduled_posts SET campaign_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?", campaignId, now, forPost.id, T(c));
    await audit(c.env.DB, T(c), c.get("session").username, id ? "campaign.updated" : "campaign.created", String(campaignId));
    if (before) await recordUndo(c.env.DB, T(c), c.get("session").username, "campaign.update", `campaign:${campaignId}`, `تعديل الأتمتة «${before.row.name}»`, before);
    else await recordUndo(c.env.DB, T(c), c.get("session").username, "campaign.create", `campaign:${campaignId}`, `إنشاء الأتمتة «${d.name}»`, { id: campaignId });
    return c.json({ id: campaignId, warnings });
  }

  api.post("/campaigns", (c) => saveCampaign(c, null));
  api.put("/campaigns/:id", (c) => {
    const id = idParam(c);
    return id ? saveCampaign(c, id) : apiError(c, 404, "not_found", "غير موجود");
  });

  // Duplicate a campaign. Optional: attach it to other posts/reels ("copy to a new reel") and activate it right away.
  api.post("/campaigns/:id/duplicate", async (c) => {
    const id = idParam(c);
    const p = await parseBody(
      c,
      z.object({
        media_ids: z.array(z.string().regex(/^[0-9A-Za-z_]{1,64}$/)).min(1).max(50).optional(),
        name: z.string().trim().min(1).max(120).optional(),
        activate: z.boolean().default(false),
      }),
    );
    if (!p.ok) return p.res;
    const src = id && (await first<Record<string, unknown>>(c.env.DB, "SELECT * FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", id, T(c)));
    if (!src) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const now = Date.now();
    if (p.data.activate) {
      const blocked = await activationBlock(c, String(src.type), null);
      if (blocked) return blocked;
    }
    const { id: _id, status: _s, activated_at: _a, created_at: _c, updated_at: _u, deleted_at: _d, name, ...rest } = src;
    // A copy of a «لمّة» is a new one: its own post, count and time.
    if (rest.lamma && p.data.media_ids && p.data.media_ids.length !== 1) return apiError(c, 400, "lamma", "اختر منشور واحد للمّة");
    if (rest.race && p.data.media_ids && p.data.media_ids.length !== 1) return apiError(c, 400, "race", "اختر منشور واحد لـ«الأسرع يكسب»");
    rest.race_count = 0;
    if (rest.lamma && codeList(rest.lamma_fallback_codes).length) {
      if (p.data.activate && rest.lamma_fallback) return apiError(c, 400, "lamma", "انسخها كمسودة، واكتب أكواد جديدة قبل التفعيل");
      rest.lamma_fallback_codes = null;
      rest.lamma_fallback_code = null;
    }
    rest.lamma_fallback_used = null;
    if (rest.race) {
      // Each code is for one person: the copy waits for new ones.
      const tiers = parseTiers(rest.race_tiers);
      if (p.data.activate && tiers.some((t) => t.codes?.length)) return apiError(c, 400, "race", "انسخها كمسودة، واكتب أكواد جديدة قبل التفعيل");
      rest.race_tiers = JSON.stringify(tiers.map((t) => ({ ...t, codes: [] })));
    }
    for (const k of ["lamma_started_at", "lamma_ends_at", "lamma_completed_at", "lamma_closed_at"]) rest[k] = null;
    if (p.data.media_ids) {
      rest.scope = "selected";
      rest.auto_new_media = 0;
      rest.auto_new_since = null;
      rest.next_media_only = 0;
    }
    // A copy of «المنشور القادم فقط» waits for its own next post.
    const waits = !!rest.next_media_only;
    if (waits) rest.auto_new_since = now;
    const keys = Object.keys(rest);
    const status = p.data.activate ? "active" : "draft";
    const r = await first<{ id: number }>(
      c.env.DB,
      `INSERT INTO campaigns (name, ${keys.join(",")}, status, activated_at, created_at, updated_at) VALUES (?, ${keys.map(() => "?").join(",")}, ?, ?, ?, ?) RETURNING id`,
      p.data.name ?? `${name} (نسخة)`,
      ...Object.values(rest),
      status,
      p.data.activate ? now : null,
      now,
      now,
    );
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO campaign_keywords (campaign_id, keyword, kind, match_type) SELECT ?, keyword, kind, match_type FROM campaign_keywords WHERE campaign_id = ?").bind(r!.id, id),
      ...(p.data.media_ids
        ? [...new Set(p.data.media_ids)].map((m) => c.env.DB.prepare("INSERT OR IGNORE INTO campaign_media (campaign_id, media_id) VALUES (?, ?)").bind(r!.id, m))
        : waits
          ? []
          : [c.env.DB.prepare("INSERT INTO campaign_media (campaign_id, media_id) SELECT ?, media_id FROM campaign_media WHERE campaign_id = ?").bind(r!.id, id)]),
    ]);
    if (p.data.activate) await startLamma(c.env.DB, r!.id, now);
    await audit(c.env.DB, T(c), c.get("session").username, "campaign.duplicated", String(r!.id), { from: id, activate: p.data.activate });
    await recordUndo(c.env.DB, T(c), c.get("session").username, "campaign.duplicate", `campaign:${r!.id}`, `نسخ الأتمتة «${name}»`, { id: r!.id });
    return c.json({ id: r!.id, status });
  });

  api.post("/campaigns/:id/status", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ status: z.enum(["active", "paused", "archived", "draft"]) }));
    if (!p.ok) return p.res;
    const row = id && (await first<{ status: string; activated_at: number | null; name: string; type: string }>(c.env.DB, "SELECT status, activated_at, name, type FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", id, T(c)));
    if (!row) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    if (p.data.status === "active" && row.status !== "active") {
      const blocked = await activationBlock(c, row.type, id!);
      if (blocked) return blocked;
      const race = await first<Parameters<typeof raceFull>[0]>(c.env.DB, "SELECT * FROM campaigns WHERE id = ? AND race = 1", id);
      if (race && raceFull(race)) return apiError(c, 400, "race_full", "خلصت جوائزها. زد عدد الفايزين من التعديل، أو انسخها وابدأ من جديد.");
      const lamma = await first<Parameters<typeof lammaCodesShort>[0]>(c.env.DB, "SELECT * FROM campaigns WHERE id = ? AND lamma = 1", id);
      const short = lamma ? lammaCodesShort(lamma) : 0;
      if (short) return apiError(c, 400, "lamma_codes", `أكواد الخصم الأصغر انرسلت لناس قبل. أضف ${short} كود جديد من التعديل، أو خل كود واحد للكل.`);
    }
    const now = Date.now();
    // activated_at is reset on every (re)activation so events that arrived while paused are not replayed.
    await run(
      c.env.DB,
      "UPDATE campaigns SET status = ?, activated_at = CASE WHEN ? = 'active' AND status != 'active' THEN ? ELSE activated_at END, updated_at = ? WHERE id = ? AND tenant_id = ?",
      p.data.status,
      p.data.status,
      now,
      now,
      id,
      T(c),
    );
    // «المنشور القادم فقط» counts from the moment it is turned on, as long as it has not attached yet.
    if (p.data.status === "active" && row.status !== "active")
      await run(c.env.DB, "UPDATE campaigns SET auto_new_since = ? WHERE id = ? AND tenant_id = ? AND next_media_only = 1 AND NOT EXISTS (SELECT 1 FROM campaign_media WHERE campaign_id = ?)", now, id, T(c), id);
    if (p.data.status === "active" && row.status !== "active") await startLamma(c.env.DB, id!, now);
    let cancelled = 0;
    if (p.data.status !== "active") cancelled = await stopCampaignWork(c.env.DB, id!, now, "campaign_" + p.data.status);
    await audit(c.env.DB, T(c), c.get("session").username, `campaign.${p.data.status}`, String(id), { cancelled });
    if (row.status !== p.data.status) {
      const word = { active: "تفعيل", paused: "إيقاف", archived: "أرشفة", draft: "إرجاع لمسودة" }[p.data.status];
      await recordUndo(c.env.DB, T(c), c.get("session").username, "campaign.status", `campaign:${id}`, `${word} الأتمتة «${row.name}»`, { id, status: row.status });
    }
    return c.json({ ok: true, cancelled_jobs: cancelled });
  });

  api.delete("/campaigns/:id", async (c) => {
    const id = idParam(c);
    if (!id) return apiError(c, 404, "not_found", "غير موجود");
    const prev = await first<{ name: string; status: string }>(c.env.DB, "SELECT name, status FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", id, T(c));
    if (!prev) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    const now = Date.now();
    await run(c.env.DB, "UPDATE campaigns SET deleted_at = ?, status = 'archived', updated_at = ? WHERE id = ? AND tenant_id = ?", now, now, id, T(c));
    const cancelled = await stopCampaignWork(c.env.DB, id, now, "campaign_deleted");
    await audit(c.env.DB, T(c), c.get("session").username, "campaign.deleted", String(id));
    await recordUndo(c.env.DB, T(c), c.get("session").username, "campaign.delete", `campaign:${id}`, `حذف الأتمتة «${prev.name}»`, { id, status: prev.status });
    return c.json({ ok: true, cancelled_jobs: cancelled });
  });

  // ---- Templates
  api.get("/templates", async (c) => c.json(await all(c.env.DB, "SELECT * FROM templates WHERE tenant_id = ? ORDER BY kind, id", T(c))));
  api.post("/templates", async (c) => {
    const p = await parseBody(c, templateInputSchema);
    if (!p.ok) return p.res;
    const now = Date.now();
    const r = await first<{ id: number }>(c.env.DB, "INSERT INTO templates (tenant_id, kind, name, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id", T(c), p.data.kind, p.data.name, p.data.body, now, now);
    await recordUndo(c.env.DB, T(c), c.get("session").username, "template.create", `template:${r!.id}`, `إضافة القالب «${p.data.name}»`, { id: r!.id });
    return c.json(r);
  });
  api.put("/templates/:id", async (c) => {
    const p = await parseBody(c, templateInputSchema);
    if (!p.ok) return p.res;
    const prev = await first<Record<string, unknown>>(c.env.DB, "SELECT * FROM templates WHERE id = ? AND tenant_id = ?", idParam(c), T(c));
    if (!prev) return apiError(c, 404, "not_found", "القالب غير موجود");
    await run(c.env.DB, "UPDATE templates SET kind = ?, name = ?, body = ?, updated_at = ? WHERE id = ? AND tenant_id = ?", p.data.kind, p.data.name, p.data.body, Date.now(), idParam(c), T(c));
    await recordUndo(c.env.DB, T(c), c.get("session").username, "template.update", `template:${prev.id}`, `تعديل القالب «${prev.name}»`, { row: prev });
    return c.json({ ok: true });
  });
  api.delete("/templates/:id", async (c) => {
    const prev = await first<Record<string, unknown>>(c.env.DB, "SELECT * FROM templates WHERE id = ? AND tenant_id = ?", idParam(c), T(c));
    if (!prev) return c.json({ ok: true });
    await run(c.env.DB, "DELETE FROM templates WHERE id = ? AND tenant_id = ?", prev.id, T(c));
    await recordUndo(c.env.DB, T(c), c.get("session").username, "template.delete", `template:${prev.id}`, `حذف القالب «${prev.name}»`, { row: prev });
    return c.json({ ok: true });
  });

  // ---- Simulation (demo mode: never sends anything to Instagram)
  api.post("/simulate", async (c) => {
    const blocked = await planBlock(c, "simulator");
    if (blocked) return blocked;
    const p = await parseBody(c, simulateSchema);
    if (!p.ok) return p.res;
    return c.json(await simulate(c.env, T(c), p.data));
  });

  // ---- Logs
  api.get("/logs/events", async (c) => {
    const { where, params } = logFilters(c, "received_at", ["status", "event_type"], "", `account_ig_id IN ${TENANT_IG_IDS}`);
    return c.json(
      await all(
        c.env.DB,
        `SELECT id, event_type, sender_id, sender_username, media_id, substr(text,1,300) AS text, status, reason, campaign_id, flow_id, event_time, received_at, is_demo
           FROM webhook_events ${where} ORDER BY id DESC LIMIT 200`,
        ...params,
      ),
    );
  });
  api.get("/logs/jobs", async (c) => {
    const { where, params } = logFilters(c, "created_at", ["status", "kind"], "", `account_id IN ${TENANT_ACCOUNTS}`);
    return c.json(
      await all(
        c.env.DB,
        `SELECT id, kind, purpose, flow_id, campaign_id, status, attempts, max_attempts, run_at, last_error, result, is_demo, created_at, updated_at
           FROM action_jobs ${where} ORDER BY id DESC LIMIT 200`,
        ...params,
      ),
    );
  });
  api.get("/logs/flows", async (c) => {
    const { where, params } = logFilters(c, "f.created_at", ["state"], "f.", `f.account_id IN ${TENANT_ACCOUNTS}`);
    return c.json(
      await all(
        c.env.DB,
        `SELECT f.*, p.username, p.igsid, c.name AS campaign_name,
                (SELECT MAX(checked_at) FROM follow_checks fc WHERE fc.flow_id = f.id) AS last_check_at
           FROM conversation_flows f JOIN participants p ON p.id = f.participant_id LEFT JOIN campaigns c ON c.id = f.campaign_id
           ${where} ORDER BY f.id DESC LIMIT 200`,
        ...params,
      ).then((rows) => rows.map(({ start_token, verify_token, ...r }: any) => r)),
    );
  });
  api.get("/flows/:id", async (c) => {
    const id = idParam(c);
    const flow = id && (await first<any>(c.env.DB, `SELECT f.*, p.username, p.igsid FROM conversation_flows f JOIN participants p ON p.id = f.participant_id WHERE f.id = ? AND f.account_id IN ${TENANT_ACCOUNTS}`, id, T(c)));
    if (!flow) return apiError(c, 404, "not_found", "غير موجود");
    const { start_token, verify_token, ...safe } = flow;
    const [jobs, checks, attempts] = await Promise.all([
      all(c.env.DB, "SELECT * FROM action_jobs WHERE flow_id = ? ORDER BY id", id),
      all(c.env.DB, "SELECT * FROM follow_checks WHERE flow_id = ? ORDER BY id", id),
      all(c.env.DB, "SELECT a.* FROM action_attempts a JOIN action_jobs j ON j.id = a.job_id WHERE j.flow_id = ? ORDER BY a.id", id),
    ]);
    return c.json({ flow: safe, jobs, checks, attempts });
  });

  // Manual resolution of uncertain sends (never automatically resent).
  api.post("/jobs/:id/resolve", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ action: z.enum(["mark_accepted", "mark_failed", "retry"]) }));
    if (!p.ok) return p.res;
    const job = id && (await first<any>(c.env.DB, `SELECT * FROM action_jobs WHERE id = ? AND status = 'uncertain' AND account_id IN ${TENANT_ACCOUNTS}`, id, T(c)));
    if (!job) return apiError(c, 404, "not_found", "لا توجد مهمة غير مؤكدة بهذا الرقم");
    const now = Date.now();
    if (p.data.action === "retry") {
      await run(c.env.DB, "UPDATE action_jobs SET status = 'retry_scheduled', run_at = ?, external_call_started_at = NULL, updated_at = ? WHERE id = ?", now, now, id);
    } else {
      const st = p.data.action === "mark_accepted" ? "accepted" : "failed";
      await run(c.env.DB, "UPDATE action_jobs SET status = ?, last_error = ?, updated_at = ? WHERE id = ?", st, `resolved manually: ${st}`, now, id);
      if (job.flow_id && job.purpose === "content") {
        await run(
          c.env.DB,
          "UPDATE conversation_flows SET state = ?, content_status = ?, content_delivered_at = CASE WHEN ? = 'accepted' THEN ? ELSE content_delivered_at END, state_reason = 'resolved_manually', updated_at = ? WHERE id = ? AND state = 'delivering'",
          st === "accepted" ? "content_sent" : "failed",
          st,
          st,
          now,
          now,
          job.flow_id,
        );
      }
    }
    await audit(c.env.DB, T(c), c.get("session").username, "job.resolve", String(id), p.data);
    return c.json({ ok: true });
  });

  api.get("/logs/export", async (c) => {
    const blocked = await planBlock(c, "csv_export");
    if (blocked) return blocked;
    const type = c.req.query("type") ?? "events";
    let headers: string[];
    let rows: any[];
    if (type === "jobs") {
      headers = ["id", "kind", "purpose", "flow_id", "campaign_id", "status", "attempts", "last_error", "is_demo", "created_at"];
      rows = await all(c.env.DB, `SELECT ${headers.join(",")} FROM action_jobs WHERE account_id IN ${TENANT_ACCOUNTS} ORDER BY id DESC LIMIT 5000`, T(c));
    } else if (type === "flows") {
      headers = ["id", "campaign_id", "username", "state", "state_reason", "private_reply_status", "public_reply_status", "content_status", "verify_attempts", "last_follow_result", "is_demo", "created_at"];
      rows = await all(c.env.DB, `SELECT f.id, f.campaign_id, p.username, f.state, f.state_reason, f.private_reply_status, f.public_reply_status, f.content_status, f.verify_attempts, f.last_follow_result, f.is_demo, f.created_at FROM conversation_flows f JOIN participants p ON p.id = f.participant_id WHERE f.account_id IN ${TENANT_ACCOUNTS} ORDER BY f.id DESC LIMIT 5000`, T(c));
    } else {
      headers = ["id", "event_type", "sender_username", "text", "status", "reason", "campaign_id", "is_demo", "received_at"];
      rows = await all(c.env.DB, `SELECT ${headers.join(",")} FROM webhook_events WHERE account_ig_id IN ${TENANT_IG_IDS} ORDER BY id DESC LIMIT 5000`, T(c));
    }
    for (const r of rows) for (const k of Object.keys(r)) if (k.endsWith("_at") && typeof r[k] === "number") r[k] = new Date(r[k]).toISOString();
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="hsn-${type}-${new Date().toISOString().slice(0, 10)}.csv"`);
    return c.body(toCsv(headers, rows));
  });

  api.get("/undo", async (c) => {
    const blocked = await planBlock(c, "undo");
    if (blocked) return blocked;
    return c.json(await listUndo(c.env.DB, T(c)));
  });
  api.post("/undo/:id", async (c) => {
    const blocked = await planBlock(c, "undo");
    if (blocked) return blocked;
    const id = idParam(c);
    if (!id) return apiError(c, 404, "not_found", "غير موجود");
    try {
      const r = await undoOperation(c.env.DB, T(c), id, c.get("session").username);
      await audit(c.env.DB, T(c), c.get("session").username, "undo", String(id), { label: r.label });
      return c.json({ ok: true, ...r });
    } catch (e) {
      if (e instanceof UndoError) return apiError(c, 409, e.code, e.message);
      throw e;
    }
  });
  api.get("/audit", async (c) => c.json(await all(c.env.DB, "SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY id DESC LIMIT 200", T(c))));

  // ---- Daily usage (estimate) and recovery of missed comments
  api.get("/usage", async (c) => {
    // The platform-wide Cloudflare estimate concerns the owner only.
    const [usage, recover_last, auto_recover] = await Promise.all([
      c.get("session").is_owner ? estimateUsage(c.env.DB) : Promise.resolve(null),
      getSetting<Record<string, unknown> | null>(c.env.DB, T(c), "recover_last", null),
      getSetting(c.env.DB, T(c), "auto_recover_comments", true),
    ]);
    // On Workers Paid there is no daily limit: the owner sees this billing cycle's requests (cached figures only).
    let paid: { requests_month: number | null; limit: number } | null = null;
    if (c.get("session").is_owner && (await cfPlan(c.env.DB)).paid) {
      const cached = await getSetting<{ requests_month?: number } | null>(c.env.DB, OWNER_TENANT, "cf_usage_cache", null);
      paid = { requests_month: cached?.requests_month ?? null, limit: PAID_LIMITS.requests };
    }
    return c.json({ usage: paid ? null : usage, paid, recover_last, auto_recover });
  });
  api.post("/recover", async (c) => {
    const blocked = await planBlock(c, "recover");
    if (blocked) return blocked;
    if (!(await rateLimit(c.env.DB, `recover:${c.get("session").username}`, 6, 3_600_000))) return apiError(c, 429, "rate_limited", "انتظر قليلًا قبل تشغيل الاسترجاع مرة أخرى");
    let used = 0;
    const ctx = engineContext(c.env, () => used++);
    const r = await recoverMissedComments(ctx, T(c), { maxMedia: 15 });
    await setSetting(c.env.DB, T(c), "recover_last", { at: Date.now(), ...r, auto: false });
    await audit(c.env.DB, T(c), c.get("session").username, "comments.recovered", undefined, r);
    if (r.recovered > 0) {
      c.executionCtx.waitUntil(
        runQueue(ctx, { maxJobs: 20, includeDemo: false, deadlineMs: 25_000, budget: { used: () => used, limit: 44 } }).catch((e) => console.error("recover queue", sanitize(String(e)))),
      );
    }
    return c.json(r);
  });

  // Comments picked up by the recovery: who commented, on which post, what happened and what was sent.
  api.get("/recover/items", async (c) => {
    const days = Math.min(Math.max(Number(c.req.query("days") ?? 7), 1), 30);
    const since = Date.now() - days * 86_400_000;
    const items = await all<any>(
      c.env.DB,
      `SELECT e.id, e.sender_username, e.text, e.media_id, e.status, e.reason, e.received_at, e.event_time, e.flow_id,
              c.name AS campaign_name, f.state, f.participant_id, f.public_reply_status, f.link_clicks,
              m.thumbnail_url, m.caption, m.permalink
         FROM webhook_events e
         LEFT JOIN campaigns c ON c.id = e.campaign_id
         LEFT JOIN conversation_flows f ON f.id = e.flow_id
         LEFT JOIN media_cache m ON m.media_id = e.media_id AND m.account_id IN (SELECT id FROM instagram_accounts WHERE ig_user_id = e.account_ig_id)
        WHERE e.account_ig_id IN ${TENANT_IG_IDS} AND e.recovered = 1 AND e.is_demo = 0 AND e.received_at > ?
        ORDER BY e.id DESC LIMIT 200`,
      T(c),
      since,
    );
    const pids = [...new Set(items.map((i) => i.participant_id).filter(Boolean))] as number[];
    const msgs = pids.length
      ? await all<any>(
          c.env.DB,
          `SELECT participant_id, text, kind, created_at FROM messages
            WHERE direction = 'out' AND source = 'bot' AND created_at > ? AND participant_id IN (${pids.map(() => "?").join(",")})
            ORDER BY id`,
          since,
          ...pids,
        )
      : [];
    for (const i of items) {
      i.sent = msgs.filter((m) => m.participant_id === i.participant_id && m.created_at >= i.received_at).slice(0, 6).map(({ text, kind, created_at }) => ({ text, kind, created_at }));
      delete i.participant_id;
    }
    return c.json({ items });
  });

  // ---- Random Comment Picker (draws)
  const drawError = (c: C, e: unknown) => {
    if (e instanceof DrawFailure) return c.json({ error: e.code, message: e.message, ...e.extra }, e.status as any);
    throw e;
  };
  async function resolveDrawMedia(c: C, d: { source_type: "media" | "story"; media_id?: string; url?: string }) {
    const acc = await currentAccount(c.env.DB, T(c));
    if (!acc || acc.status !== "active") throw new DrawFailure(409, "no_account", "اربط حساب إنستقرام أولًا");
    if (d.source_type === "story") {
      const id = d.media_id;
      if (!id) throw new DrawFailure(422, "validation", "اختر الستوري");
      const cached = await first<any>(c.env.DB, "SELECT media_id, caption, permalink, thumbnail_url FROM media_cache WHERE account_id = ? AND media_id = ? AND kind = 'story'", acc.id, id);
      const seen = await first(c.env.DB, "SELECT 1 AS ok FROM webhook_events WHERE event_type = 'story_reply' AND is_demo = 0 AND media_id = ? AND account_ig_id = ? LIMIT 1", id, acc.ig_user_id);
      if (!cached && !seen) throw new DrawFailure(404, "unknown_story", "الستوري غير معروفة للنظام — اجلب الستوري الحالية أولًا");
      return { media_id: id, permalink: cached?.permalink ?? null, caption: cached?.caption ?? null, thumb: cached?.thumbnail_url ?? null, comments_count: null };
    }
    let mediaId = d.media_id;
    if (!mediaId && d.url) {
      const code = instagramShortcode(d.url);
      if (!code) throw new DrawFailure(422, "bad_url", "الرابط ليس رابط منشور أو ريل من إنستقرام");
      const hit = await first<{ media_id: string }>(c.env.DB, "SELECT media_id FROM media_cache WHERE account_id = ? AND kind = 'media' AND permalink LIKE ?", acc.id, `%/${code}/%`);
      if (!hit) throw new DrawFailure(404, "not_own_media", "لم يُعثر على هذا المنشور في حسابك المربوط. السحب متاح لمنشورات حسابك فقط — حدّث قائمة المنشورات ثم أعد المحاولة.");
      mediaId = hit.media_id;
    }
    // Confirm with Meta that the media is reachable with the current authorization.
    const token = await getAccessToken(c.env, c.env.DB, acc);
    if (!token) throw new DrawFailure(409, "no_token", "التفويض غير متاح — أعد الربط");
    const r = await metaClient(c.env).getMedia(token, mediaId!);
    if (!r.ok) throw new DrawFailure(422, "media_unreachable", `تعذر الوصول إلى المنشور عبر Meta: ${r.error.message}`);
    const m = r.data;
    const preview = m.media_type === "VIDEO" ? m.thumbnail_url ?? null : m.thumbnail_url ?? m.media_url ?? null;
    return { media_id: m.id, permalink: m.permalink ?? null, caption: m.caption?.slice(0, 500) ?? null, thumb: preview, comments_count: m.comments_count ?? null };
  }

  // All draws (the standalone «السحوبات» section), newest first.
  api.get("/draws", async (c) => {
    const rows = await all<any>(
      c.env.DB,
      `SELECT d.id, d.name, d.campaign_id, CASE WHEN d.platform = 'facebook' OR c.name IN ('__facebook_draws__', '__instagram_draws__') THEN NULL ELSE c.name END AS campaign_name, d.platform, d.source_type, d.media_thumb, d.media_caption, d.winners_count, d.status, d.fetch_status,
              d.fetched_count, d.drawn_at, d.created_at,
              (SELECT COUNT(*) FROM draw_winners w WHERE w.draw_id = d.id AND w.status = 'active') AS active_winners
         FROM draws d LEFT JOIN campaigns c ON c.id = d.campaign_id WHERE d.tenant_id = ?${drawPlatformSql(c)} ORDER BY d.id DESC LIMIT 300`,
      T(c),
    );
    return c.json(rows);
  });
  // «شكل فيديو الفائز»: the motion and colours of the winner video, one choice per customer for all their draws.
  api.get("/draws/video-style", async (c) => c.json(parseVideoStyle(await getSetting(c.env.DB, T(c), VIDEO_SETTING, null))));
  api.put("/draws/video-style", async (c) => {
    const p = await parseBody(c, drawVideoSchema);
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, T(c), VIDEO_SETTING, p.data);
    await audit(c.env.DB, T(c), c.get("session").username, "draw.video_style", undefined, { model: p.data.model, palette: p.data.palette });
    return c.json({ ok: true });
  });
  // More names for «جدار الأسماء», asked only when that video is about to play.
  api.get("/draws/:id/names", async (c) => {
    const id = idParam(c);
    const d = id && (await loadDraw(c.env.DB, id));
    if (!d) return apiError(c, 404, "not_found", "السحب غير موجود");
    return c.json({ names: await eligibleNames(c.env.DB, d.id, WALL_NAMES) });
  });
  api.post("/draws/:id/next", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ request_id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) }));
    if (!p.ok) return p.res;
    try {
      const r = await pickNext(c.env.DB, id!, p.data.request_id);
      if (!r.replay) await audit(c.env.DB, T(c), c.get("session").username, "draw.pick", String(id), { position: r.position });
      return c.json({ ok: true, ...r, winners: await winnersOf(c.env.DB, id!) });
    } catch (e) {
      return drawError(c, e);
    }
  });
  api.get("/campaigns/:id/draws", async (c) => {
    const id = idParam(c);
    const rows = await all<any>(
      c.env.DB,
      `SELECT d.id, d.name, d.source_type, d.media_thumb, d.media_caption, d.winners_count, d.status, d.fetch_status, d.fetched_count, d.drawn_at, d.created_at,
              (SELECT COUNT(*) FROM draw_winners w WHERE w.draw_id = d.id AND w.status = 'active') AS active_winners
         FROM draws d WHERE d.campaign_id = ? ORDER BY d.id DESC LIMIT 200`,
      id,
    );
    return c.json(rows);
  });
  // «قرعة جديدة» picks a post: the draw is filed under the automation that uses that post, or a hidden holder.
  api.post("/draws", async (c) => createIgDraw(c, null));
  api.post("/campaigns/:id/draws", async (c) => {
    const cid = idParam(c);
    const camp = cid && (await first(c.env.DB, "SELECT id FROM campaigns WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL", cid, T(c)));
    if (!camp) return apiError(c, 404, "not_found", "الأتمتة غير موجودة");
    return createIgDraw(c, cid!);
  });
  const createIgDraw = async (c: C, chosen: number | null) => {
    const p = await parseBody(c, drawInputSchema);
    if (!p.ok) return p.res;
    const d = p.data;
    const ent = await ENT(c);
    if (!ent.active) return apiError(c, 403, "subscription_inactive", "اشتراكك غير فعّال");
    if (ent.limits.draws_per_month !== null && (await drawsThisMonth(c.env.DB, T(c))) >= ent.limits.draws_per_month) {
      return apiError(c, 403, "plan_draws", ent.limits.draws_per_month === 0 ? "باقتك لا تشمل: السحوبات — رقِّ باقتك من صفحة «اشتراكي»" : `وصلت لحد السحوبات الشهري في باقتك (${ent.limits.draws_per_month})`);
    }
    try {
      const m = await resolveDrawMedia(c, d);
      const now = Date.now();
      const cid =
        chosen ??
        (await first<{ id: number }>(
          c.env.DB,
          `SELECT c.id FROM campaign_media cm JOIN campaigns c ON c.id = cm.campaign_id
            WHERE cm.media_id = ? AND c.tenant_id = ? AND c.deleted_at IS NULL ORDER BY c.status = 'active' DESC, c.id DESC LIMIT 1`,
          m.media_id, T(c),
        ))?.id ??
        (await drawsHolder(c.env.DB, T(c), IG_DRAWS_HOLDER, now));
      const r = await first<{ id: number }>(
        c.env.DB,
        `INSERT INTO draws (tenant_id, campaign_id, name, source_type, media_id, media_permalink, media_caption, media_thumb, media_comments_count, winners_count,
           starts_at, ends_at, timezone, include_replies, keyword, exclude_own, excluded_accounts, entry_mode, allow_repeat_winner, exclude_previous_winners, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        T(c), cid, d.name, d.source_type, m.media_id, m.permalink, m.caption, m.thumb, m.comments_count, d.winners_count,
        d.starts_at ?? null, d.ends_at ?? null, d.timezone ?? null, d.source_type === "story" ? 0 : +d.include_replies, d.keyword?.trim() || null, +d.exclude_own,
        JSON.stringify(d.excluded_accounts), d.entry_mode, d.entry_mode === "per_comment" ? +d.allow_repeat_winner : 0, +d.exclude_previous_winners, now, now,
      );
      await audit(c.env.DB, T(c), c.get("session").username, "draw.created", String(r!.id), { campaign: cid });
      await recordUndo(c.env.DB, T(c), c.get("session").username, "draw.create", `draw:${r!.id}`, `إنشاء السحب «${d.name}»`, { id: r!.id });
      return c.json({ id: r!.id });
    } catch (e) {
      return drawError(c, e);
    }
  };
  // Facebook draw: comments of a post on the customer's Page (owner-only until Meta approves the use).
  api.post("/facebook/draws", async (c) => {
    const blocked = await fbRulesGate(c);
    if (blocked) return blocked;
    if (!(await fbExtrasOpen(c.env.DB, T(c), c.get("session").is_owner))) return apiError(c, 403, "not_available", "قريبًا — تحتاج موافقة Meta");
    const p = await parseBody(c, drawInputSchema);
    if (!p.ok) return p.res;
    const d = p.data;
    if (!d.media_id) return apiError(c, 422, "validation", "اختر منشورًا من صفحتك");
    const ent = await ENT(c);
    if (!ent.active) return apiError(c, 403, "subscription_inactive", "اشتراكك غير فعّال");
    if (ent.limits.draws_per_month !== null && (await drawsThisMonth(c.env.DB, T(c))) >= ent.limits.draws_per_month) {
      return apiError(c, 403, "plan_draws", ent.limits.draws_per_month === 0 ? "باقتك لا تشمل: السحوبات — رقِّ باقتك من صفحة «اشتراكي»" : `وصلت لحد السحوبات الشهري في باقتك (${ent.limits.draws_per_month})`);
    }
    try {
      const m = await fbDrawPost(c.env, T(c), d.media_id);
      const now = Date.now();
      const holder = await fbDrawsHolder(c.env.DB, T(c), now);
      const r = await first<{ id: number }>(
        c.env.DB,
        `INSERT INTO draws (tenant_id, campaign_id, platform, name, source_type, media_id, media_permalink, media_caption, media_thumb, media_comments_count, winners_count,
           starts_at, ends_at, timezone, include_replies, keyword, exclude_own, excluded_accounts, entry_mode, allow_repeat_winner, exclude_previous_winners, created_at, updated_at)
         VALUES (?, ?, 'facebook', ?, 'media', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        T(c), holder, d.name, m.media_id, m.permalink, m.caption, m.thumb, m.comments_count, d.winners_count,
        d.starts_at ?? null, d.ends_at ?? null, d.timezone ?? null, +d.include_replies, d.keyword?.trim() || null, +d.exclude_own,
        JSON.stringify(d.excluded_accounts), d.entry_mode, d.entry_mode === "per_comment" ? +d.allow_repeat_winner : 0, +d.exclude_previous_winners, now, now,
      );
      await audit(c.env.DB, T(c), c.get("session").username, "draw.created", String(r!.id), { platform: "facebook" });
      return c.json({ id: r!.id });
    } catch (e) {
      return drawError(c, e);
    }
  });
  api.get("/draws/:id", async (c) => {
    const id = idParam(c);
    const d = id && (await loadDraw(c.env.DB, id));
    if (!d) return apiError(c, 404, "not_found", "السحب غير موجود");
    const [pv, video, winners, campaign] = await Promise.all([
      preview(c.env.DB, d),
      getSetting(c.env.DB, T(c), VIDEO_SETTING, null).then(parseVideoStyle),
      winnersOf(c.env.DB, d.id),
      first<{ id: number; name: string }>(c.env.DB, "SELECT id, name FROM campaigns WHERE id = ?", d.campaign_id).then((x) => (x && isDrawsHolder(x.name) ? null : x)),
    ]);
    const { fetch_state: _fs, ...draw } = d;
    return c.json({ draw: { ...draw, excluded_accounts: settingsOf(d).excluded_accounts }, campaign, preview: pv, winners, labels: EXCLUDE_LABELS, video });
  });
  // The entries of a draw, a page at a time (filter: all | eligible | excluded; q searches the account and the text).
  api.get("/draws/:id/entries", async (c) => {
    const id = idParam(c);
    const d = id && (await loadDraw(c.env.DB, id));
    if (!d) return apiError(c, 404, "not_found", "السحب غير موجود");
    const filter = c.req.query("filter");
    return c.json(await entriesPage(c.env.DB, d, { filter: filter === "eligible" || filter === "excluded" ? filter : "all", q: (c.req.query("q") ?? "").slice(0, 100), after: c.req.query("after") ?? null }));
  });
  // Big draws: works out the eligibility a batch at a time (the page calls it until done).
  api.post("/draws/:id/prepare", async (c) => {
    const id = idParam(c);
    const d = id && (await loadDraw(c.env.DB, id));
    if (!d) return apiError(c, 404, "not_found", "السحب غير موجود");
    const r = await prepareEligibility(c.env.DB, d, 10_000);
    return c.json({ done: r.done, processed: r.processed, total: r.total });
  });
  api.put("/draws/:id", async (c) => {
    const id = idParam(c);
    const d = id && (await loadDraw(c.env.DB, id));
    if (!d) return apiError(c, 404, "not_found", "السحب غير موجود");
    if (d.status !== "draft") return apiError(c, 409, "locked", "تم تنفيذ السحب — الإعدادات مجمّدة");
    const p = await parseBody(c, drawInputSchema);
    if (!p.ok) return p.res;
    const x = p.data;
    const prevDraw = await first<Record<string, unknown>>(c.env.DB, "SELECT * FROM draws WHERE id = ?", id);
    await run(
      c.env.DB,
      `UPDATE draws SET name = ?, winners_count = ?, starts_at = ?, ends_at = ?, timezone = ?, include_replies = ?, keyword = ?, exclude_own = ?,
         excluded_accounts = ?, entry_mode = ?, allow_repeat_winner = ?, exclude_previous_winners = ?, updated_at = ? WHERE id = ? AND status = 'draft'`,
      x.name, x.winners_count, x.starts_at ?? null, x.ends_at ?? null, x.timezone ?? null, d.source_type === "story" ? 0 : +x.include_replies, x.keyword?.trim() || null,
      +x.exclude_own, JSON.stringify(x.excluded_accounts), x.entry_mode, x.entry_mode === "per_comment" ? +x.allow_repeat_winner : 0, +x.exclude_previous_winners, Date.now(), id,
    );
    if (prevDraw) {
      // Only the settings are restored on undo, never the fetched-comments progress.
      const { fetch_state: _fs, fetch_status: _fst, fetched_count: _fc, fetch_updated_at: _fu, fetch_error: _fe, ...row } = prevDraw;
      await recordUndo(c.env.DB, T(c), c.get("session").username, "draw.update", `draw:${id}`, `تعديل السحب «${prevDraw.name}»`, { row });
    }
    return c.json({ ok: true });
  });
  api.post("/draws/:id/fetch", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ restart: z.boolean().default(false) }));
    if (!p.ok) return p.res;
    try {
      const row = await loadDraw(c.env.DB, id!);
      const d = row?.platform === "facebook" ? await fetchFbBatch(c.env, id!, { restart: p.data.restart }) : await fetchBatch(engineContext(c.env), id!, { restart: p.data.restart });
      return c.json({ fetch_status: d.fetch_status, fetched_count: d.fetched_count, fetch_error: d.fetch_error, fetch_updated_at: d.fetch_updated_at });
    } catch (e) {
      return drawError(c, e);
    }
  });
  api.post("/draws/:id/run", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ request_id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) }));
    if (!p.ok) return p.res;
    try {
      const r = await runDraw(c.env.DB, id!, p.data.request_id);
      if (!r.replay) await audit(c.env.DB, T(c), c.get("session").username, "draw.run", String(id));
      return c.json({ ok: true, replay: r.replay, winners: await winnersOf(c.env.DB, id!) });
    } catch (e) {
      return drawError(c, e);
    }
  });
  api.post("/draws/:id/winners/:wid/replace", async (c) => {
    const id = idParam(c);
    const wid = Number(c.req.param("wid"));
    const p = await parseBody(c, z.object({ reason: z.string().trim().min(2, "اكتب سبب الاستبدال").max(300) }));
    if (!p.ok) return p.res;
    try {
      const r = await replaceWinner(c.env.DB, id!, wid, p.data.reason);
      await audit(c.env.DB, T(c), c.get("session").username, "draw.winner_replaced", String(id), { winner: wid, reason: p.data.reason });
      return c.json({ ok: true, ...r, winners: await winnersOf(c.env.DB, id!) });
    } catch (e) {
      return drawError(c, e);
    }
  });
  api.delete("/draws/:id", async (c) => {
    const id = idParam(c);
    const d = id && (await loadDraw(c.env.DB, id));
    if (!d) return apiError(c, 404, "not_found", "السحب غير موجود");
    const snap = await drawSnapshots(c.env.DB, [d.id]);
    await deleteDraws(c.env.DB, [d.id]);
    await recordUndo(c.env.DB, T(c), c.get("session").username, "draw.delete", `draw:${d.id}`, `حذف السحب «${d.name}»`, snap ? { draws: snap } : undefined);
    await audit(c.env.DB, T(c), c.get("session").username, "draw.deleted", String(d.id), { name: d.name, status: d.status });
    return c.json({ ok: true });
  });
  // Clears the whole draws log (explicit confirmation word required).
  api.post("/draws/clear", async (c) => {
    const p = await parseBody(c, z.object({ confirm: z.literal("مسح") }));
    if (!p.ok) return p.res;
    const ids = (await all<{ id: number }>(c.env.DB, `SELECT d.id FROM draws d WHERE d.tenant_id = ?${drawPlatformSql(c)}`, T(c))).map((r) => r.id);
    const snap = await drawSnapshots(c.env.DB, ids);
    await deleteDraws(c.env.DB, ids);
    if (ids.length) await recordUndo(c.env.DB, T(c), c.get("session").username, "draw.clear", "draws:all", `مسح سجل السحوبات (${ids.length})`, snap ? { draws: snap } : undefined);
    await audit(c.env.DB, T(c), c.get("session").username, "draw.cleared", undefined, { count: ids.length });
    return c.json({ ok: true, deleted: ids.length });
  });

  // ---- Congratulation cards (designs, generated images, sending to winners)
  api.get("/card-designs", async (c) => c.json(await all(c.env.DB, "SELECT id, name, design, updated_at FROM card_designs WHERE tenant_id = ? ORDER BY id DESC", T(c))));
  const designBody = z.object({ name: z.string().trim().min(1, "اكتب اسم التصميم").max(80), design: cardDesignInputSchema });
  api.post("/card-designs", async (c) => {
    const blocked = await planBlock(c, "cards");
    if (blocked) return blocked;
    const p = await parseBody(c, designBody);
    if (!p.ok) return p.res;
    const now = Date.now();
    const r = await first<{ id: number }>(c.env.DB, "INSERT INTO card_designs (tenant_id, name, design, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id", T(c), p.data.name, JSON.stringify(p.data.design), now, now);
    await recordUndo(c.env.DB, T(c), c.get("session").username, "design.create", `design:${r!.id}`, `إضافة تصميم التهنئة «${p.data.name}»`, { id: r!.id });
    return c.json({ id: r!.id });
  });
  api.put("/card-designs/:id", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, designBody);
    if (!p.ok) return p.res;
    const prev = await first<Record<string, unknown>>(c.env.DB, "SELECT * FROM card_designs WHERE id = ?", id);
    if (!prev) return apiError(c, 404, "not_found", "التصميم غير موجود");
    await run(c.env.DB, "UPDATE card_designs SET name = ?, design = ?, updated_at = ? WHERE id = ?", p.data.name, JSON.stringify(p.data.design), Date.now(), id);
    await recordUndo(c.env.DB, T(c), c.get("session").username, "design.update", `design:${id}`, `تعديل تصميم التهنئة «${prev.name}»`, { row: prev });
    return c.json({ ok: true });
  });
  // ---- Customer fonts for congratulation cards: stored privately in R2 (2 per customer, 2 MB each), read back
  // by the card editor only. The customer confirms they have the right to use the font.
  type CardFont = { id: string; name: string; size: number; created_at: number };
  const FONT_BYTES = 2 * 1024 * 1024;
  const fontKind = (b: Uint8Array): string | null => {
    const tag = String.fromCharCode(b[0], b[1], b[2], b[3]);
    if (tag === "wOF2") return "font/woff2";
    if (tag === "wOFF") return "font/woff";
    if (tag === "OTTO") return "font/otf";
    if ((b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || tag === "true") return "font/ttf";
    return null;
  };
  api.get("/card-fonts", async (c) => c.json(await getSetting<CardFont[]>(c.env.DB, T(c), "card_fonts", [])));
  api.post("/card-fonts", async (c) => {
    if (!c.env.MEDIA) return apiError(c, 503, "no_storage", "مساحة حفظ الملفات غير مفعّلة على الخادم");
    const p = await parseBody(c, z.object({ name: z.string().trim().min(1).max(40), data: z.string().max(3_000_000), licensed: z.literal(true) }));
    if (!p.ok) return p.res;
    const fonts = await getSetting<CardFont[]>(c.env.DB, T(c), "card_fonts", []);
    if (fonts.length >= 2) return apiError(c, 409, "limit", "الحد خطّين — احذف خط قبل ما ترفع جديد");
    let bytes: Uint8Array;
    try {
      bytes = fromB64(p.data.data.replace(/^data:[^,]*,/, ""));
    } catch {
      return apiError(c, 422, "invalid", "الملف غير صالح");
    }
    if (bytes.length > FONT_BYTES) return apiError(c, 422, "size", "الخط أكبر من 2 ميقا");
    const mime = bytes.length >= 4 ? fontKind(bytes) : null;
    if (!mime) return apiError(c, 422, "type", "الملف مو خط — المقبول TTF أو OTF أو WOFF أو WOFF2");
    const id = randomToken(10).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12) || String(Date.now());
    await c.env.MEDIA.put(cardFontKey(T(c), id), bytes, { httpMetadata: { contentType: mime } });
    const font: CardFont = { id, name: p.data.name, size: bytes.length, created_at: Date.now() };
    await setSetting(c.env.DB, T(c), "card_fonts", [...fonts, font]);
    await audit(c.env.DB, T(c), c.get("session").username, "card_font.added", id, { name: font.name, size: font.size });
    return c.json({ ok: true, font });
  });
  api.get("/card-fonts/:id", async (c) => {
    const id = c.req.param("id");
    const fonts = await getSetting<CardFont[]>(c.env.DB, T(c), "card_fonts", []);
    if (!fonts.some((f) => f.id === id) || !c.env.MEDIA) return apiError(c, 404, "not_found", "الخط غير موجود");
    const obj = await c.env.MEDIA.get(cardFontKey(T(c), id));
    if (!obj) return apiError(c, 404, "not_found", "الخط غير موجود");
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType ?? "font/ttf", "Cache-Control": "private, max-age=86400" } });
  });
  api.delete("/card-fonts/:id", async (c) => {
    const id = c.req.param("id");
    const fonts = await getSetting<CardFont[]>(c.env.DB, T(c), "card_fonts", []);
    if (!fonts.some((f) => f.id === id)) return c.json({ ok: true });
    await c.env.MEDIA?.delete(cardFontKey(T(c), id)).catch(() => undefined);
    await setSetting(c.env.DB, T(c), "card_fonts", fonts.filter((f) => f.id !== id));
    return c.json({ ok: true });
  });
  api.delete("/card-designs/:id", async (c) => {
    const id = idParam(c);
    const prev = await first<Record<string, unknown>>(c.env.DB, "SELECT * FROM card_designs WHERE id = ?", id);
    if (!prev) return c.json({ ok: true });
    const drawIds = (await all<{ id: number }>(c.env.DB, "SELECT id FROM draws WHERE card_design_id = ? AND tenant_id = ?", id, T(c))).map((r) => r.id);
    await run(c.env.DB, "UPDATE draws SET card_design_id = NULL WHERE card_design_id = ? AND tenant_id = ?", id, T(c));
    await run(c.env.DB, "DELETE FROM card_designs WHERE id = ?", id);
    await recordUndo(c.env.DB, T(c), c.get("session").username, "design.delete", `design:${id}`, `حذف تصميم التهنئة «${prev.name}»`, { row: prev, draw_ids: drawIds });
    return c.json({ ok: true });
  });
  api.put("/draws/:id/card-design", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ card_design_id: z.number().int().positive().nullable() }));
    if (!p.ok) return p.res;
    // The design must be one of the tenant's own designs.
    if (p.data.card_design_id && !(await first(c.env.DB, "SELECT 1 FROM card_designs WHERE id = ? AND tenant_id = ?", p.data.card_design_id, T(c)))) {
      return apiError(c, 404, "not_found", "التصميم غير موجود");
    }
    await run(c.env.DB, "UPDATE draws SET card_design_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?", p.data.card_design_id, Date.now(), id, T(c));
    return c.json({ ok: true });
  });
  api.get("/draws/:id/winners/:wid/plan", async (c) => {
    try {
      return c.json(await planFor(c.env.DB, idParam(c)!, Number(c.req.param("wid"))));
    } catch (e) {
      return drawError(c, e);
    }
  });
  api.post("/draws/:id/winners/:wid/card", async (c) => {
    const blocked = await planBlock(c, "cards");
    if (blocked) return blocked;
    const p = await parseBody(c, z.object({ image: z.string().max(2_100_000) }));
    if (!p.ok) return p.res;
    try {
      const token = await storeCard(c.env.DB, idParam(c)!, Number(c.req.param("wid")), p.data.image);
      return c.json({ token, url: `${c.env.PUBLIC_BASE_URL.replace(/\/+$/, "")}/c/${token}` });
    } catch (e) {
      return drawError(c, e);
    }
  });
  api.post("/draws/:id/winners/:wid/send", async (c) => {
    const blocked = await planBlock(c, "cards");
    if (blocked) return blocked;
    const id = idParam(c)!;
    const wid = Number(c.req.param("wid"));
    try {
      const r = await sendCard(engineContext(c.env), c.env.PUBLIC_BASE_URL, id, wid);
      await audit(c.env.DB, T(c), c.get("session").username, "draw.card_sent", String(id), { winner: wid, channel: r.channel });
      return c.json({ ok: true, ...r, winners: await winnersOf(c.env.DB, id) });
    } catch (e) {
      return drawError(c, e);
    }
  });

  api.post("/draws/:id/winners/:wid/public-reply", async (c) => {
    const p = await parseBody(c, z.object({ text: z.string().trim().min(1, "اكتب نص الرد").max(1000) }));
    if (!p.ok) return p.res;
    const id = idParam(c)!;
    const wid = Number(c.req.param("wid"));
    try {
      await publicReplyToWinner(engineContext(c.env), id, wid, p.data.text);
      await audit(c.env.DB, T(c), c.get("session").username, "draw.public_reply", String(id), { winner: wid });
      return c.json({ ok: true, winners: await winnersOf(c.env.DB, id) });
    } catch (e) {
      return drawError(c, e);
    }
  });

  // ---- Notifications (Telegram)
  api.get("/notifications", async (c) => {
    const [settings, has_token] = await Promise.all([getNotifySettings(c.env.DB, T(c)), hasBotToken(c.env.DB, T(c))]);
    return c.json({ settings, has_token });
  });
  api.put("/notifications", async (c) => {
    const blocked = await planBlock(c, "telegram");
    if (blocked) return blocked;
    const p = await parseBody(
      c,
      z.object({
        bot_token: z.string().trim().max(100).optional(), // "" removes it
        enabled: z.boolean().optional(),
        chat_id: z.string().regex(/^-?\d{1,20}$/).nullable().optional(),
        daily_report: z.boolean().optional(),
        weekly_report: z.boolean().optional(),
        report_hour: z.number().int().min(0).max(23).optional(),
        timezone: z.string().max(64).optional(),
        alert_reauth: z.boolean().optional(),
        alert_failures: z.boolean().optional(),
        alert_spike: z.boolean().optional(),
        alert_usage: z.boolean().optional(),
        alert_stock: z.boolean().optional(),
        spike_per_hour: z.number().int().min(5).max(10_000).optional(),
        notify_new_follower: z.boolean().optional(),
        notify_delivery: z.boolean().optional(),
      }),
    );
    if (!p.ok) return p.res;
    const { bot_token, ...rest } = p.data;
    if (rest.timezone) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: rest.timezone });
      } catch {
        return apiError(c, 422, "validation", "منطقة زمنية غير صحيحة");
      }
    }
    if (bot_token !== undefined) {
      if (bot_token && !isTelegramToken(bot_token)) return apiError(c, 422, "validation", "توكن البوت غير صحيح — انسخه كما أعطاك إياه BotFather");
      await saveBotToken(c.env, T(c), bot_token || null);
      if (!bot_token) rest.chat_id = null;
    }
    const cur = await getNotifySettings(c.env.DB, T(c));
    const next = { ...cur, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) };
    await setSetting(c.env.DB, T(c), "notify", next);
    await audit(c.env.DB, T(c), c.get("session").username, "notifications.updated", undefined, { ...rest, bot_token: bot_token === undefined ? undefined : bot_token ? "set" : "removed" });
    return c.json({ settings: next, has_token: await hasBotToken(c.env.DB, T(c)) });
  });
  api.post("/notifications/detect", async (c) => {
    const blocked = await planBlock(c, "telegram");
    if (blocked) return blocked;
    const r = await detectChat(c.env, T(c));
    if (!r.ok) return apiError(c, 422, "telegram", r.error ?? "تعذر العثور على المحادثة");
    const next = { ...(await getNotifySettings(c.env.DB, T(c))), chat_id: r.chat_id!, enabled: true };
    await setSetting(c.env.DB, T(c), "notify", next);
    return c.json({ settings: next, name: r.name ?? null });
  });
  api.post("/notifications/test", async (c) => {
    const blocked = await planBlock(c, "telegram");
    if (blocked) return blocked;
    const p = await parseBody(c, z.object({ kind: z.enum(["test", "report"]).default("test") }));
    if (!p.ok) return p.res;
    const text = p.data.kind === "report" ? await buildDailyReport(c.env.DB, T(c)) : "✅ تم ربط إشعارات شيّك بنجاح. ستصلك التنبيهات والتقرير اليومي هنا.";
    const r = await sendTelegram(c.env, T(c), text);
    if (!r.ok) return apiError(c, 422, "telegram", r.error ?? "تعذر الإرسال");
    return c.json({ ok: true });
  });

  // ---- Inbox: conversations started or answered by the automation, and manual replies (24h window only)
  api.get("/inbox", async (c) => {
    const q = (c.req.query("q") ?? "").trim().replace(/^@/, "").slice(0, 60);
    const label = c.req.query("label") ?? "";
    const platform = c.req.query("platform") ?? "";
    const extra: unknown[] = [];
    let where = "p.account_id = ? AND p.is_demo = 0 AND p.last_message_at IS NOT NULL";
    if (q) {
      where += " AND p.username LIKE ? ESCAPE '\\'";
      extra.push(`%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`);
    }
    if (label === "none") where += " AND p.inbox_label IS NULL";
    else if (label) {
      // a built-in label or one the merchant typed
      where += " AND p.inbox_label = ?";
      extra.push(label.slice(0, 24));
    }
    // One indexed query per account (account_id, last_message_at): reads the newest conversations only, never
    // every person the account ever talked to. Unread is counted only where the person wrote after the last read.
    const accounts = platform === "facebook" || platform === "whatsapp" || !canPlatform(c, "instagram") ? [] : await all<{ id: number }>(c.env.DB, "SELECT id FROM instagram_accounts WHERE tenant_id = ?", T(c));
    const lists = await Promise.all(
      accounts.map((a) =>
        all<any>(
          c.env.DB,
          `SELECT p.id, p.username, p.profile_pic_url, p.last_message_at, p.last_user_message_at, p.inbox_read_at, p.last_follow_status, p.inbox_label, p.inbox_label_source,
                  (SELECT m.text FROM messages m WHERE m.participant_id = p.id ORDER BY m.id DESC LIMIT 1) AS last_text,
                  (SELECT m.direction FROM messages m WHERE m.participant_id = p.id ORDER BY m.id DESC LIMIT 1) AS last_direction,
                  CASE WHEN p.last_user_message_at > COALESCE(p.inbox_read_at, 0)
                       THEN (SELECT COUNT(*) FROM messages m WHERE m.participant_id = p.id AND m.direction = 'in' AND m.created_at > COALESCE(p.inbox_read_at, 0))
                       ELSE 0 END AS unread
             FROM participants p WHERE ${where} ORDER BY p.last_message_at DESC LIMIT 150`,
          a.id,
          ...extra,
        ),
      ),
    );
    // Messenger conversations of the customer's Facebook page (same shape, platform "facebook").
    let fbRows: any[] = [];
    let waRows: any[] = [];
    if ((platform === "" || platform === "whatsapp") && canPlatform(c, "whatsapp")) {
      let ww = "p.tenant_id = ? AND p.last_message_at IS NOT NULL";
      const wx: unknown[] = [];
      if (q) {
        ww += " AND (p.name LIKE ? ESCAPE '\\' OR p.wa_id LIKE ? ESCAPE '\\')";
        const like = `%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
        wx.push(like, like);
      }
      if (label === "none") ww += " AND p.inbox_label IS NULL";
      else if (label) {
        ww += " AND p.inbox_label = ?";
        wx.push(label.slice(0, 24));
      }
      waRows = await all<any>(
        c.env.DB,
        `SELECT p.id, COALESCE(p.name, p.wa_id) AS username, NULL AS profile_pic_url, p.last_message_at, p.last_user_message_at, p.inbox_read_at, NULL AS last_follow_status, p.inbox_label, p.inbox_label_source,
                (SELECT m.text FROM wa_messages m WHERE m.participant_id = p.id ORDER BY m.id DESC LIMIT 1) AS last_text,
                (SELECT m.direction FROM wa_messages m WHERE m.participant_id = p.id ORDER BY m.id DESC LIMIT 1) AS last_direction,
                CASE WHEN p.last_user_message_at > COALESCE(p.inbox_read_at, 0)
                     THEN (SELECT COUNT(*) FROM wa_messages m WHERE m.participant_id = p.id AND m.direction = 'in' AND m.created_at > COALESCE(p.inbox_read_at, 0))
                     ELSE 0 END AS unread
           FROM wa_participants p WHERE ${ww} ORDER BY p.last_message_at DESC LIMIT 150`,
        T(c),
        ...wx,
      );
    }
    if ((platform === "" || platform === "facebook") && canPlatform(c, "facebook")) {
      let fw = "p.tenant_id = ? AND p.last_message_at IS NOT NULL";
      const fx: unknown[] = [];
      if (q) {
        fw += " AND p.name LIKE ? ESCAPE '\\'";
        fx.push(`%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`);
      }
      if (label === "none") fw += " AND p.inbox_label IS NULL";
      else if (label) {
        fw += " AND p.inbox_label = ?";
        fx.push(label.slice(0, 24));
      }
      fbRows = await all<any>(
        c.env.DB,
        `SELECT p.id, p.name AS username, p.profile_pic_url, p.last_message_at, p.last_user_message_at, p.inbox_read_at, NULL AS last_follow_status, p.inbox_label, p.inbox_label_source,
                (SELECT m.text FROM fb_messages m WHERE m.participant_id = p.id ORDER BY m.id DESC LIMIT 1) AS last_text,
                (SELECT m.direction FROM fb_messages m WHERE m.participant_id = p.id ORDER BY m.id DESC LIMIT 1) AS last_direction,
                CASE WHEN p.last_user_message_at > COALESCE(p.inbox_read_at, 0)
                     THEN (SELECT COUNT(*) FROM fb_messages m WHERE m.participant_id = p.id AND m.direction = 'in' AND m.created_at > COALESCE(p.inbox_read_at, 0))
                     ELSE 0 END AS unread
           FROM fb_participants p WHERE ${fw} ORDER BY p.last_message_at DESC LIMIT 150`,
        T(c),
        ...fx,
      );
    }
    const rows = [...lists.flat().map((r) => ({ ...r, platform: "instagram" })), ...fbRows.map((r) => ({ ...r, platform: "facebook" })), ...waRows.map((r) => ({ ...r, platform: "whatsapp" }))]
      .sort((x, y) => y.last_message_at - x.last_message_at)
      .slice(0, 150);
    const now = Date.now();
    const agent = await humanAgentOn(c.env.DB);
    return c.json(
      rows.map((r) => {
        const age = r.last_user_message_at ? now - r.last_user_message_at : Infinity;
        // Instagram and Messenger: a person may still answer up to 7 days (Human Agent). WhatsApp has no such tag.
        return { ...r, window_open: age < MESSAGING_WINDOW_MS, agent_open: r.platform !== "whatsapp" && agent && age >= MESSAGING_WINDOW_MS && age < HUMAN_AGENT_WINDOW_MS };
      }),
    );
  });
  // ---- Messenger conversations (Facebook page): same shape as an Instagram conversation.
  api.get("/fb-inbox/:id", async (c) => {
    const id = idParam(c);
    const p = id && (await first<any>(c.env.DB, "SELECT id, name AS username, profile_pic_url, last_user_message_at, inbox_label, inbox_label_source FROM fb_participants WHERE id = ? AND tenant_id = ?", id, T(c)));
    if (!p) return apiError(c, 404, "not_found", "المحادثة غير موجودة");
    const messages = await all<any>(c.env.DB, "SELECT id, direction, source, 'message' AS kind, text, created_at, sent_by FROM fb_messages WHERE participant_id = ? ORDER BY id DESC LIMIT 200", id);
    const now = Date.now();
    await run(c.env.DB, "UPDATE fb_participants SET inbox_read_at = ? WHERE id = ?", now, id);
    const expires = p.last_user_message_at ? p.last_user_message_at + MESSENGER_WINDOW_MS : null;
    const windowOpen = !!expires && expires > now;
    const agentExpires = p.last_user_message_at && (await humanAgentOn(c.env.DB)) ? p.last_user_message_at + HUMAN_AGENT_WINDOW_MS : null;
    return c.json({ platform: "facebook", participant: { ...p, last_follow_status: null }, messages: messages.reverse(), flows: [], window_open: windowOpen, window_expires_at: expires, agent_open: !windowOpen && !!agentExpires && agentExpires > now, agent_expires_at: agentExpires });
  });
  api.put("/fb-inbox/:id/label", async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, z.object({ label: z.string().trim().min(1).max(24).nullable() }));
    if (!body.ok) return body.res;
    await run(c.env.DB, "UPDATE fb_participants SET inbox_label = ?, inbox_label_source = ? WHERE id = ? AND tenant_id = ?", body.data.label, body.data.label ? "manual" : null, id, T(c));
    return c.json({ ok: true });
  });
  api.post("/fb-inbox/:id/send", async (c) => {
    const blocked = await planBlock(c, "inbox_manual");
    if (blocked) return blocked;
    const id = idParam(c);
    const body = await parseBody(c, z.object({ text: z.string().trim().min(1).max(1000) }));
    if (!body.ok) return body.res;
    const p = id && (await first<{ id: number; page_id: string; psid: string; last_user_message_at: number | null }>(c.env.DB, "SELECT id, page_id, psid, last_user_message_at FROM fb_participants WHERE id = ? AND tenant_id = ?", id, T(c)));
    if (!p) return apiError(c, 404, "not_found", "المحادثة غير موجودة");
    const now = Date.now();
    const age = p.last_user_message_at ? now - p.last_user_message_at : Infinity;
    // The same as Instagram: 24h–7 days only a person's reply, tagged HUMAN_AGENT.
    const humanAgent = age >= MESSENGER_WINDOW_MS && age < HUMAN_AGENT_WINDOW_MS && (await humanAgentOn(c.env.DB));
    if (age >= MESSENGER_WINDOW_MS && !humanAgent) return apiError(c, 409, "window_closed", "مرّت 24 ساعة على آخر رسالة من الشخص — ماسنجر لا يسمح بالرد حتى يراسلك مرة أخرى");
    const page = await first<{ page_id: string }>(c.env.DB, "SELECT page_id FROM facebook_pages WHERE page_id = ? AND tenant_id = ? AND status = 'active'", p.page_id, T(c));
    const token = page ? await pageToken(c.env, p.page_id) : null;
    if (!token) return apiError(c, 409, "no_token", "صفحة فيسبوك غير مربوطة — أعد الربط من صفحة «الربط»");
    const r = await sendMessenger(c.env, p.page_id, p.psid, body.data.text, token, (i, init) => fetch(i, init), humanAgent);
    if (!r.ok) return apiError(c, 502 as any, "meta_error", humanAgent ? "تعذّر إرسال الرد — انتظر لين يراسلك الشخص مرة ثانية" : "تعذّر إرسال الرد — حاول مرة ثانية");
    const s = c.get("session");
    await recordFbMessage(c.env.DB, { participantId: p.id, direction: "out", source: "manual", text: body.data.text, mid: r.mid, at: now, sentBy: s.role === "staff" ? (s.display_name ?? s.username) : null });
    await run(c.env.DB, "UPDATE fb_participants SET inbox_read_at = ? WHERE id = ?", now, p.id);
    await audit(c.env.DB, T(c), s.username, humanAgent ? "inbox.sent_messenger_human_agent" : "inbox.sent_messenger", String(p.id));
    return c.json({ ok: true });
  });
  // ---- WhatsApp conversations: same shape as an Instagram conversation.
  api.get("/wa-inbox/:id", async (c) => {
    const id = idParam(c);
    const p = id && (await first<any>(c.env.DB, "SELECT id, COALESCE(name, wa_id) AS username, wa_id, NULL AS profile_pic_url, last_user_message_at, inbox_label, inbox_label_source FROM wa_participants WHERE id = ? AND tenant_id = ?", id, T(c)));
    if (!p) return apiError(c, 404, "not_found", "المحادثة غير موجودة");
    const messages = await all<any>(c.env.DB, "SELECT id, direction, source, 'message' AS kind, text, created_at, sent_by, status FROM wa_messages WHERE participant_id = ? ORDER BY id DESC LIMIT 200", id);
    const now = Date.now();
    await run(c.env.DB, "UPDATE wa_participants SET inbox_read_at = ? WHERE id = ?", now, id);
    const expires = p.last_user_message_at ? p.last_user_message_at + WA_WINDOW_MS : null;
    return c.json({ platform: "whatsapp", participant: { ...p, last_follow_status: null }, messages: messages.reverse(), flows: [], window_open: !!expires && expires > now, window_expires_at: expires, agent_open: false, agent_expires_at: null });
  });
  api.put("/wa-inbox/:id/label", async (c) => {
    const id = idParam(c);
    const body = await parseBody(c, z.object({ label: z.string().trim().min(1).max(24).nullable() }));
    if (!body.ok) return body.res;
    await run(c.env.DB, "UPDATE wa_participants SET inbox_label = ?, inbox_label_source = ? WHERE id = ? AND tenant_id = ?", body.data.label, body.data.label ? "manual" : null, id, T(c));
    return c.json({ ok: true });
  });
  api.post("/wa-inbox/:id/send", async (c) => {
    const blocked = await planBlock(c, "inbox_manual");
    if (blocked) return blocked;
    const id = idParam(c);
    const body = await parseBody(c, z.object({ text: z.string().trim().min(1).max(4000) }));
    if (!body.ok) return body.res;
    const p = id && (await first<{ id: number; phone_number_id: string; user_id: string; wa_id: string | null; last_user_message_at: number | null }>(c.env.DB, "SELECT id, phone_number_id, user_id, wa_id, last_user_message_at FROM wa_participants WHERE id = ? AND tenant_id = ?", id, T(c)));
    if (!p) return apiError(c, 404, "not_found", "المحادثة غير موجودة");
    const now = Date.now();
    // Free-form messages only inside the 24-hour customer service window (Meta's rule for WhatsApp).
    if (!p.last_user_message_at || now - p.last_user_message_at >= WA_WINDOW_MS) return apiError(c, 409, "window_closed", "مرّت 24 ساعة على آخر رسالة من الشخص — واتساب لا يسمح بالرد حتى يراسلك مرة أخرى");
    const acc = await first<{ phone_number_id: string }>(c.env.DB, "SELECT phone_number_id FROM whatsapp_accounts WHERE phone_number_id = ? AND tenant_id = ? AND status = 'active'", p.phone_number_id, T(c));
    const token = acc ? await waToken(c.env, p.phone_number_id) : null;
    if (!token) return apiError(c, 409, "no_token", "رقم واتساب غير مربوط — أعد الربط من صفحة «الربط»");
    const r = await sendWhatsapp(c.env, p.phone_number_id, p.user_id, { type: "text", text: { body: body.data.text, preview_url: /https?:\/\//.test(body.data.text) } }, token, (i, init) => fetch(i, init), p.wa_id);
    if (!r.ok && r.expired) return apiError(c, 409, "wa_expired", WA_EXPIRED);
    if (!r.ok) return apiError(c, 422, "meta_error", `رفضت Meta الإرسال: ${sanitize(r.error).slice(0, 200)}`);
    const s = c.get("session");
    await recordWaMessage(c.env.DB, { participantId: p.id, direction: "out", source: "manual", text: body.data.text, mid: r.mid, at: now, sentBy: s.role === "staff" ? (s.display_name ?? s.username) : null });
    await run(c.env.DB, "UPDATE wa_participants SET inbox_read_at = ? WHERE id = ?", now, p.id);
    await audit(c.env.DB, T(c), s.username, "inbox.sent_whatsapp", String(p.id));
    return c.json({ ok: true });
  });
  // The unread badge: conversations where the person wrote after the merchant last opened them (last 30 days).
  // Cheap on purpose: the app asks every minute.
  api.get("/inbox-unread", async (c) => {
    const since = Date.now() - 30 * 86_400_000;
    const accounts = canPlatform(c, "instagram") ? await all<{ id: number }>(c.env.DB, "SELECT id FROM instagram_accounts WHERE tenant_id = ?", T(c)) : [];
    let unread = 0;
    for (const a of accounts) {
      const r = await first<{ n: number }>(
        c.env.DB,
        "SELECT COUNT(*) AS n FROM participants WHERE account_id = ? AND last_user_message_at > COALESCE(inbox_read_at, 0) AND last_user_message_at > ? AND is_demo = 0", // partial index participants_unread
        a.id,
        since,
      );
      unread += r?.n ?? 0;
    }
    if (canPlatform(c, "facebook")) {
      const fb = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM fb_participants WHERE tenant_id = ? AND last_user_message_at > COALESCE(inbox_read_at, 0) AND last_user_message_at > ?", T(c), since);
      unread += fb?.n ?? 0;
    }
    if (canPlatform(c, "whatsapp")) {
      const wa = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM wa_participants WHERE tenant_id = ? AND last_user_message_at > COALESCE(inbox_read_at, 0) AND last_user_message_at > ?", T(c), since);
      unread += wa?.n ?? 0;
    }
    return c.json({ unread });
  });
  // Fills missing / expired profile pictures (bounded batch; the client calls it when the inbox opens).
  api.post("/inbox/avatars", async (c) => {
    if (!(await rateLimit(c.env.DB, `avatars:${c.get("session").username}`, 30, 3_600_000))) return c.json({ checked: 0, updated: 0 });
    return c.json(await refreshAvatars(engineContext(c.env), T(c)));
  });
  api.get("/inbox/:id", async (c) => {
    const id = idParam(c);
    const p = id && (await first<any>(c.env.DB, "SELECT id, username, profile_pic_url, last_user_message_at, last_follow_status, is_demo, inbox_label, inbox_label_source FROM participants WHERE id = ? AND is_demo = 0", id));
    if (!p) return apiError(c, 404, "not_found", "المحادثة غير موجودة");
    const [messages, flows] = await Promise.all([
      all<any>(c.env.DB, "SELECT id, direction, source, kind, text, created_at, sent_by FROM messages WHERE participant_id = ? ORDER BY id DESC LIMIT 200", id),
      all<any>(
        c.env.DB,
        `SELECT f.id, f.state, f.created_at, f.link_clicks, c.name AS campaign_name FROM conversation_flows f JOIN campaigns c ON c.id = f.campaign_id
          WHERE f.participant_id = ? AND f.is_demo = 0 ORDER BY f.id DESC LIMIT 10`,
        id,
      ),
    ]);
    const now = Date.now();
    await markRead(c.env.DB, id!, now);
    const expires = p.last_user_message_at ? p.last_user_message_at + MESSAGING_WINDOW_MS : null;
    // After the 24 hours a person may still answer (Meta's Human Agent tag, 7 days) once the owner has turned it on.
    const agentExpires = p.last_user_message_at && (await humanAgentOn(c.env.DB)) ? p.last_user_message_at + HUMAN_AGENT_WINDOW_MS : null;
    const windowOpen = !!expires && expires > now;
    return c.json({ participant: p, messages: messages.reverse(), flows, window_open: windowOpen, window_expires_at: expires, agent_open: !windowOpen && !!agentExpires && agentExpires > now, agent_expires_at: agentExpires });
  });
  // Label of a conversation, set by the merchant (kept over automatic suggestions); null clears it.
  api.put("/inbox/:id/label", async (c) => {
    const id = idParam(c);
    // A built-in label (inquiry / order / complaint / other) or any short label the merchant types.
    const body = await parseBody(c, z.object({ label: z.string().trim().min(1).max(24).nullable() }));
    if (!body.ok) return body.res;
    await run(c.env.DB, "UPDATE participants SET inbox_label = ?, inbox_label_source = ? WHERE id = ?", body.data.label, body.data.label ? "manual" : null, id);
    return c.json({ ok: true });
  });
  // Delete a conversation from Shayyek (not from Instagram / Messenger / WhatsApp). The account holder only.
  for (const [route, platform, owned] of [
    ["inbox", "instagram", `SELECT 1 FROM participants WHERE id = ? AND is_demo = 0 AND account_id IN ${TENANT_ACCOUNTS}`],
    ["fb-inbox", "facebook", "SELECT 1 FROM fb_participants WHERE id = ? AND tenant_id = ?"],
    ["wa-inbox", "whatsapp", "SELECT 1 FROM wa_participants WHERE id = ? AND tenant_id = ?"],
  ] as const) {
    api.delete(`/${route}/:id`, async (c) => {
      if (c.get("session").role === "staff") return apiError(c, 403, "holder_only", "حذف المحادثات لصاحب الحساب فقط");
      const id = idParam(c);
      if (!id || !(await first(c.env.DB, owned, id, T(c)))) return apiError(c, 404, "not_found", "المحادثة غير موجودة");
      await deleteConversation(c.env.DB, platform, id);
      await audit(c.env.DB, T(c), c.get("session").username, "inbox.deleted", `${platform}:${id}`);
      return c.json({ ok: true });
    });
  }
  // Counts per label, for the inbox filter.
  api.get("/inbox-labels", async (c) => {
    const none = Promise.resolve([] as Array<{ label: string | null; n: number }>);
    const [rows, fb, wa] = await Promise.all([
      canPlatform(c, "instagram")
        ? all<{ label: string | null; n: number }>(c.env.DB, `SELECT inbox_label AS label, COUNT(*) AS n FROM participants WHERE account_id IN ${TENANT_ACCOUNTS} AND is_demo = 0 AND last_message_at IS NOT NULL GROUP BY inbox_label`, T(c))
        : none,
      canPlatform(c, "facebook") ? all<{ label: string | null; n: number }>(c.env.DB, "SELECT inbox_label AS label, COUNT(*) AS n FROM fb_participants WHERE tenant_id = ? AND last_message_at IS NOT NULL GROUP BY inbox_label", T(c)) : none,
      canPlatform(c, "whatsapp") ? all<{ label: string | null; n: number }>(c.env.DB, "SELECT inbox_label AS label, COUNT(*) AS n FROM wa_participants WHERE tenant_id = ? AND last_message_at IS NOT NULL GROUP BY inbox_label", T(c)) : none,
    ]);
    const merged = new Map<string | null, number>();
    for (const r of [...rows, ...fb, ...wa]) merged.set(r.label, (merged.get(r.label) ?? 0) + r.n);
    return c.json([...merged].map(([label, n]) => ({ label, n })));
  });

  // Names of the built-in inbox labels as the merchant renamed them (empty = the default name).
  const LABEL_KEYS = ["inquiry", "order", "complaint", "other"] as const;
  api.get("/inbox-label-names", async (c) => c.json(await getSetting<Record<string, string>>(c.env.DB, T(c), "inbox_label_names", {})));
  api.put("/inbox-label-names", async (c) => {
    const p = await parseBody(c, z.object(Object.fromEntries(LABEL_KEYS.map((k) => [k, z.string().trim().max(24).optional()]))));
    if (!p.ok) return p.res;
    const names: Record<string, string> = {};
    for (const k of LABEL_KEYS) if (p.data[k]) names[k] = p.data[k] as string;
    await setSetting(c.env.DB, T(c), "inbox_label_names", names);
    return c.json(names);
  });

  // ---- Important notifications (the bell)
  api.get("/app-notifications", async (c) => {
    const [items, unread] = await Promise.all([
      all(c.env.DB, "SELECT id, kind, title, body, link, read_at, expires_at, owner_message_id, created_at FROM app_notifications WHERE tenant_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY id DESC LIMIT 50", T(c), Date.now()),
      first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM app_notifications WHERE tenant_id = ? AND read_at IS NULL", T(c)),
    ]);
    return c.json({ items, unread: unread?.n ?? 0 });
  });
  // Unread count, and the newest unread one (the app plays a sound for owner messages and support replies).
  api.get("/app-notifications/unread", async (c) => {
    const [n, latest] = await Promise.all([
      first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM app_notifications WHERE tenant_id = ? AND read_at IS NULL", T(c)),
      first<{ id: number; kind: string; title: string }>(c.env.DB, "SELECT id, kind, title FROM app_notifications WHERE tenant_id = ? AND read_at IS NULL ORDER BY id DESC LIMIT 1", T(c)),
    ]);
    return c.json({ unread: n?.n ?? 0, latest: latest ?? null });
  });
  // The customer tapped a notification (its link opened).
  api.post("/app-notifications/:id/click", async (c) => {
    const now = Date.now();
    await c.env.DB.batch([
      receiptUpdate(c.env.DB, T(c), "clicked_at", "id = ?3", [idParam(c)], now),
      c.env.DB.prepare("UPDATE app_notifications SET clicked_at = COALESCE(clicked_at, ?), read_at = COALESCE(read_at, ?) WHERE id = ? AND tenant_id = ?").bind(now, now, idParam(c), T(c)),
    ]);
    return c.json({ ok: true });
  });
  api.delete("/app-notifications/:id", async (c) => {
    // The owner still sees that it was delivered / read / opened, and that it was removed.
    await c.env.DB.batch([
      receiptUpdate(c.env.DB, T(c), "deleted_at", "id = ?3", [idParam(c)], Date.now()),
      c.env.DB.prepare("DELETE FROM app_notifications WHERE id = ? AND tenant_id = ?").bind(idParam(c), T(c)),
    ]);
    return c.json({ ok: true });
  });
  // Clears every read notification of the bell.
  api.delete("/app-notifications", async (c) => {
    await c.env.DB.batch([
      receiptUpdate(c.env.DB, T(c), "deleted_at", "read_at IS NOT NULL", [], Date.now()),
      c.env.DB.prepare("DELETE FROM app_notifications WHERE tenant_id = ? AND read_at IS NOT NULL").bind(T(c)),
    ]);
    return c.json({ ok: true });
  });
  api.post("/app-notifications/read", async (c) => {
    const now = Date.now();
    await c.env.DB.batch([
      receiptUpdate(c.env.DB, T(c), "read_at", "read_at IS NULL", [], now),
      c.env.DB.prepare("UPDATE app_notifications SET read_at = ? WHERE tenant_id = ? AND read_at IS NULL").bind(now, T(c)),
    ]);
    return c.json({ ok: true });
  });

  // ---- Referral: the customer's invitation link
  api.get("/referral", async (c) => {
    if (c.get("session").is_owner) return apiError(c, 409, "owner", "الإحالة للعملاء");
    return c.json(await referralStats(c.env.DB, T(c)));
  });

  // ---- Support center (customer): tickets with the service owner, one optional file per message.
  const SUP_MSG_COLS = "id, sender, body, created_at, att_mime, att_size, att_name, (att_key IS NOT NULL AND att_deleted_at IS NULL) AS has_att, (att_deleted_at IS NOT NULL) AS att_removed";
  api.get("/support", async (c) =>
    c.json(
      await all(
        c.env.DB,
        `SELECT t.id, t.subject, t.category, t.state, t.status, t.last_from, t.created_at, t.updated_at, (t.last_from = 'owner' AND COALESCE(t.customer_read_at, 0) < t.updated_at) AS unread,
                (SELECT body FROM support_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_body
           FROM support_threads t WHERE t.tenant_id = ? ORDER BY (t.state = 'resolved'), t.updated_at DESC LIMIT 100`,
        T(c),
      ),
    ),
  );
  /** A customer's request is on hold after 3 of their messages in a row with no answer from us. */
  const supportHold = async (db: D1Database, threadId: number) => {
    const last = await all<{ sender: string }>(db, "SELECT sender FROM support_messages WHERE thread_id = ? ORDER BY id DESC LIMIT 3", threadId);
    return last.length === 3 && last.every((m) => m.sender === "customer");
  };
  api.post("/support", async (c) => {
    const p = await parseBody(c, z.object({ category: z.enum(["tech", "question", "billing", "suggestion"]).default("question"), subject: z.string().trim().min(3).max(120), body: z.string().trim().min(1).max(4000) }));
    if (!p.ok) return p.res;
    if (c.get("session").is_owner) return apiError(c, 409, "owner", "أنت صاحب الخدمة — الدعم للعملاء");
    // One open request at a time: the customer carries on in it (everything about it stays in one place).
    const openOne = await first<{ id: number }>(c.env.DB, "SELECT id FROM support_threads WHERE tenant_id = ? AND state != 'resolved' ORDER BY id DESC LIMIT 1", T(c));
    if (openOne) return apiError(c, 409, "open_ticket", `عندك طلب مفتوح رقم ${ticketNo(openOne.id)} — كمّل فيه، وإذا انحل تقدر تفتح طلب جديد`, { thread_id: openOne.id });
    if (!(await rateLimit(c.env.DB, `support_new:${T(c)}`, 2, 86_400_000))) return apiError(c, 429, "rate_limited", "وصلت حد الطلبات اليوم (طلبين) — كمّل في طلبك الحالي أو ارجع بكرة");
    const now = Date.now();
    const t = await first<{ id: number }>(
      c.env.DB,
      "INSERT INTO support_threads (tenant_id, subject, category, state, last_from, customer_read_at, created_at, updated_at) VALUES (?, ?, ?, 'new', 'customer', ?, ?, ?) RETURNING id",
      T(c), p.data.subject, p.data.category, now, now, now,
    );
    const m = await first<{ id: number }>(c.env.DB, "INSERT INTO support_messages (thread_id, sender, body, created_at) VALUES (?, 'customer', ?, ?) RETURNING id", t!.id, p.data.body, now);
    const name = (await first<{ name: string }>(c.env.DB, "SELECT name FROM tenants WHERE id = ?", T(c)))?.name ?? "عميل";
    await notify(c.env, OWNER_TENANT, "support", `🎧 طلب دعم جديد رقم ${ticketNo(t!.id)} (${CATEGORIES[p.data.category]}) من «${name}»: ${p.data.subject}\n${p.data.body.slice(0, 300)}`, undefined, { link: `/owner-support?thread=${t!.id}` });
    return c.json({ ok: true, id: t!.id, number: ticketNo(t!.id), message_id: m!.id });
  });
  api.get("/support/attachment/:mid", async (c) => {
    const m = await first<{ att_key: string }>(
      c.env.DB,
      "SELECT m.att_key FROM support_messages m JOIN support_threads t ON t.id = m.thread_id WHERE m.id = ? AND t.tenant_id = ? AND m.att_key IS NOT NULL AND m.att_deleted_at IS NULL",
      Number(c.req.param("mid")) || 0, T(c),
    );
    const obj = m && c.env.MEDIA ? await c.env.MEDIA.get(m.att_key) : null;
    if (!obj) return c.text("not found", 404);
    return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream", "Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff" } });
  });
  api.get("/support/:id", async (c) => {
    const id = idParam(c);
    const t = await first(c.env.DB, "SELECT id, subject, category, state, status, created_at FROM support_threads WHERE id = ? AND tenant_id = ?", id, T(c));
    if (!t) return apiError(c, 404, "not_found", "الطلب غير موجود");
    await run(c.env.DB, "UPDATE support_threads SET customer_read_at = ? WHERE id = ?", Date.now(), id);
    // Each support reply keeps when it was first read (the owner's blue ticks).
    await run(c.env.DB, "UPDATE support_messages SET read_at = ? WHERE thread_id = ? AND sender = 'owner' AND read_at IS NULL", Date.now(), id);
    return c.json({ thread: t, messages: await all(c.env.DB, `SELECT ${SUP_MSG_COLS} FROM support_messages WHERE thread_id = ? ORDER BY id LIMIT 500`, id), hold: await supportHold(c.env.DB, id as number) });
  });
  api.post("/support/:id/reply", async (c) => {
    const id = idParam(c);
    const p = await parseBody(c, z.object({ body: z.string().trim().min(1).max(4000) }));
    if (!p.ok) return p.res;
    const t = await first<{ id: number; subject: string; state: string }>(c.env.DB, "SELECT id, subject, state FROM support_threads WHERE id = ? AND tenant_id = ?", id, T(c));
    if (!t) return apiError(c, 404, "not_found", "الطلب غير موجود");
    // Three messages in a row with no answer yet: wait for the reply (sending opens again once we answer).
    if (await supportHold(c.env.DB, t.id)) return apiError(c, 429, "wait_reply", `وصلتنا رسائلك ✅ — ${(await supportCenter(c.env.DB)).response_time} تقدر ترسل مرة ثانية بعد ما نرد.`);
    if (!(await rateLimit(c.env.DB, `support_reply:${T(c)}`, 60, 3_600_000))) return apiError(c, 429, "rate_limited", "رسائل كثيرة — جرّب بعد شوي");
    const now = Date.now();
    const m = await first<{ id: number }>(c.env.DB, "INSERT INTO support_messages (thread_id, sender, body, created_at) VALUES (?, 'customer', ?, ?) RETURNING id", id, p.data.body, now);
    await run(c.env.DB, "UPDATE support_threads SET last_from = 'customer', customer_read_at = ? WHERE id = ?", now, id);
    await run(c.env.DB, "UPDATE support_messages SET read_at = ? WHERE thread_id = ? AND sender = 'owner' AND read_at IS NULL", now, id);
    await setState(c.env.DB, t.id, stateAfterCustomer(t.state), now);
    const name = (await first<{ name: string }>(c.env.DB, "SELECT name FROM tenants WHERE id = ?", T(c)))?.name ?? "عميل";
    await notify(c.env, OWNER_TENANT, "support", `🎧 رد من «${name}» على الطلب رقم ${ticketNo(t.id)}${t.state === "resolved" ? " (انفتح من جديد)" : ""}: ${t.subject}\n${p.data.body.slice(0, 300)}`, undefined, { link: `/owner-support?thread=${t.id}` });
    return c.json({ ok: true, message_id: m!.id });
  });
  // The file of a message the customer just sent (body = the file): an image up to 5 MB or a video up to 25 MB.
  api.put("/support/:id/messages/:mid/attachment", async (c) => {
    if (!c.env.MEDIA) return apiError(c, 503, "no_storage", "مساحة حفظ الملفات غير مفعّلة على الخادم");
    const id = idParam(c) ?? 0;
    const m = await ownMessage(c.env.DB, T(c), id, Number(c.req.param("mid")) || 0);
    if (!m || m.sender !== "customer") return apiError(c, 404, "not_found", "الرسالة غير موجودة");
    if (m.att_key) return apiError(c, 409, "exists", "الرسالة فيها ملف من قبل");
    if (Date.now() - m.created_at > 3_600_000) return apiError(c, 409, "too_late", "أرفق الملف مع رسالة جديدة");
    const mime = (c.req.header("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
    const limit = attachLimit(mime);
    if (!limit) return apiError(c, 422, "type", "نوع الملف غير مدعوم: صورة (JPG / PNG / WEBP) أو فيديو (MP4 / MOV) أو PDF");
    const size = Number(c.req.header("Content-Length") ?? 0);
    if (!size || size > limit) return apiError(c, 422, "size", attachTooBig(mime));
    if (!c.req.raw.body) return apiError(c, 400, "empty", "الملف فاضي");
    if (!(await rateLimit(c.env.DB, `support_upload:${T(c)}`, 30, 86_400_000))) return apiError(c, 429, "rate_limited", "رفعت ملفات كثيرة اليوم");
    const key = attachKey(T(c), id, m.id, randomToken(10), mime);
    const obj = await c.env.MEDIA.put(key, c.req.raw.body, { httpMetadata: { contentType: mime } });
    if (!obj || obj.size > limit) {
      await c.env.MEDIA.delete(key).catch(() => undefined);
      return apiError(c, 422, "size", "الملف أكبر من المسموح");
    }
    await run(c.env.DB, "UPDATE support_messages SET att_key = ?, att_mime = ?, att_size = ?, att_name = ? WHERE id = ?", key, mime, obj.size, fileNameHeader(c), m.id);
    return c.json({ ok: true });
  });

  // ---- DM menu («القائمة التلقائية»): the customer's own menu, and how often each option was tapped
  // ?platform=facebook: the Messenger menu of the connected Facebook page (same shape, its own setting and taps "fb:<key>").
  const menuFb = (c: C) => c.req.query("platform") === "facebook";
  api.get("/dm-menu", async (c) => {
    const e = await ENT(c);
    const fb = menuFb(c);
    if (fb) {
      const blocked = await fbRulesGate(c);
      if (blocked) return blocked;
    }
    const menu = (await getSetting<DmMenu | null>(c.env.DB, T(c), fb ? "fb_dm_menu" : "dm_menu", null)) ?? emptyMenu();
    const taps = await all<{ node_key: string; taps: number }>(c.env.DB, "SELECT node_key, taps FROM dm_menu_taps WHERE tenant_id = ?", T(c));
    const mine = taps.filter((t) => t.node_key.startsWith("fb:") === fb).map((t) => [fb ? t.node_key.slice(3) : t.node_key, t.taps]);
    return c.json({ menu, available: e.owner || (e.active && !!e.limits.dm_menu), taps: Object.fromEntries(mine) });
  });
  api.put("/dm-menu", async (c) => {
    const fb = menuFb(c);
    if (fb) {
      const blocked = await fbRulesGate(c);
      if (blocked) return blocked;
    }
    const p = await parseBody(c, dmMenuSchema);
    if (!p.ok) return p.res;
    // Only the automatic menu is offered now: ice breakers and the persistent menu are cleared (also on Instagram).
    p.data.ice_breakers = [];
    p.data.persistent = [];
    p.data.keywords = p.data.keywords.filter((k) => k);
    const problem = menuProblem(p.data.root as MenuNode) ?? keywordsProblem(p.data as DmMenu) ?? extrasProblem(p.data as DmMenu);
    if (problem) return apiError(c, 422, "validation", problem);
    const parts = menuParts(p.data as DmMenu);
    if (parts.auto || parts.ice || parts.persistent) {
      const e = await ENT(c);
      if (!e.owner && !(e.active && e.limits.dm_menu)) return apiError(c, 403, "plan_feature", "الردود السريعة مو ضمن باقتك — رقّ باقتك من «اشتراكي»");
    }
    if (fb) {
      await setSetting(c.env.DB, T(c), "fb_dm_menu", p.data);
      await audit(c.env.DB, T(c), c.get("session").username, "fb_dm_menu.saved", p.data.enabled ? "on" : "off");
      return c.json({ ok: true, profile: [] });
    }
    await setSetting(c.env.DB, T(c), "dm_menu", p.data);
    await audit(c.env.DB, T(c), c.get("session").username, "dm_menu.saved", p.data.enabled ? "on" : "off");
    // Ice breakers and persistent menu live on the Instagram account itself.
    const profile = await syncMenuProfile(c.env, T(c), p.data as DmMenu).catch((e) => [{ username: null, ok: false, error: String(e?.message ?? e).slice(0, 200) }]);
    return c.json({ ok: true, profile });
  });

  // ---- Saved replies (quick replies in the inbox)
  const replySchema = z.object({ title: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(1000) });
  api.get("/saved-replies", async (c) => c.json(await all(c.env.DB, "SELECT id, title, body, uses FROM saved_replies WHERE tenant_id = ? ORDER BY uses DESC, id DESC LIMIT 100", T(c))));
  api.post("/saved-replies", async (c) => {
    const p = await parseBody(c, replySchema);
    if (!p.ok) return p.res;
    const n = await first<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM saved_replies WHERE tenant_id = ?", T(c));
    if ((n?.n ?? 0) >= 100) return apiError(c, 409, "limit", "الحد 100 رد محفوظ");
    const now = Date.now();
    const r = await first<{ id: number }>(c.env.DB, "INSERT INTO saved_replies (tenant_id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id", T(c), p.data.title, p.data.body, now, now);
    return c.json({ ok: true, id: r?.id });
  });
  api.put("/saved-replies/:id", async (c) => {
    const p = await parseBody(c, replySchema);
    if (!p.ok) return p.res;
    await run(c.env.DB, "UPDATE saved_replies SET title = ?, body = ?, updated_at = ? WHERE id = ? AND tenant_id = ?", p.data.title, p.data.body, Date.now(), idParam(c), T(c));
    return c.json({ ok: true });
  });
  api.post("/saved-replies/:id/use", async (c) => {
    await run(c.env.DB, "UPDATE saved_replies SET uses = uses + 1 WHERE id = ? AND tenant_id = ?", idParam(c), T(c));
    return c.json({ ok: true });
  });
  api.delete("/saved-replies/:id", async (c) => {
    await run(c.env.DB, "DELETE FROM saved_replies WHERE id = ? AND tenant_id = ?", idParam(c), T(c));
    return c.json({ ok: true });
  });
  api.post("/inbox/:id/send", async (c) => {
    const blocked = await planBlock(c, "inbox_manual");
    if (blocked) return blocked;
    const id = idParam(c);
    const body = await parseBody(c, z.object({ text: z.string().trim().min(1).max(1000) }));
    if (!body.ok) return body.res;
    const p = id && (await first<any>(c.env.DB, "SELECT * FROM participants WHERE id = ? AND is_demo = 0", id));
    if (!p) return apiError(c, 404, "not_found", "المحادثة غير موجودة");
    const now = Date.now();
    const age = p.last_user_message_at ? now - p.last_user_message_at : Infinity;
    // 0–24h: a normal reply. 24h–7 days: only a person's reply, tagged HUMAN_AGENT (when turned on). Later: closed.
    const humanAgent = age >= MESSAGING_WINDOW_MS && age < HUMAN_AGENT_WINDOW_MS && (await humanAgentOn(c.env.DB));
    if (age >= MESSAGING_WINDOW_MS && !humanAgent) {
      return apiError(c, 409, "window_closed", "مرّت 24 ساعة على آخر رسالة من الشخص — إنستقرام لا يسمح بالرد حتى يراسلك مرة أخرى");
    }
    const a = await first<AccountRow>(c.env.DB, "SELECT * FROM instagram_accounts WHERE id = ?", p.account_id);
    if (!a || a.status !== "active") return apiError(c, 409, "no_account", "الحساب غير مربوط");
    const token = await getAccessToken(c.env, c.env.DB, a);
    if (!token) return apiError(c, 409, "no_token", "التفويض غير متاح — أعد الربط");
    const r = await metaClient(c.env).sendMessage(token, a.ig_user_id, p.igsid, { text: body.data.text, humanAgent });
    if (!r.ok) {
      if (r.error.kind === "auth") await engineContext(c.env).onAuthError?.(a, r.error.message);
      const msg =
        r.error.kind === "uncertain"
          ? "انقطع الاتصال — قد تكون الرسالة وصلت، تحقق قبل إعادة الإرسال"
          : humanAgent
            ? "تعذّر إرسال الرد — انتظر لين يراسلك الشخص مرة ثانية"
            : r.error.kind === "window_closed"
              ? "انتهت نافذة المراسلة (24 ساعة)"
              : r.error.message;
      return apiError(c, 502 as any, "meta_error", msg);
    }
    await recordMessage(c.env.DB, { accountId: a.id, participantId: p.id, direction: "out", source: "manual", kind: "message", text: body.data.text, mid: r.data.message_id ?? null, at: now, sentBy: c.get("session").role === "staff" ? (c.get("session").display_name ?? c.get("session").username) : null });
    await markRead(c.env.DB, p.id, now);
    await audit(c.env.DB, T(c), c.get("session").username, humanAgent ? "inbox.sent_human_agent" : "inbox.sent", String(p.id));
    return c.json({ ok: true });
  });

  // ---- Settings
  api.get("/settings", async (c) => {
    const out = await publicSettings(c.env.DB, T(c));
    return c.json({ settings: out, app_version: c.env.APP_VERSION, releases_url: c.env.RELEASES_URL || null, apk_url: c.env.APK_DOWNLOAD_URL || null });
  });
  api.put("/settings", async (c) => {
    const p = await parseBody(c, settingsSchema);
    if (!p.ok) return p.res;
    if (p.data.timezone) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: p.data.timezone });
      } catch {
        return apiError(c, 422, "validation", "منطقة زمنية غير صحيحة");
      }
    }
    const prev: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p.data)) {
      if (v === undefined) continue;
      const old = await first<{ value: string }>(c.env.DB, "SELECT value FROM app_settings WHERE key = ?", settingKey(T(c), k));
      prev[k] = old ? JSON.parse(old.value) : null;
    }
    for (const [k, v] of Object.entries(p.data)) if (v !== undefined) await setSetting(c.env.DB, T(c), k, v);
    await audit(c.env.DB, T(c), c.get("session").username, "settings.updated", undefined, p.data);
    if (Object.keys(prev).some((k) => JSON.stringify(prev[k]) !== JSON.stringify((p.data as Record<string, unknown>)[k]))) {
      await recordUndo(c.env.DB, T(c), c.get("session").username, "settings.update", "settings", "تعديل الإعدادات", { prev });
    }
    return c.json({ ok: true });
  });

  // Backup of configuration only — never tokens, secrets, sessions or personal data.
  // The customer's switch for the monthly email report (on unless turned off).
  api.get("/settings/monthly-report", async (c) => c.json({ enabled: (await getSetting<boolean>(c.env.DB, T(c), REPORT_SETTING, true)) !== false }));
  api.put("/settings/monthly-report", async (c) => {
    const p = await parseBody(c, z.object({ enabled: z.boolean() }));
    if (!p.ok) return p.res;
    await setSetting(c.env.DB, T(c), REPORT_SETTING, p.data.enabled);
    return c.json({ enabled: p.data.enabled });
  });
  api.get("/settings/backup", async (c) => {
    const t = T(c);
    const [settingsObj, campaigns, keywords, media, templates] = await Promise.all([
      publicSettings(c.env.DB, t),
      all(c.env.DB, "SELECT * FROM campaigns WHERE tenant_id = ? AND deleted_at IS NULL", t),
      all(c.env.DB, "SELECT campaign_id, keyword, kind, match_type FROM campaign_keywords WHERE campaign_id IN (SELECT id FROM campaigns WHERE tenant_id = ?)", t),
      all(c.env.DB, "SELECT campaign_id, media_id FROM campaign_media WHERE campaign_id IN (SELECT id FROM campaigns WHERE tenant_id = ?)", t),
      all(c.env.DB, "SELECT kind, name, body FROM templates WHERE tenant_id = ?", t),
    ]);
    const settings = Object.entries(settingsObj).map(([key, value]) => ({ key, value: JSON.stringify(value) }));
    c.header("Content-Disposition", `attachment; filename="shayyek-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    return c.json({ format: "hsn-autoreply-backup", version: 1, exported_at: new Date().toISOString(), settings, campaigns, keywords, media, templates });
  });

  api.post("/settings/restore", async (c) => {
    const p = await parseBody(
      c,
      z.object({
        format: z.literal("hsn-autoreply-backup"),
        version: z.literal(1),
        settings: z.array(z.object({ key: z.string().max(64), value: z.string().max(2000) })).max(100),
        campaigns: z.array(z.record(z.string(), z.unknown())).max(500),
        keywords: z.array(z.object({ campaign_id: z.number(), keyword: z.string().max(100), kind: z.enum(["include", "exclude"]), match_type: z.enum(["exact", "word", "contains"]) })).max(5000),
        media: z.array(z.object({ campaign_id: z.number(), media_id: z.string().max(64) })).max(5000),
        templates: z.array(templateInputSchema).max(500),
      }),
    );
    if (!p.ok) return p.res;
    const now = Date.now();
    const allowedSettings = ["timezone", "retention_days", "dedup_retention_days", "any_reply_counts_as_start", "global_user_hourly_limit"];
    for (const s of p.data.settings) if (allowedSettings.includes(s.key)) await run(c.env.DB, "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", settingKey(T(c), s.key), s.value, now);
    let restored = 0;
    for (const raw of p.data.campaigns) {
      const oldId = Number(raw.id);
      const kw = p.data.keywords.filter((k) => k.campaign_id === oldId).map((k) => ({ keyword: k.keyword, kind: k.kind, match_type: k.match_type }));
      const md = p.data.media.filter((m) => m.campaign_id === oldId).map((m) => m.media_id);
      const bool = (v: unknown) => v === 1 || v === true;
      const parsed = campaignInputSchema.safeParse({
        ...raw, keywords: kw, media_ids: md, match_all: bool(raw.match_all), unify_alef: bool(raw.unify_alef), include_replies: bool(raw.include_replies),
        require_follow: bool(raw.require_follow), follow_invite: bool(raw.follow_invite), public_reply_enabled: bool(raw.public_reply_enabled), process_old_events: bool(raw.process_old_events),
        // Saved in the database as 0/1 (or JSON text): without this the whole campaign fails the check and is skipped.
        track_clicks: raw.track_clicks === undefined || bool(raw.track_clicks), utm: raw.utm === undefined || bool(raw.utm), auto_new_media: bool(raw.auto_new_media),
        auto_new_reels_only: bool(raw.auto_new_reels_only), next_media_only: bool(raw.next_media_only), send_menu: bool(raw.send_menu), lamma: bool(raw.lamma), lamma_public: bool(raw.lamma_public), lamma_fallback: bool(raw.lamma_fallback), lamma_done_public: bool(raw.lamma_done_public), race: bool(raw.race), race_public: bool(raw.race_public), race_rest: bool(raw.race_rest), menu_root: parseMenuRoot(raw.menu_root as string | null | undefined),
      });
      if (!parsed.success) continue;
      const d = parsed.data;
      if (d.lamma) lammaOnly(d);
      if (d.race) raceOnly(d);
      const r = await first<{ id: number }>(
        c.env.DB,
        `INSERT INTO campaigns (tenant_id, name, type, status, priority, scope, match_all, unify_alef, include_replies, require_follow, follow_invite, follow_invite_text, opening_text, follow_request_text,
           follow_reminder_text, verify_error_text, final_text, final_url, public_reply_enabled, public_reply_text, public_reply_on_dm_fail, public_reply_fallback_text,
           schedule_start, schedule_end, timezone, per_user_cooldown_hours, max_deliveries_per_user, max_verify_attempts, verify_cooldown_seconds, process_old_events, created_at, updated_at)
         VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        T(c), d.name, d.type, d.priority, d.scope, +d.match_all, +d.unify_alef, +d.include_replies, +(d.require_follow && (await followGateAllowed(c.env.DB, T(c)))), +d.follow_invite, d.follow_invite_text ?? null, d.opening_text ?? null, d.follow_request_text ?? null,
        d.follow_reminder_text ?? null, d.verify_error_text ?? null, d.final_text, d.final_url || null, +d.public_reply_enabled, d.public_reply_text ?? null, d.public_reply_on_dm_fail,
        d.public_reply_fallback_text ?? null, d.schedule_start ?? null, d.schedule_end ?? null, d.timezone, d.per_user_cooldown_hours, d.max_deliveries_per_user,
        d.max_verify_attempts, d.verify_cooldown_seconds, +d.process_old_events, now, now,
      );
      await run(
        c.env.DB,
        `UPDATE campaigns SET track_clicks = ?, utm = ?, follow_reminder_minutes = ?, auto_new_media = ?, auto_new_reels_only = ?, next_media_only = ?, auto_new_since = ?, store_coupon = ?, stock_action = ?, out_of_stock_text = ?,
           send_menu = ?, menu_root = ?, link_reminder_minutes = ?, link_reminder_text = ?, link_ask_text = ?, link_ask_button = ? WHERE id = ? AND tenant_id = ?`,
        +d.track_clicks, d.utm === false ? 0 : 1, d.follow_reminder_minutes, +(d.auto_new_media && d.type === "comment"), +d.auto_new_reels_only, +d.next_media_only,
        d.next_media_only || d.auto_new_media ? d.auto_new_since ?? now : null, d.store_coupon || null, d.stock_action ?? "notify", d.out_of_stock_text || null,
        +d.send_menu, d.send_menu && d.menu_root ? JSON.stringify(d.menu_root) : null,
        d.link_reminder_minutes, d.link_reminder_text || null, d.link_ask_text || null, d.link_ask_button || null, r!.id, T(c),
      );
      // The codes already handed out come back too, so they are not given again.
      const used = codeList(raw.lamma_fallback_used).slice(0, 5000);
      const lc = { ...lammaCols(d), lamma_fallback_used: used.length ? JSON.stringify(used) : null, ...raceCols(d) };
      await run(c.env.DB, `UPDATE campaigns SET ${Object.keys(lc).map((k) => `${k} = ?`).join(", ")} WHERE id = ? AND tenant_id = ?`, ...Object.values(lc), r!.id, T(c));
      const children = [
        ...d.keywords.map((k) => c.env.DB.prepare("INSERT INTO campaign_keywords (campaign_id, keyword, kind, match_type) VALUES (?, ?, ?, ?)").bind(r!.id, k.keyword, k.kind, k.match_type)),
        ...d.media_ids.map((m) => c.env.DB.prepare("INSERT OR IGNORE INTO campaign_media (campaign_id, media_id) VALUES (?, ?)").bind(r!.id, m)),
      ];
      if (children.length) await c.env.DB.batch(children);
      restored++;
    }
    for (const t of p.data.templates) await run(c.env.DB, "INSERT INTO templates (tenant_id, kind, name, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", T(c), t.kind, t.name, t.body, now, now);
    await audit(c.env.DB, T(c), c.get("session").username, "settings.restored", undefined, { campaigns: restored });
    return c.json({ ok: true, campaigns: restored, note: "الأتمتة المستعادة في وضع مسودة — راجعها ثم فعّلها." });
  });

  api.post("/data/delete", async (c) => {
    const p = await parseBody(c, z.object({ scope: z.enum(["logs", "demo", "all_personal"]), confirm: z.literal("DELETE") }));
    if (!p.ok) return p.res;
    const db = c.env.DB;
    const t = T(c);
    // Every statement is limited to the caller's tenant (its Instagram accounts and its own logs).
    const ACC = TENANT_ACCOUNTS;
    const PART = `(SELECT id FROM participants WHERE account_id IN ${ACC})`;
    if (p.data.scope === "demo") {
      await db.batch([
        db.prepare("DELETE FROM action_jobs WHERE is_demo = 1 AND account_id IN (SELECT id FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 1)").bind(t),
        db.prepare("DELETE FROM webhook_events WHERE is_demo = 1 AND account_ig_id IN (SELECT ig_user_id FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 1)").bind(t),
        db.prepare("DELETE FROM instagram_accounts WHERE is_demo = 1 AND tenant_id = ?").bind(t),
      ]);
    } else if (p.data.scope === "logs") {
      await db.batch([
        db.prepare(`DELETE FROM action_attempts WHERE job_id IN (SELECT id FROM action_jobs WHERE account_id IN ${ACC})`).bind(t),
        db.prepare(`UPDATE webhook_events SET text = NULL, sender_username = NULL, payload = '{}' WHERE account_ig_id IN ${TENANT_IG_IDS}`).bind(t),
        db.prepare("DELETE FROM audit_logs WHERE tenant_id = ?").bind(t),
        db.prepare("DELETE FROM facebook_events WHERE page_id IN (SELECT page_id FROM facebook_pages WHERE tenant_id = ?)").bind(t),
        db.prepare("DELETE FROM whatsapp_events WHERE phone_number_id IN (SELECT phone_number_id FROM whatsapp_accounts WHERE tenant_id = ?)").bind(t),
      ]);
    } else {
      await db.batch([
        db.prepare(`DELETE FROM action_attempts WHERE job_id IN (SELECT id FROM action_jobs WHERE account_id IN ${ACC})`).bind(t),
        db.prepare(`DELETE FROM follow_checks WHERE participant_id IN ${PART}`).bind(t),
        db.prepare(`DELETE FROM conversation_flows WHERE account_id IN ${ACC}`).bind(t),
        db.prepare(`DELETE FROM messages WHERE participant_id IN ${PART}`).bind(t),
        db.prepare(`DELETE FROM participants WHERE account_id IN ${ACC}`).bind(t),
        db.prepare(`UPDATE action_jobs SET payload = '{}', result = NULL WHERE status NOT IN ('pending','processing','retry_scheduled') AND account_id IN ${ACC}`).bind(t),
        db.prepare(`UPDATE webhook_events SET text = NULL, sender_username = NULL, sender_id = NULL, payload = '{}' WHERE account_ig_id IN ${TENANT_IG_IDS}`).bind(t),
        db.prepare("DELETE FROM facebook_events WHERE page_id IN (SELECT page_id FROM facebook_pages WHERE tenant_id = ?)").bind(t),
        db.prepare("DELETE FROM whatsapp_events WHERE phone_number_id IN (SELECT phone_number_id FROM whatsapp_accounts WHERE tenant_id = ?)").bind(t),
        db.prepare("DELETE FROM fb_messages WHERE participant_id IN (SELECT id FROM fb_participants WHERE tenant_id = ?)").bind(t),
        db.prepare("DELETE FROM fb_participants WHERE tenant_id = ?").bind(t),
        // The reply log keeps only what stops a second reply to the same comment.
        db.prepare("UPDATE facebook_replies SET from_id = '', keyword = NULL WHERE tenant_id = ?").bind(t),
        db.prepare("DELETE FROM wa_messages WHERE participant_id IN (SELECT id FROM wa_participants WHERE tenant_id = ?)").bind(t),
        db.prepare("DELETE FROM wa_participants WHERE tenant_id = ?").bind(t),
        db.prepare("UPDATE whatsapp_replies SET user_id = '', keyword = NULL WHERE tenant_id = ?").bind(t),
      ]);
    }
    await audit(db, t, c.get("session").username, "data.deleted", p.data.scope);
    return c.json({ ok: true });
  });

  app.route("/api", api);
  app.all("/api/*", (c) => apiError(c, 404, "not_found", "المسار غير موجود"));

  // ------------------------------------------------------------------ SPA / static assets
  app.all("*", async (c) => {
    if (c.env.ASSETS) return c.env.ASSETS.fetch(c.req.raw);
    return c.text("not found", 404);
  });

  return app;
}

/** The follow requirement is allowed only when the owner enabled it on a connected (non-demo) account. */
/** Owner switch: whether customers see the campaign step «المتابعة» (invitation / requirement). The owner always does. */
/**
 * A failed sign-in on a known account: counted toward the 15-minute lock (5 fails), written to the audit log, and when
 * the account locks the customer and the owner are alerted (owner alerts capped so a wave of attempts cannot flood).
 */
async function loginFailed(env: Env, user: { id: number; username: string; tenant_id: number; failed_attempts: number }, reason: "password" | "totp", now: number): Promise<void> {
  const fails = user.failed_attempts + 1;
  const locks = fails >= 5;
  await run(env.DB, "UPDATE admin_users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?", fails, locks ? now + 15 * 60_000 : null, now, user.id);
  await audit(env.DB, user.tenant_id, user.username, locks ? "auth.locked" : "auth.login_failed", undefined, { reason, fails }).catch(() => undefined);
  if (!locks) return;
  await notify(env, user.tenant_id, "system", `🔒 انقفل الدخول لحساب «${user.username}» 15 دقيقة\nبسبب 5 محاولات دخول خاطئة. إذا مو أنت، غيّر كلمة المرور وفعّل التحقق بخطوتين.`, undefined, { link: "/settings" });
  if (user.tenant_id !== OWNER_TENANT && (await rateLimit(env.DB, "alert:login_lock", 5, 3_600_000)))
    await notify(env, OWNER_TENANT, "system", `🔒 حساب «${user.username}» انقفل 15 دقيقة\nبسبب 5 محاولات دخول خاطئة — راجع سجل التدقيق إذا تكرر.`);
}

const FOLLOW_STEP_SWITCH = "follow_step_customers";
async function followStepShown(db: D1Database, isOwner: boolean | number | undefined): Promise<boolean> {
  return !!isOwner || (await getSetting<boolean>(db, OWNER_TENANT, FOLLOW_STEP_SWITCH, true));
}

async function followGateAllowed(db: D1Database, tenantId: number): Promise<boolean> {
  const r = await first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 0 AND follow_gate_allowed = 1 AND status != 'disconnected'", tenantId);
  return (r?.n ?? 0) > 0;
}

/** Log filters; `scope` is the tenant condition (always applied first). */
function logFilters(c: C, timeCol: string, eq: string[], prefix: string, scope: string) {
  const where: string[] = [scope];
  const params: unknown[] = [T(c)];
  for (const k of eq) {
    const v = c.req.query(k);
    if (v && /^[a-z_]{1,40}$/.test(v)) {
      where.push(`${prefix}${k} = ?`);
      params.push(v);
    }
  }
  const demo = c.req.query("demo");
  if (demo === "0" || demo === "1") {
    where.push(`${prefix}is_demo = ?`);
    params.push(Number(demo));
  }
  const campaign = Number(c.req.query("campaign_id"));
  if (Number.isInteger(campaign) && campaign > 0) {
    where.push(`${prefix}campaign_id = ?`);
    params.push(campaign);
  }
  const days = Number(c.req.query("days"));
  if (Number.isFinite(days) && days > 0) {
    where.push(`${timeCol} > ?`);
    params.push(Date.now() - days * 86_400_000);
  }
  return { where: `WHERE ${where.join(" AND ")}`, params };
}
