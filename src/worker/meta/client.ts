import type {
  CommentItem,
  FollowCheckOutcome,
  LinkButton,
  MeProfile,
  MediaItem,
  MetaClient,
  MetaError,
  MetaResult,
  OutgoingMessage,
  Paged,
  TokenExchange,
} from "./types";

/**
 * Official Instagram API with Instagram Login (graph.instagram.com).
 * Endpoints used (see docs/META_SETUP.md for the verification notes):
 *  - OAuth authorize:  https://www.instagram.com/oauth/authorize
 *  - Code exchange:    POST https://api.instagram.com/oauth/access_token
 *  - Long-lived token: GET  https://graph.instagram.com/access_token?grant_type=ig_exchange_token
 *  - Refresh:          GET  https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token
 *  - Profile:          GET  /{v}/me
 *  - Media / stories:  GET  /{v}/me/media , /{v}/me/stories
 *  - Webhook subscribe POST /{v}/me/subscribed_apps
 *  - Send API:         POST /{v}/{ig-user-id}/messages   (recipient.id or recipient.comment_id for private replies)
 *  - Comment reply:    POST /{v}/{comment-id}/replies
 *  - User Profile API: GET  /{v}/{igsid}?fields=...,is_user_follow_business
 */

export const INSTAGRAM_SCOPES = [
  "instagram_business_basic",
  "instagram_business_manage_messages",
  "instagram_business_manage_comments",
] as const;

/** Optional: scheduled publishing of posts / reels / stories. Requested only where the owner enabled it. */
export const PUBLISH_SCOPE = "instagram_business_content_publish";

/** Optional: Instagram's own metrics (views, reach, saves, audience). Requested only where the owner enabled it. */
export const INSIGHTS_SCOPE = "instagram_business_manage_insights";

export const WEBHOOK_FIELDS = ["comments", "messages", "messaging_postbacks", "message_reactions"] as const;

export interface InsightsResponse {
  data?: Array<{
    name: string;
    period?: string;
    values?: Array<{ value?: number; end_time?: string }>;
    total_value?: { value?: number; breakdowns?: Array<{ dimension_keys?: string[]; results?: Array<{ dimension_values?: string[]; value?: number }> }> };
  }>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpMetaClientOptions {
  apiVersion: string;
  appId: string;
  appSecret: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  /** Called once per outgoing HTTP request so callers can enforce subrequest budgets. */
  onRequest?: () => void;
}

const TOKEN_LIKE = /(access_token=)[^&\s"]+|EAA[A-Za-z0-9]+|IG[A-Za-z0-9]{20,}/g;
export function sanitize(msg: string): string {
  return String(msg ?? "").replace(TOKEN_LIKE, "$1***").slice(0, 500);
}

function parseRetryAfter(res: Response): number | undefined {
  const ra = res.headers.get("retry-after");
  if (ra) {
    const secs = Number(ra);
    if (Number.isFinite(secs)) return secs * 1000;
    const at = Date.parse(ra);
    if (!Number.isNaN(at)) return Math.max(0, at - Date.now());
  }
  // Business Use Case rate limiting header — estimated_time_to_regain_access is in minutes.
  const buc = res.headers.get("x-business-use-case-usage") ?? res.headers.get("x-app-usage");
  if (buc) {
    try {
      const parsed = JSON.parse(buc) as Record<string, Array<{ estimated_time_to_regain_access?: number }>>;
      let max = 0;
      for (const arr of Object.values(parsed)) {
        if (Array.isArray(arr)) for (const u of arr) max = Math.max(max, u?.estimated_time_to_regain_access ?? 0);
      }
      if (max > 0) return max * 60_000;
    } catch {
      /* ignore */
    }
  }
  return undefined;
}

/** Best-effort mapping of Graph error codes. Unknown errors are treated as permanent (never blindly retried). */
export function classifyError(httpStatus: number, body: any, retryAfterMs?: number): MetaError {
  const e = body?.error ?? {};
  const code: number | undefined = typeof e.code === "number" ? e.code : undefined;
  const subcode: number | undefined = typeof e.error_subcode === "number" ? e.error_subcode : undefined;
  const message = sanitize(e.message ?? `HTTP ${httpStatus}`);
  const base = { httpStatus, code, subcode, message, retryAfterMs };
  if (httpStatus === 429 || [4, 17, 32, 613].includes(code ?? -1) || (code !== undefined && code >= 80001 && code <= 80014)) {
    return { kind: "rate_limited", ...base };
  }
  if (code === 190 || code === 102 || httpStatus === 401) return { kind: "auth", ...base };
  if (subcode === 2534022 || /outside of allowed window/i.test(message)) return { kind: "window_closed", ...base };
  if (code === 230 || /consent/i.test(message)) return { kind: "no_consent", ...base };
  if (code === 10 || code === 200 || code === 3 || (code !== undefined && code >= 200 && code < 300)) {
    return { kind: "permission", ...base };
  }
  if (code === 1 || code === 2 || httpStatus >= 500) return { kind: "retryable", ...base };
  return { kind: "permanent", ...base };
}

const COMMENT_FIELDS = "id,text,timestamp,username,from{id,username}";

export class HttpMetaClient implements MetaClient {
  private readonly f: FetchLike;
  constructor(private readonly opts: HttpMetaClientOptions) {
    this.f = opts.fetch ?? ((i, init) => fetch(i, init));
  }

  get graphBase(): string {
    return `https://graph.instagram.com/${this.opts.apiVersion}`;
  }

  /**
   * @param isSend true for requests with side effects: a lost connection means the outcome is uncertain.
   */
  private async request<T>(url: string, init: RequestInit, isSend: boolean): Promise<MetaResult<T>> {
    this.opts.onRequest?.();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await this.f(url, { ...init, signal: controller.signal });
    } catch (err) {
      clearTimeout(timer);
      return {
        ok: false,
        error: {
          kind: isSend ? "uncertain" : "retryable",
          message: sanitize(`network: ${(err as Error)?.name ?? "error"}`),
        },
      };
    }
    clearTimeout(timer);
    let body: any = null;
    try {
      body = await res.json();
    } catch {
      if (res.ok && isSend) {
        return { ok: false, error: { kind: "uncertain", httpStatus: res.status, message: "unparseable success body" } };
      }
    }
    if (!res.ok || body?.error) return { ok: false, error: classifyError(res.status, body, parseRetryAfter(res)) };
    return { ok: true, data: body as T, httpStatus: res.status };
  }

  private authJson(token: string, body: unknown): RequestInit {
    return {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    };
  }

  private authGet(token: string): RequestInit {
    return { method: "GET", headers: { Authorization: `Bearer ${token}` } };
  }

  // ---------- OAuth ----------
  authorizeUrl(redirectUri: string, state: string, extraScopes: readonly string[] = []): string {
    const u = new URL("https://www.instagram.com/oauth/authorize");
    u.searchParams.set("client_id", this.opts.appId);
    u.searchParams.set("redirect_uri", redirectUri);
    u.searchParams.set("response_type", "code");
    u.searchParams.set("scope", [...INSTAGRAM_SCOPES, ...extraScopes].join(","));
    u.searchParams.set("state", state);
    u.searchParams.set("enable_fb_login", "0");
    u.searchParams.set("force_authentication", "1");
    return u.toString();
  }

  async exchangeCode(code: string, redirectUri: string): Promise<MetaResult<TokenExchange>> {
    const form = new URLSearchParams({
      client_id: this.opts.appId,
      client_secret: this.opts.appSecret,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code,
    });
    const r = await this.request<any>("https://api.instagram.com/oauth/access_token", { method: "POST", body: form }, false);
    if (!r.ok) return r;
    // Response may be flat or wrapped in data[] depending on version.
    const d = Array.isArray(r.data?.data) ? r.data.data[0] : r.data;
    const permissions = typeof d.permissions === "string" ? d.permissions.split(",") : d.permissions;
    return { ok: true, httpStatus: r.httpStatus, data: { access_token: d.access_token, user_id: String(d.user_id ?? ""), permissions } };
  }

  async exchangeLongLived(shortToken: string): Promise<MetaResult<TokenExchange>> {
    const u = new URL("https://graph.instagram.com/access_token");
    u.searchParams.set("grant_type", "ig_exchange_token");
    u.searchParams.set("client_secret", this.opts.appSecret);
    u.searchParams.set("access_token", shortToken); // documented form for this endpoint
    return this.request<TokenExchange>(u.toString(), { method: "GET" }, false);
  }

  async refreshLongLived(token: string): Promise<MetaResult<TokenExchange>> {
    const u = new URL("https://graph.instagram.com/refresh_access_token");
    u.searchParams.set("grant_type", "ig_refresh_token");
    u.searchParams.set("access_token", token);
    return this.request<TokenExchange>(u.toString(), { method: "GET" }, false);
  }

  async getMe(token: string): Promise<MetaResult<MeProfile>> {
    return this.request<MeProfile>(
      `${this.graphBase}/me?fields=id,user_id,username,name,profile_picture_url,account_type`,
      this.authGet(token),
      false,
    );
  }

  async subscribeWebhooks(token: string, fields: readonly string[]): Promise<MetaResult<{ success?: boolean }>> {
    const u = `${this.graphBase}/me/subscribed_apps?subscribed_fields=${encodeURIComponent(fields.join(","))}`;
    return this.request(u, { method: "POST", headers: { Authorization: `Bearer ${token}` } }, false);
  }

  async getSubscriptions(token: string): Promise<MetaResult<{ data?: Array<{ subscribed_fields?: string[] }> }>> {
    return this.request(`${this.graphBase}/me/subscribed_apps`, this.authGet(token), false);
  }

  async unsubscribeWebhooks(token: string): Promise<MetaResult<{ success?: boolean }>> {
    return this.request(`${this.graphBase}/me/subscribed_apps`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }, false);
  }

  async listMedia(token: string, after?: string): Promise<MetaResult<Paged<MediaItem>>> {
    const u = new URL(`${this.graphBase}/me/media`);
    u.searchParams.set("fields", "id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp");
    u.searchParams.set("limit", "50");
    if (after) u.searchParams.set("after", after);
    return this.request(u.toString(), this.authGet(token), false);
  }

  async getMedia(token: string, mediaId: string): Promise<MetaResult<MediaItem>> {
    const u = new URL(`${this.graphBase}/${encodeURIComponent(mediaId)}`);
    u.searchParams.set("fields", "id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,comments_count");
    return this.request(u.toString(), this.authGet(token), false);
  }

  async listComments(token: string, mediaId: string): Promise<MetaResult<Paged<CommentItem>>> {
    const u = new URL(`${this.graphBase}/${encodeURIComponent(mediaId)}/comments`);
    u.searchParams.set("fields", "id,text,timestamp,username,from{id,username},parent_id");
    u.searchParams.set("limit", "50");
    return this.request(u.toString(), this.authGet(token), false);
  }

  async listCommentsPage(token: string, mediaId: string, after?: string): Promise<MetaResult<Paged<CommentItem>>> {
    const u = new URL(`${this.graphBase}/${encodeURIComponent(mediaId)}/comments`);
    u.searchParams.set("fields", `${COMMENT_FIELDS},replies.limit(50){${COMMENT_FIELDS},parent_id}`);
    u.searchParams.set("limit", "50");
    if (after) u.searchParams.set("after", after);
    return this.request(u.toString(), this.authGet(token), false);
  }

  async listReplies(token: string, commentId: string, after?: string): Promise<MetaResult<Paged<CommentItem>>> {
    const u = new URL(`${this.graphBase}/${encodeURIComponent(commentId)}/replies`);
    u.searchParams.set("fields", `${COMMENT_FIELDS},parent_id`);
    u.searchParams.set("limit", "50");
    if (after) u.searchParams.set("after", after);
    return this.request(u.toString(), this.authGet(token), false);
  }

  async listStories(token: string): Promise<MetaResult<Paged<MediaItem>>> {
    const u = new URL(`${this.graphBase}/me/stories`);
    u.searchParams.set("fields", "id,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp");
    return this.request(u.toString(), this.authGet(token), false);
  }

  // ---------- Insights (instagram_business_manage_insights) ----------
  /** Lifetime metrics of one post / reel / story. Meta returns an empty list (not 0) for unavailable values. */
  async mediaInsights(token: string, mediaId: string, metrics: readonly string[]): Promise<MetaResult<InsightsResponse>> {
    const u = new URL(`${this.graphBase}/${encodeURIComponent(mediaId)}/insights`);
    u.searchParams.set("metric", metrics.join(","));
    return this.request(u.toString(), this.authGet(token), false);
  }

  /** Account-level insights (`/me/insights`) with the given query (metric, period, breakdown, metric_type, since, until, timeframe). */
  async accountInsights(token: string, query: Record<string, string>): Promise<MetaResult<InsightsResponse>> {
    const u = new URL(`${this.graphBase}/me/insights`);
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    return this.request(u.toString(), this.authGet(token), false);
  }

  // ---------- Content publishing (instagram_business_content_publish) ----------
  /** Creates a media container (Meta fetches the file from the given public URL). */
  async createContainer(token: string, igUserId: string, params: Record<string, string | boolean>): Promise<MetaResult<{ id?: string }>> {
    return this.request(`${this.graphBase}/${encodeURIComponent(igUserId)}/media`, this.authJson(token, params), false);
  }

  /** status_code: IN_PROGRESS | FINISHED | PUBLISHED | ERROR | EXPIRED. */
  async containerStatus(token: string, containerId: string): Promise<MetaResult<{ status_code?: string; status?: string; id?: string }>> {
    const u = new URL(`${this.graphBase}/${encodeURIComponent(containerId)}`);
    u.searchParams.set("fields", "status_code,status");
    return this.request(u.toString(), this.authGet(token), false);
  }

  /** Publishes a FINISHED container. A lost connection is "uncertain": check the container before trying again. */
  async publishContainer(token: string, igUserId: string, containerId: string): Promise<MetaResult<{ id?: string }>> {
    return this.request(`${this.graphBase}/${encodeURIComponent(igUserId)}/media_publish`, this.authJson(token, { creation_id: containerId }), true);
  }

  /** API publishing quota in the moving 24h window. */
  async publishingLimit(token: string, igUserId: string): Promise<MetaResult<{ data?: Array<{ quota_usage?: number; config?: { quota_total?: number; quota_duration?: number } }> }>> {
    const u = new URL(`${this.graphBase}/${encodeURIComponent(igUserId)}/content_publishing_limit`);
    u.searchParams.set("fields", "quota_usage,config");
    return this.request(u.toString(), this.authGet(token), false);
  }

  // ---------- Messenger profile (ice breakers, persistent menu) ----------
  /**
   * Sets the account's ice breakers and / or persistent menu (POST /<IG_ID>/messenger_profile, platform=instagram,
   * per Meta's Instagram API with Instagram Login docs). Tapping one sends a messaging_postbacks webhook.
   */
  setMessengerProfile(token: string, igUserId: string, body: { ice_breakers?: unknown; persistent_menu?: unknown }) {
    return this.request<{ success?: boolean }>(`${this.graphBase}/${encodeURIComponent(igUserId)}/messenger_profile`, this.authJson(token, { platform: "instagram", ...body }), false);
  }
  /** Removes them (DELETE /<IG_ID>/messenger_profile with the field names). */
  deleteMessengerProfile(token: string, igUserId: string, fields: Array<"ice_breakers" | "persistent_menu">) {
    return this.request<{ success?: boolean }>(
      `${this.graphBase}/${encodeURIComponent(igUserId)}/messenger_profile`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ platform: "instagram", fields }) },
      false,
    );
  }

  // ---------- Messaging ----------
  private messageBody(msg: OutgoingMessage) {
    const m: Record<string, unknown> = { text: msg.text };
    if (msg.quickReplies?.length) {
      m.quick_replies = msg.quickReplies.map((q) => ({ content_type: "text", title: q.title, payload: q.payload }));
    }
    return m;
  }

  /**
   * Private reply (one per comment). If buttons are given, it is sent as a button template with postback
   * buttons (tapping one is a user interaction that opens the conversation). If Meta rejects the template
   * with a definitive error, it is re-sent once as plain text — never after an uncertain outcome.
   */
  async sendPrivateReply(token: string, igUserId: string, commentId: string, msg: OutgoingMessage) {
    const url = `${this.graphBase}/${encodeURIComponent(igUserId)}/messages`;
    const textOnly = () =>
      this.request<{ message_id?: string }>(url, this.authJson(token, { recipient: { comment_id: commentId }, message: { text: msg.text } }), true);
    if (msg.menu) {
      const m = msg.menu;
      const listed = [msg.text, m.link?.url ?? "", ...m.options.map((o) => `• ${o.title}`)].filter(Boolean).join("\n").slice(0, 1000);
      const plain = () => this.request<{ message_id?: string }>(url, this.authJson(token, { recipient: { comment_id: commentId }, message: { text: listed } }), true);
      return this.sendMenu(token, url, { comment_id: commentId }, msg, plain);
    }
    if (msg.linkButton) return this.sendLinkButton(token, url, { comment_id: commentId }, msg.linkButton, textOnly, msg.accountButton);
    if (msg.accountButton) return this.sendAccountButtons(token, url, { comment_id: commentId }, msg, textOnly);
    if (!msg.quickReplies?.length) return textOnly();
    const r = await this.request<{ message_id?: string }>(
      url,
      this.authJson(token, {
        recipient: { comment_id: commentId },
        message: {
          attachment: {
            type: "template",
            payload: {
              template_type: "button",
              text: msg.text.slice(0, 640),
              buttons: msg.quickReplies.slice(0, 3).map((b) => ({ type: "postback", title: b.title.slice(0, 20), payload: b.payload })),
            },
          },
        },
      }),
      true,
    );
    if (!r.ok && (r.error.kind === "permanent" || r.error.kind === "permission")) return textOnly();
    return r;
  }

  sendImage(token: string, igUserId: string, recipientId: string, imageUrl: string) {
    return this.request<{ message_id?: string }>(
      `${this.graphBase}/${encodeURIComponent(igUserId)}/messages`,
      this.authJson(token, { recipient: { id: recipientId }, message: { attachment: { type: "image", payload: { url: imageUrl } } } }),
      true,
    );
  }

  sendMessage(token: string, igUserId: string, recipientId: string, msg: OutgoingMessage) {
    const url = `${this.graphBase}/${encodeURIComponent(igUserId)}/messages`;
    const tag = msg.humanAgent ? { messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT" } : {};
    const plain = () => this.request<{ message_id?: string }>(url, this.authJson(token, { recipient: { id: recipientId }, message: this.messageBody(msg), ...tag }), true);
    if (msg.humanAgent) return plain();
    if (msg.menu) return this.sendMenu(token, url, { id: recipientId }, msg);
    if (msg.linkButton) return this.sendLinkButton(token, url, { id: recipientId }, msg.linkButton, plain, msg.accountButton);
    if (msg.accountButton) return this.sendAccountButtons(token, url, { id: recipientId }, msg, plain);
    return plain();
  }

  /**
   * DM menu message. «buttons»: one button template (link button first, then postback options; at most 3 buttons,
   * text ≤ 640). «quick»: text with up to 13 quick-reply chips (the link, if any, goes in the text). A template that
   * Meta rejects definitively is re-sent once as text with chips — never after an uncertain outcome. A private reply
   * (Meta documents only text there) gets one more step: plain text with the options listed.
   */
  private async sendMenu(token: string, url: string, recipient: Record<string, string>, msg: OutgoingMessage, plainText?: () => Promise<MetaResult<{ message_id?: string }>>) {
    const m = msg.menu!;
    const chips = m.options.slice(0, 13).map((o) => ({ content_type: "text", title: o.title.slice(0, 20), payload: o.payload }));
    const withLink = m.link ? `${msg.text}\n${m.link.url}` : msg.text;
    const chipsText = async () => {
      const r = await this.request<{ message_id?: string }>(url, this.authJson(token, { recipient, message: { text: withLink.slice(0, 1000), ...(chips.length ? { quick_replies: chips } : {}) } }), true);
      if (plainText && !r.ok && (r.error.kind === "permanent" || r.error.kind === "permission")) return plainText();
      return r;
    };
    const asText = chips.length || !plainText ? chipsText : plainText;
    if (m.style === "quick" || (!m.options.length && !m.link)) return asText();
    const buttons = [
      ...(m.link ? [{ type: "web_url", url: m.link.url, title: m.link.title.slice(0, 20) }] : []),
      ...m.options.map((o) => ({ type: "postback", title: o.title.slice(0, 20), payload: o.payload })),
    ].slice(0, 3);
    const r = await this.request<{ message_id?: string }>(
      url,
      this.authJson(token, { recipient, message: { attachment: { type: "template", payload: { template_type: "button", text: msg.text.slice(0, 640), buttons } } } }),
      true,
    );
    if (!r.ok && (r.error.kind === "permanent" || r.error.kind === "permission")) return asText();
    return r;
  }

  /**
   * Button template: «open our account» (web_url) + the postback buttons (e.g. «تحقّق من المتابعة»).
   * The raw profile link is dropped from the template text because the button replaces it.
   * Falls back once to the plain message (with the link in the text) only on a definitive rejection.
   */
  private async sendAccountButtons(
    token: string,
    url: string,
    recipient: Record<string, string>,
    msg: OutgoingMessage,
    fallback: () => Promise<MetaResult<{ message_id?: string }>>,
  ) {
    const b = msg.accountButton!;
    const text = msg.text.split(b.url).join("").replace(/[ \t]{2,}/g, " ").trim();
    const buttons = [
      { type: "web_url", url: b.url, title: b.title.slice(0, 20) },
      ...(msg.quickReplies ?? []).slice(0, 2).map((q) => ({ type: "postback", title: q.title.slice(0, 20), payload: q.payload })),
    ];
    const r = await this.request<{ message_id?: string }>(
      url,
      this.authJson(token, { recipient, message: { attachment: { type: "template", payload: { template_type: "button", text: text.slice(0, 640), buttons } } } }),
      true,
    );
    if (!r.ok && (r.error.kind === "permanent" || r.error.kind === "permission")) return fallback();
    return r;
  }

  /**
   * Button template with one web_url button (always tappable, unlike a bare link in a first message), plus an
   * optional second web_url button (the optional «follow us» invitation).
   * Falls back once to the plain-text message only on a definitive rejection — never after an uncertain outcome.
   */
  private async sendLinkButton(
    token: string,
    url: string,
    recipient: Record<string, string>,
    b: LinkButton,
    fallback: () => Promise<MetaResult<{ message_id?: string }>>,
    extra?: { title: string; url: string },
  ) {
    const buttons = [{ type: "web_url", url: b.url, title: b.title.slice(0, 20) }, ...(extra ? [{ type: "web_url", url: extra.url, title: extra.title.slice(0, 20) }] : [])];
    const r = await this.request<{ message_id?: string }>(
      url,
      this.authJson(token, {
        recipient,
        message: {
          attachment: {
            type: "template",
            payload: { template_type: "button", text: b.text.slice(0, 640), buttons },
          },
        },
      }),
      true,
    );
    if (!r.ok && (r.error.kind === "permanent" || r.error.kind === "permission")) return fallback();
    return r;
  }

  replyToComment(token: string, commentId: string, text: string) {
    return this.request<{ id?: string }>(
      `${this.graphBase}/${encodeURIComponent(commentId)}/replies`,
      this.authJson(token, { message: text }),
      true,
    );
  }

  getUserProfile(token: string, igsid: string) {
    return this.request<{ username?: string; name?: string; profile_pic?: string }>(
      `${this.graphBase}/${encodeURIComponent(igsid)}?fields=username,name,profile_pic`,
      this.authGet(token),
      false,
    );
  }

  async checkFollow(token: string, igsid: string): Promise<FollowCheckOutcome> {
    const r = await this.request<Record<string, unknown>>(
      `${this.graphBase}/${encodeURIComponent(igsid)}?fields=username,is_user_follow_business`,
      this.authGet(token),
      false,
    );
    return interpretFollowResponse(r);
  }
}

/** Never maps missing fields or errors to "not_following". */
export function interpretFollowResponse(r: MetaResult<Record<string, unknown>>): FollowCheckOutcome {
  if (r.ok) {
    const v = r.data?.is_user_follow_business;
    const u = r.data?.username;
    const username = typeof u === "string" && /^[A-Za-z0-9._]{1,30}$/.test(u) ? u : undefined;
    if (v === true) return { result: "following", fieldPresent: true, httpStatus: r.httpStatus, username };
    if (v === false) return { result: "not_following", fieldPresent: true, httpStatus: r.httpStatus, username };
    return { result: "unknown", fieldPresent: false, httpStatus: r.httpStatus, username };
  }
  const err = r.error;
  const base = { fieldPresent: false, httpStatus: err.httpStatus, errorCode: err.code !== undefined ? String(err.code) : err.kind, error: err };
  switch (err.kind) {
    case "no_consent":
      return { result: "needs_interaction", ...base };
    case "permission":
      return { result: "unsupported", ...base };
    case "rate_limited":
    case "retryable":
    case "uncertain":
      return { result: "temporary_error", ...base };
    case "auth":
      return { result: "temporary_error", ...base };
    default:
      return { result: "unknown", ...base };
  }
}
