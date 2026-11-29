import chai from "chai";
import chaiHttp from "chai-http";
import express from "express";
import fs from "fs";
import os from "os";
import path from "path";
import { OPERATOR_API_PATH } from "../api";
import { OPERATOR_UI_PATH, registerOperator } from "../router";
import { silentLogger } from "../shared/logger";

chai.use(chaiHttp);

const SIT = "https://devportal-sit.paymentus.io/";
const STAFF = { email: "dev@Paymentus.com", email_verified: true };
const OUTSIDER = { email: "x@example.com", email_verified: true };
/** Verified company email that is not on the allow-list. */
const UNLISTED = { email: "unlisted@paymentus.com", email_verified: true };
const ALLOWED_EMAILS = ["dev@paymentus.com"];

describe("registerOperator (hosts, login, staff, read-only, dashboard files)", () => {
    let buildPath: string;

    /** Sessions are simulated with X-Test-User: staff (on the list) | unlisted | outsider | (none). */
    function appFor(
        auth0BaseUrl: string | null | undefined,
        {
            development = false,
            ...overrides
        }: { development?: boolean; operatorReportBucket?: string; allowedEmails?: readonly string[] } = {},
    ) {
        const server = express();
        server.use((req: any, _res, next) => {
            const who = req.get("X-Test-User");
            const users: Record<string, unknown> = { staff: STAFF, unlisted: UNLISTED, outsider: OUTSIDER };
            req.oidc = { isAuthenticated: () => Boolean(who), user: who ? users[who] : undefined };
            next();
        });
        const registered = registerOperator(server, {
            auth0BaseUrl,
            uiBuildPath: buildPath,
            development,
            operatorReportSource: "local",
            allowedEmails: ALLOWED_EMAILS,
            log: silentLogger,
            ...overrides,
        });
        return { server, registered };
    }

    beforeAll(() => {
        buildPath = fs.mkdtempSync(path.join(os.tmpdir(), "operator-ui-test-"));
        const files = {
            "operator/build/index.html": "<!doctype html><title>Operator</title>",
            "operator/build/assets/index-1234abcd.js": "window.operator = true;",
        };
        for (const [name, content] of Object.entries(files)) {
            const file = path.join(buildPath, name);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, content);
        }
    });

    afterAll(() => {
        const resolved = path.resolve(buildPath);
        if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith("operator-ui-test-")) {
            throw new Error("Unexpected test fixture cleanup path");
        }
        fs.rmSync(resolved, { recursive: true, force: true });
    });

    describe("environment guard", () => {
        it.each([SIT, "http://localhost:7373/", "http://127.0.0.1:7373/"])("registers in an allowed environment: %s", async (url) => {
            const { server, registered } = appFor(url);
            expect(registered).toBe(true);
            expect((await chai.request(server).get(`${OPERATOR_UI_PATH}/`).set("X-Test-User", "staff")).status).toBe(200);
            expect((await chai.request(server).get(`${OPERATOR_API_PATH}/reports/status`).set("X-Test-User", "staff")).status).toBe(200);
        });

        it.each([
            ["production", "https://developer.paymentus.io/"],
            ["look-alike suffix", "https://devportal-sit.paymentus.io.evil.com/"],
            ["SIT as user info", "https://devportal-sit.paymentus.io@evil.com/"],
            ["subdomain of SIT", "https://sub.devportal-sit.paymentus.io/"],
            ["missing", undefined],
            ["empty", ""],
            ["malformed", "not a url"],
        ])("registers nothing and returns 404 everywhere in a blocked environment: %s", async (_name, url) => {
            const { server, registered } = appFor(url as string | undefined, { development: true });
            expect(registered).toBe(false);
            // Even a developer-mode caller (no session needed) gets nothing: the routes do not exist.
            for (const route of [
                `${OPERATOR_UI_PATH}/`,
                `${OPERATOR_UI_PATH}/runs/abc`,
                `${OPERATOR_API_PATH}/reports/runs`,
                `${OPERATOR_API_PATH}/reports/status`,
            ]) {
                expect((await chai.request(server).get(route).set("X-Test-User", "staff")).status).toBe(404);
            }
        });

        it("stays disabled, instead of failing the whole service, when an optional setting is invalid", async () => {
            const { server, registered } = appFor(SIT, { operatorReportBucket: "Not_A_Bucket" });
            expect(registered).toBe(false);
            expect((await chai.request(server).get(`${OPERATOR_API_PATH}/reports/runs`).set("X-Test-User", "staff")).status).toBe(404);
        });
    });

    describe("allow-list", () => {
        it("refuses a verified company email that is not on the list, on the API and the pages", async () => {
            const { server } = appFor(SIT);
            expect((await chai.request(server).get(`${OPERATOR_API_PATH}/reports/runs`).set("X-Test-User", "unlisted")).status).toBe(403);
            expect((await chai.request(server).get(`${OPERATOR_UI_PATH}/`).set("X-Test-User", "unlisted")).status).toBe(403);
        });

        it("lets nobody in when the list is empty", async () => {
            const { server, registered } = appFor(SIT, { allowedEmails: [] });
            expect(registered).toBe(true);
            expect((await chai.request(server).get(`${OPERATOR_API_PATH}/reports/runs`).set("X-Test-User", "staff")).status).toBe(403);
        });

        it("stays disabled, instead of failing the whole service, when the list has a malformed entry", async () => {
            const { server, registered } = appFor(SIT, { allowedEmails: ["dev@paymentus.com", "not-an-email"] });
            expect(registered).toBe(false);
            expect((await chai.request(server).get(`${OPERATOR_API_PATH}/reports/runs`).set("X-Test-User", "staff")).status).toBe(404);
        });
    });

    describe("API access", () => {
        it("serves staff and sets security headers", async () => {
            const { server } = appFor(SIT);
            const response = await chai.request(server).get(`${OPERATOR_API_PATH}/reports/runs`).set("X-Test-User", "staff");
            expect(response.status).toBe(200);
            expect(response.body.runs).toHaveLength(3);
            expect(response.headers["x-content-type-options"]).toBe("nosniff");
        });

        it.each([
            [undefined, 401, "LOGIN_REQUIRED"],
            ["outsider", 403, "FORBIDDEN"],
        ])("rejects %s with %i", async (user, status, code) => {
            const request = chai.request(appFor(SIT).server).get(`${OPERATOR_API_PATH}/reports/runs`);
            const response = await (user ? request.set("X-Test-User", user) : request);
            expect(response.status).toBe(status);
            expect(response.body.error.code).toBe(code);
        });

        it.each(["post", "put", "delete", "patch"] as const)("is read-only: %s returns 405", async (method) => {
            const response = await chai
                .request(appFor(SIT).server)
                [method](`${OPERATOR_API_PATH}/reports/runs`)
                .set("X-Test-User", "staff");
            expect(response.status).toBe(405);
            expect(response.headers.allow).toBe("GET, HEAD");
        });

        it("needs no session in development", async () => {
            const { server } = appFor("http://localhost:7373/", { development: true });
            expect((await chai.request(server).get(`${OPERATOR_API_PATH}/reports/runs`)).status).toBe(200);
        });
    });

    describe("dashboard files", () => {
        it.each([`${OPERATOR_UI_PATH}/`, `${OPERATOR_UI_PATH}/runs/abc`, `${OPERATOR_UI_PATH}/trends`])(
            "serves the app shell to staff for %s",
            async (url) => {
                const response = await chai.request(appFor(SIT).server).get(url).set("X-Test-User", "staff");
                expect(response.status).toBe(200);
                expect(response.text).toContain("Operator");
                expect(response.headers["cache-control"]).toContain("no-store");
            },
        );

        it("serves hashed assets as immutable and 404s missing files", async () => {
            const { server } = appFor(SIT);
            const asset = await chai.request(server).get(`${OPERATOR_UI_PATH}/assets/index-1234abcd.js`).set("X-Test-User", "staff");
            expect(asset.status).toBe(200);
            expect(asset.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
            expect((await chai.request(server).get(`${OPERATOR_UI_PATH}/assets/gone-1234abcd.js`).set("X-Test-User", "staff")).status).toBe(
                404,
            );
            expect((await chai.request(server).get(`${OPERATOR_UI_PATH}/favicon-missing.ico`).set("X-Test-User", "staff")).status).toBe(
                404,
            );
        });

        it("redirects signed-out page navigations to login, 401s scripts, and 403s signed-in non-staff", async () => {
            const { server } = appFor(SIT);
            const navigation = await chai.request(server).get(`${OPERATOR_UI_PATH}/trends`).set("Sec-Fetch-Dest", "document").redirects(0);
            expect(navigation.status).toBe(302);
            expect(navigation.headers.location).toBe("/login?fromUrl=" + encodeURIComponent(`${OPERATOR_UI_PATH}/trends`));
            const script = await chai
                .request(server)
                .get(`${OPERATOR_UI_PATH}/assets/index-1234abcd.js`)
                .set("Sec-Fetch-Dest", "script")
                .redirects(0);
            expect(script.status).toBe(401);
            expect((await chai.request(server).get(`${OPERATOR_UI_PATH}/`).set("X-Test-User", "outsider")).status).toBe(403);
        });

        it("needs no session in development", async () => {
            const { server } = appFor("http://localhost:7373/", { development: true });
            expect((await chai.request(server).get(`${OPERATOR_UI_PATH}/`)).status).toBe(200);
        });
    });
});
