import { onAuthStateChanged } from 'firebase/auth';
import {
  Award,
  Check,
  Clock,
  Copy,
  Crown,
  Droplets,
  HeartHandshake,
  Instagram,
  Leaf,
  Mail,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Scissors,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  User,
  Wind,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AdminDashboardView } from './components/AdminDashboardView.tsx';
import { BookingWizard } from './components/BookingWizard.tsx';
import { CustomerDashboardModal } from './components/CustomerDashboardModal.tsx';
import { Navbar } from './components/Navbar.tsx';
import { auth, authFetch } from './lib/firebase.ts';
import type { BootstrapPayload, SalonService } from './types/salon.ts';
import { formatTime12h } from './utils/scheduling.ts';

const SERVICE_ICONS: Record<string, typeof Scissors> = {
  Scissors,
  Crown,
  Sparkles,
  Award,
  Droplets,
  Wind,
  HeartHandshake,
  Sun,
  Leaf,
};

const GALLERY_ITEMS = [
  {
    src: '/assets/aistudio/WhatsApp_Image_2026-09-12_at_1.49.57_PM_-_Copy_d8520ade.jpeg',
    title: 'Cut Zone Main Salon Floor',
    caption: 'Illuminated Cut Zone signage, ergonomic black & chrome chairs, and arched LED mirrors.',
  },
  {
    src: '/assets/aistudio/WhatsApp_Image_2026-09-12_at_1.49.56_PM_d22149de.jpeg',
    title: 'Full Grooming & Styling Bay',
    caption: 'Warm wood workstation cabinetry paired with modern styling stations.',
  },
  {
    src: '/assets/aistudio/WhatsApp_Image_2026-09-12_at_1.49.58_PM_55edc0ae.jpeg',
    title: 'HydraFacial & LED Skin Care Suite',
    caption: 'Dedicated clinical skin therapy chair with HydraFacial & LED light mask treatments.',
  },
  {
    src: '/src/assets/images/hero_barber_editorial_1797129792543.jpg',
    title: 'Precision Haircut Craft',
    caption: 'Unhurried scissor and clipper work tailored to your natural crown and profile.',
  },
  {
    src: '/src/assets/images/service_beard_grooming_1797129793568.jpg',
    title: 'Hot Towel & Razor Ritual',
    caption: 'Steamed cotton towels, cedarwood beard oils, and clean straight-razor detailing.',
  },
  {
    src: '/assets/aistudio/WhatsApp_Image_2026-12-12_at_9.39.31_PM_5f0ed6c4.jpeg',
    title: 'Expo Plaza Mall, Greater Noida',
    caption: 'Shop No. D-105, First Floor, Behind-Looks Neo — Founder Md. Shakeel.',
  },
];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [viewMode, setViewMode] = useState<'storefront' | 'admin'>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/admin' ? 'admin' : 'storefront',
  );
  const [customerPortalOpen, setCustomerPortalOpen] = useState(false);

  const [firebaseUserEmail, setFirebaseUserEmail] = useState<string | null>(null);
  const [userProfile, setUserProfile] = useState<{ name: string; email: string; phone: string } | null>(
    null,
  );

  // Interactive Booking Preselection
  const [serviceCategory, setServiceCategory] = useState<string>('All');
  const [selectedServiceIds, setSelectedServiceIds] = useState<number[]>([]);
  const [preselectedBarberId, setPreselectedBarberId] = useState<number | 'any'>('any');

  // Offers copy feedback
  const [copiedCode, setCopiedCode] = useState<string>('');

  // Gallery Lightbox
  const [lightboxItem, setLightboxItem] = useState<(typeof GALLERY_ITEMS)[0] | null>(null);

  // Contact Enquiry Form
  const [enquiryForm, setEnquiryForm] = useState({ name: '', phone: '', email: '', message: '' });
  const [enquiryStatus, setEnquiryStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [enquirySending, setEnquirySending] = useState(false);

  const fetchBootstrap = async () => {
    try {
      const res = await fetch('/api/bootstrap');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to load salon details.');
      setBootstrap(data);
      if (data.services?.length > 0 && selectedServiceIds.length === 0) {
        setSelectedServiceIds([data.services[0].id]);
      }
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to connect to salon server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchBootstrap();
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUserEmail(user?.email || null);
      if (user) {
        try {
          const res = await authFetch('/api/auth/me');
          if (res.ok) {
            const json = await res.json();
            setUserProfile({
              name: json.user?.name || user.displayName || '',
              email: json.user?.email || user.email || '',
              phone: json.user?.phone || '',
            });
          }
        } catch {
          // Ignore silent sync error
        }
      } else {
        setUserProfile(null);
      }
    });
    return () => unsub();
  }, []);

  const categories = useMemo(() => {
    if (!bootstrap) return ['All'];
    const set = new Set(bootstrap.services.map((s) => s.category));
    return ['All', ...Array.from(set)];
  }, [bootstrap]);

  const filteredServices = useMemo(() => {
    if (!bootstrap) return [];
    if (serviceCategory === 'All') return bootstrap.services;
    return bootstrap.services.filter((s) => s.category === serviceCategory);
  }, [bootstrap, serviceCategory]);

  const selectedServiceSummary = useMemo(() => {
    if (!bootstrap) return { count: 0, total: 0, duration: 0 };
    const chosen = bootstrap.services.filter((s) => selectedServiceIds.includes(s.id));
    return {
      count: chosen.length,
      total: chosen.reduce((acc, s) => acc + s.priceInr, 0),
      duration: chosen.reduce((acc, s) => acc + s.durationMinutes, 0),
    };
  }, [bootstrap, selectedServiceIds]);

  const scrollToBooking = () => {
    const el = document.getElementById('booking');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  const handleBookService = (svc: SalonService) => {
    setSelectedServiceIds((prev) => (prev.includes(svc.id) ? prev : [...prev, svc.id]));
    scrollToBooking();
  };

  const handleToggleServiceSelection = (id: number) => {
    setSelectedServiceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleBookWithBarber = (barberId: number) => {
    setPreselectedBarberId(barberId);
    scrollToBooking();
  };

  const handleCopyCoupon = (code: string) => {
    void navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode(''), 2000);
  };

  const handleEnquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEnquirySending(true);
    setEnquiryStatus(null);
    try {
      const res = await fetch('/api/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enquiryForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not send enquiry.');
      setEnquiryStatus({
        ok: true,
        text: 'Enquiry received. Our team at Cut Zone Unisex Salon will get back to you shortly.',
      });
      setEnquiryForm({ name: '', phone: '', email: '', message: '' });
    } catch (err) {
      setEnquiryStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to send enquiry.',
      });
    } finally {
      setEnquirySending(false);
    }
  };

  if (viewMode === 'admin') {
    return (
      <AdminDashboardView
        onExit={() => setViewMode('storefront')}
        onDataMutated={() => void fetchBootstrap()}
        firebaseUserEmail={firebaseUserEmail}
      />
    );
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B0B0D] text-[#F5F2EB]">
        <div className="text-center">
          <div className="font-display text-3xl font-semibold text-[#D4A853]">
            Cut Zone Unisex Salon
          </div>
          <p className="mt-2 text-xs text-[#9C968B]">Preparing studio schedule...</p>
        </div>
      </div>
    );
  }

  if (loadError || !bootstrap) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B0B0D] px-4 text-[#F5F2EB]">
        <div className="max-w-md rounded-2xl border border-red-500/30 bg-[#121216] p-6 text-center">
          <h1 className="font-display text-2xl font-semibold">Unable to Load Salon</h1>
          <p className="mt-2 text-sm text-[#B8B2A6]">{loadError || 'Server error.'}</p>
          <button
            type="button"
            onClick={() => void fetchBootstrap()}
            className="mt-5 rounded-lg bg-[#D4A853] px-5 py-2.5 text-xs font-semibold text-[#0B0B0D] cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const { settings, services, barbers, coupons, reviews, blocks, razorpayConfigured } = bootstrap;
  const whatsappClean = settings.whatsappNumber.replace(/[^\d]/g, '');
  const whatsappHref = `https://wa.me/${whatsappClean.length === 10 ? `91${whatsappClean}` : whatsappClean}`;
  const telHref = `tel:${settings.phone.replace(/\s+/g, '')}`;
  const hoursLabel = `${formatTime12h(settings.openingTime)} – ${formatTime12h(settings.closingTime)}`;
  const closedDayLabel =
    settings.weeklyClosedDay === null ? 'Open All 7 Days' : `Closed ${WEEKDAYS[settings.weeklyClosedDay]}`;

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-[#F5F2EB]">
      <Navbar
        shopName={settings.shopName}
        onOpenCustomerPortal={() => setCustomerPortalOpen(true)}
        onOpenAdminPortal={() => setViewMode('admin')}
        userEmail={firebaseUserEmail}
      />

      {/* 1. HERO SECTION */}
      <section id="home" className="relative overflow-hidden border-b border-white/10">
        <div className="absolute inset-0">
          <img
            src="/src/assets/images/hero_barber_editorial_1797129792543.jpg"
            alt={`${settings.shopName} master barber grooming experience`}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover object-center opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0B0B0D] via-[#0B0B0D]/85 to-[#0B0B0D]/45" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B0D] via-transparent to-[#0B0B0D]/40" />
        </div>

        <div className="relative mx-auto max-w-[1280px] px-4 py-20 sm:px-6 sm:py-28 lg:px-8 lg:py-36">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#D4A853]">
              <span>{settings.shopName}</span>
              <span aria-hidden="true">·</span>
              <span>Expo Plaza Mall, Greater Noida</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{hoursLabel}</span>
            </div>

            <h1 className="mt-4 font-display text-[clamp(2.5rem,5vw,4.25rem)] font-semibold leading-[1.06] tracking-tight text-[#F5F2EB] text-balance">
              LOOK SHARP. FEEL CONFIDENT.
            </h1>

            <p className="mt-5 max-w-xl text-base leading-relaxed text-[#D0CAC0] sm:text-lg">
              Experience professional grooming, premium haircuts, and personalized barber services.
              Book your appointment online in just a few clicks.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <a
                href="#booking"
                className="inline-flex min-h-[48px] items-center justify-center rounded-lg bg-[#D4A853] px-6 py-3 text-sm font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] transition-colors whitespace-nowrap shrink-0"
              >
                Book Your Appointment
              </a>
              <a
                href="#services"
                className="inline-flex min-h-[48px] items-center justify-center rounded-lg border border-white/20 bg-white/5 px-6 py-3 text-sm font-medium text-[#F5F2EB] hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
              >
                Explore Our Services
              </a>
            </div>

            <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-white/15 pt-6 text-xs text-[#C5BFB4]">
              <span>Professional Grooming</span>
              <span aria-hidden="true">·</span>
              <span>Experienced Barbers</span>
              <span aria-hidden="true">·</span>
              <span>Easy Online Booking</span>
              <span aria-hidden="true">·</span>
              <span>{closedDayLabel}</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. ABOUT OUR BARBER SHOP */}
      <section id="about" className="border-b border-white/10 py-16 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <div className="h-full min-h-[320px] overflow-hidden rounded-2xl border border-white/10 bg-[#141418]">
                <img
                  src="/assets/aistudio/WhatsApp_Image_2026-09-12_at_1.49.56_PM_d22149de.jpeg"
                  alt="Inside Cut Zone Unisex Salon workstations and facial bay"
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            <div className="flex flex-col justify-center lg:col-span-6">
              <p className="text-xs font-medium tracking-widest text-[#D4A853] uppercase">
                About {settings.shopName}
              </p>
              <h2 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-[#F5F2EB] text-balance">
                Crafted Grooming &amp; Clean Aesthetics in Greater Noida
              </h2>

              <div className="mt-5 space-y-4 text-sm leading-relaxed text-[#C5BFB4]">
                <div>
                  <h3 className="font-semibold text-[#F5F2EB]">Our Story</h3>
                  <p className="mt-1">{settings.aboutStory}</p>
                </div>
                <div>
                  <h3 className="font-semibold text-[#F5F2EB]">Our Mission</h3>
                  <p className="mt-1">{settings.aboutMission}</p>
                </div>
              </div>

              <div className="mt-8 grid grid-cols-1 gap-4 border-t border-white/10 pt-6 sm:grid-cols-3">
                <div>
                  <Scissors className="h-4 w-4 text-[#D4A853]" />
                  <h4 className="mt-2 text-sm font-semibold text-[#F5F2EB]">Professional Grooming</h4>
                  <p className="mt-1 text-xs text-[#9C968B]">
                    Tailored fades, classic scissor work, beard sculpting, and skin care.
                  </p>
                </div>
                <div>
                  <ShieldCheck className="h-4 w-4 text-[#D4A853]" />
                  <h4 className="mt-2 text-sm font-semibold text-[#F5F2EB]">Hygiene &amp; Cleanliness</h4>
                  <p className="mt-1 text-xs text-[#9C968B]">
                    Fresh blades per client, sanitized stations, and clean steamed towels.
                  </p>
                </div>
                <div>
                  <HeartHandshake className="h-4 w-4 text-[#D4A853]" />
                  <h4 className="mt-2 text-sm font-semibold text-[#F5F2EB]">Customer Satisfaction</h4>
                  <p className="mt-1 text-xs text-[#9C968B]">
                    Zero rush consultations and transparent INR pricing with instant booking.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. OFFERS & DISCOUNTS */}
      {coupons.length > 0 && (
        <section id="offers" className="border-b border-white/10 bg-[#111115] py-12">
          <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium tracking-widest text-[#D4A853] uppercase">
                  Active Privileges
                </p>
                <h2 className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-[#F5F2EB]">
                  Salon Offers &amp; Promo Codes
                </h2>
              </div>
              <p className="text-xs text-[#9C968B]">
                Copy a code and apply it during Step 6 of checkout.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {coupons.map((c) => (
                <div
                  key={c.id}
                  className="flex flex-col justify-between rounded-xl border border-[#D4A853]/25 bg-[#0B0B0D] p-5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-[#D4A853]">{c.code}</span>
                      <span className="font-mono text-xs text-[#9C968B] tabular-nums">
                        {c.discountType === 'percentage' ? `${c.discountValue}% OFF` : `₹${c.discountValue} OFF`}
                      </span>
                    </div>
                    <h3 className="mt-2 text-base font-semibold text-[#F5F2EB]">{c.title}</h3>
                    <p className="mt-1 text-xs text-[#9C968B]">{c.description}</p>
                  </div>
                  <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 text-xs">
                    <span className="font-mono text-[#7D786E] tabular-nums">Min ₹{c.minBookingInr}</span>
                    <button
                      type="button"
                      onClick={() => handleCopyCoupon(c.code)}
                      className="inline-flex items-center gap-1.5 font-medium text-[#D4A853] hover:text-[#E2BA6B] cursor-pointer"
                    >
                      {copiedCode === c.code ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedCode === c.code ? 'Copied' : 'Copy Code'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 4. SERVICES & PRICING */}
      <section id="services" className="border-b border-white/10 py-16 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div>
              <p className="text-xs font-medium tracking-widest text-[#D4A853] uppercase">
                Grooming Menu
              </p>
              <h2 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-[#F5F2EB]">
                Services &amp; Transparent Pricing
              </h2>
              <p className="mt-2 max-w-xl text-sm text-[#9C968B]">
                Select multiple services to build a custom grooming session. Prices and durations update live.
              </p>
            </div>

            {selectedServiceSummary.count > 0 && (
              <div className="flex items-center gap-4 rounded-xl border border-[#D4A853]/35 bg-[#141418] px-4 py-3">
                <div className="text-xs">
                  <div className="text-[#9C968B]">
                    {selectedServiceSummary.count} service{selectedServiceSummary.count > 1 ? 's' : ''} selected
                  </div>
                  <div className="font-mono font-semibold text-[#F5F2EB] tabular-nums">
                    ₹{selectedServiceSummary.total} · {selectedServiceSummary.duration} min
                  </div>
                </div>
                <button
                  type="button"
                  onClick={scrollToBooking}
                  className="rounded-lg bg-[#D4A853] px-4 py-2 text-xs font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] cursor-pointer whitespace-nowrap"
                >
                  Proceed to Slot
                </button>
              </div>
            )}
          </div>

          {/* Category Filter Tabs */}
          <div className="mt-6 flex flex-wrap gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setServiceCategory(cat)}
                className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  serviceCategory === cat
                    ? 'bg-[#D4A853] text-[#0B0B0D] font-semibold'
                    : 'border border-white/10 bg-[#121216] text-[#B8B2A6] hover:text-[#F5F2EB]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredServices.map((svc) => {
              const Icon = SERVICE_ICONS[svc.iconName] || Scissors;
              const isSelected = selectedServiceIds.includes(svc.id);
              return (
                <article
                  key={svc.id}
                  className={`flex flex-col justify-between rounded-2xl border p-6 transition-colors ${
                    isSelected
                      ? 'border-[#D4A853]/70 bg-[#15151A]'
                      : 'border-white/10 bg-[#121216] hover:border-white/25'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-[#0B0B0D] text-[#D4A853]">
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-xl font-semibold text-[#F5F2EB]">₹{svc.priceInr}</div>
                        <div className="text-xs text-[#9C968B]">{svc.durationMinutes} min</div>
                      </div>
                    </div>

                    <div className="mt-4">
                      <div className="text-xs text-[#9C968B]">
                        {svc.category}
                        {svc.isPopular ? ' · Popular' : ''}
                      </div>
                      <h3 className="mt-1 text-lg font-semibold text-[#F5F2EB]">{svc.name}</h3>
                      <p className="mt-2 text-sm leading-relaxed text-[#B8B2A6]">{svc.description}</p>
                    </div>
                  </div>

                  <div className="mt-6 flex items-center gap-2 border-t border-white/10 pt-4">
                    <button
                      type="button"
                      onClick={() => handleToggleServiceSelection(svc.id)}
                      className={`flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-[#D4A853] bg-[#D4A853]/15 text-[#D4A853]'
                          : 'border-white/15 text-[#E5E0D5] hover:bg-white/5'
                      }`}
                    >
                      {isSelected ? (
                        <>
                          <Check className="h-3.5 w-3.5" /> Added
                        </>
                      ) : (
                        'Add Service'
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBookService(svc)}
                      className="flex min-h-[42px] items-center justify-center rounded-lg bg-[#D4A853] px-4 text-xs font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Book Now
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. MEET OUR BARBERS */}
      <section id="barbers" className="border-b border-white/10 bg-[#0F0F13] py-16 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-medium tracking-widest text-[#D4A853] uppercase">
              Our Specialists
            </p>
            <h2 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-[#F5F2EB]">
              Meet Our Barbers &amp; Stylists
            </h2>
            <p className="mt-2 text-sm text-[#9C968B]">
              Choose your preferred barber directly or let the booking engine match the earliest available chair.
            </p>
          </div>

          <div
            className={`mt-10 grid grid-cols-1 gap-6 ${
              barbers.length === 1
                ? 'max-w-md'
                : barbers.length === 2
                  ? 'md:grid-cols-2 max-w-4xl'
                  : 'md:grid-cols-3'
            }`}
          >
            {barbers.map((barber) => (
              <article
                key={barber.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#141418]"
              >
                <div className="aspect-[3/4] w-full overflow-hidden bg-[#1B1B22]">
                  {barber.photoUrl ? (
                    <img
                      src={barber.photoUrl}
                      alt={`${barber.name} – ${barber.designation}`}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#D4A853]">
                      <User className="h-12 w-12" />
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-6">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[#D4A853]">
                      <span>{barber.designation}</span>
                      {barber.experienceLabel && (
                        <span className="text-[#9C968B]">{barber.experienceLabel}</span>
                      )}
                    </div>
                    <h3 className="mt-1 font-display text-2xl font-semibold text-[#F5F2EB]">
                      {barber.name}
                    </h3>
                    <p className="mt-2 text-xs font-medium text-[#E5E0D5]">
                      {barber.specialization}
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-[#9C968B]">{barber.bio}</p>

                    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[#B8B2A6] font-mono tabular-nums">
                      <Clock className="h-3.5 w-3.5 text-[#D4A853]" />
                      <span>
                        {formatTime12h(barber.workingStart)} – {formatTime12h(barber.workingEnd)}
                      </span>
                      {barber.rating && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{barber.rating} ★</span>
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleBookWithBarber(barber.id)}
                    className="mt-6 flex min-h-[44px] w-full items-center justify-center rounded-lg border border-[#D4A853] bg-[#D4A853]/10 px-4 text-xs font-semibold text-[#D4A853] hover:bg-[#D4A853] hover:text-[#0B0B0D] transition-colors cursor-pointer"
                  >
                    Book with This Barber
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 6. APPOINTMENT BOOKING SYSTEM */}
      <section id="booking" className="border-b border-white/10 py-16 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
          <div className="mb-8 max-w-2xl">
            <p className="text-xs font-medium tracking-widest text-[#D4A853] uppercase">
              Live Chair Reservation
            </p>
            <h2 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-[#F5F2EB]">
              Book Your Appointment Online
            </h2>
            <p className="mt-2 text-sm text-[#9C968B]">
              Real-time barber availability with atomic double-booking protection and Razorpay checkout.
            </p>
          </div>

          <BookingWizard
            settings={settings}
            services={services}
            barbers={barbers}
            blocks={blocks}
            razorpayConfigured={razorpayConfigured}
            preselectedServiceIds={selectedServiceIds}
            preselectedBarberId={preselectedBarberId}
            prefillUser={userProfile}
            onBookingCompleted={() => void fetchBootstrap()}
          />
        </div>
      </section>

      {/* 7. GALLERY */}
      <section id="gallery" className="border-b border-white/10 bg-[#0F0F13] py-16 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-medium tracking-widest text-[#D4A853] uppercase">
              Inside The Studio
            </p>
            <h2 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-[#F5F2EB]">
              Salon Gallery &amp; Workstations
            </h2>
            <p className="mt-2 text-sm text-[#9C968B]">
              Take a look inside {settings.shopName} at Expo Plaza Mall, Greater Noida. Click any photo to enlarge.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {GALLERY_ITEMS.map((item) => (
              <button
                key={item.src}
                type="button"
                onClick={() => setLightboxItem(item)}
                className="group relative aspect-[4/3] overflow-hidden rounded-xl border border-white/10 bg-[#141418] text-left cursor-pointer"
              >
                <img
                  src={item.src}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 p-4">
                  <div className="text-sm font-semibold text-[#F5F2EB]">{item.title}</div>
                  <div className="mt-0.5 line-clamp-1 text-xs text-[#C5BFB4]">{item.caption}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 8. CUSTOMER REVIEWS */}
      <section id="reviews" className="border-b border-white/10 py-16 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium tracking-widest text-[#D4A853] uppercase">
                Client Feedback
              </p>
              <h2 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-[#F5F2EB]">
                What Our Guests Say
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setCustomerPortalOpen(true)}
              className="rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-[#E5E0D5] hover:bg-white/5 cursor-pointer"
            >
              Completed a visit? Leave a Review
            </button>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
            {reviews.map((rev) => (
              <article
                key={rev.id}
                className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#121216] p-6"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      {Array.from({ length: rev.rating }).map((_, idx) => (
                        <Star key={idx} className="h-4 w-4 fill-[#D4A853] text-[#D4A853]" />
                      ))}
                    </div>
                    <span className="text-[11px] text-[#9C968B]">
                      {rev.isSample ? 'Sample Review' : 'Verified Visit'}
                    </span>
                  </div>
                  <p className="mt-4 text-sm leading-relaxed text-[#E5E0D5]">"{rev.comment}"</p>
                </div>

                <div className="mt-6 flex items-center justify-between border-t border-white/10 pt-4 text-xs text-[#9C968B]">
                  <span className="font-semibold text-[#F5F2EB]">{rev.customerName}</span>
                  <span>{rev.barberName ? `With ${rev.barberName}` : ''}</span>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 9. CONTACT & LOCATION */}
      <section id="contact" className="border-b border-white/10 bg-[#0F0F13] py-16 sm:py-24">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
            {/* Left Info + Map */}
            <div className="space-y-6 lg:col-span-6">
              <div>
                <p className="text-xs font-medium tracking-widest text-[#D4A853] uppercase">
                  Visit The Salon
                </p>
                <h2 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-[#F5F2EB]">
                  {settings.shopName}
                </h2>
                <p className="mt-1 text-sm text-[#9C968B]">
                  Founder: {settings.founderName} · {settings.tagline}
                </p>
              </div>

              <div className="space-y-3 text-sm text-[#D0CAC0]">
                <div className="flex items-start gap-3">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#D4A853]" />
                  <span>{settings.address}</span>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  <Phone className="h-4 w-4 shrink-0 text-[#D4A853]" />
                  <span>
                    {settings.phone}
                    {settings.secondaryPhone ? ` / ${settings.secondaryPhone}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <Mail className="h-4 w-4 shrink-0 text-[#D4A853]" />
                  <span>{settings.email}</span>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  <Clock className="h-4 w-4 shrink-0 text-[#D4A853]" />
                  <span>
                    {hoursLabel} · {closedDayLabel}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <a
                  href={telHref}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#D4A853] px-4 py-2 text-xs font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B]"
                >
                  <Phone className="h-3.5 w-3.5" />
                  Call Now
                </a>
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp Us
                </a>
                <a
                  href={settings.googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-xs font-medium text-[#F5F2EB] hover:bg-white/10"
                >
                  <Navigation className="h-3.5 w-3.5 text-[#D4A853]" />
                  Get Directions
                </a>
              </div>

              <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#141418]">
                <iframe
                  title="Cut Zone Unisex Salon Location Map"
                  src="https://maps.google.com/maps?q=Expo+Plaza+Mall+Greater+Noida&t=&z=15&ie=UTF8&iwloc=&output=embed"
                  loading="lazy"
                  className="h-64 w-full border-0 grayscale contrast-125"
                />
              </div>
            </div>

            {/* Right Contact Enquiry Form */}
            <div className="lg:col-span-6">
              <form
                onSubmit={handleEnquirySubmit}
                className="rounded-2xl border border-white/10 bg-[#121216] p-6 sm:p-8"
              >
                <h3 className="font-display text-2xl font-semibold text-[#F5F2EB]">
                  Send an Enquiry
                </h3>
                <p className="mt-1 text-sm text-[#9C968B]">
                  Questions about group groom packages, bridal styling, or custom appointments? Write to us.
                </p>

                {enquiryStatus && (
                  <div
                    className={`mt-4 rounded-xl border p-3.5 text-xs ${
                      enquiryStatus.ok
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-red-500/30 bg-red-500/10 text-red-200'
                    }`}
                  >
                    {enquiryStatus.text}
                  </div>
                )}

                <div className="mt-6 space-y-4">
                  <div>
                    <label htmlFor="enq-name" className="mb-1.5 block text-xs text-[#B8B2A6]">
                      Your Name *
                    </label>
                    <input
                      id="enq-name"
                      type="text"
                      required
                      value={enquiryForm.name}
                      onChange={(e) => setEnquiryForm({ ...enquiryForm, name: e.target.value })}
                      placeholder="Full Name"
                      className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:border-[#D4A853] focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="enq-phone" className="mb-1.5 block text-xs text-[#B8B2A6]">
                        Phone / WhatsApp *
                      </label>
                      <input
                        id="enq-phone"
                        type="tel"
                        required
                        value={enquiryForm.phone}
                        onChange={(e) => setEnquiryForm({ ...enquiryForm, phone: e.target.value })}
                        placeholder="+91 9876543210"
                        className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-[#F5F2EB] font-mono focus:border-[#D4A853] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="enq-email" className="mb-1.5 block text-xs text-[#B8B2A6]">
                        Email (Optional)
                      </label>
                      <input
                        id="enq-email"
                        type="email"
                        value={enquiryForm.email}
                        onChange={(e) => setEnquiryForm({ ...enquiryForm, email: e.target.value })}
                        placeholder="you@example.com"
                        className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:border-[#D4A853] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="enq-message" className="mb-1.5 block text-xs text-[#B8B2A6]">
                      Message *
                    </label>
                    <textarea
                      id="enq-message"
                      rows={4}
                      required
                      value={enquiryForm.message}
                      onChange={(e) => setEnquiryForm({ ...enquiryForm, message: e.target.value })}
                      placeholder="Tell us how we can assist you..."
                      className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:border-[#D4A853] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={enquirySending}
                    className="flex min-h-[46px] w-full items-center justify-center rounded-lg bg-[#D4A853] px-5 py-2.5 text-sm font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] disabled:opacity-50 cursor-pointer"
                  >
                    {enquirySending ? 'Sending...' : 'Send Enquiry'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </section>

      {/* QUIET FOOTER */}
      <footer className="bg-[#0B0B0D] py-10">
        <div className="mx-auto flex max-w-[1280px] flex-col items-start justify-between gap-6 px-4 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div>
            <div className="font-display text-xl font-semibold text-[#F5F2EB]">
              {settings.shopName}
            </div>
            <p className="mt-1 text-xs text-[#9C968B]">
              {settings.address} · All prices in INR (₹)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs text-[#B8B2A6]">
            <a
              href={settings.instagramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 hover:text-[#D4A853]"
            >
              <Instagram className="h-3.5 w-3.5" />
              Instagram
            </a>
            <button
              type="button"
              onClick={() => setCustomerPortalOpen(true)}
              className="hover:text-[#D4A853] cursor-pointer"
            >
              Customer Bookings
            </button>
            <button
              type="button"
              onClick={() => setViewMode('admin')}
              className="hover:text-[#D4A853] cursor-pointer"
            >
              Admin Dashboard
            </button>
          </div>
        </div>
      </footer>

      {/* LIGHTBOX MODAL */}
      {lightboxItem && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxItem(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl overflow-hidden rounded-2xl border border-white/15 bg-[#121216]"
          >
            <button
              type="button"
              aria-label="Close image preview"
              onClick={() => setLightboxItem(null)}
              className="absolute top-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={lightboxItem.src}
              alt={lightboxItem.title}
              referrerPolicy="no-referrer"
              className="max-h-[75vh] w-full object-contain bg-black"
            />
            <div className="p-4">
              <div className="font-semibold text-[#F5F2EB]">{lightboxItem.title}</div>
              <div className="mt-1 text-xs text-[#9C968B]">{lightboxItem.caption}</div>
            </div>
          </div>
        </div>
      )}

      {/* CUSTOMER PORTAL MODAL */}
      <CustomerDashboardModal
        open={customerPortalOpen}
        onClose={() => setCustomerPortalOpen(false)}
        settings={settings}
        firebaseUserEmail={firebaseUserEmail}
        onProfileUpdated={() => {
          void authFetch('/api/auth/me')
            .then((r) => r.json())
            .then((d) => {
              if (d.user) {
                setUserProfile({
                  name: d.user.name || '',
                  email: d.user.email || '',
                  phone: d.user.phone || '',
                });
              }
            })
            .catch(() => {});
        }}
      />
    </div>
  );
}
