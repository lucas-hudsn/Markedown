// A JSON file shown in the page, in the platform's code-viewer colours: keys, strings, numbers and literals each in
// their own colour (.tok-* in globals.css). Only spans are added around the file's own text, which stays unchanged.

import type { ReactNode } from "react";

// a string (a key when a colon follows it), a number, or true / false / null
const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;
// past this size the file is shown in one colour: thousands of spans would slow the page down for no gain
const MAX = 400_000;

export function JsonText({ text }: { text: string }) {
  if (text.length > MAX) return <>{text}</>;
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const [whole, str, colon, num, lit] = m;
    if (str !== undefined) {
      out.push(
        <span key={at} className={colon ? "tok-key" : "tok-str"}>
          {str}
        </span>,
      );
      if (colon) out.push(colon);
    } else if (num !== undefined) {
      out.push(
        <span key={at} className="tok-num">
          {num}
        </span>,
      );
    } else if (lit !== undefined) {
      out.push(
        <span key={at} className="tok-lit">
          {lit}
        </span>,
      );
    }
    last = at + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}
