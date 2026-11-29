// Which example set in local-examples/ belongs to which company. Pure code, shared by the server (which set
// "use the example" may load) and the page (which set buttons are shown). An example set is one company's real
// material: loaded into another company's session it would put that company's colours into the brand file.

const slugOf = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** "Zalando SE" belongs to the set "zalando"; "Zalando Lounge GmbH" too. "Zalandor" does not. */
export function isSetOfCompany(companyName: string | undefined | null, set: { id: string; name?: string | null }): boolean {
  const company = slugOf(companyName ?? "");
  if (!company) return false;
  return [set.id, slugOf(set.name ?? "")].some((n) => !!n && (company === n || company.startsWith(n + "-")));
}
