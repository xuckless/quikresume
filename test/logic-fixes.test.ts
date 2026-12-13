// Regression tests for the audit fixes: each case pins a bug that previously produced wrong output.
import { describe, expect, it } from "vitest";
import { parseDateParts, toUtcDate } from "@/lib/dates";
import { validateItemDates } from "@/lib/validation/dates";
import { clampResumeData } from "@/lib/validation/limits";
import { itemSpan } from "@/lib/match/units";
import { orderedItems } from "@/lib/layout/order";
import { defaultLayout } from "@/lib/layout/presets";
import { builtinSatisfiers } from "@/lib/tags/normalize";
import { canonicalJobUrl, jobUrlKey } from "@/lib/jobs/canonical-url";
import { cleanCompanyDomain, registrableDomain } from "@/lib/jobs/company-domain";
import { closeWordingHit, literalHit } from "@/lib/match/text";
import { dot, probability } from "@/lib/match/semantic";
import { splitSkills } from "@/lib/sub-items";
import { normalizeImportedDate } from "@/lib/import/dates";
import { mergeItem } from "@/lib/import/merge";
import { coveredByItem, satisfierIndex, type CoverageItem } from "@/lib/match/coverage";
import { recommendSelection } from "@/lib/match/recommend";
import { candidateLevel, workYears } from "@/lib/match/seniority";
import { educationStatusOf, experienceMonths } from "@/lib/about/facts";
import { pdfFileName, toTypstDoc } from "@/lib/typst/doc";
import { lowScoreItems, profileReviewInput, reviewInputOf } from "@/lib/review/content";
import { applySuggestionPatch } from "@/lib/review/apply";
import { parseReviewReply } from "@/lib/review/parse";
import { contentHashOf } from "@/lib/tags/content";
import { aggregateTags, kindTotals } from "@/lib/tags/aggregate";
import { sanitizeGuestDraft } from "@/lib/guest/draft-store";
import { normalizeLinkedIn } from "@/lib/contact/normalize";
import { overrideWarnings, trimSteps, type TailorPlan } from "@/lib/match/auto-tailor";
import type { TailorSelection } from "@/lib/match/auto-tailor";
import { extractJson } from "@/lib/import/parsed-resume";
import { emptyResumeData, RESUME_LIST_KEYS, type CustomEntry, type ResumeData, type ResumeListKey, type WorkExperience } from "@/types/schema";
import type { Requirement } from "@/lib/match/types";

const NOW = new Date(2026, 0, 15); // Jan 2026

describe("dates", () => {
    it("rejects days that do not exist in their month instead of rolling over", () => {
        expect(parseDateParts("2021-02-31")).toBeNull();
        expect(parseDateParts("2021-02-29")).toBeNull(); // 2021 is not a leap year
        expect(parseDateParts("2020-02-29")).toEqual({ y: 2020, m: 2, d: 29 });
        expect(parseDateParts("2023-04-31")).toBeNull();
        expect(toUtcDate("2021-02-31")).toBeNull();
    });

    it("validates custom-section date ranges like every other dated section", () => {
        const item = { startDate: "2025-01-01", endDate: "2024-01-01" } as unknown as CustomEntry;
        expect(validateItemDates("custom", item, NOW).end).toBe("End date can't be before the start date.");
        const future = { startDate: "2030-01-01", endDate: "" } as unknown as CustomEntry;
        expect(validateItemDates("custom", future, NOW).start).toBeDefined();
    });
});

describe("itemSpan", () => {
    const data = (over: Partial<WorkExperience>): ResumeData => ({
        ...emptyResumeData(),
        workExperience: [{ id: "w1", title: "Eng", company: "Co", startDate: "2020-01-01", endDate: "", description: "", hidden: [], isSelected: true, tags: [], tagsHash: null, ...over }],
    });
    it("a lone start date counts as one month, not as everything up to now", () => {
        const [s, e] = itemSpan(data({}), "workExperience", "w1", NOW)!;
        expect(e - s).toBe(0);
        const [s2, e2] = itemSpan(data({ endDate: "junk" }), "workExperience", "w1", NOW)!;
        expect(e2 - s2).toBe(0);
    });
    it("clamps future ends to the current month", () => {
        const [, e] = itemSpan(data({ endDate: "2030-01-01" }), "workExperience", "w1", NOW)!;
        expect(e).toBe(2026 * 12);
    });
});

describe("ordering", () => {
    const work = (id: string, over: Partial<WorkExperience> = {}): WorkExperience => ({
        id, title: id, company: "Co", startDate: "", endDate: "", description: "", hidden: [], isSelected: true, tags: [], tagsHash: null, ...over,
    });
    it("a newly added undated item appends to a manual order instead of jumping to the top", () => {
        const layout = { ...defaultLayout(), itemOrder: { workExperience: ["u1", "u2"] } };
        const out = orderedItems("workExperience", [work("u1"), work("u2"), work("u3")], layout).map(x => x.id);
        expect(out).toEqual(["u1", "u2", "u3"]);
    });
    it("an undated current role sorts after dated current roles, not above them", () => {
        const dated = work("dated", { startDate: "2020-01-01", endDate: "Present" });
        const undated = work("undated", { endDate: "Present" });
        const out = orderedItems("workExperience", [undated, dated], defaultLayout()).map(x => x.id);
        expect(out).toEqual(["dated", "undated"]);
    });
});

describe("tags and coverage", () => {
    it("a trade licence named 'master electrician' does not satisfy a bachelor's degree", () => {
        expect(builtinSatisfiers("bachelor's degree", ["master electrician"])).toEqual([]);
        expect(builtinSatisfiers("bachelor's degree", ["master of science"])).toEqual(["master of science"]);
    });
    it("selection coverage agrees with the scorer on strong unjudged semantic hits", () => {
        const item: CoverageItem = { carrier: { section: "workExperience", id: "w1", label: "Eng" }, tags: [] };
        const req = (semantic: Requirement["semantic"]): Requirement => ({
            name: "k8s", display: "Kubernetes", kind: "tool-platform", importance: "must", yearsMin: null,
            satisfiedBy: [], evidence: [], reason: "", semantic,
        });
        const hit = (p: number, confirmed: boolean | null) =>
            [{ itemId: "w1", bullet: null, p, quote: "", reranked: true, confirmed }];
        const covered = (r: Requirement) => coveredByItem(item, [r], satisfierIndex([r], [])).has("k8s");
        expect(covered(req(hit(0.95, false)))).toBe(true);  // strong: never judged, scorer counts it
        expect(covered(req(hit(0.7, false)))).toBe(false);  // in judge band and rejected: counts nowhere
        expect(covered(req(hit(0.7, null)))).toBe(true);    // unjudged mid-band: counts
    });
    it("semantic maths survives degenerate vectors", () => {
        expect(probability(Number.NaN, null)).toBe(0);
        expect(probability(0.5, Number.NaN)).toBeGreaterThan(0);
        expect(Number.isFinite(dot(new Float32Array([1, 2, 3]), new Float32Array([1])))).toBe(true);
    });
});

describe("urls and domains", () => {
    it("canonicalises repeated query keys order-insensitively", () => {
        const a = canonicalJobUrl("https://x.example/jobs?a=2&a=1&b=3")!;
        const b = canonicalJobUrl("https://x.example/jobs?b=3&a=1&a=2")!;
        expect(jobUrlKey(a)).toBe(jobUrlKey(b));
    });
    it("rejects bare public suffixes and platform hosts as company domains", () => {
        expect(cleanCompanyDomain("https://acme.vercel.app/jobs/1")).toBeNull();
        expect(registrableDomain("co.uk")).toBeNull();
        expect(cleanCompanyDomain("https://careers.acme.co.uk/jobs")).toBe("acme.co.uk");
    });
});

describe("text matching", () => {
    it("drops the 'Principles' qualifier (stemmed before filtering)", () => {
        expect(closeWordingHit("Built REST APIs with Django", "REST API Principles")).toBe(true);
    });
    it("whole-word boundaries hold at symbol edges", () => {
        expect(literalHit("Shipped C++17 services", ["C++"])).toBe(false);
        expect(literalHit("Shipped C++ services", ["C++"])).toBe(true);
        expect(literalHit("Built with Golang", ["Go"])).toBe(false);
        expect(literalHit("ASP.NET shop", [".NET"])).toBe(true); // leading-dot terms match inside
    });
    it("splits semicolon skill lists", () => {
        expect(splitSkills("Python; Go; Rust")).toEqual(["Python", "Go", "Rust"]);
    });
});

describe("import", () => {
    it("reads unambiguous day-first numeric dates and rejects impossible ones", () => {
        expect(normalizeImportedDate("31/01/2021")).toBe("2021-01-31");
        expect(normalizeImportedDate("02/31/2021")).toBe("");
        expect(normalizeImportedDate("31/02/2021")).toBe("");
    });
    it("fills placeholder identity fields when merging an import", () => {
        const base = { id: "w1", title: "Untitled Role", company: "Google", startDate: "2020-01-01", endDate: "", description: "Did x", hidden: [], isSelected: true, tags: [], tagsHash: null } as unknown as WorkExperience;
        const incoming = { ...base, id: "tmp-1", title: "Senior Engineer" } as unknown as WorkExperience;
        const merged = mergeItem("workExperience", base, incoming);
        expect(merged.changed).toBe(true);
        expect(merged.item.title).toBe("Senior Engineer");
    });
});

describe("extractJson", () => {
    it("does not corrupt string contents while cleaning the reply", () => {
        expect(extractJson('{"a": "```code``` here"}')).toEqual({ a: "```code``` here" });
        expect(extractJson('{"a": "x,]", "b": 2,}')).toEqual({ a: "x,]", b: 2 });
        expect(extractJson('{"a": "use {curly} braces"}')).toEqual({ a: "use {curly} braces" });
    });
    it("finds the real object after a preamble brace and strips fence lines", () => {
        expect(extractJson('Here is your {result}: {"a": 1}')).toEqual({ a: 1 });
        expect(extractJson('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
        expect(extractJson('<think>draft {oops}</think>{"a": 3}')).toEqual({ a: 3 });
    });
});

describe("recommendSelection", () => {
    it("does not waste a slot on a second carrier of an already-proven credential", () => {
        // Two education entries related-satisfy the same credential (e=0.85 each): the scorer reads
        // binary coverage as best-evidence (0.85 -> fully met), so the second adds nothing.
        const tag = { name: "bachelor of science", display: "Bachelor of Science", kind: "credential" as const };
        const edu = (id: string): ResumeData["education"][number] => ({
            id, degree: "BSc", institution: `Uni ${id}`, startDate: "2010-01-01", endDate: "2014-01-01",
            gpa: "", minor: "", details: "", isSelected: false, tags: [tag], tagsHash: null,
        });
        const data: ResumeData = { ...emptyResumeData(), education: [edu("e1"), edu("e2")] };
        const req: Requirement = {
            name: "bachelor's degree", display: "Bachelor's Degree", kind: "credential", importance: "must",
            yearsMin: null, satisfiedBy: ["bachelor of science"], evidence: [], reason: "", semantic: [],
        };
        const caps = Object.fromEntries(RESUME_LIST_KEYS.map(k => [k, null])) as Record<ResumeListKey, number | null>;
        const rec = recommendSelection([req], data, caps, { now: NOW });
        const chosenEdu = ["e1", "e2"].filter(id => rec.chosen.has(id));
        expect(chosenEdu).toHaveLength(1);
    });
});

describe("seniority and facts", () => {
    const work = (over: Partial<WorkExperience> = {}): WorkExperience => ({
        id: "w1", title: "Engineer", company: "Co", startDate: "2023-01-01", endDate: "Present",
        description: "", hidden: [], isSelected: true, tags: [], tagsHash: null, ...over,
    } as WorkExperience);
    const withWork = (items: WorkExperience[]): ResumeData => ({ ...emptyResumeData(), workExperience: items });

    it("counts a Student Success Manager as the real role it is, not an internship", () => {
        const d = withWork([work({ title: "Student Success Manager" })]);
        expect(workYears(d, NOW)).toBeGreaterThan(2);
        expect(candidateLevel(d, NOW).level).not.toBe("intern");
        expect(candidateLevel(withWork([work({ title: "Student Affairs Director" })]), NOW).level).toBe("executive");
        expect(workYears(withWork([work({ title: "Student Assistant" })]), NOW)).toBe(0);
    });
    it("credits no phantom month for end-before-start or future-only roles", () => {
        expect(experienceMonths(withWork([work({ startDate: "2024-06-01", endDate: "2023-01-01" })]), NOW).total).toBe(0);
        expect(experienceMonths(withWork([work({ startDate: "2028-01-01" })]), NOW).total).toBe(0);
        expect(educationStatusOf({ ...emptyResumeData(), education: [{ id: "e", degree: "BSc", institution: "U", startDate: "2020-01-01", endDate: "2099-05-01", gpa: "", minor: "", details: "", isSelected: true, tags: [], tagsHash: null } as ResumeData["education"][number]] }, NOW).status).toBe("");
    });
});

describe("typst doc shaping", () => {
    it("drops a skills category with no skills instead of printing an empty label row", () => {
        const d: ResumeData = { ...emptyResumeData(), skills: [{ id: "s1", category: "Languages", items: "", hidden: [], isSelected: true, tags: [], tagsHash: null } as ResumeData["skills"][number]] };
        expect(toTypstDoc(d).skills).toEqual([]);
    });
    it("keeps accented letters in the PDF file name", () => {
        expect(pdfFileName({ ...emptyResumeData().personalInfo, firstName: "José", lastName: "García" })).toBe("José_García_Resume.pdf");
    });
});

describe("review guards", () => {
    const work = (over: Partial<WorkExperience> = {}): WorkExperience => ({
        id: "w1", title: "Engineer", company: "Co", startDate: "2020-01-01", endDate: "Present",
        description: "Grew revenue by 2 percent in first year", hidden: [], isSelected: true, tags: [], tagsHash: null, ...over,
    } as WorkExperience);

    it("drops rewrites that amplify a known digit beyond its occurrences", () => {
        const input = reviewInputOf("workExperience", work());
        const out = parseReviewReply(
            { reviews: [{ id: "w1", score: 5, flags: [], comment: "", suggestions: [{ field: "description", current: "Grew revenue by 2 percent in first year", proposed: "Grew revenue by 2 percent, from 2 to 2 million in first year", reason: "" }] }] },
            [input],
        );
        expect(out.w1.suggestions).toHaveLength(0);
    });
    it("drops invented outcomes in profile rewrites too", () => {
        const p = { ...emptyResumeData().personalInfo, summary: "Engineer with 2 years of experience" };
        const input = profileReviewInput(p);
        const out = parseReviewReply(
            { reviews: [{ id: "profile", score: 5, flags: [], comment: "", suggestions: [{ field: "summary", current: "Engineer with 2 years of experience", proposed: "Engineer who improved revenue and delivered savings across 2 teams", reason: "" }] }] },
            [input],
        );
        expect(out.profile.suggestions).toHaveLength(0);
    });
    it("rewrites only the first of duplicate bullets when accepting a suggestion", () => {
        const item = work({ description: "Led team\nLed team\nOther work" });
        const patch = applySuggestionPatch("workExperience", item, { id: "s", field: "description", current: "Led team", proposed: "Led the whole team", reason: "" } as never);
        expect(patch?.description).toBe("Led the whole team\nLed team\nOther work");
    });
    it("does not surface emptied items in low-score action items", () => {
        const emptied = work({ title: "", company: "", description: "" });
        const mkReview = (hash: string) => ({ score: 2, flags: [], comment: "", suggestions: [], dismissed: [], reviewHash: hash, briefHash: null, reviewedAt: null }) as never;
        const d: ResumeData = { ...emptyResumeData(), workExperience: [emptied] };
        expect(lowScoreItems(d, { w1: mkReview(contentHashOf("workExperience", emptied)) }, null)).toEqual([]);
        const filled = work();
        const filledReview = mkReview(contentHashOf("workExperience", filled));
        expect(lowScoreItems({ ...emptyResumeData(), workExperience: [filled] }, { w1: filledReview }, null)).toHaveLength(1);
    });
});

describe("tag aggregation", () => {
    it("attributes a tag to its majority kind, not the first carrier's", () => {
        const tag = (kind: "language" | "tool-platform") => ({ name: "go", display: "Go", kind });
        const item = (id: string, kind: "language" | "tool-platform"): WorkExperience => ({
            id, title: "Eng", company: "Co", startDate: "2020-01-01", endDate: "Present", description: "",
            hidden: [], isSelected: true, tags: [tag(kind)], tagsHash: null,
        } as WorkExperience);
        const d: ResumeData = { ...emptyResumeData(), workExperience: [item("a", "language"), item("b", "tool-platform"), item("c", "tool-platform")] };
        const weights = aggregateTags(d, { selectedOnly: true });
        expect(weights.find(w => w.name === "go")).toMatchObject({ kind: "tool-platform", weight: 3 });
        expect(kindTotals(weights)["tool-platform"]).toBe(3);
    });
});

describe("guest draft sanitising", () => {
    it("degrades corrupt stored drafts to empty instead of poisoning /start", () => {
        expect(sanitizeGuestDraft({ v: 1, resume: {}, source: "upload", job: { requirements: "nope" } }).resume).toBeNull();
        expect(sanitizeGuestDraft({ v: 1, resume: "abc" }).resume).toBeNull();
        expect(sanitizeGuestDraft(null).job).toBeNull();
        const ok = sanitizeGuestDraft({ v: 1, step: "bogus", source: "upload", resume: { personalInfo: { firstName: "Ada" } }, job: { title: "RN", company: "", jdText: "x", requirements: [{ name: "rn", display: "RN", kind: "credential" }, "junk", { name: 5 }] } });
        expect(ok.step).toBe("import");
        expect(ok.resume?.personalInfo.firstName).toBe("Ada");
        expect(ok.job?.requirements).toHaveLength(1);
    });
});

describe("contact normalisation", () => {
    it("accepts locale-prefixed and unicode LinkedIn URLs", () => {
        expect(normalizeLinkedIn("https://www.de.linkedin.com/in/john-doe").slug).toBe("john-doe");
        expect(normalizeLinkedIn("https://linkedin.com/in/josé-garcía").slug).toBe("josé-garcía");
        expect(normalizeLinkedIn("josé-garcía").slug).toBe("josé-garcía");
        expect(normalizeLinkedIn("https://linkedin.com/company/acme").slug).toBeNull();
    });
});

describe("recommendSelection weights and caps", () => {
    const work = (id: string, tagName: string, kind: string): WorkExperience => ({
        id, title: id, company: "Co", startDate: "2025-01-01", endDate: "Present", description: "",
        hidden: [], isSelected: false, tags: [{ name: tagName, display: tagName, kind }], tagsHash: null,
    } as unknown as WorkExperience);
    const req = (name: string, over: Partial<Requirement>): Requirement => ({
        name, display: name, kind: "tool-platform", importance: "must", yearsMin: null, satisfiedBy: [], evidence: [], reason: "", semantic: [], ...over,
    });

    it("ranks a hard nice-to-have above a soft must-have for the last slot (scorer weights)", () => {
        const d: ResumeData = { ...emptyResumeData(), workExperience: [work("soft", "communication", "soft-skill"), work("hard", "go", "tool-platform")] };
        const caps = Object.fromEntries(RESUME_LIST_KEYS.map(k => [k, k === "workExperience" ? 1 : null])) as Record<ResumeListKey, number | null>;
        const rec = recommendSelection(
            [req("communication", { kind: "soft-skill" }), req("go", { importance: "nice" })],
            d, caps, { now: NOW },
        );
        expect(rec.chosen.has("hard")).toBe(true);
        expect(rec.chosen.has("soft")).toBe(false);
    });

    it("respects an explicit cap of 0 for forced skills/education inclusion", () => {
        const tag = { name: "go", display: "Go", kind: "tool-platform" as const };
        const d: ResumeData = {
            ...emptyResumeData(),
            skills: [{ id: "s1", category: "Tech", items: "Go", hidden: [], isSelected: false, tags: [tag], tagsHash: null } as ResumeData["skills"][number]],
            education: [{ id: "e1", degree: "BSc", institution: "Uni", startDate: "2010-01-01", endDate: "2014-01-01", gpa: "", minor: "", details: "", isSelected: false, tags: [tag], tagsHash: null } as ResumeData["education"][number]],
        };
        const caps = Object.fromEntries(RESUME_LIST_KEYS.map(k => [k, (k === "skills" || k === "education") ? 0 : null])) as Record<ResumeListKey, number | null>;
        const rec = recommendSelection([req("go", {})], d, caps, { now: NOW });
        expect(rec.chosen.has("s1")).toBe(false);
        expect(rec.chosen.has("e1")).toBe(false);
    });
});

describe("tailor warnings and trimming", () => {
    const decision = (over: Record<string, unknown>) => ({
        id: "x", section: "workExperience", label: "X", include: true, locked: false, hard: [], soft: [],
        hardKeys: [], source: "tagging", reason: "", recency: "2024-01-01", ...over,
    });
    const plan = (items: unknown[]): TailorPlan => ({ items, hidden: {}, hiddenReasons: {}, protectedKeys: {}, protectedBy: {} } as unknown as TailorPlan);

    it("does not claim 'nothing else covers it' when a semantic hit covers the hard requirement", () => {
        const locked = decision({ id: "locked", locked: true, hard: ["Go"], hardKeys: ["go"] });
        const other = decision({ id: "other" });
        const resume: ResumeData = {
            ...emptyResumeData(),
            workExperience: [
                { id: "locked", title: "Eng", company: "Co", startDate: "2020-01-01", endDate: "Present", description: "", hidden: [], isSelected: true, tags: [], tagsHash: null } as WorkExperience,
                { id: "other", title: "Eng2", company: "Co", startDate: "2021-01-01", endDate: "Present", description: "", hidden: [], isSelected: true, tags: [], tagsHash: null } as WorkExperience,
            ],
        };
        const req: Requirement = {
            name: "go", display: "Go", kind: "tool-platform", importance: "must", yearsMin: null, satisfiedBy: [], evidence: [], reason: "",
            semantic: [{ itemId: "other", bullet: null, p: 0.95, quote: "", reranked: true, confirmed: null }],
        };
        const sel: TailorSelection = { include: { locked: false, other: true }, hidden: {} };
        const warnings = overrideWarnings(plan([locked, other]), sel, resume, [req]);
        expect(warnings.items.locked).toContain("still cover");
        expect(warnings.items.locked).not.toContain("Nothing else");
    });

    it("includes skills categories as trim steps when they alone can overflow the page", () => {
        const skillsDecision = decision({ id: "s1", section: "skills" });
        const resume: ResumeData = { ...emptyResumeData(), skills: [{ id: "s1", category: "Tech", items: "Go, Rust", hidden: [], isSelected: true, tags: [], tagsHash: null } as ResumeData["skills"][number]] };
        const sel: TailorSelection = { include: { s1: true }, hidden: {} };
        const steps = trimSteps(plan([skillsDecision]), sel, resume);
        expect(steps).toContainEqual({ kind: "item", id: "s1" });
    });
});

describe("limits", () => {
    it("caps section/expires and tag strings that used to pass through unbounded", () => {
        const data = emptyResumeData();
        data.custom = [{
            id: "c1", section: "x".repeat(5000), title: "T", subtitle: "", startDate: "", endDate: "",
            description: "", hidden: [], isSelected: true,
            tags: [{ name: "n".repeat(1000), display: "d".repeat(1000), kind: "tool-platform" }], tagsHash: null,
        } as unknown as CustomEntry];
        data.certifications = [{
            id: "cert1", name: "CPA", issuer: "State", year: "2020", credentialId: "x".repeat(2000),
            expires: "2".repeat(100), isSelected: true, tags: [], tagsHash: null,
        } as unknown as ResumeData["certifications"][number]];
        const clamped = clampResumeData(data);
        expect(clamped.custom[0].section.length).toBe(300);
        expect(clamped.custom[0].tags[0].name.length).toBe(300);
        expect(clamped.custom[0].tags[0].display.length).toBe(300);
        expect(clamped.certifications[0].credentialId.length).toBe(300);
        expect(clamped.certifications[0].expires.length).toBe(16);
    });
});
