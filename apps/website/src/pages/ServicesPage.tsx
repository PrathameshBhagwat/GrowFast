import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Info } from 'lucide-react';
import { SeoHead } from '../components/SeoHead';
import { WhatsAppActionButton } from '../components/WhatsAppActionButton';
import { SERVICE_IMAGE_MAP } from '../assets/images';
import { PUBLIC_SERVICES, SERVICE_GROUPS, type ServiceGroupId } from '../config/catalogContent';

type FilterValue = 'all' | ServiceGroupId;

export function ServicesPage() {
  const [activeFilter, setActiveFilter] = useState<FilterValue>('all');

  const visibleGroups =
    activeFilter === 'all'
      ? SERVICE_GROUPS
      : SERVICE_GROUPS.filter((group) => group.id === activeFilter);

  return (
    <>
      <SeoHead
        title="Our Services | Super Laundry and DryClean"
        description="Explore approved Super Laundry and DryClean garment care services including Dry Clean, Starching, Steam Iron, Shoe Cleaning, Wash and Fold, Premium Laundry, Laundry for White, and Woolen Laundry."
        canonicalPath="/services"
      />

      <section className="border-b border-slate-200/80 bg-navy-50/70 py-14 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-semibold tracking-[0.18em] text-sky-brand uppercase">
              Service Catalog
            </p>
            <h1 className="font-serif text-4xl leading-tight font-semibold text-navy-950 sm:text-5xl">
              Garment &amp; Laundry Care Tailored to Every Textile.
            </h1>
            <p className="text-base leading-relaxed text-slate-600 sm:text-lg">
              Browse Super Laundry and DryClean’s approved specialized care and laundry services.
              Pricing and service suitability depend on garment type and branch availability—enquire
              directly at your preferred branch counter for guidance.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Filter service categories"
            className="mt-8 flex flex-wrap gap-2"
          >
            {[
              { id: 'all' as const, label: 'All Services' },
              { id: 'specialized' as const, label: 'Specialized Garment Care' },
              { id: 'laundry' as const, label: 'Laundry Services' },
            ].map((tab) => {
              const selected = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveFilter(tab.id)}
                  className={`min-h-11 rounded-full px-5 py-2 text-sm font-semibold transition-colors ${
                    selected
                      ? 'bg-navy-900 text-white'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-navy-900'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="py-14 sm:py-20">
        <div className="mx-auto max-w-6xl space-y-16 px-4 sm:px-6 lg:px-8">
          {visibleGroups.map((group) => {
            const items = PUBLIC_SERVICES.filter((service) => service.group === group.id);
            return (
              <div key={group.id} className="space-y-8">
                <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-5 md:flex-row md:items-end">
                  <div className="max-w-2xl space-y-2">
                    <h2 className="font-serif text-2xl font-semibold text-navy-950 sm:text-3xl">
                      {group.title}
                    </h2>
                    <p className="text-sm leading-relaxed text-slate-600 sm:text-base">
                      {group.subtitle}
                    </p>
                  </div>
                  <p className="text-xs font-medium text-slate-500">{group.availabilityNote}</p>
                </div>

                <div className="grid gap-8 md:grid-cols-2">
                  {items.map((service) => (
                    <article
                      key={service.id}
                      className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white"
                    >
                      <div className="aspect-[16/9] overflow-hidden bg-slate-100">
                        <img
                          src={SERVICE_IMAGE_MAP[service.imageKey]}
                          alt={`${service.name} service care preview`}
                          width={800}
                          height={450}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      </div>

                      <div className="flex flex-1 flex-col justify-between p-6">
                        <div className="space-y-3">
                          <span className="text-xs font-semibold tracking-[0.14em] text-sky-brand uppercase">
                            {service.groupLabel}
                          </span>
                          <h3 className="text-xl font-bold text-navy-950">{service.name}</h3>
                          <p className="text-sm leading-relaxed text-slate-600">
                            {service.summary}
                          </p>
                          <div className="space-y-1.5 rounded-xl bg-navy-50/70 p-3.5 text-xs leading-relaxed text-slate-700">
                            <p>
                              <strong className="text-navy-950">Garment focus:</strong>{' '}
                              {service.suitableFor}
                            </p>
                            <p>{service.careNote}</p>
                          </div>
                        </div>

                        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                          <WhatsAppActionButton
                            variant="subtle"
                            label="Enquire on WhatsApp"
                            unavailableLabel="WhatsApp Coming Soon"
                            message={service.whatsappDraft}
                          />
                          <Link
                            to="/contact"
                            className="inline-flex min-h-11 items-center text-sm font-semibold text-navy-900 underline decoration-slate-300 underline-offset-4 hover:text-sky-brand"
                          >
                            Branch Enquiry
                          </Link>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            );
          })}

          <div className="flex items-start gap-3 rounded-2xl border border-navy-100 bg-navy-50/60 p-5 text-sm text-slate-700">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-sky-brand" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold text-navy-950">
                Branch-Specific Availability &amp; Assessment
              </p>
              <p className="leading-relaxed text-slate-600">
                Service availability, fabric suitability, and branch pricing are confirmed directly
                at our Charoli and Alephata counters based on the items presented.
              </p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
