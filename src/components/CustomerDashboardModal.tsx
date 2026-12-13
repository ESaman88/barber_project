import {
  AlertCircle,
  Calendar,
  Download,
  LogOut,
  RefreshCw,
  Star,
  User,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { authFetch, logOut, signInWithGoogle } from '../lib/firebase.ts';
import type {
  AppointmentRecord,
  BusinessSettings,
  PaymentRecord,
  SlotItem,
} from '../types/salon.ts';
import { downloadBookingReceipt, formatDateDisplay } from '../utils/receipt.ts';
import { formatTime12h, getTodayIstDate } from '../utils/scheduling.ts';

interface CustomerDashboardModalProps {
  open: boolean;
  onClose: () => void;
  settings: BusinessSettings;
  firebaseUserEmail: string | null;
  onProfileUpdated: () => void;
}

export function CustomerDashboardModal({
  open,
  onClose,
  settings,
  firebaseUserEmail,
  onProfileUpdated,
}: CustomerDashboardModalProps) {
  const [tab, setTab] = useState<'upcoming' | 'history' | 'payments' | 'profile'>('upcoming');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [appointments, setAppointments] = useState<AppointmentRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');

  // Reschedule modal state
  const [rescheduleTarget, setRescheduleTarget] = useState<AppointmentRecord | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState(getTodayIstDate());
  const [rescheduleSlots, setRescheduleSlots] = useState<SlotItem[]>([]);
  const [rescheduleTime, setRescheduleTime] = useState('');

  // Review state
  const [reviewTarget, setReviewTarget] = useState<AppointmentRecord | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');

  const todayIst = getTodayIstDate();

  const loadDashboard = async () => {
    if (!firebaseUserEmail) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await authFetch('/api/customer/dashboard');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to load bookings.');
      setAppointments(data.appointments || []);
      setPayments(data.payments || []);
      setProfileName(data.user?.name || '');
      setProfilePhone(data.user?.phone || '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && firebaseUserEmail) {
      void loadDashboard();
    }
  }, [open, firebaseUserEmail]);

  useEffect(() => {
    if (!rescheduleTarget || !rescheduleDate) return;
    const fetchSlots = async () => {
      const params = new URLSearchParams({
        date: rescheduleDate,
        serviceIds: rescheduleTarget.serviceIds.join(','),
        barberId: String(rescheduleTarget.barberId),
      });
      const res = await fetch(`/api/availability?${params.toString()}`);
      const data = await res.json();
      setRescheduleSlots(
        (data.slots || []).filter((s: SlotItem) => s.status === 'available'),
      );
      setRescheduleTime('');
    };
    void fetchSlots();
  }, [rescheduleTarget, rescheduleDate]);

  if (!open) return null;

  const upcomingList = appointments.filter(
    (a) => a.status === 'Confirmed' && a.appointmentDate >= todayIst,
  );
  const historyList = appointments.filter(
    (a) => !(a.status === 'Confirmed' && a.appointmentDate >= todayIst) && a.status !== 'Held',
  );

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await authFetch('/api/customer/profile', {
        method: 'PUT',
        body: JSON.stringify({ name: profileName, phone: profilePhone }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update profile.');
      setSuccessMsg('Profile updated. Bookings matching your mobile number are now linked.');
      onProfileUpdated();
      void loadDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Profile update failed.');
    }
  };

  const handleCancelAppointment = async (bookingRef: string) => {
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await authFetch(`/api/customer/appointments/${bookingRef}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled via customer dashboard' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to cancel booking.');
      setSuccessMsg(`Appointment ${bookingRef} cancelled.`);
      void loadDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Cancellation failed.');
    }
  };

  const handleRescheduleSubmit = async () => {
    if (!rescheduleTarget || !rescheduleTime) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await authFetch(
        `/api/customer/appointments/${rescheduleTarget.bookingRef}/reschedule`,
        {
          method: 'POST',
          body: JSON.stringify({
            appointmentDate: rescheduleDate,
            startTime: rescheduleTime,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to reschedule.');
      setSuccessMsg(`Rescheduled ${rescheduleTarget.bookingRef} to ${formatDateDisplay(rescheduleDate)} at ${formatTime12h(rescheduleTime)}.`);
      setRescheduleTarget(null);
      void loadDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Reschedule failed.');
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await authFetch('/api/reviews', {
        method: 'POST',
        body: JSON.stringify({
          bookingRef: reviewTarget.bookingRef,
          rating: reviewRating,
          comment: reviewComment,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to submit review.');
      setSuccessMsg('Thank you! Your review has been sent for salon moderation.');
      setReviewTarget(null);
      setReviewComment('');
      void loadDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Review failed.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Customer Dashboard"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#121216]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="font-display text-2xl font-semibold text-[#F5F2EB]">
              Customer Bookings Portal
            </h2>
            <p className="text-xs text-[#9C968B]">
              {firebaseUserEmail ? `Signed in as ${firebaseUserEmail}` : 'Manage appointments, receipts & profile'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {firebaseUserEmail && (
              <button
                type="button"
                onClick={() => void logOut()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#B8B2A6] hover:text-[#F5F2EB] cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            )}
            <button
              type="button"
              aria-label="Close customer portal"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/15 text-[#B8B2A6] hover:text-[#F5F2EB] cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {!firebaseUserEmail ? (
            <div className="mx-auto max-w-md py-10 text-center">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[#D4A853]/15 text-[#D4A853]">
                <User className="h-6 w-6" />
              </div>
              <h3 className="font-display text-2xl font-semibold text-[#F5F2EB]">
                Sign In to Manage Your Bookings
              </h3>
              <p className="mt-2 text-sm text-[#9C968B]">
                Access upcoming appointments, download payment receipts, reschedule within policy, or submit a review.
              </p>
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="mt-6 inline-flex min-h-[46px] items-center justify-center gap-2 rounded-lg bg-[#D4A853] px-6 py-2.5 text-sm font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] cursor-pointer"
              >
                Continue with Google
              </button>
            </div>
          ) : (
            <>
              {/* Navigation Tabs */}
              <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1 rounded-lg bg-[#0B0B0D] p-1">
                  {(
                    [
                      ['upcoming', `Upcoming (${upcomingList.length})`],
                      ['history', `History (${historyList.length})`],
                      ['payments', `Payments (${payments.length})`],
                      ['profile', 'My Profile'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTab(key)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        tab === key
                          ? 'bg-[#D4A853] text-[#0B0B0D] font-semibold'
                          : 'text-[#B8B2A6] hover:text-[#F5F2EB]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => void loadDashboard()}
                  className="inline-flex items-center gap-1.5 text-xs text-[#B8B2A6] hover:text-[#F5F2EB] cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {errorMsg && (
                <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
                  <span>{errorMsg}</span>
                </div>
              )}
              {successMsg && (
                <div className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                  {successMsg}
                </div>
              )}

              {(tab === 'upcoming' || tab === 'history') && (
                <div className="space-y-3">
                  {(tab === 'upcoming' ? upcomingList : historyList).length === 0 ? (
                    <div className="rounded-xl border border-white/10 bg-[#0B0B0D] p-8 text-center text-sm text-[#9C968B]">
                      {tab === 'upcoming'
                        ? 'No upcoming appointments found. Save your mobile number in My Profile if you booked as a guest.'
                        : 'No past or cancelled appointments yet.'}
                    </div>
                  ) : (
                    (tab === 'upcoming' ? upcomingList : historyList).map((appt) => (
                      <div
                        key={appt.id}
                        className="rounded-xl border border-white/10 bg-[#0B0B0D] p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#9C968B]">
                              <span className="font-mono text-[#D4A853]">{appt.bookingRef}</span>
                              <span aria-hidden="true">·</span>
                              <span>{appt.status}</span>
                              <span aria-hidden="true">·</span>
                              <span>Payment: {appt.paymentStatus}</span>
                            </div>
                            <h4 className="mt-1 text-base font-semibold text-[#F5F2EB]">
                              {appt.serviceSnapshot.map((s) => s.name).join(', ')}
                            </h4>
                            <p className="mt-1 text-xs text-[#B8B2A6] font-mono tabular-nums">
                              {formatDateDisplay(appt.appointmentDate)} · {formatTime12h(appt.startTime)} · Barber: {appt.barberName}
                            </p>
                          </div>

                          <div className="text-right font-mono tabular-nums">
                            <div className="text-base font-semibold text-[#F5F2EB]">
                              ₹{appt.totalInr}
                            </div>
                            {appt.remainingInr > 0 && (
                              <div className="text-xs text-[#D4A853]">
                                Balance ₹{appt.remainingInr}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="mt-4 flex flex-wrap gap-2 border-t border-white/10 pt-3">
                          <button
                            type="button"
                            onClick={() => downloadBookingReceipt(settings, appt)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-[#E5E0D5] hover:bg-white/5 cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Receipt
                          </button>

                          {appt.status === 'Confirmed' && appt.appointmentDate >= todayIst && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setRescheduleTarget(appt);
                                  setRescheduleDate(appt.appointmentDate);
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4A853]/40 px-3 py-1.5 text-xs font-medium text-[#D4A853] hover:bg-[#D4A853]/10 cursor-pointer"
                              >
                                <Calendar className="h-3.5 w-3.5" />
                                Reschedule
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCancelAppointment(appt.bookingRef)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/10 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          )}

                          {appt.status === 'Completed' && !appt.hasReviewed && (
                            <button
                              type="button"
                              onClick={() => setReviewTarget(appt)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4A853]/40 bg-[#D4A853]/10 px-3 py-1.5 text-xs font-medium text-[#D4A853] cursor-pointer"
                            >
                              <Star className="h-3.5 w-3.5" />
                              Leave Review
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {tab === 'payments' && (
                <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#0B0B0D]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/10 text-[#9C968B]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Receipt / Ref</th>
                        <th className="px-4 py-3 font-medium">Method</th>
                        <th className="px-4 py-3 font-medium">Txn ID</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                        <th className="px-4 py-3 font-medium text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {payments.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-[#9C968B]">
                            No payment transactions recorded yet.
                          </td>
                        </tr>
                      ) : (
                        payments.map((p) => (
                          <tr key={p.id}>
                            <td className="px-4 py-3 font-mono text-[#F5F2EB]">
                              {p.receiptNumber || p.bookingRef}
                            </td>
                            <td className="px-4 py-3 text-[#B8B2A6]">{p.method || p.gateway}</td>
                            <td className="px-4 py-3 font-mono text-[#9C968B]">
                              {p.razorpayPaymentId || '—'}
                            </td>
                            <td className="px-4 py-3 text-[#E5E0D5]">{p.status}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-[#F5F2EB]">
                              ₹{p.amountInr}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'profile' && (
                <form
                  onSubmit={handleSaveProfile}
                  className="max-w-md space-y-4 rounded-xl border border-white/10 bg-[#0B0B0D] p-5"
                >
                  <div>
                    <label className="mb-1 block text-xs text-[#B8B2A6]">Full Name</label>
                    <input
                      type="text"
                      required
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-[#16161B] px-3 py-2 text-sm text-[#F5F2EB]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-[#B8B2A6]">
                      Mobile Number (links guest bookings automatically)
                    </label>
                    <input
                      type="tel"
                      value={profilePhone}
                      onChange={(e) => setProfilePhone(e.target.value)}
                      placeholder="+91 9876543210"
                      className="w-full rounded-lg border border-white/15 bg-[#16161B] px-3 py-2 text-sm text-[#F5F2EB] font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#D4A853] px-5 py-2 text-xs font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] cursor-pointer"
                  >
                    Save Profile
                  </button>
                </form>
              )}

              {/* Inline Reschedule Panel */}
              {rescheduleTarget && (
                <div className="mt-6 rounded-xl border border-[#D4A853]/40 bg-[#0B0B0D] p-5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-[#F5F2EB]">
                      Reschedule {rescheduleTarget.bookingRef}
                    </h4>
                    <button
                      type="button"
                      onClick={() => setRescheduleTarget(null)}
                      className="text-xs text-[#9C968B] hover:text-[#F5F2EB]"
                    >
                      Cancel
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-[#9C968B]">
                    Salon policy requires at least {settings.rescheduleWindowHours}h advance notice.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <input
                      type="date"
                      min={todayIst}
                      value={rescheduleDate}
                      onChange={(e) => setRescheduleDate(e.target.value)}
                      className="rounded-lg border border-white/15 bg-[#16161B] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                    />
                    <select
                      value={rescheduleTime}
                      onChange={(e) => setRescheduleTime(e.target.value)}
                      className="rounded-lg border border-white/15 bg-[#16161B] px-3 py-2 text-xs text-[#F5F2EB] font-mono"
                    >
                      <option value="">Select available slot</option>
                      {rescheduleSlots.map((s) => (
                        <option key={s.time} value={s.time}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!rescheduleTime}
                      onClick={() => void handleRescheduleSubmit()}
                      className="rounded-lg bg-[#D4A853] px-4 py-2 text-xs font-semibold text-[#0B0B0D] disabled:opacity-40 cursor-pointer"
                    >
                      Confirm New Slot
                    </button>
                  </div>
                </div>
              )}

              {/* Inline Review Form */}
              {reviewTarget && (
                <form
                  onSubmit={handleReviewSubmit}
                  className="mt-6 rounded-xl border border-[#D4A853]/40 bg-[#0B0B0D] p-5"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-[#F5F2EB]">
                      Review Your Visit ({reviewTarget.bookingRef})
                    </h4>
                    <button
                      type="button"
                      onClick={() => setReviewTarget(null)}
                      className="text-xs text-[#9C968B]"
                    >
                      Close
                    </button>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setReviewRating(star)}
                        className="p-1 cursor-pointer"
                      >
                        <Star
                          className={`h-5 w-5 ${
                            star <= reviewRating
                              ? 'fill-[#D4A853] text-[#D4A853]'
                              : 'text-[#555]'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                  <textarea
                    required
                    rows={3}
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="Share your haircut or grooming experience..."
                    className="mt-3 w-full rounded-lg border border-white/15 bg-[#16161B] p-3 text-sm text-[#F5F2EB]"
                  />
                  <button
                    type="submit"
                    className="mt-3 rounded-lg bg-[#D4A853] px-4 py-2 text-xs font-semibold text-[#0B0B0D] cursor-pointer"
                  >
                    Submit Review
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
