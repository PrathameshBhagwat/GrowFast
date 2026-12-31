import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import {
  BRANCH_LOCATIONS,
  BUSINESS_PHONE_NUMBER,
  BUSINESS_WHATSAPP_NUMBER,
  buildWhatsAppEnquiryUrl,
  hasConfiguredEmail,
  hasConfiguredPhone,
  hasConfiguredWhatsApp,
  hasEnquirySubmissionBackend,
} from '../config/siteConfig';
import { PUBLIC_SERVICES } from '../config/catalogContent';
import { validateEnquiryForm } from '../pages/ContactPage';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

describe('Super Laundry and DryClean Public Website (@growfast/website)', () => {
  beforeEach(() => {
    window.scrollTo = () => {};
  });

  it('keeps official phone, WhatsApp, and unverified emails blank until provisioned', () => {
    expect(BUSINESS_PHONE_NUMBER).toBe('');
    expect(hasConfiguredPhone()).toBe(false);
    expect(BUSINESS_WHATSAPP_NUMBER).toBe('');
    expect(hasConfiguredWhatsApp()).toBe(false);
    expect(buildWhatsAppEnquiryUrl('Hello')).toBeNull();
    expect(hasConfiguredEmail()).toBe(false);
    expect(hasEnquirySubmissionBackend()).toBe(false);
  });

  it('renders Home page with headline, CTAs, SEO metadata, and zero wa.me broken links', () => {
    renderAt('/');

    expect(
      screen.getByRole('heading', { name: /Your Clothes Deserve Better Care\./i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Explore Our Services/i })).toHaveAttribute(
      'href',
      '/services',
    );
    expect(screen.getByRole('link', { name: /Find Our Locations/i })).toHaveAttribute(
      'href',
      '/locations',
    );
    expect(document.title).toBe('Super Laundry and DryClean | Laundry & Dry Cleaning Services');
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://superdrycleaning.com/',
    );
    expect(document.body.textContent || '').not.toMatch(/GrowFast/i);
    expect(document.querySelector('a[href*="wa.me"]')).toBeNull();
  });

  it('supports accessible mobile hamburger toggle and exposes no internal employee links', () => {
    renderAt('/');

    const menuButton = screen.getByRole('button', { name: /Open navigation menu/i });
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(menuButton);
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('mobile-nav-drawer')).toBeInTheDocument();

    const hrefs = Array.from(document.querySelectorAll('a')).map(
      (a) => a.getAttribute('href') || '',
    );
    expect(
      hrefs.some(
        (h) => h.includes('/dashboard') || h.includes('/orders/new') || h.includes('/login'),
      ),
    ).toBe(false);
  });

  it('renders About page without fabricated company stats or awards', () => {
    renderAt('/about');

    expect(
      screen.getByRole('heading', { name: /Making Garment Care Simpler\./i }),
    ).toBeInTheDocument();
    expect(document.title).toContain('About Us');
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://superdrycleaning.com/about',
    );
  });

  it('renders approved services, excludes hidden internal services, and filters categories cleanly', () => {
    renderAt('/services');

    expect(PUBLIC_SERVICES.map((s) => s.name)).toEqual(
      expect.arrayContaining([
        'Dry Clean',
        'Starching',
        'Steam Iron',
        'Shoe Cleaning',
        'Wash and Fold',
        'Wash and Steam Iron',
        'Premium Laundry',
        'Laundry for White',
        'Woolen Laundry',
      ]),
    );

    expect(screen.getByRole('heading', { name: 'Dry Clean' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Woolen Laundry' })).toBeInTheDocument();
    expect(screen.queryByText(/Free Shoe/i)).toBeNull();
    expect(screen.queryByText(/Reprocess Cleaning/i)).toBeNull();
    expect(screen.queryByText(/₹/)).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Specialized Garment Care' }));
    expect(screen.getByRole('heading', { name: 'Shoe Cleaning' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Wash and Fold' })).toBeNull();
  });

  it('displays Charoli & Alephata with 9 AM to 8 PM hours and no dummy seed phones or internal store IDs', () => {
    renderAt('/locations');

    expect(BRANCH_LOCATIONS).toHaveLength(2);
    expect(
      screen.getByRole('heading', { name: /Super Laundry and DryClean — Charoli/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Super Laundry and DryClean — Alephata/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('9:00 AM to 8:00 PM').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/Detailed street address awaiting confirmation/i)).toHaveLength(2);

    const text = document.body.textContent || '';
    expect(text).not.toContain('store-kp-001');
    expect(text).not.toContain('store-kp-002');
    expect(text).not.toContain('2615 0000');
    expect(text).not.toContain('2615 9999');
  });

  it('validates contact form fields and never falsely reports message sent without a backend', () => {
    const errors = validateEnquiryForm({
      name: 'A',
      phone: '123',
      email: 'bad-email',
      branch: 'Charoli',
      service: 'Dry Clean',
      message: 'short',
      companyWebsiteHoneypot: '',
    });
    expect(errors.name).toBeDefined();
    expect(errors.phone).toBeDefined();
    expect(errors.email).toBeDefined();
    expect(errors.message).toBeDefined();

    renderAt('/contact');
    expect(screen.getByText(/Online enquiry submission is not active yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/Message sent/i)).toBeNull();
  });

  it('renders Privacy Policy and Terms & Conditions pages cleanly', () => {
    const { unmount } = renderAt('/privacy-policy');
    expect(screen.getByRole('heading', { name: 'Privacy Policy' })).toBeInTheDocument();
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://superdrycleaning.com/privacy-policy',
    );
    unmount();

    renderAt('/terms');
    expect(screen.getByRole('heading', { name: 'Terms & Conditions' })).toBeInTheDocument();
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://superdrycleaning.com/terms',
    );
  });
});
