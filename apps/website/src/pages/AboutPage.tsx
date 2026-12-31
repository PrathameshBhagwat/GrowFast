import { Link } from 'react-router-dom';
import { ArrowRight, Clock, MapPin } from 'lucide-react';
import { SeoHead } from '../components/SeoHead';
import { ABOUT_CONTENT } from '../config/aboutContent';
import { WEBSITE_IMAGES } from '../assets/images';
import { BRANCH_LOCATIONS } from '../config/siteConfig';

export function AboutPage() {
  return (
    <>
      <SeoHead
        title="About Us | Super Laundry and DryClean"
        description="Learn how Super Laundry and DryClean makes garment care simpler with fabric-matched laundry, dry cleaning, steam ironing, and branch service in Charoli and Alephata."
        canonicalPath="/about"
      />

      <section className="border-b border-slate-200/80 bg-navy-50/70 py-14 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-semibold tracking-[0.18em] text-sky-brand uppercase">
              {ABOUT_CONTENT.eyebrow}
            </p>
            <h1 className="font-serif text-4xl leading-tight font-semibold text-navy-950 sm:text-5xl">
              {ABOUT_CONTENT.heading}
            </h1>
            <p className="text-base leading-relaxed text-slate-600 sm:text-lg">
              {ABOUT_CONTENT.lead}
            </p>
          </div>
        </div>
      </section>

      <section className="py-16 sm:py-22">
        <div className="mx-auto grid max-w-6xl gap-12 px-4 sm:px-6 lg:grid-cols-12 lg:items-start lg:px-8">
          <div className="space-y-10 lg:col-span-7">
            {ABOUT_CONTENT.sections.map((section) => (
              <div
                key={section.title}
                className="space-y-3 border-b border-slate-100 pb-8 last:border-b-0 last:pb-0"
              >
                <h2 className="font-serif text-2xl font-semibold text-navy-950">{section.title}</h2>
                <p className="text-base leading-relaxed text-slate-600">{section.body}</p>
              </div>
            ))}
          </div>

          <div className="space-y-6 lg:col-span-5">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
              <img
                src={WEBSITE_IMAGES.laundryFold}
                alt="Cleanly washed and neatly folded white, light blue, and charcoal shirts and towels"
                width={900}
                height={600}
                className="aspect-[4/3] w-full object-cover"
              />
            </div>

            <div className="rounded-2xl border border-slate-200 bg-navy-50/50 p-6 space-y-4">
              <h2 className="text-sm font-semibold tracking-[0.14em] text-navy-900 uppercase">
                How We Serve Each Branch
              </h2>
              <div className="space-y-3 text-sm text-slate-700">
                {BRANCH_LOCATIONS.map((branch) => (
                  <div
                    key={branch.slug}
                    className="flex flex-col gap-1 rounded-xl border border-slate-200/80 bg-white p-4"
                  >
                    <span className="font-semibold text-navy-950">{branch.displayName}</span>
                    <span className="inline-flex items-center gap-1.5 text-slate-600">
                      <MapPin className="h-3.5 w-3.5 text-sky-brand" aria-hidden="true" />
                      {branch.locality}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-slate-600">
                      <Clock className="h-3.5 w-3.5 text-sky-brand" aria-hidden="true" />
                      {branch.openingHoursDisplay}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-t border-slate-100 bg-navy-50/40 py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <h2 className="font-serif text-2xl font-semibold text-navy-950 sm:text-3xl">
            Our Garment-Care Principles
          </h2>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {ABOUT_CONTENT.pillars.map((pillar, idx) => (
              <div
                key={pillar.title}
                className="rounded-2xl border border-slate-200 bg-white p-6 space-y-3"
              >
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-navy-900 text-xs font-bold text-white">
                  0{idx + 1}
                </span>
                <h3 className="text-lg font-bold text-navy-950">{pillar.title}</h3>
                <p className="text-sm leading-relaxed text-slate-600">{pillar.description}</p>
              </div>
            ))}
          </div>

          <div className="mt-10 flex flex-wrap gap-3">
            <Link
              to="/services"
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-navy-900 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-navy-800"
            >
              <span>Explore Our Services</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              to="/locations"
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-slate-300 bg-white px-6 py-2.5 text-sm font-semibold text-navy-900 transition-colors hover:bg-slate-50"
            >
              <span>View Branch Locations</span>
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
