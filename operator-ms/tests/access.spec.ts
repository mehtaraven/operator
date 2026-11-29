import { isAllowedUser } from "../access";
import { parseAllowedEmails } from "../allowed-users";

const ALLOWED = parseAllowedEmails(["dev@paymentus.com", "Other.Person@Paymentus.com", "contractor@example.com"]);
const LISTED = { email: "dev@Paymentus.com", email_verified: true };

describe("allow-list access rule", () => {
    it.each([
        ["listed, verified, company domain", LISTED, true],
        ["listed with different case in the list and the session", { email: "OTHER.person@PAYMENTUS.COM", email_verified: true }, true],
        ["listed but unverified email", { email: "dev@paymentus.com", email_verified: false }, false],
        ["listed but verified flag missing", { email: "dev@paymentus.com" }, false],
        ["verified company email that is not on the list", { email: "someone.else@paymentus.com", email_verified: true }, false],
        ["non-company address, even though it is on the list", { email: "contractor@example.com", email_verified: true }, false],
        ["look-alike domain", { email: "dev@paymentus.com.evil.io", email_verified: true }, false],
        ["list entry only as a prefix of the address", { email: "dev@paymentus.com.au", email_verified: true }, false],
        ["no email", { email_verified: true }, false],
        ["non-string email", { email: 42, email_verified: true }, false],
        ["verified as the string 'true'", { email: "dev@paymentus.com", email_verified: "true" }, false],
        ["no user", undefined, false],
        ["null user", null, false],
    ])("%s", (_name, user, expected) => {
        expect(isAllowedUser(user as never, ALLOWED)).toBe(expected);
    });

    it("lets nobody in when the list is empty", () => {
        expect(isAllowedUser(LISTED, parseAllowedEmails([]))).toBe(false);
    });
});
