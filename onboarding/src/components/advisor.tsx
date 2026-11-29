"use client";

// The brand advisor card (docs/plans/brand-advisor.md, step 1b): what was found in words, three directions drawn
// as the sample slide around the company's own logo and colour, and a way to say "not now". A pick is recorded and
// becomes the starting point in the next version; it changes no field of the brand file.
// Everything on the tiles is computed in the browser from the session: no model, no request.

import { useMemo } from "react";
import type { Session } from "@/lib/types";
import { constraintsOf, directionsFor, themeOf } from "@/lib/advisor/directions";
import { foundSentence, missingSentence } from "@/lib/advisor/thin";
import { Slide, themeFromSession } from "./proof";

export function AdvisorCard(props: {
  session: Session;
  busy: boolean;
  onStart: () => void;
  onDecline: () => void;
  onPick: (key: "A" | "B" | "C") => void;
}) {
  const { session } = props;
  const a = session.advisor;
  const logo = themeFromSession(session).logo;
  const name = session.company?.name ?? "Your company";
  const directions = useMemo(() => directionsFor(session), [session]);
  const constraints = useMemo(() => constraintsOf(session), [session]);
  if (!a) return null;

  const showing = a.state === "asking" || a.state === "picked";
  const pick = a.state === "picked" ? a.answers?.[a.answers.length - 1] : undefined;
  const pickedName = pick ? directions.find((d) => d.id === pick.choice)?.name : undefined;

  return (
    <section className={`card ${showing && !pick ? "now" : "past"}`} aria-label="Brand advisor">
      <header>
        <h2>Help with your brand</h2>
      </header>
      <p>
        {foundSentence(a.thin)} {missingSentence(a.thin)}
      </p>

      {(a.state === "offered" || a.state === "declined") && (
        <>
          <p className="hint">
            {a.state === "offered"
              ? "I can show you three directions, and you tell me which is more you. What I found in your own material stays as it is."
              : "You said not now. The offer stays open."}
          </p>
          <div className="row">
            <button className="primary" disabled={props.busy} onClick={props.onStart}>
              {a.state === "offered" ? "Yes, show me three directions" : "Show me three directions"}
            </button>
            {a.state === "offered" && (
              <button disabled={props.busy} onClick={props.onDecline}>
                Not now
              </button>
            )}
          </div>
        </>
      )}

      {showing && (
        <>
          <p className="hint">These are suggestions, not things I measured. Which one is more you?</p>
          <div className="tiles">
            {directions.map((d) => {
              const theme = themeOf(d, constraints, { name, logo });
              const chosen = pick?.choice === d.id;
              return (
                <button
                  key={d.id}
                  className="opt tile"
                  aria-pressed={chosen}
                  disabled={props.busy}
                  onClick={() => props.onPick(d.key)}
                >
                  <b>
                    {d.key} · {d.name}
                  </b>
                  <Slide theme={theme} copy={{ headline: d.name, body: d.line, caption: `Direction ${d.key}`, stat: "a number in the accent colour" }} />
                  <span className="hint">{d.line}</span>
                </button>
              );
            })}
          </div>
          {pick && (
            <p className="note" role="status">
              <b>Recorded: {pick.key}, {pickedName}.</b> It is in your brand file, and in the next version it becomes your starting point. Nothing in your brand file&rsquo;s colours
              or typefaces has changed. You can pick another one.
            </p>
          )}
          <div className="row end">
            <button disabled={props.busy} onClick={props.onDecline}>
              Not now
            </button>
          </div>
        </>
      )}
    </section>
  );
}
