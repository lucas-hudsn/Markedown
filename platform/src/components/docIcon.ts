import {
  ClipboardList,
  FilePen,
  FileSignature,
  FileText,
  Mail,
  Newspaper,
  Presentation,
  Receipt,
  ReceiptText,
  ScrollText,
  type LucideIcon,
} from "lucide-react";

/** One glyph per document type, picked from its id / label, so plan rows are told apart at a glance (icons only). */
export function docIcon(idOrLabel: string): LucideIcon {
  const k = idOrLabel.toLowerCase();
  if (/mail|signature/.test(k)) return Mail;
  if (/deck|presentation|pitch|slide/.test(k)) return Presentation;
  if (/invoice|receipt/.test(k)) return Receipt;
  if (/order/.test(k)) return ClipboardList;
  if (/offer|quote/.test(k)) return ReceiptText;
  if (/letter/.test(k)) return FileSignature;
  if (/agreement|terms|contract|policy/.test(k)) return ScrollText;
  if (/proposal/.test(k)) return FilePen;
  if (/one.?pager|flyer|brochure|sheet/.test(k)) return Newspaper;
  return FileText;
}
