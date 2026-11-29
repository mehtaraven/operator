import { OPERATOR_ALLOWED_HOSTS, hostnameOf, isOperatorEnvironment } from "../environment";

describe("operator environment guard (SIT / local only, hard-coded)", () => {
    it("allows exactly the SIT host and local development hosts", () => {
        expect([...OPERATOR_ALLOWED_HOSTS]).toEqual(["devportal-sit.paymentus.io", "localhost", "127.0.0.1"]);
    });

    it.each([
        ["SIT", "https://devportal-sit.paymentus.io/"],
        ["SIT without trailing slash", "https://devportal-sit.paymentus.io"],
        ["SIT with a path", "https://devportal-sit.paymentus.io/home/"],
        ["SIT upper case", "https://DevPortal-SIT.Paymentus.IO/"],
        ["SIT with surrounding spaces", "  https://devportal-sit.paymentus.io/  "],
        ["SIT with an explicit port", "https://devportal-sit.paymentus.io:8443/"],
        ["localhost with port", "http://localhost:7373/"],
        ["localhost without port", "http://localhost"],
        ["127.0.0.1 with port", "http://127.0.0.1:7373/"],
    ])("allows %s", (_name, url) => {
        expect(isOperatorEnvironment(url)).toBe(true);
    });

    it.each([
        ["production portal", "https://developer.paymentus.io/"],
        ["production portal (www)", "https://www.developer.paymentus.io/"],
        ["suffix look-alike", "https://devportal-sit.paymentus.io.evil.com/"],
        ["prefix look-alike", "https://evil-devportal-sit.paymentus.io/"],
        ["subdomain of SIT", "https://sub.devportal-sit.paymentus.io/"],
        ["SIT only in the path", "https://evil.com/devportal-sit.paymentus.io"],
        ["SIT only in the query", "https://evil.com/?h=devportal-sit.paymentus.io"],
        ["SIT as user info", "https://devportal-sit.paymentus.io@evil.com/"],
        ["trailing-dot FQDN (fails closed)", "https://devportal-sit.paymentus.io./"],
        ["other internal host", "https://devportal-uat.paymentus.io/"],
        ["other loopback form", "http://[::1]:7373/"],
        ["no scheme (not a URL)", "devportal-sit.paymentus.io"],
        ["garbage", "not a url"],
        ["empty", ""],
        ["blank", "   "],
        ["undefined", undefined],
        ["null", null],
    ])("blocks %s", (_name, url) => {
        expect(isOperatorEnvironment(url as string | null | undefined)).toBe(false);
    });

    it("hostnameOf lower-cases and rejects non-URLs", () => {
        expect(hostnameOf("HTTPS://EXAMPLE.com:99/x")).toBe("example.com");
        expect(hostnameOf("nope")).toBeUndefined();
        expect(hostnameOf(undefined)).toBeUndefined();
    });
});
