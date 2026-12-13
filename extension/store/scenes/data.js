// Fictional data for the Chrome Web Store screenshots. Every name, company and address here is made up.
// Each scene gives the side panel's background replies (stub.js) and the page drawn next to it (scene.html).

const JOB = {
    id: "job1", title: "Senior Frontend Engineer", company: "Fernway Health", status: "saved", url: "https://fernway.health/careers/senior-frontend-engineer",
    location: "Toronto, ON · Hybrid", appliedAt: null, variantId: "v1", match: { status: "done", warning: null },
};
const POSTING = {
    url: JOB.url, title: JOB.title, company: JOB.company, location: JOB.location, employmentType: "Full-time",
    description: "", method: "json-ld", site: "fernway.health",
};
const summary = (score, extra = {}) => ({
    job: JOB,
    resume: { kind: "variant", variantId: "v1", name: "Frontend · 2026" },
    score, band: 6, gated: false,
    must: { hit: 6, total: 6 }, nice: { hit: 1, total: 3 },
    subScores: { coverage: 88, ats: 92, years: 100, title: 90, education: 100 },
    missingMust: [],
    whatIf: [
        { display: "GraphQL", importance: "must", gain: 4.6 },
        { display: "Next.js", importance: "nice", gain: 2.1 },
        { display: "Healthcare", importance: "nice", gain: 1.4 },
    ],
    ...extra,
});
const tab = (over = {}) => ({ posting: POSTING, summary: null, save: { phase: "idle" }, notice: null, autofill: null, tailor: null, ...over });

window.SCENES = {
    match: {
        title: "See your match on any job posting",
        sub: "Save a job from LinkedIn, Indeed, Greenhouse, Workday and more. quikResume scores it against your résumé and shows what would raise it.",
        page: "posting", fab: "86", address: "fernway.health/careers/senior-frontend-engineer",
        state: tab({ summary: summary(86) }),
    },
    tailor: {
        title: "Tailor your résumé to the job",
        sub: "Quick tailor picks the items and lines that fit, trims to one page, and lets you tick each change before it saves.",
        page: "posting", fab: "71", address: "fernway.health/careers/senior-frontend-engineer", scrollTo: "Quick tailor",
        state: tab({
            summary: summary(71),
            tailor: {
                phase: "review",
                result: {
                    jobId: "job1", source: { kind: "variant", variantId: "v1", name: "Frontend · 2026" }, before: 71, after: 86, pages: 1,
                    base: { include: {}, hidden: {} },
                    suggestions: [
                        { id: "s1", kind: "item", itemId: "p1", include: true, source: "ai", label: "Design system rebuild", reason: "Shows design systems and Storybook, a must-have in this posting." },
                        { id: "s2", kind: "sub", itemId: "e1", key: "Cut bundle size 38% with route-level code splitting", hide: false, source: "ai", label: "Frontend Developer, Kestrel Apps", reason: "Evidence for web performance and Core Web Vitals." },
                        { id: "s3", kind: "sub", itemId: "e1", key: "Organised the team's quarterly social events", hide: true, source: "trim", label: "Frontend Developer, Kestrel Apps", reason: "Doesn't speak to any requirement; makes room on one page." },
                        { id: "s4", kind: "item", itemId: "e3", include: false, source: "trim", label: "IT Support Intern, Campus Services", reason: "Older and unrelated to this role." },
                    ],
                },
            },
        }),
    },
    autofill: {
        title: "Fill applications in seconds",
        sub: "Auto Fill completes the form from your profile, drafts open questions with AI (dashed outline) and attaches the right résumé. It never submits for you.",
        page: "form", address: "fernway.health/careers/senior-frontend-engineer/apply", scrollTo: "Auto Fill",
        state: tab({
            summary: summary(86),
            autofill: { phase: "complete", filled: 11, drafted: 2, attached: "Jordan_Lee_Frontend.pdf", unmapped: ["Portfolio password", "Preferred interview times"] },
        }),
    },
    save: {
        title: "One click from the job page",
        sub: "A small button appears on supported job boards. Open the panel, save the posting to your Job Tracker and get your match.",
        page: "posting2", fab: "Match", address: "halden.co/jobs/product-designer",
        state: {
            posting: { ...POSTING, url: "https://halden.co/jobs/product-designer", title: "Product Designer", company: "Halden & Co.", location: "Vancouver, BC · Remote" },
            summary: null, save: { phase: "idle" }, notice: null, autofill: null, tailor: null,
        },
    },
    linkedin: {
        title: "Bring in your LinkedIn profile",
        sub: "Start from the Import page. The extension reads your own profile in your browser and hands it to quikResume for you to review.",
        page: "profile", address: "linkedin.com/in/jordan-lee",
        tabUrl: "https://www.linkedin.com/in/jordan-lee/",
        linkedin: { phase: "waiting", id: "li1", url: "https://www.linkedin.com/in/jordan-lee", tabId: 1, error: null },
        state: tab(),
    },
};
