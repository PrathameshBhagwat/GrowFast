import { SeoHead } from '../components/SeoHead';
import { SITE_CONFIG, hasConfiguredEmail, hasConfiguredWhatsApp } from '../config/siteConfig';

export function PrivacyPolicyPage() {
  const emailConfigured = hasConfiguredEmail();
  const whatsappConfigured = hasConfiguredWhatsApp();

  return (
    <>
      <SeoHead
        title="Privacy Policy | Super Laundry and DryClean"
        description="Read how Super Laundry and DryClean collects, uses, and protects customer enquiry information across superdrycleaning.com and our branch counters."
        canonicalPath="/privacy-policy"
      />

      <section className="border-b border-slate-200/80 bg-navy-50/70 py-14 sm:py-18">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <p className="text-xs font-semibold tracking-[0.18em] text-sky-brand uppercase">
            Legal &amp; Privacy
          </p>
          <h1 className="mt-3 font-serif text-4xl font-semibold text-navy-950">Privacy Policy</h1>
          <p className="mt-4 text-sm text-slate-600">
            Applies to the public company website operated at{' '}
            <strong>{SITE_CONFIG.canonicalDomain}</strong> by Super Laundry and DryClean.
          </p>
        </div>
      </section>

      <section className="py-12 sm:py-16">
        <div className="mx-auto max-w-4xl space-y-8 px-4 text-sm leading-relaxed text-slate-700 sm:px-6 sm:text-base lg:px-8">
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs leading-relaxed text-amber-950">
            <strong>Business Review Notice:</strong> This policy template has been prepared for
            business review and final contact-detail confirmation prior to public launch and
            WhatsApp Business onboarding.
          </div>

          <section className="space-y-2.5">
            <h2 className="font-serif text-xl font-semibold text-navy-950">
              1. Information We Collect
            </h2>
            <p>
              When you contact Super Laundry and DryClean at a branch counter or through approved
              customer enquiry channels (once active), we may collect basic contact and service
              details you choose to provide, including:
            </p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>Your name and mobile or telephone number.</li>
              <li>Your email address, if optionally provided during an enquiry.</li>
              <li>
                Selected branch (Charoli or Alephata), service interest, and garment-care notes.
              </li>
            </ul>
            <p>
              This public informational website does not expose internal customer records, order
              histories, or payment data.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-serif text-xl font-semibold text-navy-950">
              2. How Customer Information Is Used
            </h2>
            <p>Super Laundry and DryClean uses customer contact and garment details solely to:</p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>Respond to service enquiries and branch questions.</li>
              <li>Coordinate garment intake, processing, and collection at our branches.</li>
              <li>Share essential order or customer support communications.</li>
            </ul>
            <p>We do not sell or rent customer contact information to third parties.</p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-serif text-xl font-semibold text-navy-950">
              3. Handling Enquiries &amp; Messaging Channels
            </h2>
            <p>
              When official WhatsApp Business or email support channels are active, messages sent to
              Super Laundry and DryClean are handled only by authorized staff responsible for
              responding to customer service requests. Standard infrastructure and
              messaging-provider safeguards apply to those communications.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-serif text-xl font-semibold text-navy-950">
              4. Information Security &amp; Access Controls
            </h2>
            <p>
              Operational customer and order systems are hosted separately from this public website
              and protected by role-based access controls, branch-level authorization, and
              authenticated access for Super Laundry and DryClean staff.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-serif text-xl font-semibold text-navy-950">
              5. Contacting Super Laundry and DryClean Regarding Your Information
            </h2>
            <p>
              To request corrections or removal of enquiry contact information, please visit our
              Charoli or Alephata branch counter during operating hours (9:00 AM to 8:00 PM)
              {emailConfigured &&
                ` or write to ${SITE_CONFIG.businessEmailSupport || SITE_CONFIG.businessEmailInfo}`}
              {whatsappConfigured && ' or reach our official WhatsApp contact'}.
              {!emailConfigured &&
                !whatsappConfigured &&
                ' Official business email and WhatsApp contact details will be published on this page once verified.'}
            </p>
          </section>
        </div>
      </section>
    </>
  );
}
