import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Clock, MapPin, Menu, X } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { WhatsAppActionButton } from './WhatsAppActionButton';
import { BRANCH_LOCATIONS, SITE_CONFIG, hasConfiguredEmail } from '../config/siteConfig';

interface NavItem {
  label: string;
  to: string;
}

const NAV_ITEMS: readonly NavItem[] = [
  { label: 'Home', to: '/' },
  { label: 'About Us', to: '/about' },
  { label: 'Our Services', to: '/services' },
  { label: 'Our Locations', to: '/locations' },
  { label: 'Contact Us', to: '/contact' },
];

export function Layout({ children }: { children: ReactNode }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname]);

  return (
    <div className="flex min-h-screen flex-col bg-white text-navy-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-navy-900 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <Link to="/" aria-label="Super Laundry and DryClean Home" className="shrink-0">
            <BrandMark />
          </Link>

          <nav aria-label="Main navigation" className="hidden items-center gap-1 lg:flex">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-navy-50 text-navy-900 font-semibold'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-navy-900'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="hidden items-center gap-3 lg:flex">
            <WhatsAppActionButton variant="primary" />
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-nav-drawer"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 text-navy-900 transition-colors hover:bg-slate-50 lg:hidden"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <nav
            id="mobile-nav-drawer"
            aria-label="Mobile navigation"
            className="border-t border-slate-200 bg-white px-4 py-4 sm:px-6 lg:hidden"
          >
            <div className="flex flex-col gap-1">
              {NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    `inline-flex min-h-11 items-center rounded-xl px-4 text-base font-medium ${
                      isActive
                        ? 'bg-navy-50 font-semibold text-navy-900'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-navy-900'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
            <div className="mt-4 border-t border-slate-100 pt-4">
              <WhatsAppActionButton variant="primary" className="w-full" showUnavailableNote />
            </div>
          </nav>
        )}
      </header>

      <main id="main-content" className="flex-1">
        {children}
      </main>

      <footer className="bg-navy-950 text-slate-200">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-4">
              <BrandMark tone="dark" />
              <p className="max-w-xs text-sm leading-relaxed text-slate-300">
                Thoughtful everyday laundry, dry cleaning, steam ironing, starching, and shoe care
                across our Charoli and Alephata counters.
              </p>
            </div>

            <div>
              <h2 className="text-xs font-semibold tracking-[0.16em] text-sky-300 uppercase">
                Explore
              </h2>
              <ul className="mt-4 space-y-2 text-sm">
                {NAV_ITEMS.map((item) => (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      className="inline-flex min-h-11 items-center text-slate-300 transition-colors hover:text-white lg:min-h-0"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h2 className="text-xs font-semibold tracking-[0.16em] text-sky-300 uppercase">
                Branches
              </h2>
              <ul className="mt-4 space-y-4 text-sm text-slate-300">
                {BRANCH_LOCATIONS.map((branch) => (
                  <li key={branch.slug} className="space-y-1">
                    <p className="font-semibold text-white">{branch.displayName}</p>
                    <p className="flex items-center gap-1.5 text-slate-300">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
                      <span>{branch.locality}</span>
                    </p>
                    <p className="flex items-center gap-1.5 text-slate-400">
                      <Clock className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
                      <span>{branch.openingHoursDisplay}</span>
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h2 className="text-xs font-semibold tracking-[0.16em] text-sky-300 uppercase">
                Policies &amp; Contact
              </h2>
              <ul className="mt-4 space-y-2 text-sm">
                <li>
                  <Link
                    to="/privacy-policy"
                    className="inline-flex min-h-11 items-center text-slate-300 transition-colors hover:text-white lg:min-h-0"
                  >
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link
                    to="/terms"
                    className="inline-flex min-h-11 items-center text-slate-300 transition-colors hover:text-white lg:min-h-0"
                  >
                    Terms &amp; Conditions
                  </Link>
                </li>
                <li>
                  <a
                    href={SITE_CONFIG.employeePortalOrigin}
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center text-slate-300 transition-colors hover:text-white lg:min-h-0"
                  >
                    Staff Portal
                  </a>
                </li>
              </ul>
              <div className="mt-4 rounded-xl border border-navy-800 bg-navy-900/60 p-3.5 text-xs leading-relaxed text-slate-300">
                {hasConfiguredEmail() ? (
                  <p>{SITE_CONFIG.businessEmailInfo || SITE_CONFIG.businessEmailSupport}</p>
                ) : (
                  <p>Official WhatsApp &amp; @superdrycleaning.com email channels coming soon.</p>
                )}
              </div>
            </div>
          </div>

          <div className="mt-12 flex flex-col gap-3 border-t border-navy-800 pt-6 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between">
            <p>
              &copy; {new Date().getFullYear()} Super Laundry and DryClean. All rights reserved.
            </p>
            <p>{SITE_CONFIG.canonicalDomain}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
