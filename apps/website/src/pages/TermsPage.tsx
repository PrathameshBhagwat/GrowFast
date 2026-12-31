import { SeoHead } from '../components/SeoHead';
import { SITE_CONFIG } from '../config/siteConfig';

export function TermsPage() {
  return (
    <>
      <SeoHead
        title="Terms & Conditions | Super Laundry and DryClean"
        description="Read the website Terms and Conditions for Super Laundry and DryClean (superdrycleaning.com)."
        canonicalPath="/terms"
      />

      <section className="border-b border-slate-200/80 bg-navy-50/70 py-14 sm:py-18">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <p className="text-xs font-semibold tracking-[0.18em] text-sky-brand uppercase">
            Legal &amp; Terms
          </p>
          <h1 className="mt-3 font-serif text-4xl font-semibold text-navy-950">
            Terms &amp; Conditions
          </h1>
          <p className="mt-4 text-sm text-slate-600">
            Terms governing use of the Super Laundry and DryClean public website at{' '}
            <strong>{SITE_CONFIG.canonicalDomain}</strong>.
          </p>
        </div>
      </section>

      <section className="py-12 sm:py-16">
        <div className="mx-auto max-w-4xl space-y-8 px-4 text-sm leading-relaxed text-slate-700 sm:px-6 sm:text-base lg:px-8">
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs leading-relaxed text-amber-950">
            <strong>Business Review Notice:</strong> These terms are prepared for business owner
            review and confirmation before commercial launch.
          </div>

          <section className="space-y-2.5">
            <h2 className="font-serif text-xl font-semibold text-navy-950">
              1. Informational Purpose of Website
            </h2>
            <p>
              This website provides general information about Super Laundry and DryClean’s laundry,
              dry cleaning, steam ironing, starching, shoe care, and branch operating hours in
              Charoli and Alephata. Content on this website does not constitute an automated service
              quote or binding pickup/delivery commitment.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-serif text-xl font-semibold text-navy-950">
              2. Service Assessment &amp; Branch Availability
            </h2>
            <p>
              All garment care services are assessed at the branch counter based on fabric type,
              construction, stains, and condition. Specific services and item pricing may vary by
              branch and are confirmed with the customer before order intake.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-serif text-xl font-semibold text-navy-950">
              3. Acceptable Website Use
            </h2>
            <p>
              You agree to use this website only for lawful informational and customer enquiry
              purposes, and not to attempt unauthorized access, automated scraping, or spam
              submissions.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-serif text-xl font-semibold text-navy-950">
              4. Intellectual Property
            </h2>
            <p>
              The Super Laundry and DryClean name, logo, and original copy and imagery displayed on{' '}
              <strong>{SITE_CONFIG.canonicalDomain}</strong> remain the property of Super Laundry
              and DryClean and may not be reused without permission.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-serif text-xl font-semibold text-navy-950">5. Updates to Terms</h2>
            <p>
              Super Laundry and DryClean may update these website terms from time to time as branch
              details, official contact channels, or published policies are finalized.
            </p>
          </section>
        </div>
      </section>
    </>
  );
}
