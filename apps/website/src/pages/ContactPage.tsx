import { useState, type FormEvent } from 'react';
import { Clock, Info, Mail, MapPin, Phone } from 'lucide-react';
import { SeoHead } from '../components/SeoHead';
import { WhatsAppActionButton } from '../components/WhatsAppActionButton';
import { PUBLIC_SERVICES } from '../config/catalogContent';
import {
  BRANCH_LOCATIONS,
  SITE_CONFIG,
  hasConfiguredEmail,
  hasConfiguredPhone,
  hasConfiguredWhatsApp,
  hasEnquirySubmissionBackend,
} from '../config/siteConfig';

interface FormState {
  name: string;
  phone: string;
  email: string;
  branch: string;
  service: string;
  message: string;
  companyWebsiteHoneypot: string;
}

type FormErrors = Partial<Record<keyof FormState, string>>;

const INITIAL_FORM: FormState = {
  name: '',
  phone: '',
  email: '',
  branch: 'Charoli',
  service: 'General Enquiry',
  message: '',
  companyWebsiteHoneypot: '',
};

export function validateEnquiryForm(values: FormState): FormErrors {
  const errors: FormErrors = {};
  if (values.name.trim().length < 2) {
    errors.name = 'Please enter your name (at least 2 characters).';
  }
  const phoneDigits = values.phone.replace(/\D/g, '');
  if (phoneDigits.length < 10 || phoneDigits.length > 15) {
    errors.phone = 'Please enter a valid 10 to 15 digit phone number.';
  }
  if (values.email.trim()) {
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(values.email.trim())) {
      errors.email = 'Please enter a valid email address or leave this field blank.';
    }
  }
  if (values.message.trim().length < 10) {
    errors.message =
      'Please share a brief note about your garment or service enquiry (10+ characters).';
  }
  return errors;
}

export function ContactPage() {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [errors, setErrors] = useState<FormErrors>({});
  const [submissionNotice, setSubmissionNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const canSubmitRemotely = hasEnquirySubmissionBackend();
  const phoneReady = hasConfiguredPhone();
  const whatsappReady = hasConfiguredWhatsApp();
  const emailReady = hasConfiguredEmail();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmissionNotice(null);

    if (form.companyWebsiteHoneypot.trim() !== '') {
      return;
    }

    const validationErrors = validateEnquiryForm(form);
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      return;
    }

    if (!canSubmitRemotely) {
      setSubmissionNotice(
        'Direct web enquiry submission is currently offline while Super Laundry and DryClean finalizes its official email and WhatsApp channels. No enquiry has been submitted.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(SITE_CONFIG.enquirySubmissionEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          phone: form.phone.trim(),
          email: form.email.trim() || undefined,
          branch: form.branch,
          service: form.service,
          message: form.message.trim(),
        }),
      });
      if (!response.ok) {
        throw new Error(`Submission returned HTTP ${response.status}`);
      }
      setForm(INITIAL_FORM);
      setSubmissionNotice('Your enquiry was received by the Super Laundry and DryClean team.');
    } catch {
      setSubmissionNotice(
        'We could not deliver your enquiry at this moment. Please try again later or visit a branch counter.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <SeoHead
        title="Contact Us | Super Laundry and DryClean"
        description="Contact Super Laundry and DryClean services. View Charoli and Alephata branch hours (9:00 AM to 8:00 PM) and enquiry channels."
        canonicalPath="/contact"
      />

      <section className="border-b border-slate-200/80 bg-navy-50/70 py-14 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-semibold tracking-[0.18em] text-sky-brand uppercase">
              Contact Super Laundry and DryClean
            </p>
            <h1 className="font-serif text-4xl leading-tight font-semibold text-navy-950 sm:text-5xl">
              Get in Touch With Our Team.
            </h1>
            <p className="text-base leading-relaxed text-slate-600 sm:text-lg">
              Visit our Charoli or Alephata garment-care counters between 9:00 AM and 8:00 PM, or
              check official WhatsApp and business email availability below.
            </p>
          </div>
        </div>
      </section>

      <section className="py-14 sm:py-20">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
          {/* Contact Channels & Branches */}
          <div className="space-y-6 lg:col-span-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-3">
              <h2 className="text-lg font-bold text-navy-950">Business Phone</h2>
              {phoneReady ? (
                <p className="flex items-center gap-2 text-sm text-navy-900">
                  <Phone className="h-4 w-4 text-sky-brand" aria-hidden="true" />
                  <a
                    href={`tel:${SITE_CONFIG.businessPhoneNumber.replace(/\s+/g, '')}`}
                    className="font-medium underline underline-offset-4 hover:text-sky-brand"
                  >
                    {SITE_CONFIG.businessPhoneNumber}
                  </a>
                </p>
              ) : (
                <div className="flex items-start gap-2.5 rounded-xl bg-navy-50/70 p-3.5 text-sm text-slate-600">
                  <Phone className="mt-0.5 h-4 w-4 shrink-0 text-sky-brand" aria-hidden="true" />
                  <p>
                    Business phone contact coming soon. Official line will appear here once
                    published.
                  </p>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <h2 className="text-lg font-bold text-navy-950">Official WhatsApp Contact</h2>
              {whatsappReady ? (
                <p className="text-sm text-slate-600">
                  Message our official WhatsApp Business line for service questions.
                </p>
              ) : (
                <p className="text-sm text-slate-600">
                  WhatsApp contact coming soon. The official Super Laundry and DryClean business
                  number is intentionally left unpublished until verified.
                </p>
              )}
              <WhatsAppActionButton
                variant="primary"
                label="Message on WhatsApp"
                unavailableLabel="WhatsApp Contact Coming Soon"
                message="Hello Super Laundry and DryClean, I would like to enquire about your laundry and dry-cleaning services."
                showUnavailableNote
              />
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-3">
              <h2 className="text-lg font-bold text-navy-950">Business Email</h2>
              {emailReady ? (
                <div className="space-y-2 text-sm">
                  {SITE_CONFIG.businessEmailInfo && (
                    <p className="flex items-center gap-2 text-navy-900">
                      <Mail className="h-4 w-4 text-sky-brand" aria-hidden="true" />
                      <a
                        href={`mailto:${SITE_CONFIG.businessEmailInfo}`}
                        className="font-medium underline underline-offset-4 hover:text-sky-brand"
                      >
                        {SITE_CONFIG.businessEmailInfo}
                      </a>
                    </p>
                  )}
                  {SITE_CONFIG.businessEmailSupport && (
                    <p className="flex items-center gap-2 text-navy-900">
                      <Mail className="h-4 w-4 text-sky-brand" aria-hidden="true" />
                      <a
                        href={`mailto:${SITE_CONFIG.businessEmailSupport}`}
                        className="font-medium underline underline-offset-4 hover:text-sky-brand"
                      >
                        {SITE_CONFIG.businessEmailSupport}
                      </a>
                    </p>
                  )}
                </div>
              ) : (
                <div className="flex items-start gap-2.5 rounded-xl bg-navy-50/70 p-3.5 text-sm text-slate-600">
                  <Mail className="mt-0.5 h-4 w-4 shrink-0 text-sky-brand" aria-hidden="true" />
                  <p>
                    Business email hosting for <strong>superdrycleaning.com</strong> is currently
                    awaiting setup. Live inboxes will appear here once verified.
                  </p>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-navy-50/50 p-6 space-y-4">
              <h2 className="text-lg font-bold text-navy-950">Branch Operating Hours</h2>
              <div className="space-y-4">
                {BRANCH_LOCATIONS.map((branch) => (
                  <div
                    key={branch.slug}
                    className="space-y-1.5 border-b border-slate-200/80 pb-4 last:border-b-0 last:pb-0 text-sm"
                  >
                    <p className="font-semibold text-navy-950">{branch.displayName}</p>
                    <p className="flex items-center gap-2 text-slate-600">
                      <MapPin className="h-4 w-4 shrink-0 text-sky-brand" aria-hidden="true" />
                      <span>{branch.locality}</span>
                    </p>
                    <p className="flex items-center gap-2 text-slate-700">
                      <Clock className="h-4 w-4 shrink-0 text-sky-brand" aria-hidden="true" />
                      <span>{branch.openingHoursDisplay}</span>
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Enquiry Form */}
          <div className="lg:col-span-7">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
              <div className="space-y-2 border-b border-slate-100 pb-6">
                <h2 className="font-serif text-2xl font-semibold text-navy-950">
                  Customer Enquiry Form
                </h2>
                <p className="text-sm text-slate-600">
                  Check service details or prepare your question for our team.
                </p>
              </div>

              {!canSubmitRemotely && (
                <div
                  role="status"
                  className="mt-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-950"
                >
                  <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-semibold">Online enquiry submission is not active yet</p>
                    <p className="text-xs leading-relaxed text-amber-900">
                      Super Laundry and DryClean’s public company website does not currently have an
                      approved live submission endpoint connected. Submitting is disabled until
                      email hosting or WhatsApp is active so no customer message is lost or
                      misrepresented as sent.
                    </p>
                  </div>
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5">
                {/* Spam trap honeypot */}
                <div className="hidden" aria-hidden="true">
                  <label htmlFor="company-website-field">Leave blank</label>
                  <input
                    id="company-website-field"
                    name="companyWebsiteHoneypot"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={form.companyWebsiteHoneypot}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, companyWebsiteHoneypot: e.target.value }))
                    }
                  />
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="enquiry-name"
                      className="block text-sm font-semibold text-navy-950"
                    >
                      Customer Name <span className="text-sky-brand">*</span>
                    </label>
                    <input
                      id="enquiry-name"
                      name="name"
                      type="text"
                      required
                      value={form.name}
                      onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="Your full name"
                      className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-navy-950 placeholder:text-slate-400"
                    />
                    {errors.name && (
                      <p className="mt-1 text-xs font-medium text-red-700">{errors.name}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="enquiry-phone"
                      className="block text-sm font-semibold text-navy-950"
                    >
                      Phone Number <span className="text-sky-brand">*</span>
                    </label>
                    <input
                      id="enquiry-phone"
                      name="phone"
                      type="tel"
                      required
                      value={form.phone}
                      onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value }))}
                      placeholder="10-digit mobile number"
                      className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-navy-950 placeholder:text-slate-400"
                    />
                    {errors.phone && (
                      <p className="mt-1 text-xs font-medium text-red-700">{errors.phone}</p>
                    )}
                  </div>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="enquiry-email"
                      className="block text-sm font-semibold text-navy-950"
                    >
                      Email <span className="font-normal text-slate-500">(optional)</span>
                    </label>
                    <input
                      id="enquiry-email"
                      name="email"
                      type="email"
                      value={form.email}
                      onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
                      placeholder="you@example.com"
                      className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-navy-950 placeholder:text-slate-400"
                    />
                    {errors.email && (
                      <p className="mt-1 text-xs font-medium text-red-700">{errors.email}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="enquiry-branch"
                      className="block text-sm font-semibold text-navy-950"
                    >
                      Preferred Branch
                    </label>
                    <select
                      id="enquiry-branch"
                      name="branch"
                      value={form.branch}
                      onChange={(e) => setForm((prev) => ({ ...prev, branch: e.target.value }))}
                      className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-navy-950"
                    >
                      {BRANCH_LOCATIONS.map((branch) => (
                        <option key={branch.slug} value={branch.shortName}>
                          {branch.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="enquiry-service"
                    className="block text-sm font-semibold text-navy-950"
                  >
                    Service Interest
                  </label>
                  <select
                    id="enquiry-service"
                    name="service"
                    value={form.service}
                    onChange={(e) => setForm((prev) => ({ ...prev, service: e.target.value }))}
                    className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-navy-950"
                  >
                    <option value="General Enquiry">General Enquiry</option>
                    {PUBLIC_SERVICES.map((service) => (
                      <option key={service.id} value={service.name}>
                        {service.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="enquiry-message"
                    className="block text-sm font-semibold text-navy-950"
                  >
                    Message <span className="text-sky-brand">*</span>
                  </label>
                  <textarea
                    id="enquiry-message"
                    name="message"
                    rows={4}
                    required
                    value={form.message}
                    onChange={(e) => setForm((prev) => ({ ...prev, message: e.target.value }))}
                    placeholder="Share garment details or questions for our branch counter..."
                    className="mt-1.5 block w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-navy-950 placeholder:text-slate-400"
                  />
                  {errors.message && (
                    <p className="mt-1 text-xs font-medium text-red-700">{errors.message}</p>
                  )}
                </div>

                {submissionNotice && (
                  <div
                    role="status"
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800"
                  >
                    {submissionNotice}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <button
                    type="submit"
                    disabled={!canSubmitRemotely || submitting}
                    aria-disabled={!canSubmitRemotely || submitting}
                    className="inline-flex min-h-12 items-center justify-center rounded-full bg-navy-900 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-navy-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
                  >
                    {canSubmitRemotely
                      ? submitting
                        ? 'Submitting...'
                        : 'Submit Enquiry'
                      : 'Online Submission Unavailable Until Setup Completes'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
