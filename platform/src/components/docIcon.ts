import {
  BookOpenText,
  CalendarDays,
  ChartNoAxesCombined,
  ClipboardList,
  FilePen,
  FileSignature,
  FileText,
  Gift,
  IdCard,
  Mail,
  Megaphone,
  Newspaper,
  Presentation,
  Receipt,
  ReceiptText,
  ScrollText,
  Ticket,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";

/**
 * One metaphor per document type (spec 5), picked from its id / label, so plan rows are told apart at a glance.
 * Every common type has its own glyph; only an unknown type falls back to the neutral page.
 */
export function docIcon(idOrLabel: string): LucideIcon {
  const k = idOrLabel.toLowerCase();
  if (/mail|signature|newsletter/.test(k)) return Mail;
  if (/business.?card|badge/.test(k)) return IdCard;
  if (/pitch|investor|sales.?deck/.test(k)) return ChartNoAxesCombined;
  if (/deck|presentation|slide/.test(k)) return Presentation;
  if (/invoice|receipt/.test(k)) return Receipt;
  if (/order/.test(k)) return ClipboardList;
  if (/offer|quote|estimate/.test(k)) return ReceiptText;
  if (/letter/.test(k)) return FileSignature;
  if (/agreement|terms|contract|policy/.test(k)) return ScrollText;
  if (/proposal/.test(k)) return FilePen;
  if (/social|post|instagram|linkedin|ad\b|campaign/.test(k)) return Megaphone;
  if (/voucher|gift|coupon/.test(k)) return Gift;
  if (/menu/.test(k)) return UtensilsCrossed;
  if (/ticket|event|invitation/.test(k)) return Ticket;
  if (/calendar|schedule|agenda/.test(k)) return CalendarDays;
  if (/report|whitepaper|guide|manual|handbook|catalog/.test(k)) return BookOpenText;
  if (/one.?pager|flyer|brochure|sheet|poster/.test(k)) return Newspaper;
  return FileText;
}
