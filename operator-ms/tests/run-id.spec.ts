import { decodeCursor, decodeRunId, encodeCursor, encodeRunId, isValidBranch } from "../reports/run-id";

describe("run ids", () => {
    it.each(["dev", "release/v2-main", "feature/PSDK-917-build-genai-playwright-based-e2e-test-suite", "a.b_c-d"])(
        "round-trips branch %s",
        (branch) => {
            const id = encodeRunId({ branch, build: "42" });
            expect(id).toMatch(/^[A-Za-z0-9_-]+\.42$/);
            expect(decodeRunId(id)).toEqual({ branch, build: "42" });
        },
    );

    it.each(["../etc", "a/../b", "a/./b", "/abs", "trailing/", "a//b", ".hidden", "with space", "semi;colon", "", "x".repeat(201)])(
        "rejects hostile or malformed branch %p",
        (branch) => {
            expect(isValidBranch(branch)).toBe(false);
            expect(decodeRunId(encodeRunId({ branch, build: "1" }))).toBeUndefined();
        },
    );

    it.each(["", "nodot", "ZGV2.abc", "ZGV2.1.2", "ZGV2.1234567890123456", "ZGV2==.1", "ZGV2/x.1", "%2e%2e.1", "ZGV2.-1"])(
        "rejects malformed id %p",
        (id) => {
            expect(decodeRunId(id)).toBeUndefined();
        },
    );

    it("rejects non-canonical base64 that would decode to the same branch", () => {
        const canonical = encodeRunId({ branch: "dev", build: "1" }); // "ZGV2.1"
        expect(decodeRunId(canonical)).toBeDefined();
        // "ZGV" decodes to "de" with stray trailing bits; the canonical encoding of "de" is "ZGU".
        expect(decodeRunId("ZGU.1")).toEqual({ branch: "de", build: "1" });
        expect(decodeRunId("ZGV.1")).toBeUndefined();
    });
});

describe("cursors", () => {
    it("round-trips and rejects garbage", () => {
        const id = encodeRunId({ branch: "dev", build: "7" });
        const cursor = encodeCursor({ storedAt: 1700000000000, id });
        expect(decodeCursor(cursor)).toEqual({ storedAt: 1700000000000, id });
        expect(decodeCursor("nope")).toBeUndefined();
        expect(decodeCursor(`123~${"Li4.1"}`)).toBeUndefined(); // id for branch ".." is invalid
    });
});
