import { Menu, X } from 'lucide-react';
import { useState } from 'react';

interface NavbarProps {
  shopName: string;
  onOpenCustomerPortal: () => void;
  onOpenAdminPortal: () => void;
  userEmail?: string | null;
}

const NAV_ITEMS = [
  { label: 'Home', href: '#home' },
  { label: 'About', href: '#about' },
  { label: 'Services', href: '#services' },
  { label: 'Our Barbers', href: '#barbers' },
  { label: 'Gallery', href: '#gallery' },
  { label: 'Reviews', href: '#reviews' },
  { label: 'Contact', href: '#contact' },
];

export function Navbar({
  shopName,
  onOpenCustomerPortal,
  onOpenAdminPortal,
  userEmail,
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const scrollToBooking = () => {
    setMobileOpen(false);
    const el = document.getElementById('booking');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <header className="sticky top-0 z-40 h-16 border-b border-white/10 bg-[#0B0B0D]/95 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1280px] items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="#home"
          className="font-display text-2xl font-semibold tracking-tight text-[#F5F2EB] whitespace-nowrap shrink-0 hover:text-[#D4A853] transition-colors"
        >
          {shopName}
        </a>

        {/* Zone 2: Clean single-line navigation links */}
        <nav
          aria-label="Primary navigation"
          className="hidden lg:flex items-center gap-6 text-sm font-medium text-[#B8B2A6]"
        >
          {NAV_ITEMS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="whitespace-nowrap shrink-0 py-1 hover:text-[#F5F2EB] transition-colors"
            >
              {item.label}
            </a>
          ))}
        </nav>

        {/* Zone 3: Single Primary CTA + compact mobile menu trigger */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenCustomerPortal}
            className="hidden sm:inline-flex items-center px-3 py-2 text-xs font-medium text-[#B8B2A6] hover:text-[#F5F2EB] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {userEmail ? 'My Bookings' : 'Sign In'}
          </button>
          <button
            type="button"
            onClick={scrollToBooking}
            className="hidden sm:inline-flex items-center justify-center rounded-lg bg-[#D4A853] px-4 py-2 text-xs font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Book Appointment
          </button>

          <button
            type="button"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-white/10 text-[#F5F2EB] lg:hidden cursor-pointer"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Responsive Mobile Drawer */}
      {mobileOpen && (
        <div className="border-b border-white/10 bg-[#121216] px-4 py-4 lg:hidden">
          <nav className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="flex min-h-[44px] items-center rounded-lg px-3 text-sm font-medium text-[#E5E0D5] hover:bg-white/5"
              >
                {item.label}
              </a>
            ))}
          </nav>
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onOpenCustomerPortal();
              }}
              className="flex min-h-[44px] items-center justify-center rounded-lg border border-white/15 px-3 text-sm font-medium text-[#F5F2EB]"
            >
              My Bookings
            </button>
            <button
              type="button"
              onClick={scrollToBooking}
              className="flex min-h-[44px] items-center justify-center rounded-lg bg-[#D4A853] px-3 text-sm font-semibold text-[#0B0B0D]"
            >
              Book Appointment
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onOpenAdminPortal();
            }}
            className="mt-2 flex min-h-[40px] w-full items-center justify-center text-xs text-[#9C968B] hover:text-[#D4A853]"
          >
            Salon Admin Console
          </button>
        </div>
      )}
    </header>
  );
}
