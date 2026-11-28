// Which sources get their text read for rules and voice, and why.
//
// Before, one thing decided it: the label a vision model gave the page ("brand guideline"). A wrong label
// failed silently: Zalando's writing style manual was labelled a website and never read. Now a page is also
// read when it sits on a site that has a brand guideline, or when it is a company's own story page.
// Pure code, no model: the label is one reason among several, not the gate.

import type { SourceFile } from "./types";

export type GuideReading = NonNullable<SourceFile["guide_text"]>;

/** Directive sentences a source that nobody called a guide needs before its text is read for rules. */
export const CUES_FOR_UNLABELLED = 6;

const hostOf = (f: SourceFile): string | null => {
  if (f.kind !== "web" || !f.url) return null;
  try {
    return new URL(f.url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

/** A path segment that names a page about the company itself: /about, /our-story, /ueber-uns, /werte … */
const STORY_SEGMENT = /^(?:about(?:-us)?|our-story|story|mission|vision|values|our-values|purpose|who-we-are|philosophy|manifesto|ueber-uns|uber-uns|über-uns|unternehmen|werte|unsere-werte|leitbild|philosophie)$/i;

export function isStoryPage(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return decodeURIComponent(new URL(url).pathname).split("/").filter(Boolean).some((segment) => STORY_SEGMENT.test(segment));
  } catch {
    return false;
  }
}

/** The front page of a site: no path, or only a language ("/en", "/de-de"). */
export function isHomePage(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    const segments = u.pathname.split("/").filter(Boolean);
    return !u.search && (segments.length === 0 || (segments.length === 1 && /^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(segments[0])));
  } catch {
    return false;
  }
}

/**
 * Why this source's text is read, or null if nothing about the source itself says so (the caller may still
 * read it when the text holds enough directive sentences: "cues").
 *   guide       a page of it was labelled a brand guideline
 *   guide-site  a web page on the same host as a page labelled a brand guideline
 *   story       a page about the company itself (about, story, values), for the voice only
 *   social      the bio and captions of a social profile, for the voice only; never for rules
 */
export function guideReadingReason(file: SourceFile, files: SourceFile[]): Exclude<GuideReading, "cues"> | null {
  if (file.read_by === "firecrawl") return null; // a scan's text is the page our own reader already has
  // A social profile's bio and captions are the company's own words, like a story page: read for the voice.
  if (file.kind === "social") return "social";
  const isGuide = (f: SourceFile) => f.labels.some((l) => l.doc_type === "brand-guideline");
  if (isGuide(file)) return "guide";
  const host = hostOf(file);
  const guides = host ? files.filter((f) => f !== file && hostOf(f) === host && isGuide(f)) : [];
  if (guides.length && !isHomePage(file.url)) {
    // A brand portal on a host of its own (brand.zalando.com): every page of it belongs to the guide.
    // A brand kit on the marketing site (telli.com/brand-kit) does not turn that whole site into a guide:
    // there only pages in the same section count. Seen in the telli run, where the front page was read as one.
    const marketingSite = files.some((f) => hostOf(f) === host && !isGuide(f) && isHomePage(f.url));
    const section = (f: SourceFile) => {
      try {
        return new URL(f.url ?? "").pathname.split("/").filter(Boolean)[0] ?? "";
      } catch {
        return "";
      }
    };
    if (!marketingSite || (section(file) && guides.some((g) => section(g) === section(file)))) return "guide-site";
  }
  if (file.kind === "web" && isStoryPage(file.url)) return "story";
  return null;
}
