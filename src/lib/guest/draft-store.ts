// src/lib/guest/draft-store.ts
"use client";

// The signed-out /start funnel keeps everything in this browser (localStorage) until the visitor signs
// in; <GuestClaim> in the dashboard shell then hands it to claimGuestDraft and clears it.

import { createPersistedStore } from "@/lib/ui/persisted-store";
import { withAllSections } from "@/lib/match/resume-body";
import { isSeniority, type Seniority } from "@/lib/match/seniority";
import { clampResumeData } from "@/lib/validation/limits";
import { emptyPersonalInfo, type ResumeData } from "@/types/schema";
import type { Requirement } from "@/lib/match/types";

export interface GuestJob {
    title: string;
    company: string;
    jdText: string;
    requirements: Requirement[];
    seniority?: Seniority | null;
    companyDomain?: string | null;
}

export interface GuestDraft {
    v: 1;
    step: "import" | "profile" | "template" | "job" | "teaser";
    resume: ResumeData | null;
    /** "sample" = the visitor tried a sample résumé (never claimed into their library). */
    source: "upload" | "sample" | null;
    fileName: string;
    field: string;
    role: string;
    job: GuestJob | null;
}

export const EMPTY_GUEST_DRAFT: GuestDraft = { v: 1, step: "import", resume: null, source: null, fileName: "", field: "", role: "", job: null };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * Structural validation of a stored draft. localStorage is user-writable: a corrupt or hand-edited
 * value must degrade to the empty draft, never crash /start forever (the bad value would otherwise
 * stay stored and throw on every load). Unknown shapes fall back field by field.
 */
export function sanitizeGuestDraft(raw: unknown): GuestDraft {
    if (!isObj(raw) || raw.v !== 1) return EMPTY_GUEST_DRAFT;

    let resume: ResumeData | null = null;
    if (isObj(raw.resume) && isObj(raw.resume.personalInfo)) {
        const shaped = withAllSections({ ...raw.resume, personalInfo: { ...emptyPersonalInfo(), ...raw.resume.personalInfo } });
        resume = clampResumeData(shaped as ResumeData);
    }

    let job: GuestJob | null = null;
    if (isObj(raw.job) && Array.isArray(raw.job.requirements)) {
        const requirements = raw.job.requirements.filter(
            (r): r is Requirement => isObj(r) && typeof r.name === "string" && typeof r.display === "string" && typeof r.kind === "string",
        );
        job = {
            title: str(raw.job.title), company: str(raw.job.company), jdText: str(raw.job.jdText),
            requirements,
            seniority: isSeniority(raw.job.seniority) ? raw.job.seniority : null,
            companyDomain: typeof raw.job.companyDomain === "string" ? raw.job.companyDomain : null,
        };
    }

    const step = raw.step;
    return {
        v: 1,
        step: step === "profile" || step === "template" || step === "job" || step === "teaser" ? step : "import",
        resume,
        source: raw.source === "upload" || raw.source === "sample" ? raw.source : null,
        fileName: str(raw.fileName),
        field: str(raw.field),
        role: str(raw.role),
        job,
    };
}

export const guestDraftStore = createPersistedStore<GuestDraft>({
    key: "quikresume.guestDraft",
    storage: "local",
    initial: EMPTY_GUEST_DRAFT,
    deserialize: s => sanitizeGuestDraft(JSON.parse(s)),
});

export const hasClaimableDraft = (d: GuestDraft) => (d.source === "upload" && d.resume !== null) || d.job !== null;
