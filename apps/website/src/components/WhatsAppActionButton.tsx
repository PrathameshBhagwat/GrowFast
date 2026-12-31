import { MessageCircle } from 'lucide-react';
import { buildWhatsAppEnquiryUrl } from '../config/siteConfig';

interface WhatsAppActionButtonProps {
  message?: string;
  label?: string;
  unavailableLabel?: string;
  variant?: 'primary' | 'secondary' | 'subtle';
  className?: string;
  showUnavailableNote?: boolean;
}

export function WhatsAppActionButton({
  message,
  label = 'WhatsApp Enquiry',
  unavailableLabel = 'WhatsApp Coming Soon',
  variant = 'primary',
  className = '',
  showUnavailableNote = false,
}: WhatsAppActionButtonProps) {
  const href = buildWhatsAppEnquiryUrl(message);

  const variantClasses: Record<NonNullable<WhatsAppActionButtonProps['variant']>, string> = {
    primary:
      'bg-navy-900 text-white hover:bg-navy-800 border border-navy-900 shadow-sm disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:shadow-none',
    secondary:
      'bg-white text-navy-900 hover:bg-navy-50 border border-slate-300 disabled:bg-slate-50 disabled:text-slate-500 disabled:border-slate-200',
    subtle:
      'bg-sky-mist text-navy-900 hover:bg-navy-100 border border-navy-100 disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200',
  };

  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition-colors ${variantClasses[variant]} ${className}`}
      >
        <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </a>
    );
  }

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled
        aria-disabled="true"
        title="WhatsApp contact coming soon"
        className={`inline-flex min-h-11 cursor-not-allowed items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 py-2.5 text-sm font-semibold ${variantClasses[variant]} ${className}`}
      >
        <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{unavailableLabel}</span>
      </button>
      {showUnavailableNote && (
        <span className="text-xs text-slate-500">WhatsApp contact coming soon.</span>
      )}
    </div>
  );
}
