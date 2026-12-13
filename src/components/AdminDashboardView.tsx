import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  KeyRound,
  Plus,
  RefreshCw,
  Scissors,
  Settings,
  Shield,
  Tag,
  Trash2,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { auth, signInWithGoogle } from '../lib/firebase.ts';
import type {
  AppointmentRecord,
  BarberBlock,
  BarberProfile,
  BusinessSettings,
  CouponItem,
  PaymentRecord,
  ReviewItem,
  SalonService,
} from '../types/salon.ts';
import { formatDateDisplay } from '../utils/receipt.ts';
import { formatTime12h } from '../utils/scheduling.ts';

interface AdminDashboardViewProps {
  onExit: () => void;
  onDataMutated: () => void;
  firebaseUserEmail: string | null;
}

interface AdminOverviewData {
  kpis: {
    totalBookings: number;
    todayBookings: number;
    upcomingAppointments: number;
    completedAppointments: number;
    cancelledAppointments: number;
    totalRevenueInr: number;
    pendingPaymentsInr: number;
  };
  reports: {
    popularServices: Array<{ name: string; count: number; revenueInr: number }>;
    barberStats: Array<{ barberId: number; name: string; count: number; revenueInr: number }>;
  };
  settings: BusinessSettings;
  appointments: AppointmentRecord[];
  services: SalonService[];
  barbers: BarberProfile[];
  blocks: BarberBlock[];
  coupons: CouponItem[];
  reviews: ReviewItem[];
  customers: Array<{ id: number; fullName: string; phone: string; email: string; createdAt: string }>;
  payments: PaymentRecord[];
  enquiries: Array<{ id: number; name: string; phone: string; email: string; message: string; status: string; createdAt: string }>;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function AdminDashboardView({
  onExit,
  onDataMutated,
  firebaseUserEmail,
}: AdminDashboardViewProps) {
  const [adminSessionToken, setAdminSessionToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<{
    envPasscodeConfigured: boolean;
    claimedPasscodeExists: boolean;
  } | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [claimEmail, setClaimEmail] = useState('');
  const [authError, setAuthError] = useState('');

  const [tab, setTab] = useState<
    'overview' | 'appointments' | 'services' | 'barbers' | 'coupons' | 'reviews' | 'customers' | 'settings'
  >('overview');

  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Appointments filters
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [barberFilter, setBarberFilter] = useState('all');

  // New Service form
  const [newSvc, setNewSvc] = useState({
    name: '',
    category: 'Haircuts',
    description: '',
    priceInr: 199,
    durationMinutes: 30,
  });

  // New Barber form
  const [newBarber, setNewBarber] = useState({
    name: '',
    designation: 'Barber Stylist',
    specialization: '',
    experienceLabel: '',
    photoUrl: '/src/assets/images/barber_portrait_shakeel_1797129794332.jpg',
    workingStart: '10:00',
    workingEnd: '21:00',
    breakStart: '14:00',
    breakEnd: '14:30',
  });

  // New Holiday/Break Block form
  const [newBlock, setNewBlock] = useState({
    barberId: '',
    blockDate: '',
    reason: 'Salon Holiday',
    isFullDay: true,
    startTime: '14:00',
    endTime: '16:00',
  });

  // New Coupon form
  const [newCoupon, setNewCoupon] = useState({
    code: '',
    title: '',
    discountType: 'percentage',
    discountValue: 15,
    minBookingInr: 199,
    maxDiscountInr: 150,
    usageLimit: 100,
    expiresAt: '2027-12-31',
  });

  // Editable Business Settings draft
  const [settingsDraft, setSettingsDraft] = useState<BusinessSettings | null>(null);

  const adminFetch = async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (adminSessionToken) {
      headers.set('Authorization', `Bearer ${adminSessionToken}`);
    } else {
      await auth.authStateReady();
      const user = auth.currentUser;
      if (!user) throw new Error('Admin authentication required');
      const token = await user.getIdToken();
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(url, { ...init, headers });
  };

  const loadAuthStatus = async () => {
    const res = await fetch('/api/admin/auth-status');
    if (res.ok) {
      setAuthStatus(await res.json());
    }
  };

  const loadOverview = async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      const res = await adminFetch('/api/admin/overview');
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setData(null);
          setAuthError(json.error || 'Admin access required.');
          return;
        }
        throw new Error(json.error || 'Failed to load admin overview.');
      }
      setData(json);
      setSettingsDraft(json.settings);
      setAuthError('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to authenticate admin.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAuthStatus();
  }, []);

  useEffect(() => {
    if (adminSessionToken || firebaseUserEmail) {
      void loadOverview();
    }
  }, [adminSessionToken, firebaseUserEmail]);

  const handlePasscodeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Invalid passcode.');
      setAdminSessionToken(json.token);
      setPasscodeInput('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed.');
    }
  };

  const handleClaimPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch('/api/admin/claim-passcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: claimEmail, passcode: passcodeInput }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not claim passcode.');
      setAdminSessionToken(json.token);
      setPasscodeInput('');
      void loadAuthStatus();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Setup failed.');
    }
  };

  const mutateAndRefresh = async (fn: () => Promise<Response>, okText: string) => {
    setErrorMessage('');
    setStatusMessage('');
    try {
      const res = await fn();
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed.');
      setStatusMessage(okText);
      await loadOverview();
      onDataMutated();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Request failed.');
    }
  };

  const filteredAppointments = useMemo(() => {
    if (!data) return [];
    return data.appointments.filter((a) => {
      if (dateFilter && a.appointmentDate !== dateFilter) return false;
      if (barberFilter !== 'all' && String(a.barberId) !== barberFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match =
          a.customerName.toLowerCase().includes(q) ||
          a.bookingRef.toLowerCase().includes(q) ||
          a.customerPhone.includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [data, searchQuery, dateFilter, barberFilter]);

  if (!data) {
    const needsClaim =
      authStatus && !authStatus.envPasscodeConfigured && !authStatus.claimedPasscodeExists;

    return (
      <div className="min-h-screen bg-[#0B0B0D] px-4 py-12 text-[#F5F2EB]">
        <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#121216] p-8">
          <button
            type="button"
            onClick={onExit}
            className="mb-6 inline-flex items-center gap-1.5 text-xs text-[#9C968B] hover:text-[#F5F2EB] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Cut Zone Website
          </button>

          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[#D4A853]/15 text-[#D4A853]">
            <Shield className="h-6 w-6" />
          </div>
          <h1 className="font-display text-3xl font-semibold">Salon Admin Console</h1>
          <p className="mt-2 text-sm text-[#9C968B]">
            Protected workspace for managing appointments, barbers, services, pricing, and Razorpay rules.
          </p>

          {authError && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{authError}</span>
            </div>
          )}

          <div className="mt-6 space-y-5">
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#D4A853] px-4 py-2.5 text-sm font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] cursor-pointer"
            >
              Sign In with Authorized Google Account
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-white/10" />
              <span className="mx-3 text-[11px] text-[#7D786E]">OR PASSCODE ACCESS</span>
              <div className="flex-grow border-t border-white/10" />
            </div>

            {needsClaim ? (
              <form onSubmit={handleClaimPasscode} className="space-y-3">
                <p className="text-xs text-[#D4A853]">
                  First-run setup: Set your owner passcode (stored securely hashed in PostgreSQL).
                </p>
                <input
                  type="email"
                  required
                  value={claimEmail}
                  onChange={(e) => setClaimEmail(e.target.value)}
                  placeholder="Owner email (e.g. shakeelrais.sr@gmail.com)"
                  className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2.5 text-sm text-[#F5F2EB]"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Create admin passcode (min 6 chars)"
                  className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2.5 text-sm text-[#F5F2EB]"
                />
                <button
                  type="submit"
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-[#F5F2EB] hover:bg-white/10 cursor-pointer"
                >
                  <KeyRound className="h-4 w-4 text-[#D4A853]" />
                  Claim Admin Passcode
                </button>
              </form>
            ) : (
              <form onSubmit={handlePasscodeLogin} className="space-y-3">
                <input
                  type="password"
                  required
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Enter admin passcode"
                  className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2.5 text-sm text-[#F5F2EB]"
                />
                <button
                  type="submit"
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-[#F5F2EB] hover:bg-white/10 cursor-pointer"
                >
                  <KeyRound className="h-4 w-4 text-[#D4A853]" />
                  Unlock with Passcode
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  const barberNameMap = new Map(data.barbers.map((b) => [b.id, b.name]));

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-[#F5F2EB]">
      {/* Admin Top Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#121216]/95 px-4 py-3 backdrop-blur-md sm:px-8">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onExit}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-[#B8B2A6] hover:text-[#F5F2EB] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Public Site
            </button>
            <div>
              <h1 className="font-display text-xl font-semibold text-[#F5F2EB]">
                {data.settings.shopName} · Admin Console
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#B8B2A6] hover:text-[#F5F2EB] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sync
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-6 px-4 py-6 sm:px-8 lg:grid-cols-12">
        {/* Sidebar Navigation */}
        <aside className="lg:col-span-2">
          <nav className="flex flex-row gap-1 overflow-x-auto pb-2 lg:flex-col">
            {(
              [
                ['overview', 'Overview & Reports'],
                ['appointments', 'Appointments'],
                ['services', 'Services'],
                ['barbers', 'Barbers & Holidays'],
                ['coupons', 'Offers & Coupons'],
                ['reviews', 'Reviews & Enquiries'],
                ['customers', 'Customers & Payments'],
                ['settings', 'Business Settings'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`rounded-lg px-3.5 py-2.5 text-left text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  tab === key
                    ? 'bg-[#D4A853] text-[#0B0B0D] font-semibold'
                    : 'text-[#B8B2A6] hover:bg-white/5 hover:text-[#F5F2EB]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>
        </aside>

        {/* Main Workspace */}
        <main className="lg:col-span-10 space-y-6">
          {statusMessage && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              {statusMessage}
            </div>
          )}
          {errorMessage && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
              {errorMessage}
            </div>
          )}

          {/* TAB: OVERVIEW & REPORTS */}
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                {[
                  ['Total Bookings', data.kpis.totalBookings],
                  ["Today's Bookings", data.kpis.todayBookings],
                  ['Upcoming', data.kpis.upcomingAppointments],
                  ['Completed', data.kpis.completedAppointments],
                  ['Cancelled', data.kpis.cancelledAppointments],
                  ['Collected Revenue', `₹${data.kpis.totalRevenueInr}`],
                  ['Pending at Salon', `₹${data.kpis.pendingPaymentsInr}`],
                ].map(([label, val]) => (
                  <div
                    key={String(label)}
                    className="rounded-xl border border-white/10 bg-[#121216] p-4"
                  >
                    <div className="text-[11px] text-[#9C968B]">{label}</div>
                    <div className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-[#F5F2EB]">
                      {val}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-white/10 bg-[#121216] p-5">
                  <h3 className="text-sm font-semibold text-[#F5F2EB]">Popular Services Report</h3>
                  <div className="mt-4 divide-y divide-white/10 text-xs">
                    {data.reports.popularServices.length === 0 ? (
                      <p className="py-4 text-[#9C968B]">No completed or confirmed bookings yet.</p>
                    ) : (
                      data.reports.popularServices.map((s) => (
                        <div key={s.name} className="flex items-center justify-between py-2.5">
                          <span className="text-[#E5E0D5]">{s.name}</span>
                          <span className="font-mono tabular-nums text-[#D4A853]">
                            {s.count} bookings · ₹{s.revenueInr}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-[#121216] p-5">
                  <h3 className="text-sm font-semibold text-[#F5F2EB]">Barber-wise Bookings &amp; Value</h3>
                  <div className="mt-4 divide-y divide-white/10 text-xs">
                    {data.reports.barberStats.map((b) => (
                      <div key={b.barberId} className="flex items-center justify-between py-2.5">
                        <span className="text-[#E5E0D5]">{b.name}</span>
                        <span className="font-mono tabular-nums text-[#D4A853]">
                          {b.count} bookings · ₹{b.revenueInr}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: APPOINTMENTS */}
          {tab === 'appointments' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-[#121216] p-4">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search customer name, phone, or CZ-..."
                  className="flex-1 min-w-[200px] rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                />
                <input
                  type="date"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                />
                <select
                  value={barberFilter}
                  onChange={(e) => setBarberFilter(e.target.value)}
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                >
                  <option value="all">All Barbers</option>
                  {data.barbers.map((b) => (
                    <option key={b.id} value={String(b.id)}>
                      {b.name}
                    </option>
                  ))}
                </select>
                {(dateFilter || searchQuery || barberFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setDateFilter('');
                      setSearchQuery('');
                      setBarberFilter('all');
                    }}
                    className="text-xs text-[#D4A853] cursor-pointer"
                  >
                    Clear Filters
                  </button>
                )}
              </div>

              <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#121216]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 text-[#9C968B]">
                    <tr>
                      <th className="px-4 py-3">Booking</th>
                      <th className="px-4 py-3">Customer</th>
                      <th className="px-4 py-3">Barber &amp; Services</th>
                      <th className="px-4 py-3">Schedule</th>
                      <th className="px-4 py-3">Payment</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {filteredAppointments.map((a) => (
                      <tr key={a.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 font-mono text-[#D4A853]">{a.bookingRef}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#F5F2EB]">{a.customerName}</div>
                          <div className="font-mono text-[11px] text-[#9C968B]">{a.customerPhone}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-[#E5E0D5]">{barberNameMap.get(a.barberId)}</div>
                          <div className="text-[11px] text-[#9C968B]">
                            {a.serviceSnapshot.map((s) => s.name).join(', ')}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <div>{formatDateDisplay(a.appointmentDate)}</div>
                          <div className="text-[11px] text-[#9C968B]">{formatTime12h(a.startTime)}</div>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <div>₹{a.totalInr} · {a.paymentStatus}</div>
                          {a.remainingInr > 0 && (
                            <div className="text-[11px] text-[#D4A853]">Due ₹{a.remainingInr}</div>
                          )}
                        </td>
                        <td className="px-4 py-3">{a.status}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {a.status !== 'Confirmed' && a.status !== 'Completed' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void mutateAndRefresh(
                                    () =>
                                      adminFetch(`/api/admin/appointments/${a.id}`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({ status: 'Confirmed' }),
                                      }),
                                    `Confirmed ${a.bookingRef}`,
                                  )
                                }
                                className="rounded border border-emerald-500/40 px-2 py-1 text-[11px] text-emerald-300 cursor-pointer"
                              >
                                Confirm
                              </button>
                            )}
                            {a.status === 'Confirmed' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void mutateAndRefresh(
                                    () =>
                                      adminFetch(`/api/admin/appointments/${a.id}`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({ status: 'Completed' }),
                                      }),
                                    `Marked ${a.bookingRef} completed`,
                                  )
                                }
                                className="rounded border border-[#D4A853]/40 px-2 py-1 text-[11px] text-[#D4A853] cursor-pointer"
                              >
                                Complete
                              </button>
                            )}
                            {a.paymentStatus !== 'Paid' && a.status !== 'Cancelled' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void mutateAndRefresh(
                                    () =>
                                      adminFetch(`/api/admin/appointments/${a.id}`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({ paymentStatus: 'Paid' }),
                                      }),
                                    `Marked ${a.bookingRef} fully paid`,
                                  )
                                }
                                className="rounded border border-white/20 px-2 py-1 text-[11px] text-[#E5E0D5] cursor-pointer"
                              >
                                Mark Paid
                              </button>
                            )}
                            {a.status !== 'Cancelled' && a.status !== 'Completed' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void mutateAndRefresh(
                                    () =>
                                      adminFetch(`/api/admin/appointments/${a.id}`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({
                                          status: 'Cancelled',
                                          cancelledReason: 'Cancelled by salon admin',
                                        }),
                                      }),
                                    `Cancelled ${a.bookingRef}`,
                                  )
                                }
                                className="rounded border border-red-500/30 px-2 py-1 text-[11px] text-red-300 cursor-pointer"
                              >
                                Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: SERVICES */}
          {tab === 'services' && (
            <div className="space-y-6">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void mutateAndRefresh(
                    () =>
                      adminFetch('/api/admin/services', {
                        method: 'POST',
                        body: JSON.stringify(newSvc),
                      }),
                    `Added service ${newSvc.name}`,
                  );
                  setNewSvc({ name: '', category: 'Haircuts', description: '', priceInr: 199, durationMinutes: 30 });
                }}
                className="grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-[#121216] p-5 sm:grid-cols-6"
              >
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] text-[#9C968B]">Service Name</label>
                  <input
                    required
                    value={newSvc.name}
                    onChange={(e) => setNewSvc({ ...newSvc, name: e.target.value })}
                    placeholder="e.g., De-Tan Facial"
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#9C968B]">Category</label>
                  <input
                    value={newSvc.category}
                    onChange={(e) => setNewSvc({ ...newSvc, category: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#9C968B]">Price (₹)</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={newSvc.priceInr}
                    onChange={(e) => setNewSvc({ ...newSvc, priceInr: Number(e.target.value) })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#9C968B]">Duration (min)</label>
                  <input
                    type="number"
                    min={10}
                    required
                    value={newSvc.durationMinutes}
                    onChange={(e) => setNewSvc({ ...newSvc, durationMinutes: Number(e.target.value) })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    className="flex h-[34px] w-full items-center justify-center gap-1 rounded-lg bg-[#D4A853] px-3 text-xs font-semibold text-[#0B0B0D] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Service
                  </button>
                </div>
                <div className="sm:col-span-6">
                  <input
                    required
                    value={newSvc.description}
                    onChange={(e) => setNewSvc({ ...newSvc, description: e.target.value })}
                    placeholder="Service description..."
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                  />
                </div>
              </form>

              <div className="space-y-3">
                {data.services.map((svc) => (
                  <div
                    key={svc.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/10 bg-[#121216] p-4"
                  >
                    <div className="min-w-[220px] flex-1">
                      <div className="font-semibold text-[#F5F2EB]">{svc.name}</div>
                      <div className="text-xs text-[#9C968B]">{svc.description}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <label className="flex items-center gap-1.5 text-[#9C968B]">
                        ₹
                        <input
                          type="number"
                          defaultValue={svc.priceInr}
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (val > 0 && val !== svc.priceInr) {
                              void mutateAndRefresh(
                                () =>
                                  adminFetch(`/api/admin/services/${svc.id}`, {
                                    method: 'PUT',
                                    body: JSON.stringify({ ...svc, priceInr: val }),
                                  }),
                                `Updated price for ${svc.name}`,
                              );
                            }
                          }}
                          className="w-20 rounded border border-white/15 bg-[#0B0B0D] px-2 py-1 text-[#F5F2EB] font-mono"
                        />
                      </label>
                      <label className="flex items-center gap-1.5 text-[#9C968B]">
                        Min
                        <input
                          type="number"
                          defaultValue={svc.durationMinutes}
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (val >= 10 && val !== svc.durationMinutes) {
                              void mutateAndRefresh(
                                () =>
                                  adminFetch(`/api/admin/services/${svc.id}`, {
                                    method: 'PUT',
                                    body: JSON.stringify({ ...svc, durationMinutes: val }),
                                  }),
                                `Updated duration for ${svc.name}`,
                              );
                            }
                          }}
                          className="w-16 rounded border border-white/15 bg-[#0B0B0D] px-2 py-1 text-[#F5F2EB] font-mono"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          void mutateAndRefresh(
                            () =>
                              adminFetch(`/api/admin/services/${svc.id}`, {
                                method: 'PUT',
                                body: JSON.stringify({ ...svc, isActive: !svc.isActive }),
                              }),
                            `${svc.name} ${svc.isActive ? 'disabled' : 'enabled'}`,
                          )
                        }
                        className={`rounded-lg px-3 py-1.5 font-medium cursor-pointer ${
                          svc.isActive
                            ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            : 'border border-white/15 bg-white/5 text-[#9C968B]'
                        }`}
                      >
                        {svc.isActive ? 'Active' : 'Disabled'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void mutateAndRefresh(
                            () =>
                              adminFetch(`/api/admin/services/${svc.id}`, {
                                method: 'DELETE',
                              }),
                            `Deleted ${svc.name}`,
                          )
                        }
                        className="p-1.5 text-red-400 hover:text-red-300 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB: BARBERS & HOLIDAYS */}
          {tab === 'barbers' && (
            <div className="space-y-6">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void mutateAndRefresh(
                    () =>
                      adminFetch('/api/admin/barbers', {
                        method: 'POST',
                        body: JSON.stringify({
                          ...newBarber,
                          serviceIds: data.services.map((s) => s.id),
                        }),
                      }),
                    `Added barber ${newBarber.name}`,
                  );
                  setNewBarber({ ...newBarber, name: '', specialization: '' });
                }}
                className="grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-[#121216] p-5 sm:grid-cols-4"
              >
                <input
                  required
                  value={newBarber.name}
                  onChange={(e) => setNewBarber({ ...newBarber, name: e.target.value })}
                  placeholder="Barber Name"
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                />
                <input
                  required
                  value={newBarber.designation}
                  onChange={(e) => setNewBarber({ ...newBarber, designation: e.target.value })}
                  placeholder="Designation"
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                />
                <input
                  required
                  value={newBarber.specialization}
                  onChange={(e) => setNewBarber({ ...newBarber, specialization: e.target.value })}
                  placeholder="Specialization"
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[#D4A853] px-4 py-2 text-xs font-semibold text-[#0B0B0D] cursor-pointer"
                >
                  + Add Barber
                </button>
              </form>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {data.barbers.map((barber) => (
                  <div
                    key={barber.id}
                    className="rounded-xl border border-white/10 bg-[#121216] p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-semibold text-[#F5F2EB]">{barber.name}</div>
                        <div className="text-xs text-[#D4A853]">{barber.designation}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void mutateAndRefresh(
                            () =>
                              adminFetch(`/api/admin/barbers/${barber.id}`, {
                                method: 'PUT',
                                body: JSON.stringify({ ...barber, isActive: !barber.isActive }),
                              }),
                            `Updated ${barber.name}`,
                          )
                        }
                        className={`rounded-lg px-2.5 py-1 text-xs ${
                          barber.isActive
                            ? 'border border-emerald-500/30 text-emerald-300'
                            : 'border border-white/15 text-[#9C968B]'
                        }`}
                      >
                        {barber.isActive ? 'Active' : 'Inactive'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs text-[#9C968B] font-mono">
                      <div>Hours: {barber.workingStart} – {barber.workingEnd}</div>
                      <div>Break: {barber.breakStart} – {barber.breakEnd}</div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Holiday / Break Blocks */}
              <div className="rounded-xl border border-white/10 bg-[#121216] p-5 space-y-4">
                <h3 className="text-sm font-semibold text-[#F5F2EB]">
                  Holidays &amp; Specific Unavailable Blocks
                </h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void mutateAndRefresh(
                      () =>
                        adminFetch('/api/admin/blocks', {
                          method: 'POST',
                          body: JSON.stringify({
                            barberId: newBlock.barberId ? Number(newBlock.barberId) : null,
                            blockDate: newBlock.blockDate,
                            reason: newBlock.reason,
                            isFullDay: newBlock.isFullDay,
                            startTime: newBlock.startTime,
                            endTime: newBlock.endTime,
                          }),
                        }),
                      'Added availability block',
                    );
                  }}
                  className="grid grid-cols-1 gap-3 sm:grid-cols-5"
                >
                  <select
                    value={newBlock.barberId}
                    onChange={(e) => setNewBlock({ ...newBlock, barberId: e.target.value })}
                    className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                  >
                    <option value="">Entire Salon (Holiday)</option>
                    {data.barbers.map((b) => (
                      <option key={b.id} value={String(b.id)}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    required
                    value={newBlock.blockDate}
                    onChange={(e) => setNewBlock({ ...newBlock, blockDate: e.target.value })}
                    className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                  />
                  <input
                    required
                    value={newBlock.reason}
                    onChange={(e) => setNewBlock({ ...newBlock, reason: e.target.value })}
                    placeholder="Reason (e.g. Festival Closed)"
                    className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                  />
                  <label className="flex items-center gap-2 text-xs text-[#B8B2A6]">
                    <input
                      type="checkbox"
                      checked={newBlock.isFullDay}
                      onChange={(e) => setNewBlock({ ...newBlock, isFullDay: e.target.checked })}
                    />
                    Full Day
                  </label>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#D4A853] px-3 py-2 text-xs font-semibold text-[#0B0B0D] cursor-pointer"
                  >
                    Add Block
                  </button>
                </form>

                <div className="divide-y divide-white/10 text-xs">
                  {data.blocks.map((bl) => (
                    <div key={bl.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <span className="font-mono text-[#D4A853]">{bl.blockDate}</span> ·{' '}
                        <span className="text-[#F5F2EB]">
                          {bl.barberId ? barberNameMap.get(bl.barberId) : 'Entire Salon'}
                        </span>{' '}
                        · <span className="text-[#9C968B]">{bl.reason}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void mutateAndRefresh(
                            () => adminFetch(`/api/admin/blocks/${bl.id}`, { method: 'DELETE' }),
                            'Removed block',
                          )
                        }
                        className="text-red-400 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB: COUPONS */}
          {tab === 'coupons' && (
            <div className="space-y-6">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void mutateAndRefresh(
                    () =>
                      adminFetch('/api/admin/coupons', {
                        method: 'POST',
                        body: JSON.stringify(newCoupon),
                      }),
                    `Created coupon ${newCoupon.code}`,
                  );
                  setNewCoupon({ ...newCoupon, code: '', title: '' });
                }}
                className="grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-[#121216] p-5 sm:grid-cols-4"
              >
                <input
                  required
                  value={newCoupon.code}
                  onChange={(e) => setNewCoupon({ ...newCoupon, code: e.target.value.toUpperCase() })}
                  placeholder="CODE (e.g., FESTIVE20)"
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono uppercase"
                />
                <input
                  required
                  value={newCoupon.title}
                  onChange={(e) => setNewCoupon({ ...newCoupon, title: e.target.value })}
                  placeholder="Offer Title"
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                />
                <select
                  value={newCoupon.discountType}
                  onChange={(e) => setNewCoupon({ ...newCoupon, discountType: e.target.value })}
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed">Fixed ₹</option>
                </select>
                <input
                  type="number"
                  min={1}
                  value={newCoupon.discountValue}
                  onChange={(e) => setNewCoupon({ ...newCoupon, discountValue: Number(e.target.value) })}
                  placeholder="Value"
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                />
                <input
                  type="number"
                  min={0}
                  value={newCoupon.minBookingInr}
                  onChange={(e) => setNewCoupon({ ...newCoupon, minBookingInr: Number(e.target.value) })}
                  placeholder="Min Booking ₹"
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                />
                <input
                  type="number"
                  min={1}
                  value={newCoupon.maxDiscountInr}
                  onChange={(e) => setNewCoupon({ ...newCoupon, maxDiscountInr: Number(e.target.value) })}
                  placeholder="Max Discount ₹"
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                />
                <input
                  type="date"
                  value={newCoupon.expiresAt}
                  onChange={(e) => setNewCoupon({ ...newCoupon, expiresAt: e.target.value })}
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[#D4A853] px-4 py-2 text-xs font-semibold text-[#0B0B0D] cursor-pointer"
                >
                  + Create Coupon
                </button>
              </form>

              <div className="space-y-3">
                {data.coupons.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#121216] p-4 text-xs"
                  >
                    <div>
                      <span className="font-mono text-sm font-semibold text-[#D4A853]">{c.code}</span>{' '}
                      · <span className="text-[#F5F2EB]">{c.title}</span>
                      <div className="mt-1 text-[#9C968B] font-mono">
                        {c.discountType === 'percentage' ? `${c.discountValue}%` : `₹${c.discountValue}`} off · Min ₹{c.minBookingInr} · Max ₹{c.maxDiscountInr} · Used {c.usedCount}/{c.usageLimit} · Exp {c.expiresAt}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void mutateAndRefresh(
                            () =>
                              adminFetch(`/api/admin/coupons/${c.id}`, {
                                method: 'PUT',
                                body: JSON.stringify({ ...c, isActive: !c.isActive }),
                              }),
                            `Updated coupon ${c.code}`,
                          )
                        }
                        className="rounded border border-white/15 px-3 py-1 text-[#E5E0D5] cursor-pointer"
                      >
                        {c.isActive ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void mutateAndRefresh(
                            () => adminFetch(`/api/admin/coupons/${c.id}`, { method: 'DELETE' }),
                            `Deleted coupon ${c.code}`,
                          )
                        }
                        className="text-red-400 cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB: REVIEWS & ENQUIRIES */}
          {tab === 'reviews' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-[#121216] p-5 space-y-3">
                <h3 className="text-sm font-semibold text-[#F5F2EB]">Review Moderation</h3>
                {data.reviews.map((r) => (
                  <div key={r.id} className="rounded-lg border border-white/10 bg-[#0B0B0D] p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#F5F2EB]">
                        {r.customerName} ({r.rating}/5)
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void mutateAndRefresh(
                              () =>
                                adminFetch(`/api/admin/reviews/${r.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ isApproved: !r.isApproved }),
                                }),
                              'Updated review status',
                            )
                          }
                          className={`rounded px-2 py-1 ${
                            r.isApproved ? 'text-emerald-300 border border-emerald-500/30' : 'text-amber-300 border border-amber-500/30'
                          }`}
                        >
                          {r.isApproved ? 'Published' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void mutateAndRefresh(
                              () => adminFetch(`/api/admin/reviews/${r.id}`, { method: 'DELETE' }),
                              'Removed review',
                            )
                          }
                          className="text-red-400"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                    <p className="mt-1.5 text-[#B8B2A6]">{r.comment}</p>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-white/10 bg-[#121216] p-5 space-y-3">
                <h3 className="text-sm font-semibold text-[#F5F2EB]">Contact Enquiries</h3>
                {data.enquiries.length === 0 ? (
                  <p className="text-xs text-[#9C968B]">No enquiries received yet.</p>
                ) : (
                  data.enquiries.map((enq) => (
                    <div key={enq.id} className="rounded-lg border border-white/10 bg-[#0B0B0D] p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#F5F2EB]">
                          {enq.name} · <span className="font-mono text-[#D4A853]">{enq.phone}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void mutateAndRefresh(
                              () =>
                                adminFetch(`/api/admin/enquiries/${enq.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ status: enq.status === 'Resolved' ? 'New' : 'Resolved' }),
                                }),
                              'Updated enquiry status',
                            )
                          }
                          className="rounded border border-white/15 px-2 py-1 text-[#E5E0D5]"
                        >
                          {enq.status}
                        </button>
                      </div>
                      <p className="mt-1.5 text-[#B8B2A6]">{enq.message}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB: CUSTOMERS & PAYMENTS */}
          {tab === 'customers' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-[#121216] p-5">
                <h3 className="mb-3 text-sm font-semibold text-[#F5F2EB]">Registered &amp; Walk-in Customers</h3>
                <div className="divide-y divide-white/10 text-xs">
                  {data.customers.map((c) => (
                    <div key={c.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <div className="font-medium text-[#F5F2EB]">{c.fullName}</div>
                        <div className="text-[#9C968B]">{c.email || 'No email'}</div>
                      </div>
                      <div className="font-mono text-[#D4A853]">{c.phone}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#121216] p-5">
                <h3 className="mb-3 text-sm font-semibold text-[#F5F2EB]">Payment Ledger</h3>
                <div className="divide-y divide-white/10 text-xs">
                  {data.payments.map((p) => (
                    <div key={p.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <div className="font-mono text-[#F5F2EB]">{p.bookingRef} · {p.status}</div>
                        <div className="text-[11px] text-[#9C968B]">
                          {p.razorpayPaymentId || p.gateway}
                        </div>
                      </div>
                      <div className="font-mono tabular-nums font-semibold text-[#D4A853]">
                        ₹{p.amountInr}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB: BUSINESS SETTINGS */}
          {tab === 'settings' && settingsDraft && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void mutateAndRefresh(
                  () =>
                    adminFetch('/api/admin/settings', {
                      method: 'PUT',
                      body: JSON.stringify(settingsDraft),
                    }),
                  'Business settings updated successfully',
                );
              }}
              className="space-y-6 rounded-xl border border-white/10 bg-[#121216] p-6"
            >
              <h3 className="text-base font-semibold text-[#F5F2EB]">
                Business Profile, Timings &amp; Payment Rules
              </h3>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Business Name</label>
                  <input
                    value={settingsDraft.shopName}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, shopName: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Tagline</label>
                  <input
                    value={settingsDraft.tagline}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, tagline: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs text-[#9C968B]">Shop Address</label>
                  <input
                    value={settingsDraft.address}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, address: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Primary Phone</label>
                  <input
                    value={settingsDraft.phone}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, phone: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">WhatsApp Number</label>
                  <input
                    value={settingsDraft.whatsappNumber}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, whatsappNumber: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Email</label>
                  <input
                    value={settingsDraft.email}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, email: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Weekly Closed Day</label>
                  <select
                    value={settingsDraft.weeklyClosedDay === null ? '' : String(settingsDraft.weeklyClosedDay)}
                    onChange={(e) =>
                      setSettingsDraft({
                        ...settingsDraft,
                        weeklyClosedDay: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                  >
                    <option value="">Open All 7 Days</option>
                    {WEEKDAYS.map((day, idx) => (
                      <option key={day} value={String(idx)}>
                        {day}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Opening Time (24h)</label>
                  <input
                    type="time"
                    value={settingsDraft.openingTime}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, openingTime: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Closing Time (24h)</label>
                  <input
                    type="time"
                    value={settingsDraft.closingTime}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, closingTime: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Slot Interval (minutes)</label>
                  <input
                    type="number"
                    min={15}
                    value={settingsDraft.bookingIntervalMinutes}
                    onChange={(e) =>
                      setSettingsDraft({
                        ...settingsDraft,
                        bookingIntervalMinutes: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Advance Payment Type &amp; Value</label>
                  <div className="flex gap-2">
                    <select
                      value={settingsDraft.advanceType}
                      onChange={(e) => setSettingsDraft({ ...settingsDraft, advanceType: e.target.value })}
                      className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB]"
                    >
                      <option value="fixed">Fixed ₹</option>
                      <option value="percentage">Percentage %</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={settingsDraft.advanceValue}
                      onChange={(e) =>
                        setSettingsDraft({ ...settingsDraft, advanceValue: Number(e.target.value) })
                      }
                      className="flex-1 rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Tax Rate (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={settingsDraft.taxRatePercent}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, taxRatePercent: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#9C968B]">Cancel / Reschedule Notice (Hours)</label>
                  <input
                    type="number"
                    min={0}
                    value={settingsDraft.cancellationWindowHours}
                    onChange={(e) =>
                      setSettingsDraft({
                        ...settingsDraft,
                        cancellationWindowHours: Number(e.target.value),
                        rescheduleWindowHours: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 border-t border-white/10 pt-4 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={settingsDraft.allowAdvancePayment}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, allowAdvancePayment: e.target.checked })
                    }
                  />
                  Allow Partial Advance Payment
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={settingsDraft.allowFullPayment}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, allowFullPayment: e.target.checked })
                    }
                  />
                  Allow Full Online Payment
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={settingsDraft.allowPayAtShop}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, allowPayAtShop: e.target.checked })
                    }
                  />
                  Allow Pay at Salon
                </label>
              </div>

              <button
                type="submit"
                className="rounded-lg bg-[#D4A853] px-6 py-2.5 text-xs font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] cursor-pointer"
              >
                Save Business Settings
              </button>
            </form>
          )}
        </main>
      </div>
    </div>
  );
}
