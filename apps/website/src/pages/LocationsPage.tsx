import { Link } from 'react-router-dom';
import { Clock, ExternalLink, Info, MapPin } from 'lucide-react';
import { SeoHead } from '../components/SeoHead';
import { WhatsAppActionButton } from '../components/WhatsAppActionButton';
import { BRANCH_LOCATIONS } from '../config/siteConfig';

export function LocationsPage() {
  return (
    <>
      <SeoHead
        title="Our Locations | Super Laundry and DryClean — Charoli & Alephata"
        description="Visit Super Laundry and DryClean laundry and dry-cleaning branches in Charoli and Alephata. Open daily 9:00 AM to 8:00 PM."
        canonicalPath="/locations"
      />

      <section className="border-b border-slate-200/80 bg-navy-50/70 py-14 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-semibold tracking-[0.18em] text-sky-brand uppercase">
              Branches &amp; Hours
            </p>
            <h1 className="font-serif text-4xl leading-tight font-semibold text-navy-950 sm:text-5xl">
              Find Your Nearest Super Laundry and DryClean Branch.
            </h1>
            <p className="text-base leading-relaxed text-slate-600 sm:text-lg">
              Super Laundry and DryClean operates counters serving customers in Charoli and Alephata
              from 9:00 AM to 8:00 PM.
            </p>
          </div>
        </div>
      </section>

      <section className="py-14 sm:py-20">
        <div className="mx-auto max-w-6xl space-y-10 px-4 sm:px-6 lg:px-8">
          <div className="grid gap-8 md:grid-cols-2">
            {BRANCH_LOCATIONS.map((branch) => (
              <article
                key={branch.slug}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs sm:p-8"
              >
                <div className="space-y-6">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-5">
                    <div>
                      <p className="text-xs font-semibold tracking-[0.14em] text-sky-brand uppercase">
                        Active Branch
                      </p>
                      <h2 className="mt-1 font-serif text-2xl font-semibold text-navy-950">
                        {branch.displayName}
                      </h2>
                    </div>
                    <span className="rounded-full bg-navy-50 px-3.5 py-1 text-xs font-semibold text-navy-900">
                      {branch.shortName}
                    </span>
                  </div>

                  <p className="text-sm leading-relaxed text-slate-600">{branch.serviceNote}</p>

                  <dl className="space-y-4 text-sm">
                    <div className="flex items-start gap-3">
                      <MapPin
                        className="mt-0.5 h-5 w-5 shrink-0 text-sky-brand"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <dt className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                          Locality &amp; Address
                        </dt>
                        <dd className="font-semibold text-navy-950">{branch.locality}</dd>
                        {branch.addressVerified && branch.streetAddress ? (
                          <dd className="text-slate-600">{branch.streetAddress}</dd>
                        ) : (
                          <dd className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1 text-xs text-slate-600 border border-slate-200/80">
                            <Info className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                            <span>Detailed street address awaiting confirmation</span>
                          </dd>
                        )}
                      </div>
                    </div>

                    <div className="flex items-start gap-3">
                      <Clock
                        className="mt-0.5 h-5 w-5 shrink-0 text-sky-brand"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <dt className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                          Operating Hours
                        </dt>
                        <dd className="font-semibold text-navy-950">
                          {branch.openingHoursDisplay}
                        </dd>
                      </div>
                    </div>
                  </dl>
                </div>

                <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-6">
                  <WhatsAppActionButton
                    variant="primary"
                    label={`WhatsApp ${branch.shortName}`}
                    unavailableLabel="WhatsApp Coming Soon"
                    message={`Hello ${branch.displayName}, I have an enquiry regarding laundry/dry-cleaning services.`}
                    showUnavailableNote
                  />

                  {branch.addressVerified && branch.googleMapsUrl && (
                    <a
                      href={branch.googleMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center gap-2 rounded-full border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-navy-900 transition-colors hover:bg-navy-50"
                    >
                      <span>Directions</span>
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                    </a>
                  )}

                  <Link
                    to="/contact"
                    className="inline-flex min-h-11 items-center rounded-full border border-slate-200 px-5 py-2.5 text-sm font-semibold text-navy-900 transition-colors hover:bg-slate-50"
                  >
                    Contact Options
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
