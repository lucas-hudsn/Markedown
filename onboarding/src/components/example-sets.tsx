"use client";

// One click instead of the file dialog: the example set in local-examples/ that belongs to this company.
// The documents are read from this laptop's disk, one after the other; the set's web pages are a second,
// smaller click. A set is one company's real material, so no other company is offered it: before, a click
// on "Zalando" in a bakery's session put Zalando's PDFs into the bakery's brand file.

import { isSetOfCompany } from "@/lib/example-match";
import { sourceKey } from "@/lib/source-input";
import type { ExampleInfo, Session } from "@/lib/types";
import { FileStack, GlyphText, Plus } from "./icons";

/** "https://x.com/y (how to get there)" becomes a link and the words after it; anything else stays text. */
function WhereFrom({ text }: { text: string }) {
  const m = /^(https?:\/\/\S+)\s*(.*)$/.exec(text);
  if (!m) return <>{text}</>;
  return (
    <>
      <a href={m[1]} target="_blank" rel="noreferrer">
        {m[1].replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}
      </a>
      {m[2] ? ` ${m[2]}` : ""}
    </>
  );
}

export function ExampleSets(props: { sets: ExampleInfo[]; session: Session; busy: boolean; onSet: (id: string) => void; onPages: (id: string) => void }) {
  const { files, company } = props.session;
  const names = new Set(files.filter((f) => f.kind !== "web").map((f) => f.name));
  const urls = new Set(files.flatMap((f) => (f.url ? [sourceKey(f.url)] : [])));
  const sets = props.sets.filter((s) => (s.files.length || s.urls.length) && isSetOfCompany(company?.name, s));
  if (!sets.length) return null;
  return (
    <div className="sets">
      {sets.map((s) => {
        const here = s.files.filter((f) => f.present);
        const gone = s.files.filter((f) => !f.present);
        const todo = here.filter((f) => !names.has(f.name));
        const pages = s.urls.filter((u) => !urls.has(sourceKey(u)));
        const noun = (n: number) => `${s.files.every((f) => /\.pdf$/i.test(f.name)) ? "PDF" : "file"}${n === 1 ? "" : "s"}`;
        return (
          <div key={s.id}>
            <p className="hint">
              {here.length
                ? `Or one click: the ${s.name} example documents on this laptop.`
                : s.files.length
                  ? `There is a ${s.name} example set, but its ${s.files.length} ${noun(s.files.length)} ${s.files.length === 1 ? "is" : "are"} not on this laptop.`
                  : `Or one click: the ${s.name} example pages.`}
            </p>
            <div className="row center">
              <span className="set">
                {here.length > 0 && (
                  // a raised button while there is something to take in; once all of it is in, a green "done" pill
                  <button className={todo.length ? "" : "set-done"} disabled={props.busy || !todo.length} onClick={() => props.onSet(s.id)} title={here.map((f) => f.name).join("\n")}>
                    {todo.length > 0 && <FileStack size={14} stroke={1.1} />}
                    <GlyphText text={`${s.name} · ${!todo.length ? `${here.length} ${noun(here.length)} in ✓` : `${gone.length ? `${here.length} of ${s.files.length}` : here.length} ${noun(s.files.length)}`}`} />
                  </button>
                )}
                {pages.length > 0 && (
                  <button className="link" disabled={props.busy} onClick={() => props.onPages(s.id)} title={pages.map(sourceKey).join("\n")}>
                    {here.length ? (
                      <>
                        <Plus size={14} />
                        <span className="sr-only">+</span>
                      </>
                    ) : (
                      "Read"
                    )}{" "}
                    {pages.length === 1 ? "its web page" : `its ${pages.length} web pages`}
                    {here.length ? "" : " instead"}
                  </button>
                )}
              </span>
            </div>
            {gone.length > 0 && (
              <>
                <p className="hint">
                  {here.length ? `${gone.length} ${noun(gone.length)} of the set ${gone.length === 1 ? "is" : "are"} missing here. ` : ""}
                  What still works: {pages.length ? "the set's web pages, " : ""}files of your own, the list of web pages below{props.session.step === "upload" ? ", or going on without" : ""}.
                </p>
                <details className="set-missing">
                  <summary>
                    Where the missing {noun(gone.length)} {gone.length === 1 ? "comes" : "come"} from
                  </summary>
                  <ul>
                    {gone.map((f) => (
                      <li key={f.path}>
                        <code>
                          local-examples/{s.id}/{f.path}
                        </code>
                        {f.get_it_from ? (
                          <>
                            {" "}
                            — <WhereFrom text={f.get_it_from} />
                          </>
                        ) : (
                          " — example.json does not say where it comes from"
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
