import { OPERATOR_ALLOWED_EMAILS } from "../allowed-emails";
import { parseAllowedEmails } from "../allowed-users";
import { ConfigError } from "../shared/errors";

describe("parseAllowedEmails", () => {
    it("trims, lower-cases and de-duplicates", () => {
        const parsed = parseAllowedEmails(["  Dev@Paymentus.com ", "dev@paymentus.com", "a@paymentus.com"]);
        expect([...parsed].sort()).toEqual(["a@paymentus.com", "dev@paymentus.com"]);
    });

    it("accepts an empty list (nobody is allowed)", () => {
        expect(parseAllowedEmails([]).size).toBe(0);
    });

    it.each([["blank", ""], ["spaces only", "   "], ["no at sign", "dev.paymentus.com"], ["no domain dot", "dev@paymentus"], ["two at signs", "a@b@paymentus.com"], ["inner space", "de v@paymentus.com"]])(
        "rejects a malformed entry (%s) instead of skipping it",
        (_name, entry) => {
            expect(() => parseAllowedEmails(["ok@paymentus.com", entry])).toThrow(ConfigError);
        },
    );

    it("does not echo the entries in the error", () => {
        expect(() => parseAllowedEmails(["secret-typo"])).not.toThrow(/secret-typo/);
    });

    it("the shipped list is valid", () => {
        expect(() => parseAllowedEmails(OPERATOR_ALLOWED_EMAILS)).not.toThrow();
    });
});

describe("OPERATOR_ALLOWED_EMAILS (the shipped list)", () => {
    it("is not empty", () => {
        expect(OPERATOR_ALLOWED_EMAILS.length).toBeGreaterThan(0);
    });

    it("has only lower-case @paymentus.com addresses", () => {
        for (const email of OPERATOR_ALLOWED_EMAILS) {
            expect(email).toBe(email.trim().toLowerCase());
            expect(email.endsWith("@paymentus.com")).toBe(true);
        }
    });

    it("has no duplicates and is sorted A to Z", () => {
        const list = [...OPERATOR_ALLOWED_EMAILS];
        expect(new Set(list).size).toBe(list.length);
        expect(list).toEqual([...list].sort());
    });

    it("is frozen, so nothing can add to it at run time", () => {
        expect(Object.isFrozen(OPERATOR_ALLOWED_EMAILS)).toBe(true);
        expect(() => (OPERATOR_ALLOWED_EMAILS as unknown as string[]).push("x@paymentus.com")).toThrow(TypeError);
    });
});
