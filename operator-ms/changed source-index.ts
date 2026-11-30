/* istanbul ignore file */
import { runSvc, MODULETYPES, Webconfig, ILogger } from "@pmf/lib-app-container";
import { BaseAPI } from "@pmf/lib-baseexpress";
import { Command } from "commander";
import { Container } from "inversify";
import { auth } from "express-openid-connect";
import jwt from "jwt-simple";
import User from "./models/user";
import proxy from "express-http-proxy";
import { getConfiguredHandlers } from "./handlers";
import { createStreamingHttpProxy } from "./streaming-http-proxy";
import { setupMongoDb, appendMongoDbOptions } from "@pmf/lib-mongo";
import { appendOracleDbOptions, setupOracleResources } from '@pmf/lib-oracle';
import { initializeMongoose } from "./data-service";
import cors from "cors";
import { registerPortalUi, registerUiCachePolicy } from "./portal-ui";
import { OPERATOR_UI_PATH, registerOperator } from "../modules/operator-ms";

const asMain = require.main === module;

export async function appendSrvOptions(program: Command) {
    await appendMongoDbOptions(program);
    // Add Oracle DB options
    await appendOracleDbOptions(program);
    // Spec loading
    program.option("--spec-path <spec_path>", "Custom path to load OpenAPI spec file from");

    // JWT Configuration
    program.option("--jwt-key-id <key_id>", "JWT key id used by NGINX (wrapped)", "001");
    program.option("--jwt-secret-key <string>", "JWT secret key");
    program.option("--jwt-expiry-duration <string>", "JWT expiry time in ms", "30000");

    // Auth0 Configuration
    program.option("--auth0-secret-key <string>", "Auth0 secret key");
    program.option("--auth0-base-url <string>", "Root URL of the application e.g https://docker.paymentus.com/developer-portal");
    program.option("--auth0-client-id <string>", "Auth0 client id of the regular web app from Auth0 dashboard");
    program.option("--auth0-issuer-base-url <string>", "Auth0 tenant URL");
    program.option("--auth0-mgmt-secret-key <string>", "Secret key of the Auth0 management API app");
    program.option("--auth0-mgmt-client-id <string>", "Client id of the Auth0 management API app");
    program.option("--auth0-api-audience <string>", "Unique identifier of the API from Auth0 dashboard", "https://developer.paymentus.io/devportal-admin");

    // UI Configuration
    program.option("--ui-build-path <string>", "Path to UI build files", "/app");
    program.option("--enable-css-tooling <string>", "Enable CSS tooling", "false");

    // BPP Proxy Configuration
    program.option("--bpp-jwt-secret-key <string>", "BPP JWT secret key for the BPP proxy API", "");
    program.option("--bpp-url <bpp_url>", "BPP production URL", "https://bpp-ipn2.paymentus.net/");

    // Release Management Service Configuration
    program.option("--release-ms-url <release_ms_url>", "Release management service URL", "https://developer.paymentus.io/");
    program.option("--release-ms-jwt-secret-key <string>", "JWT secret key for release management service", "");
    program.option("--release-notification-default-biller <string>", "Default biller/client code for all release notifications", "8065666700");
    program.option("--ai-editor-ms-url <ai_editor_ms_url>", "AI editor service URL", "http://localhost:1590/")
        .option(
            "--pixels-mcp-gateway-secret <string>",
            "Shared secret for first-party MCP proxy header (PIXELS_MCP_GATEWAY_SECRET); must match ai-editor-ms",
            process.env.PIXELS_MCP_GATEWAY_SECRET || "test"
        );

    // Web SDK microservice (pixel config API proxy)
    program.option("--web-sdk-ms-url <web_sdk_ms_url>", "Web SDK microservice base URL for pixelConfigs proxy", "http://localhost:7007/");

    // Operator dashboard (internal Web SDK team tool, see modules/operator-ms). Whether it runs is decided in code by environment, not by
    // these options; they only override where the e2e reports are read from and all have defaults (none is needed in any environment).
    program.option("--operator-report-source <source>", "Operator dashboard report source: local | s3 (default: local in dev, s3 elsewhere)");
    program.option("--operator-report-bucket <bucket>", "Operator dashboard S3 bucket (default: paymentus-web-sdk-e2e-reports)");
    program.option("--operator-report-region <region>", "Operator dashboard S3 region (default: us-west-2)");
    program.option("--operator-report-prefix <prefix>", "Operator dashboard S3 key prefix (default: e2e/)");

    // Environment
    program.option("--NODE_ENV <string>", "Environment (development/production)");
}

export async function setupResources(appcontainer: Container): Promise<Container> {
    try {
        const config: Webconfig = appcontainer.get(MODULETYPES.AppConfig);
        const options = config.options;
        const log: ILogger = appcontainer.get(MODULETYPES.Logger);
        // Setup raw MongoDB for framework compatibility
        await setupMongoDb(appcontainer);

        // Initialize Mongoose for model operations (Profile, User)
        const mongoUri = config.options.mongodbUri || config.options.mongoUri || config.options.mongoUrl;
        if (mongoUri) {
            await initializeMongoose(mongoUri, config.options);
        }

        // Setup Oracle DB (skip in test mode if Oracle libraries are not available)
        try {
            await setupOracleResources(appcontainer);
        } catch (error: any) {
            // In test mode, allow Oracle setup to fail gracefully
            if (options.testMode || process.env.NODE_ENV === 'test') {
                log.warn('Oracle DB setup skipped in test mode (Oracle libraries not available)');
            } else {
                throw error;
            }
        }

        appcontainer.bind(MODULETYPES.ExpressService).to(BaseAPI).inSingletonScope();
        const { operationHandlers, prepareProxyRequest, getAuthUser, buildAiEditorProfileUpstreamHeaders } =
            await getConfiguredHandlers(config);

        // Stash proxy helpers on config so addServiceMiddlewares can access them
        (config.options as any)._prepareProxyRequest = prepareProxyRequest;
        (config.options as any)._getAuthUser = getAuthUser;
        (config.options as any)._buildAiEditorProfileUpstreamHeaders = buildAiEditorProfileUpstreamHeaders;

        config.options.expressConfigFn = configureExpress;

        const app: BaseAPI = appcontainer.get(MODULETYPES.ExpressService);
        await app.initialize(appcontainer, "developer-portal-ms.yaml", operationHandlers);
        return appcontainer;
    } catch (e) {
        const log: ILogger = appcontainer.get(MODULETYPES.Logger);
        log.error("There was an error while setting up the resources for the service.", e);
        throw e;
    }
}

export async function configureExpress(appcontainer: Container) {
    addServiceMiddlewares(appcontainer);
}

function addServiceMiddlewares(appcontainer: Container) {
    const app: BaseAPI = appcontainer.get(MODULETYPES.ExpressService);
    const webserver = app.app;
    const config: Webconfig = appcontainer.get(MODULETYPES.AppConfig);
    const options = config.options;

    // ----------------------------------------------------------------
    // CORS for development
    // ----------------------------------------------------------------
    if (options.NODE_ENV === "development") {
        webserver.use(cors({ origin: "http://localhost:4000" }));
    }

    // ----------------------------------------------------------------
    // Auth0 OIDC middleware – populates req.oidc on every route
    // ----------------------------------------------------------------
    const authConfig = {
        authRequired: false,
        auth0Logout: true,
        secret: options.auth0SecretKey,
        baseURL: options.auth0BaseUrl,
        clientID: options.auth0ClientId,
        issuerBaseURL: options.auth0IssuerBaseUrl,
        routes: {
            login: false as string | false,
            callback: "/callback",
            logout: false as string | false,
        },
        afterCallback: async (req: any, _res: any, session: any) => {
            try {
                const { email, name, sub, ...otherDetails } = jwt.decode(session.id_token, "", true);

                const existingUser = await User.findOne({ externalUserId: sub });
                if (!existingUser) {
                    const newUser = new User({
                        email,
                        name,
                        externalUserId: sub,
                        metadata: otherDetails,
                    });
                    await newUser.save();
                }
            } catch (e: any) {
                req.log?.error?.("afterCallback error: %j", e?.message, e, {});
            }
            return { ...session };
        },
    };

    registerUiCachePolicy(webserver);
    webserver.use("/", auth(authConfig));

    // ----------------------------------------------------------------
    // Custom login / logout / signup routes
    // ----------------------------------------------------------------
    webserver.get("/login", (req: any, res: any) => {
        try {
            const trustedUrls = [
                "https://developer.paymentus.io",
                "https://devportal-sit.paymentus.io",
                "https://developertemp.paymentus.net",
                options.auth0IssuerBaseUrl,
            ];
            const fromUrl = req.query?.fromUrl || "/home/document/wizard";
            const isSubpath =
                (typeof fromUrl === "string" && (fromUrl.startsWith("/home") || fromUrl.startsWith(OPERATOR_UI_PATH))) ||
                trustedUrls.some((url: string) => url && new RegExp("^" + url).test(fromUrl));
            if (isSubpath) {
                // CSS tooling token generation
                if (options.enableCssTooling === "true" || options.enableCssTooling === true) {
                    try {
                        const secretKey = options.jwtSecretKey;
                        if (secretKey) {
                            const payload = {
                                sub: req.oidc?.user?.email || "anonymous",
                                iat: Math.floor(Date.now() / 1000),
                                exp: Math.floor(Date.now() / 1000) + 60 * 60,
                            };
                            const token = jwt.encode(payload, secretKey);
                            res.cookie("accessToken", token);
                        }
                    } catch { /* non-critical */ }
                }
                return res.oidc.login({ returnTo: fromUrl });
            }
            return res.status(400).send("Something went wrong, try again.");
        } catch (e: any) {
            req.log?.error?.("login error: %j", e?.message, e, {});
            return res.status(400).send("Something went wrong, try again.");
        }
    });

    webserver.get("/logout", (req: any, res: any) => {
        return res.oidc.logout({ returnTo: "/" });
    });

    webserver.get("/signup", (req: any, res: any) => {
        res.oidc.login({
            authorizationParams: { action: "signup" },
            returnTo: "/home/",
        });
    });

    // ----------------------------------------------------------------
    // Error handling middleware (auth0 access_denied → signup-pending)
    // ----------------------------------------------------------------
    webserver.use((err: any, req: any, res: any, next: any) => {
        if (err && err.error === "access_denied") {
            if (req.originalUrl === "/callback") {
                if (err.error_description && err.error_description.includes("unverified:")) {
                    return res.redirect("/signup-pending-unverified");
                }
                return res.redirect("/signup-pending");
            }
        }
        if (err) {
            req.log?.error?.("unexpected error: %j", err?.message, err, {});
        }
        next();
    });

    // ----------------------------------------------------------------
    // No-store cache header for dynamic API responses (must match servers.url in developer-portal-ms.yaml)
    // ----------------------------------------------------------------
    webserver.use("/developer-portal/api", (req: any, res: any, next: any) => {
        res.set("Cache-Control", "no-store, no-cache, must-revalidate");
        res.set("Pragma", "no-cache");
        next();
    });

    // ----------------------------------------------------------------
    // Profile proxy middleware (forwards requests to external XOTP service)
    // Registered as middleware because express-http-proxy needs full control
    // of the response lifecycle; cannot be a spec-based operation handler.
    // ----------------------------------------------------------------
    const prepareProxyRequest = (options as any)._prepareProxyRequest;
    const getAuthUser = (options as any)._getAuthUser;
    const buildAiEditorProfileUpstreamHeaders = (options as any)._buildAiEditorProfileUpstreamHeaders as
        | ((profileId: string, userSub: string, userEmail: string) => Promise<Record<string, string> | null>)
        | undefined;

    function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
        const out: Record<string, string> = {};
        if (!cookieHeader || typeof cookieHeader !== "string") return out;
        for (const part of cookieHeader.split(";")) {
            const trimmed = part.trim();
            if (!trimmed) continue;
            const eq = trimmed.indexOf("=");
            if (eq <= 0) continue;
            const key = trimmed.slice(0, eq).trim();
            const value = trimmed.slice(eq + 1);
            if (key) out[key] = decodeURIComponent(value);
        }
        return out;
    }

    /** HTTP header values must not contain CR, LF, or NUL (Node ERR_INVALID_CHAR). */
    function safeHttpHeaderValue(value: unknown): string | null {
        if (typeof value !== "string" || !value.length) return null;
        if (/[\r\n\u0000]/.test(value)) return null;
        return value;
    }

    function resolveAiEditorProfileId(req: any): string | null {
        const fromHeader = req.headers["x-ai-editor-active-profile-id"] || req.headers["X-AI-EDITOR-ACTIVE-PROFILE-ID"];
        if (typeof fromHeader === "string" && fromHeader.trim()) return fromHeader.trim();
        const q = req.query?.aiEditorProfileId;
        if (typeof q === "string" && q.trim()) return q.trim();
        if (Array.isArray(q) && typeof q[0] === "string" && q[0].trim()) return q[0].trim();
        const fromCookie = parseCookieHeader(req.headers?.cookie)["dp-ai-editor-profile-id"];
        if (typeof fromCookie === "string" && fromCookie.trim()) return fromCookie.trim();
        return null;
    }

    const authorizeAPI = (req: any, res: any, next: any) => {
        if (options.NODE_ENV === "development" || options.devMode === "true") {
            req.oidc = {
                user: {
                    sub: "auth0|64efad2d0b38b0799681d52e",
                    email: "test@paymentus.com",
                    email_verified: true,
                    name: "Test User",
                    isSuperAdmin: true,
                },
            };
            return next();
        }
        if (!req.oidc || !req.oidc.isAuthenticated()) {
            // 401 + Bearer challenge (RFC 6750) for programmatic clients; portal auth is session-based.
            res.setHeader("WWW-Authenticate", 'Bearer realm="developer-portal", error="invalid_token"');
            return res.status(401).json({
                error: "login_required",
                error_description: "Authorization required; sign in via Developer Portal.",
            });
        }
        return next();
    };

    const webSdkMsBase = String((options as any).webSdkMsUrl || "http://localhost:7007").replace(/\/+$/, "");
    const pixelConfigsProxyTargetPath = "/pixel/v1/webSdk/proxy/pixelConfigs";

    webserver.use("/developer-portal/api/pixelConfigs", (req: any, res: any, next: any) => {
        res.set("Cache-Control", "no-store");
        next();
    });
    webserver.use(
        "/developer-portal/api/pixelConfigs",
        authorizeAPI,
        proxy(
            () => webSdkMsBase,
            {
                memoizeHost: false,
                proxyReqBodyDecorator: function (bodyContent: any, srcReq: any) {
                    if (srcReq.method === "GET" || srcReq.method === "HEAD") return "";
                    return bodyContent;
                },
                proxyReqPathResolver: function (req: any) {
                    const suffix = req.url || "";
                    if (!suffix || suffix === "/") {
                        return pixelConfigsProxyTargetPath;
                    }
                    return pixelConfigsProxyTargetPath + (suffix.startsWith("/") ? suffix : "/" + suffix);
                },
                proxyErrorHandler: function (err: any, res: any) {
                    console.log(err);
                    return res.status(500).send(err?.message || "Error while proxying pixel config request to web-sdk-ms");
                },
            }
        )
    );

    // Step 1: Validate profile, resolve target URL, set auth headers
    webserver.use("/developer-portal/api/:profileId/proxy", authorizeAPI, async (req: any, res: any, next: any) => {
        try {
            const user = getAuthUser(req);
            if (!user) {
                return res.status(401).send("Authorization required, please login");
            }
            await prepareProxyRequest(req, user.sub);
            next();
        } catch (error: any) {
            req.log?.error?.("proxy error: %j", error?.message, error, {});
            return res.status(500).send(error?.message || "Error while fetching external service url");
        }
    });

    // Step 2: Forward the request to the external service via express-http-proxy
    webserver.use("/developer-portal/api/:profileId/proxy", authorizeAPI, proxy(
        (req: any) => {
            req.log?.info?.("proxying the request to %j", req.target);
            return req.target;
        },
        {
            memoizeHost: false,
            proxyReqBodyDecorator: function (bodyContent: any, srcReq: any) {
                if (srcReq.method === "GET") return "";
                return bodyContent;
            },
            proxyReqPathResolver: function (req: any) {
                return "/api" + req.url;
            },
            proxyErrorHandler: function (err: any, res: any) {
                console.log(err);
                return res.status(500).send(err?.message || "Error while fetching external service url");
            },
        }
    ));

    // ----------------------------------------------------------------
    // AI editor proxy middleware (auth-gated proxy to ai-editor-ms)
    // ----------------------------------------------------------------
    webserver.use("/developer-portal/api/ai-editor", authorizeAPI, async (req: any, res: any, next: any) => {
        const user = getAuthUser(req);
        if (!user) {
            return res.status(401).send("Authorization required, please login");
        }
        req.aiEditorTarget = options.aiEditorMsUrl || "http://localhost:1590/";
        req.aiEditorUser = user;
        req.aiEditorProfileHeaders = null;
        const profileId = resolveAiEditorProfileId(req);
        if (profileId && buildAiEditorProfileUpstreamHeaders) {
            try {
                req.aiEditorProfileHeaders = await buildAiEditorProfileUpstreamHeaders(profileId, user.sub, user.email || "");
                if (!req.aiEditorProfileHeaders) {
                    req.log?.warn?.(
                        "ai-editor profile not resolved for upstream (profileId=%s, userSub=%s)",
                        profileId,
                        user.sub
                    );
                }
            } catch (err: any) {
                req.log?.warn?.("ai-editor profile headers: %j", err?.message || err);
            }
        }
        next();
    });

    function decorateAiEditorUpstreamHeaders(headers: Record<string, string>, srcReq: any): Record<string, string> {
        const out = { ...headers };
        out["x-ai-editor-user-sub"] = srcReq.aiEditorUser?.sub || "";
        out["x-ai-editor-user-email"] = srcReq.aiEditorUser?.email || "";
        out["x-ai-editor-user-name"] = srcReq.aiEditorUser?.name || "";
        const profileId = resolveAiEditorProfileId(srcReq);
        if (profileId) {
            out["x-ai-editor-active-profile-id"] = profileId;
        }
        const ph = srcReq.aiEditorProfileHeaders;
        if (ph && typeof ph === "object") {
            for (const [k, v] of Object.entries(ph)) {
                const safe = safeHttpHeaderValue(v);
                if (safe) {
                    out[k] = safe;
                }
            }
        }
        return out;
    }

    const aiEditorProxyErrorHandler = function (err: any, res: any) {
        console.log(err);
        return res.status(500).send(err?.message || "Error while fetching AI editor service");
    };

    const aiEditorProxyCommon = {
        memoizeHost: false,
        /* express-http-proxy buffers request bodies with a default 1mb cap; raise it so
           editor turns carrying base64 image attachments are not rejected before reaching
           ai-editor-ms (which enforces the real per-image / per-request limits). */
        limit: "25mb",
        proxyReqPathResolver: function (req: any) {
            return "/api/ai-editor" + req.url;
        },
        proxyReqOptDecorator: function (proxyReqOpts: any, srcReq: any) {
            proxyReqOpts.headers = decorateAiEditorUpstreamHeaders(proxyReqOpts.headers || {}, srcReq);
            return proxyReqOpts;
        },
        userResHeaderDecorator: function (headers: any, _userReq: any, _userRes: any, _proxyReq: any, proxyRes: any) {
            if (proxyRes.headers["content-type"]?.includes("text/event-stream")) {
                headers["cache-control"] = "no-cache";
                headers["connection"] = "keep-alive";
                headers["x-accel-buffering"] = "no";
            }
            return headers;
        },
        proxyErrorHandler: aiEditorProxyErrorHandler,
    };

    /**
     * SSE (turn stream, wiki chat stream, build log stream): pipe upstream chunks immediately.
     * express-http-proxy buffers event streams until close (villadora/express-http-proxy#334).
     */
    const aiEditorStreamProxy = createStreamingHttpProxy({
        resolveTarget: (req: any) => {
            req.log?.info?.("streaming ai-editor SSE to %j", req.aiEditorTarget);
            return req.aiEditorTarget;
        },
        resolvePath: (req: any) => "/api/ai-editor" + (req.url || ""),
        decorateProxyReqHeaders: decorateAiEditorUpstreamHeaders,
        onProxyError: (err, res) => aiEditorProxyErrorHandler(err, res),
    });

    const aiEditorDefaultProxy = proxy(
        (req: any) => {
            req.log?.info?.("proxying ai-editor request to %j", req.aiEditorTarget);
            return req.aiEditorTarget;
        },
        { ...aiEditorProxyCommon, timeout: 120000 }
    );

    webserver.use("/developer-portal/api/ai-editor", (req: any, res: any, next: any) => {
        const path = req.url || "";
        if (path.includes("/stream")) {
            return aiEditorStreamProxy(req, res);
        }
        return aiEditorDefaultProxy(req, res, next);
    });

    // ----------------------------------------------------------------
    // Pixels MCP proxy — Streamable HTTP (POST + SSE on GET); same upstream as ai-editor-ms
    // ----------------------------------------------------------------
    function firstHeaderValue(raw: unknown): string {
        if (typeof raw === "string") return raw.split(",")[0].trim();
        if (Array.isArray(raw) && raw.length > 0) return String(raw[0]).split(",")[0].trim();
        return "";
    }

    function bearerAuthorizationPresent(req: any): boolean {
        return /^Bearer\s+\S+/i.test(firstHeaderValue(req.headers?.authorization));
    }

    function resolveRequestOrigin(req: any): string {
        const proto = firstHeaderValue(req.headers?.["x-forwarded-proto"]) || req.protocol || (req.secure ? "https" : "http");
        const host = firstHeaderValue(req.headers?.["x-forwarded-host"]) || firstHeaderValue(req.headers?.host);
        if (host) return `${proto}://${host}`;
        try {
            return new URL(String(options.auth0BaseUrl || "")).origin;
        } catch {
            return "";
        }
    }

    function pixelsMcpPublicBaseUrl(req: any): string {
        const origin = resolveRequestOrigin(req).replace(/\/+$/, "");
        return `${origin}/developer-portal/api/pixels-mcp`;
    }

    function pixelsMcpResourceMetadataUrl(req: any): string {
        const baseUrl = pixelsMcpPublicBaseUrl(req);
        if (!/^https?:\/\//i.test(baseUrl)) return "";
        const resource = new URL(baseUrl);
        const resourcePath = resource.pathname.replace(/\/+$/, "");
        return `${resource.origin}/.well-known/oauth-protected-resource${resourcePath}`;
    }

    function sendPixelsMcpUnauthorized(req: any, res: any): void {
        const metadataUrl = pixelsMcpResourceMetadataUrl(req);
        if (metadataUrl) {
            const escapedMetadataUrl = metadataUrl.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
            res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${escapedMetadataUrl}"`);
        } else {
            res.setHeader("WWW-Authenticate", 'Bearer realm="pixels-mcp"');
        }
        res.status(401).json({
            error: "unauthorized",
            error_description: "Missing bearer token; authenticate with the MCP OAuth flow.",
        });
    }

    const pixelsMcpProxyErrorHandler = function (err: any, res: any) {
        console.log(err);
        return res.status(500).send(err?.message || "Error while fetching Pixels MCP service");
    };

    const pixelsMcpMetadataProxy = proxy(
        () => options.aiEditorMsUrl || "http://localhost:1590/",
        {
            memoizeHost: false,
            proxyReqPathResolver: () => "/api/pixels-mcp/.well-known/oauth-protected-resource",
            proxyErrorHandler: pixelsMcpProxyErrorHandler,
        }
    );

    webserver.get("/.well-known/oauth-protected-resource/developer-portal/api/pixels-mcp", pixelsMcpMetadataProxy);
    webserver.get("/developer-portal/api/pixels-mcp/.well-known/oauth-protected-resource", pixelsMcpMetadataProxy);

    webserver.use("/developer-portal/api/pixels-mcp", async (req: any, res: any, next: any) => {
        req.pixelsMcpTarget = options.aiEditorMsUrl || "http://localhost:1590/";
        req.aiEditorUser = null;
        req.aiEditorProfileHeaders = null;

        if (options.NODE_ENV === "development" || options.devMode === "true" || options.devMode === true) {
            req.aiEditorUser = {
                sub: "auth0|64efad2d0b38b0799681d52e",
                email: "test@paymentus.com",
                email_verified: true,
                name: "Test User",
                isSuperAdmin: true,
            };
            return next();
        }

        if (bearerAuthorizationPresent(req)) {
            return next();
        }

        const user = getAuthUser(req);
        if (!user) {
            return sendPixelsMcpUnauthorized(req, res);
        }

        req.aiEditorUser = user;
        const profileId = resolveAiEditorProfileId(req);
        if (profileId && buildAiEditorProfileUpstreamHeaders) {
            try {
                req.aiEditorProfileHeaders = await buildAiEditorProfileUpstreamHeaders(profileId, user.sub, user.email || "");
            } catch (err: any) {
                req.log?.warn?.("pixels-mcp profile headers: %j", err?.message || err);
            }
        }
        next();
    });

    function decoratePixelsMcpUpstreamHeaders(headers: Record<string, string>, srcReq: any): Record<string, string> {
        const out = decorateAiEditorUpstreamHeaders(headers, srcReq);
        const pixelsGw = String(options.pixelsMcpGatewaySecret || process.env.PIXELS_MCP_GATEWAY_SECRET || "").trim();
        if (pixelsGw && srcReq.aiEditorUser?.sub) {
            out["x-pixels-mcp-gateway-secret"] = pixelsGw;
        }
        return out;
    }

    const pixelsMcpProxyCommon = {
        memoizeHost: false,
        proxyReqPathResolver: function (req: any) {
            return "/api/pixels-mcp" + req.url;
        },
        proxyReqOptDecorator: function (proxyReqOpts: any, srcReq: any) {
            proxyReqOpts.headers = decoratePixelsMcpUpstreamHeaders(proxyReqOpts.headers || {}, srcReq);
            return proxyReqOpts;
        },
        userResHeaderDecorator: function (headers: any, _userReq: any, _userRes: any, _proxyReq: any, proxyRes: any) {
            if (proxyRes.headers["content-type"]?.includes("text/event-stream")) {
                headers["cache-control"] = "no-cache";
                headers["connection"] = "keep-alive";
                headers["x-accel-buffering"] = "no";
            }
            return headers;
        },
        proxyErrorHandler: pixelsMcpProxyErrorHandler,
    };

    const pixelsMcpStreamProxy = createStreamingHttpProxy({
        resolveTarget: (req: any) => {
            req.log?.info?.("streaming pixels MCP (SSE/long) to %j", req.pixelsMcpTarget);
            return req.pixelsMcpTarget;
        },
        resolvePath: (req: any) => "/api/pixels-mcp" + (req.url || ""),
        decorateProxyReqHeaders: decoratePixelsMcpUpstreamHeaders,
        onProxyError: (err, res) => pixelsMcpProxyErrorHandler(err, res),
    });

    const pixelsMcpDefaultProxy = proxy(
        (req: any) => {
            req.log?.info?.("proxying pixels MCP to %j", req.pixelsMcpTarget);
            return req.pixelsMcpTarget;
        },
        { ...pixelsMcpProxyCommon, timeout: 120000 }
    );

    webserver.use("/developer-portal/api/pixels-mcp", (req: any, res: any, next: any) => {
        if (req.method === "GET") {
            return pixelsMcpStreamProxy(req, res);
        }
        return pixelsMcpDefaultProxy(req, res, next);
    });

    // ----------------------------------------------------------------
    // REST API MCP proxy — Streamable HTTP (POST + SSE on GET); same upstream as ai-editor-ms
    // ----------------------------------------------------------------
    function restApiMcpPublicBaseUrl(req: any): string {
        const origin = resolveRequestOrigin(req).replace(/\/+$/, "");
        return `${origin}/developer-portal/api/rest-api-mcp`;
    }

    function restApiMcpResourceMetadataUrl(req: any): string {
        const baseUrl = restApiMcpPublicBaseUrl(req);
        if (!/^https?:\/\//i.test(baseUrl)) return "";
        const resource = new URL(baseUrl);
        const resourcePath = resource.pathname.replace(/\/+$/, "");
        return `${resource.origin}/.well-known/oauth-protected-resource${resourcePath}`;
    }

    function sendRestApiMcpUnauthorized(req: any, res: any): void {
        const metadataUrl = restApiMcpResourceMetadataUrl(req);
        if (metadataUrl) {
            const escapedMetadataUrl = metadataUrl.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
            res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${escapedMetadataUrl}"`);
        } else {
            res.setHeader("WWW-Authenticate", 'Bearer realm="rest-api-mcp"');
        }
        res.status(401).json({
            error: "unauthorized",
            error_description: "Missing bearer token; authenticate with the MCP OAuth flow.",
        });
    }

    const restApiMcpProxyErrorHandler = function (err: any, res: any) {
        console.log(err);
        return res.status(500).send(err?.message || "Error while fetching REST API MCP service");
    };

    const restApiMcpMetadataProxy = proxy(
        () => options.aiEditorMsUrl || "http://localhost:1590/",
        {
            memoizeHost: false,
            proxyReqPathResolver: () => "/api/rest-api-mcp/.well-known/oauth-protected-resource",
            proxyErrorHandler: restApiMcpProxyErrorHandler,
        }
    );

    webserver.get("/.well-known/oauth-protected-resource/developer-portal/api/rest-api-mcp", restApiMcpMetadataProxy);
    webserver.get("/developer-portal/api/rest-api-mcp/.well-known/oauth-protected-resource", restApiMcpMetadataProxy);

    webserver.use("/developer-portal/api/rest-api-mcp", async (req: any, res: any, next: any) => {
        req.restApiMcpTarget = options.aiEditorMsUrl || "http://localhost:1590/";
        req.aiEditorUser = null;
        req.aiEditorProfileHeaders = null;

        if (options.NODE_ENV === "development" || options.devMode === "true" || options.devMode === true) {
            req.aiEditorUser = {
                sub: "auth0|64efad2d0b38b0799681d52e",
                email: "test@paymentus.com",
                email_verified: true,
                name: "Test User",
                isSuperAdmin: true,
            };
            return next();
        }

        if (bearerAuthorizationPresent(req)) {
            return next();
        }

        const user = getAuthUser(req);
        if (!user) {
            return sendRestApiMcpUnauthorized(req, res);
        }

        req.aiEditorUser = user;
        const profileId = resolveAiEditorProfileId(req);
        if (profileId && buildAiEditorProfileUpstreamHeaders) {
            try {
                req.aiEditorProfileHeaders = await buildAiEditorProfileUpstreamHeaders(profileId, user.sub, user.email || "");
            } catch (err: any) {
                req.log?.warn?.("rest-api-mcp profile headers: %j", err?.message || err);
            }
        }
        next();
    });

    function decorateRestApiMcpUpstreamHeaders(headers: Record<string, string>, srcReq: any): Record<string, string> {
        const out = decorateAiEditorUpstreamHeaders(headers, srcReq);
        const pixelsGw = String(options.pixelsMcpGatewaySecret || process.env.PIXELS_MCP_GATEWAY_SECRET || "").trim();
        if (pixelsGw && srcReq.aiEditorUser?.sub) {
            out["x-pixels-mcp-gateway-secret"] = pixelsGw;
        }
        return out;
    }

    const restApiMcpProxyCommon = {
        memoizeHost: false,
        proxyReqPathResolver: function (req: any) {
            return "/api/rest-api-mcp" + req.url;
        },
        proxyReqOptDecorator: function (proxyReqOpts: any, srcReq: any) {
            proxyReqOpts.headers = decorateRestApiMcpUpstreamHeaders(proxyReqOpts.headers || {}, srcReq);
            return proxyReqOpts;
        },
        userResHeaderDecorator: function (headers: any, _userReq: any, _userRes: any, _proxyReq: any, proxyRes: any) {
            if (proxyRes.headers["content-type"]?.includes("text/event-stream")) {
                headers["cache-control"] = "no-cache";
                headers["connection"] = "keep-alive";
                headers["x-accel-buffering"] = "no";
            }
            return headers;
        },
        proxyErrorHandler: restApiMcpProxyErrorHandler,
    };

    const restApiMcpStreamProxy = createStreamingHttpProxy({
        resolveTarget: (req: any) => {
            req.log?.info?.("streaming REST API MCP (SSE/long) to %j", req.restApiMcpTarget);
            return req.restApiMcpTarget;
        },
        resolvePath: (req: any) => "/api/rest-api-mcp" + (req.url || ""),
        decorateProxyReqHeaders: decorateRestApiMcpUpstreamHeaders,
        onProxyError: (err, res) => restApiMcpProxyErrorHandler(err, res),
    });

    const restApiMcpDefaultProxy = proxy(
        (req: any) => {
            req.log?.info?.("proxying REST API MCP to %j", req.restApiMcpTarget);
            return req.restApiMcpTarget;
        },
        { ...restApiMcpProxyCommon, timeout: 120000 }
    );

    webserver.use("/developer-portal/api/rest-api-mcp", (req: any, res: any, next: any) => {
        if (req.method === "GET") {
            return restApiMcpStreamProxy(req, res);
        }
        return restApiMcpDefaultProxy(req, res, next);
    });

    // Operator dashboard: registers only in an allowed environment (SIT / local, hard-coded in modules/operator-ms/environment.ts);
    // production gets nothing and /operator/* is a 404. Before registerPortalUi: it ends with the catch-all landing page at "/".
    registerOperator(webserver, {
        auth0BaseUrl: options.auth0BaseUrl,
        uiBuildPath: options.uiBuildPath || "/app",
        development: options.NODE_ENV === "development" || options.devMode === "true",
        operatorReportSource: (options as any).operatorReportSource,
        operatorReportBucket: (options as any).operatorReportBucket,
        operatorReportRegion: (options as any).operatorReportRegion,
        operatorReportPrefix: (options as any).operatorReportPrefix,
    });

    registerPortalUi(webserver, options.uiBuildPath || "/app", options.NODE_ENV === "development");
}

export async function initService() {
    try {
        const appContainer = await runSvc(appendSrvOptions, setupResources);
        return appContainer;
    } catch (e) {
        throw e;
    }
}

if (asMain) {
    initService();
}
