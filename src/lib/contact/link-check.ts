// src/lib/contact/link-check.ts
// Server-side existence checks for the header links. Deliberately polite:
// - LinkedIn is never fetched (its User Agreement forbids automated access and it answers bots with 999);
//   the caller records a format check only.
// - GitHub goes through the public REST API (api.github.com/users/<name>), which its terms allow.
// - Personal sites get one HEAD (GET fallback) with an honest user agent, 5 s timeout, at most 3 redirects.
//   Every hop resolves DNS through a guard that refuses private / loopback / link-local addresses, so a
//   user-supplied URL can't make the server probe its own network (checked at connect time, which also
//   covers DNS rebinding).

import "server-only";
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import type { LinkStatus } from "./types";

export interface LinkResult { status: LinkStatus; detail: string | null }

const UA = "quikResume-link-check/1.0 (+verifies links on your own résumé)";
const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;

function ipv4Private(ip: string): boolean {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
        || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

/** True for addresses a link check must never connect to. */
export function isPrivateAddress(ip: string): boolean {
    if (net.isIPv4(ip)) return ipv4Private(ip);
    const v = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return ipv4Private(mapped[1]);
    if (v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9")
        || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff")) return true;
    // IPv4-embedded forms Node canonicalises to hex groups: ::ffff:7f00:1 (mapped) and ::7f00:1
    // (IPv4-compatible), where 7f00:0001 is 127.0.0.1. Checking prefixes misses both — expand the
    // address and judge the embedded IPv4 directly.
    const embedded = ipv4FromEmbedded(v);
    return embedded !== null && ipv4Private(embedded);
}

/** Embedded IPv4 of ::ffff:a.b.c.d / ::ffff:xxxx:xxxx / ::a.b.c.d / ::xxxx:xxxx, else null. */
function ipv4FromEmbedded(v: string): string | null {
    const groups = expandIpv6(v);
    if (!groups) return null;
    const zero5 = groups.slice(0, 5).every(g => g === 0);
    const mappedForm = zero5 && groups[5] === 0xffff;
    const compatibleForm = groups.slice(0, 6).every(g => g === 0);
    if (!mappedForm && !compatibleForm) return null;
    const hi = groups[6], lo = groups[7];
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

function expandIpv6(v: string): number[] | null {
    const tail = /:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    let s = v;
    let tailGroups: number[] = [];
    if (tail) {
        const [a, b, c, d] = tail[1].split(".").map(Number);
        if ([a, b, c, d].some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
        tailGroups = [(a << 8) | b, (c << 8) | d];
        s = v.slice(0, tail.index);
        if (s.endsWith(":")) s = s.slice(0, -1);
    }
    const halves = s.split("::");
    if (halves.length > 2) return null;
    const parse = (part: string) => part === "" ? [] : part.split(":").map(g => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : Number.NaN));
    const head = parse(halves[0] ?? "");
    const rest = halves.length === 2 ? parse(halves[1]) : [];
    const all = [...head, ...rest, ...tailGroups];
    if (all.some(Number.isNaN)) return null;
    if (halves.length === 1) return all.length === 8 ? all : null;
    const missing = 8 - all.length;
    if (missing < 0) return null;
    return [...head, ...Array(missing).fill(0), ...rest, ...tailGroups];
}

class BlockedAddress extends Error {
    constructor() { super("blocked address"); this.name = "BlockedAddress"; }
}

const DNS_TIMEOUT_MS = 3000;

const guardedLookup: net.LookupFunction = (hostname, options, callback) => {
    // A total DNS deadline too: an unresponsive resolver must not hold the check hostage until the
    // platform kills the request (dns.lookup's own timeout option isn't typed in @types/node 20).
    let settled = false;
    const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        (callback as (e: Error | null, a: string, f: number) => void)(
            Object.assign(new Error("DNS lookup timed out"), { code: "ETIMEDOUT" }), "", 4,
        );
    }, DNS_TIMEOUT_MS);
    dns.lookup(hostname, { all: true, family: options.family as number | undefined }, (err, addresses) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) return (callback as (e: NodeJS.ErrnoException | null, a: string, f: number) => void)(err, "", 4);
        const list = addresses as dns.LookupAddress[];
        if (list.length === 0 || list.some(a => isPrivateAddress(a.address))) {
            return (callback as (e: Error | null, a: string, f: number) => void)(new BlockedAddress(), "", 4);
        }
        if (options.all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
        (callback as (e: null, a: string, f: number) => void)(null, list[0].address, list[0].family);
    });
};

interface Hop { status: number; location: string | null }

/** Absolute deadline for one whole check (all hops): the per-request socket timeout is only an
 *  inactivity timer, so a server trickling a byte every few seconds would otherwise hold the
 *  check (and, with it, every later save's fire-and-forget re-check) until the platform kills it. */
const CHECK_DEADLINE_MS = 6000;

function request(url: URL, method: "HEAD" | "GET", deadline: number): Promise<Hop> {
    return new Promise((resolve, reject) => {
        const remaining = deadline - Date.now();
        if (remaining <= 0) { reject(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })); return; }
        const lib = url.protocol === "https:" ? https : http;
        const timer = setTimeout(() => req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })), remaining);
        const req = lib.request(url, {
            method,
            lookup: guardedLookup,
            timeout: Math.min(TIMEOUT_MS, remaining),
            headers: { "User-Agent": UA, Accept: "text/html,*/*;q=0.8" },
        }, res => {
            clearTimeout(timer);
            resolve({ status: res.statusCode ?? 0, location: typeof res.headers.location === "string" ? res.headers.location : null });
            // Headers are enough: never download the body.
            res.destroy();
        });
        req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
        req.on("error", err => { clearTimeout(timer); reject(err); });
        req.end();
    });
}

export async function checkWebsite(raw: string): Promise<LinkResult> {
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        return { status: "unverifiable", detail: "Not a valid web address." };
    }
    const deadline = Date.now() + CHECK_DEADLINE_MS;
    try {
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
            // Checked on every hop: Node skips `lookup` for IP literals, and redirects can point anywhere.
            const port = url.port ? Number(url.port) : null;
            if ((url.protocol !== "https:" && url.protocol !== "http:") || (port !== null && port !== 80 && port !== 443)) {
                return { status: "unverifiable", detail: "Only standard web addresses can be checked." };
            }
            const host = url.hostname.replace(/^\[|\]$/g, "");
            if (net.isIP(host) && isPrivateAddress(host)) return { status: "unverifiable", detail: "Private addresses are not checked." };
            let res = await request(url, "HEAD", deadline);
            if (res.status === 403 || res.status === 405 || res.status === 501) res = await request(url, "GET", deadline);
            if (res.status >= 300 && res.status < 400 && res.location) {
                url = new URL(res.location, url);
                continue;
            }
            if (res.status >= 200 && res.status < 300) return { status: "ok", detail: null };
            if (res.status === 404 || res.status === 410) return { status: "not-found", detail: `The page does not exist (HTTP ${res.status}).` };
            return { status: "unverifiable", detail: `The site answered HTTP ${res.status}.` };
        }
        return { status: "unverifiable", detail: "Too many redirects." };
    } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (err instanceof BlockedAddress) return { status: "unverifiable", detail: "Private addresses are not checked." };
        if (code === "ENOTFOUND") return { status: "not-found", detail: "This domain does not exist." };
        if (code === "ETIMEDOUT") return { status: "unverifiable", detail: "The site took too long to answer." };
        return { status: "unverifiable", detail: "The site could not be reached." };
    }
}

export async function checkGitHub(user: string): Promise<LinkResult> {
    const token = process.env.GITHUB_TOKEN;
    try {
        const res = await fetch(`https://api.github.com/users/${encodeURIComponent(user)}`, {
            headers: {
                Accept: "application/vnd.github+json",
                "User-Agent": UA,
                "X-GitHub-Api-Version": "2022-11-28",
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            signal: AbortSignal.timeout(TIMEOUT_MS),
            cache: "no-store",
        });
        if (res.ok) return { status: "ok", detail: null };
        if (res.status === 404) return { status: "not-found", detail: `GitHub has no user named "${user}".` };
        return { status: "unverifiable", detail: res.status === 403 || res.status === 429 ? "GitHub rate limit reached; try again later." : `GitHub answered HTTP ${res.status}.` };
    } catch {
        return { status: "unverifiable", detail: "GitHub could not be reached." };
    }
}
