import { Link } from 'react-router-dom';
import { ArrowRight, Clock, MapPin, ShieldCheck } from 'lucide-react';
import { SeoHead } from '../components/SeoHead';
import { WhatsAppActionButton } from '../components/WhatsAppActionButton';
import { WEBSITE_IMAGES, SERVICE_IMAGE_MAP } from '../assets/images';
import { HOME_FEATURED_SERVICE_IDS, PUBLIC_SERVICES } from '../config/catalogContent';
import { BRANCH_LOCATIONS, SITE_CONFIG } from '../config/siteConfig';

const CARE_DISCIPLINES = [
  'Dry Clean for structured outerwear, sarees, lehengas, silk, and delicates',
  'Steam Iron and crisp Cotton Starching for formal and everyday apparel',
  'Dedicated Wash and Fold, Premium Laundry, White-Garment, and Woolen cycles',
  'Specialized Shoe Cleaning for sneakers, canvas, leather, and suede footwear',
] as const;

export function HomePage() {
  const featuredServices = PUBLIC_SERVICES.filter((service) =>
    HOME_FEATURED_SERVICE_IDS.includes(service.id),
  );

  const organizationSchema = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: SITE_CONFIG.brandName,
    url: SITE_CONFIG.canonicalOrigin,
    logo: `${SITE_CONFIG.canonicalOrigin}/super-laundry-logo.png`,
    description:
      'Super Laundry and DryClean provides everyday laundry, dry cleaning, steam ironing, starching, and shoe care across Charoli and Alephata.',
  };

  return (
    <>
      <SeoHead
        title="Super Laundry and DryClean | Laundry & Dry Cleaning Services"
        description="Discover Super Laundry and DryClean services. Explore garment-care options and find our Charoli and Alephata branches."
        canonicalPath="/"
        structuredData={organizationSchema}
      />

      {/* Editorial Hero Section */}
      <section className="relative overflow-hidden bg-gradient-to-b from-navy-50/80 via-white to-white">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 pt-10 pb-16 sm:px-6 sm:pt-14 sm:pb-20 lg:grid-cols-12 lg:gap-12 lg:px-8 lg:pt-16 lg:pb-24">
          <div className="space-y-7 lg:col-span-6">
            <p className="inline-flex items-center gap-2 rounded-full border border-navy-100 bg-white px-3.5 py-1.5 text-xs font-semibold tracking-[0.14em] text-navy-800 uppercase shadow-2xs">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-brand" aria-hidden="true" />
              Charoli &amp; Alephata Branches
            </p>

            <h1 className="font-serif text-4xl leading-[1.12] font-semibold tracking-tight text-navy-950 sm:text-5xl lg:text-[3.4rem]">
              Your Clothes Deserve Better Care.
            </h1>

            <p className="max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg">
              From everyday laundry to specialized garment care, Super Laundry and DryClean helps
              keep your clothes fresh, clean and ready for every day.
            </p>

            <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:flex-wrap sm:items-center">
              <Link
                to="/services"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-navy-900 px-6 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-navy-800"
              >
                <span>Explore Our Services</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                to="/locations"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-navy-900 transition-colors hover:border-navy-300 hover:bg-navy-50"
              >
                <MapPin className="h-4 w-4 text-sky-brand" aria-hidden="true" />
                <span>Find Our Locations</span>
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-200/80 pt-5 text-sm text-slate-600">
              <span className="inline-flex items-center gap-2">
                <Clock className="h-4 w-4 text-sky-brand" aria-hidden="true" />
                <span>Open 9:00 AM to 8:00 PM</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-sky-brand" aria-hidden="true" />
                <span>Fabric-specific garment handling</span>
              </span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative overflow-hidden rounded-3xl border border-slate-200/80 bg-navy-100 shadow-lg">
              <img
                src={WEBSITE_IMAGES.hero}
                alt="Freshly pressed white, light blue, and navy dress shirts arranged neatly on wooden hangers"
                width={1280}
                height={720}
                className="aspect-[4/3] w-full object-cover sm:aspect-[16/11]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Introduction / Trust Section */}
      <section className="border-y border-slate-100 bg-white py-16 sm:py-22">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:items-start lg:gap-14 lg:px-8">
          <div className="space-y-4 lg:col-span-5">
            <p className="text-xs font-semibold tracking-[0.18em] text-sky-brand uppercase">
              The Super Laundry and DryClean Approach
            </p>
            <h2 className="font-serif text-3xl leading-tight font-semibold text-navy-950 sm:text-4xl">
              Care That Goes Beyond Cleaning.
            </h2>
            <p className="text-base leading-relaxed text-slate-600">
              Every textile asks for a different level of attention. Structured suits, cotton
              shirts, delicate sarees, woolen knitwear, everyday laundry, and footwear are handled
              with dedicated services matched to what you wear.
            </p>
            <div className="pt-2">
              <Link
                to="/about"
                className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-navy-900 underline decoration-sky-brand/50 underline-offset-4 transition-colors hover:text-sky-brand"
              >
                <span>Read more about our approach</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="grid gap-6 sm:grid-cols-2 lg:col-span-7">
            <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-50">
              <img
                src={WEBSITE_IMAGES.dryClean}
                alt="Tailored deep navy blazer on dark walnut hanger beside silk fabric"
                width={900}
                height={600}
                loading="lazy"
                className="aspect-[4/3] w-full object-cover"
              />
            </div>
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-navy-50/70 p-6">
              <div>
                <h3 className="text-sm font-semibold tracking-wide text-navy-900 uppercase">
                  Approved Garment &amp; Footwear Care
                </h3>
                <ul className="mt-4 space-y-3.5 text-sm leading-relaxed text-slate-700">
                  {CARE_DISCIPLINES.map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <span
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-brand"
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <p className="mt-6 border-t border-navy-100 pt-4 text-xs text-slate-600">
                Intake assessment is tailored at the counter according to fabric and service type.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Services Preview */}
      <section className="bg-navy-50/50 py-16 sm:py-22">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-8 md:flex-row md:items-end">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-semibold tracking-[0.18em] text-sky-brand uppercase">
                Our Services
              </p>
              <h2 className="font-serif text-3xl leading-tight font-semibold text-navy-950 sm:text-4xl">
                Focused Care Across Every Wardrobe Need
              </h2>
            </div>
            <Link
              to="/services"
              className="inline-flex min-h-11 items-center gap-2 self-start rounded-full border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-navy-900 transition-colors hover:border-navy-300 hover:bg-navy-50 md:self-auto"
            >
              <span>View Full Service Catalog</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="mt-10 grid gap-8 md:grid-cols-2">
            {featuredServices.map((service) => (
              <article
                key={service.id}
                className="group grid overflow-hidden rounded-2xl border border-slate-200 bg-white transition-shadow hover:shadow-md sm:grid-cols-12"
              >
                <div className="overflow-hidden sm:col-span-5">
                  <img
                    src={SERVICE_IMAGE_MAP[service.imageKey]}
                    alt={`${service.name} garment care service at Super Laundry and DryClean`}
                    width={640}
                    height={480}
                    loading="lazy"
                    className="h-full min-h-48 w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="flex flex-col justify-between p-6 sm:col-span-7">
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold tracking-[0.14em] text-sky-brand uppercase">
                      {service.groupLabel}
                    </p>
                    <h3 className="text-xl font-bold text-navy-950">{service.name}</h3>
                    <p className="text-sm leading-relaxed text-slate-600">{service.summary}</p>
                  </div>
                  <div className="mt-5 pt-4 border-t border-slate-100">
                    <p className="text-xs text-slate-500">
                      <span className="font-semibold text-navy-800">Suitable for: </span>
                      {service.suitableFor}
                    </p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Locations Preview */}
      <section className="bg-white py-16 sm:py-22">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
            <div className="space-y-4 lg:col-span-4">
              <p className="text-xs font-semibold tracking-[0.18em] text-sky-brand uppercase">
                Our Locations
              </p>
              <h2 className="font-serif text-3xl leading-tight font-semibold text-navy-950 sm:text-4xl">
                Serving Charoli &amp; Alephata
              </h2>
              <p className="text-sm leading-relaxed text-slate-600 sm:text-base">
                Drop off everyday laundry, tailored dry-clean pieces, and footwear directly at our
                local counters during daily service hours.
              </p>
              <Link
                to="/locations"
                className="inline-flex min-h-11 items-center gap-2 pt-1 text-sm font-semibold text-navy-900 underline decoration-sky-brand/50 underline-offset-4 hover:text-sky-brand"
              >
                <span>See branch details &amp; hours</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>

            <div className="grid gap-6 sm:grid-cols-2 lg:col-span-8">
              {BRANCH_LOCATIONS.map((branch) => (
                <div
                  key={branch.slug}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-navy-50/40 p-6 sm:p-7"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold tracking-[0.14em] text-sky-brand uppercase">
                          Branch Counter
                        </p>
                        <h3 className="mt-1 text-xl font-bold text-navy-950">
                          {branch.displayName}
                        </h3>
                      </div>
                      <span className="rounded-full bg-white px-3 py-1 text-xs font-medium text-navy-800 border border-slate-200">
                        {branch.shortName}
                      </span>
                    </div>

                    <p className="text-sm leading-relaxed text-slate-600">{branch.serviceNote}</p>

                    <dl className="space-y-2.5 border-t border-slate-200/80 pt-4 text-sm">
                      <div className="flex items-start gap-2.5">
                        <MapPin
                          className="mt-0.5 h-4 w-4 shrink-0 text-sky-brand"
                          aria-hidden="true"
                        />
                        <div>
                          <dt className="sr-only">Locality</dt>
                          <dd className="font-medium text-navy-900">{branch.locality}</dd>
                          {branch.addressVerified && branch.streetAddress ? (
                            <dd className="text-slate-600">{branch.streetAddress}</dd>
                          ) : (
                            <dd className="text-xs text-slate-500">
                              Detailed street address awaiting confirmation
                            </dd>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <Clock className="h-4 w-4 shrink-0 text-sky-brand" aria-hidden="true" />
                        <dt className="sr-only">Operating Hours</dt>
                        <dd className="font-medium text-navy-900">{branch.openingHoursDisplay}</dd>
                      </div>
                    </dl>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Final CTA Section */}
      <section className="bg-navy-900 py-16 text-white sm:py-20">
        <div className="mx-auto flex max-w-5xl flex-col items-start justify-between gap-8 px-4 sm:px-6 md:flex-row md:items-center lg:px-8">
          <div className="max-w-xl space-y-3">
            <h2 className="font-serif text-3xl leading-tight font-semibold sm:text-4xl">
              Give Your Clothes the Care They Deserve.
            </h2>
            <p className="text-sm leading-relaxed text-slate-300 sm:text-base">
              Have a question about dry cleaning, everyday wash services, or our Charoli and
              Alephata counters? Reach out to our team directly.
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              to="/contact"
              className="inline-flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-white px-6 py-3 text-sm font-semibold text-navy-950 transition-colors hover:bg-sky-mist"
            >
              <span>Contact Us</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <WhatsAppActionButton
              variant="secondary"
              message="Hello Super Laundry and DryClean, I would like to enquire about garment care services."
            />
          </div>
        </div>
      </section>
    </>
  );
}
