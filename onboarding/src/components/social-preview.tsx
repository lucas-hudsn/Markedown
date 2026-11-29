"use client";

// What was taken from a company's Instagram profile, shown under that source in "Your files and pages":
// the profile as Instagram gives it, the pictures of the latest posts with the colours counted in them, and the
// words that were read for the voice. It says how each part counts (src/lib/social/instagram.ts): as social
// content, weaker than a document, and never as a rule. The pictures are the copies stored with the session;
// nothing here loads from Instagram's servers.

import type { SourceFile } from "@/lib/types";

const number = (n: number | null) => (n === null ? "not given" : n.toLocaleString("en-GB"));
const day = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const shortLink = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, "");
const TYPE = { image: "picture", video: "video, shown by its cover", carousel: "carousel, first picture" } as const;

/** The lines in the source's own facts list: a profile has no pages, typefaces or stated values to count. */
export function SocialFacts({ file }: { file: SourceFile }) {
  const s = file.social!;
  return (
    <>
      <li>
        <b>{s.pictures}</b> post {s.pictures === 1 ? "picture" : "pictures"} kept, of {s.posts.length} {s.posts.length === 1 ? "post" : "posts"} read
      </li>
      <li>
        <b>{file.stats.colors}</b> flat {file.stats.colors === 1 ? "colour" : "colours"} counted in their pixels (approximate)
      </li>
      <li>typefaces can&rsquo;t be read from pictures</li>
      <li>
        <b>{s.words.words}</b> words of bio and captions read for your voice
      </li>
    </>
  );
}

export function SocialPreview({ file, sessionId }: { file: SourceFile; sessionId: string }) {
  const s = file.social;
  if (!s) return null;
  const how = s.specimen ? "an invented specimen, not a real account" : s.via === "recording" ? "from a recorded answer" : s.from_cache ? "read through Apify, from the copy kept for 7 days" : "read through Apify";
  return (
    <div className="scan social" aria-label={`What was taken from @${s.handle}`}>
      <div className="scan-head">
        <h4>What was taken from @{s.handle}</h4>
        <span>
          {how}
          {day(s.fetched_at) ? ` · ${day(s.fetched_at)}` : ""}
        </span>
      </div>

      <div className="scan-grid">
        <section>
          <h5>Profile</h5>
          {s.full_name && <p className="social-name">{s.full_name}</p>}
          {s.bio ? <p className="social-bio">{s.bio}</p> : <p className="hint">The profile has no bio.</p>}
          <dl className="facts">
            <dt>Followers</dt>
            <dd>{number(s.followers)}</dd>
            <dt>Following</dt>
            <dd>{number(s.following)}</dd>
            <dt>Posts</dt>
            <dd>
              {number(s.posts_total)}
              {s.posts_total !== null && s.posts.length < s.posts_total ? `, the latest ${s.posts.length} read` : ""}
            </dd>
            {s.category && (
              <>
                <dt>Files itself under</dt>
                <dd>{s.category}</dd>
              </>
            )}
            <dt>Link in the bio</dt>
            <dd>
              {s.external_url ? (
                <a href={s.external_url} target="_blank" rel="noreferrer">
                  {shortLink(s.external_url)}
                </a>
              ) : (
                "none"
              )}
            </dd>
          </dl>
          {s.site_match === "match" && <p className="hint">The link leads to your website, so this is taken to be your account. The page is offered in the list above if it is not read yet.</p>}
          {s.site_match === "other" && (
            <p className="note warn">
              The link does not lead to the website I have for you. Check that this is your account. A source cannot be taken out again yet: if it is someone else&rsquo;s, use &ldquo;Start
              over&rdquo;.
            </p>
          )}
          <p className="hint">The numbers are Instagram&rsquo;s own and are used for nothing.</p>
        </section>

        <section>
          <h5>Post pictures and their colours</h5>
          {s.pictures > 0 ? (
            <div className="social-posts">
              {s.posts.map((p, i) => {
                const thumb = p.thumb !== null ? file.thumbs[p.thumb - 1] : undefined;
                return (
                  <figure key={`${i}-${p.url}`}>
                    {thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/file?sessionId=${sessionId}&name=${thumb}`} alt={`Post ${i + 1} of @${s.handle}`} loading="lazy" />
                    ) : (
                      <div className="social-nopic">no picture kept</div>
                    )}
                    <figcaption>
                      <a href={p.url} target="_blank" rel="noreferrer">
                        Post {i + 1}
                      </a>
                      {day(p.posted_at) ? ` · ${day(p.posted_at)}` : ""} · {TYPE[p.type]}
                      <span className="social-dots">
                        {p.colors.length ? p.colors.map((c) => <i key={c} style={{ background: c }} title={c} />) : thumb ? "no flat colour: a photo" : ""}
                      </span>
                    </figcaption>
                  </figure>
                );
              })}
            </div>
          ) : (
            <p className="hint">No picture could be kept, so this profile adds no colours.</p>
          )}
          <p className="hint">
            Counted in the pixels: a graphic post gives its flat colours, a photo gives none. The values are approximate (Instagram compresses its pictures) and weigh half of what a document
            does.
          </p>
        </section>

        <section>
          <h5>Words read for your voice</h5>
          <dl className="facts">
            <dt>Read</dt>
            <dd>
              {s.bio ? "the bio and " : ""}
              {s.words.captions} {s.words.captions === 1 ? "caption" : "captions"}, {s.words.words} words
            </dd>
            <dt>Speaks of itself in</dt>
            <dd>
              {s.words.about_itself} {s.words.about_itself === 1 ? "sentence" : "sentences"} (&ldquo;we&rdquo;, &ldquo;our&rdquo;): only these are shown to the model
            </dd>
            <dt>Speaks to the reader in</dt>
            <dd>
              {s.words.addresses_reader} of {s.words.captions} captions
            </dd>
            <dt>Asks a question in</dt>
            <dd>{s.words.questions}</dd>
            <dt>Uses emoji in</dt>
            <dd>{s.words.with_emoji}</dd>
          </dl>
          {s.hashtags.length > 0 && (
            <p className="social-tags">
              {s.hashtags.map((h) => (
                <span key={h.tag}>
                  #{h.tag}
                  {h.posts > 1 ? ` ×${h.posts}` : ""}
                </span>
              ))}
            </p>
          )}
          <p className="hint">
            Read without hashtags, names of other accounts, links and emoji. A local model may point at words that say how you sound; each one becomes a question for you in &ldquo;Rules your
            guide states&rdquo; and counts only after your yes. Hashtags are shown and not used.
          </p>
        </section>
      </div>

      {/* the captions as posted: a row of their own under the three columns, so opening them never moves a column */}
      <details className="social-words">
        <summary>The captions as posted</summary>
        <ol>
          {s.posts.map((p, i) => (
            <li key={`${i}-${p.url}`}>{p.caption || <em>no caption</em>}</li>
          ))}
        </ol>
      </details>

      <p className="hint scan-foot">
        How this counts: as social content, not as a brand guide. Nothing a caption says becomes a rule, the colours are evidence weaker than your documents and your website, and the profile
        picture is a logo candidate only if the vision model takes it for your logo; &ldquo;looks right&rdquo; never confirms it.
      </p>
    </div>
  );
}
