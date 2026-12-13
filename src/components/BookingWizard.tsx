import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  MessageCircle,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Tag,
  User,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { auth } from '../lib/firebase.ts';
import type {
  AppointmentRecord,
  BarberBlock,
  BarberProfile,
  BusinessSettings,
  SalonService,
  SlotItem,
} from '../types/salon.ts';
import {
  buildGoogleCalendarUrl,
  buildWhatsAppConfirmationUrl,
  downloadBookingReceipt,
  formatDateDisplay,
} from '../utils/receipt.ts';
import {
  computePricingBreakdown,
  formatTime12h,
  getDayOfWeekFromDateStr,
  getTodayIstDate,
} from '../utils/scheduling.ts';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (resp: unknown) => void) => void;
    };
  }
}

interface BookingWizardProps {
  settings: BusinessSettings;
  services: SalonService[];
  barbers: BarberProfile[];
  blocks: BarberBlock[];
  razorpayConfigured: boolean;
  preselectedServiceIds: number[];
  preselectedBarberId: number | 'any';
  prefillUser?: { name: string; email: string; phone: string } | null;
  onBookingCompleted?: () => void;
}

function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

async function loadRazorpayScript(): Promise<boolean> {
  if (window.Razorpay) return true;
  return new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function BookingWizard({
  settings,
  services,
  barbers,
  blocks,
  razorpayConfigured,
  preselectedServiceIds,
  preselectedBarberId,
  prefillUser,
  onBookingCompleted,
}: BookingWizardProps) {
  const todayIst = useMemo(() => getTodayIstDate(), []);

  const [step, setStep] = useState<number>(1);
  const [selectedServiceIds, setSelectedServiceIds] = useState<number[]>(
    preselectedServiceIds.length > 0 ? preselectedServiceIds : services[0] ? [services[0].id] : [],
  );
  const [selectedBarberId, setSelectedBarberId] = useState<number | 'any'>(preselectedBarberId);
  const [selectedDate, setSelectedDate] = useState<string>(todayIst);
  const [selectedSlot, setSelectedSlot] = useState<SlotItem | null>(null);

  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [closedMessage, setClosedMessage] = useState('');

  const [customerName, setCustomerName] = useState(prefillUser?.name || '');
  const [customerPhone, setCustomerPhone] = useState(prefillUser?.phone || '');
  const [customerEmail, setCustomerEmail] = useState(prefillUser?.email || '');
  const [notes, setNotes] = useState('');

  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountInr: number } | null>(null);
  const [couponMessage, setCouponMessage] = useState('');
  const [couponLoading, setCouponLoading] = useState(false);

  const defaultMode: 'full' | 'advance' | 'shop' =
    razorpayConfigured && settings.allowAdvancePayment
      ? 'advance'
      : razorpayConfigured && settings.allowFullPayment
        ? 'full'
        : settings.allowPayAtShop
          ? 'shop'
          : 'advance';
  const [paymentMode, setPaymentMode] = useState<'full' | 'advance' | 'shop'>(defaultMode);

  const [heldBooking, setHeldBooking] = useState<{
    appointment: AppointmentRecord;
    receiptToken: string;
    holdMinutes: number;
  } | null>(null);
  const [holdSecondsLeft, setHoldSecondsLeft] = useState<number>(0);

  const [confirmedAppointment, setConfirmedAppointment] = useState<AppointmentRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Sync external preselection clicks ("Book Now" / "Book with This Barber")
  useEffect(() => {
    if (preselectedServiceIds.length > 0) {
      setSelectedServiceIds(preselectedServiceIds);
      setConfirmedAppointment(null);
      setHeldBooking(null);
    }
  }, [preselectedServiceIds]);

  useEffect(() => {
    setSelectedBarberId(preselectedBarberId);
  }, [preselectedBarberId]);

  useEffect(() => {
    if (prefillUser) {
      if (prefillUser.name && !customerName) setCustomerName(prefillUser.name);
      if (prefillUser.email && !customerEmail) setCustomerEmail(prefillUser.email);
      if (prefillUser.phone && !customerPhone) setCustomerPhone(prefillUser.phone);
    }
  }, [prefillUser]);

  const selectedServices = useMemo(
    () => services.filter((s) => selectedServiceIds.includes(s.id)),
    [services, selectedServiceIds],
  );

  const totalDuration = useMemo(
    () => selectedServices.reduce((sum, s) => sum + s.durationMinutes, 0),
    [selectedServices],
  );

  const subtotalInr = useMemo(
    () => selectedServices.reduce((sum, s) => sum + s.priceInr, 0),
    [selectedServices],
  );

  const eligibleBarbers = useMemo(() => {
    return barbers.filter((b) =>
      selectedServiceIds.every((sid) => b.serviceIds.includes(sid)),
    );
  }, [barbers, selectedServiceIds]);

  // Reset selected barber if no longer eligible
  useEffect(() => {
    if (
      selectedBarberId !== 'any' &&
      !eligibleBarbers.some((b) => b.id === selectedBarberId)
    ) {
      setSelectedBarberId('any');
    }
  }, [eligibleBarbers, selectedBarberId]);

  // Build 14 upcoming days with closed/holiday checks
  const quickDates = useMemo(() => {
    const arr: Array<{ date: string; dayShort: string; dateNum: string; monthShort: string; disabled: boolean; reason?: string }> = [];
    for (let i = 0; i < 14; i++) {
      const dateStr = addDaysToDateStr(todayIst, i);
      const weekday = getDayOfWeekFromDateStr(dateStr);
      const isWeeklyClosed = settings.weeklyClosedDay !== null && settings.weeklyClosedDay === weekday;
      const holiday = blocks.find((bl) => bl.barberId === null && bl.isFullDay && bl.blockDate === dateStr);
      const [y, m, d] = dateStr.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      arr.push({
        date: dateStr,
        dayShort: i === 0 ? 'Today' : new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' }).format(dt),
        dateNum: String(d),
        monthShort: new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' }).format(dt),
        disabled: isWeeklyClosed || Boolean(holiday),
        reason: isWeeklyClosed ? 'Weekly Off' : holiday?.reason,
      });
    }
    return arr;
  }, [todayIst, settings.weeklyClosedDay, blocks]);

  // Fetch dynamic slots whenever date / barber / services change
  const loadAvailability = async () => {
    if (selectedServiceIds.length === 0 || !selectedDate) return;
    setSlotsLoading(true);
    setErrorMsg('');
    try {
      const params = new URLSearchParams({
        date: selectedDate,
        serviceIds: selectedServiceIds.join(','),
        barberId: String(selectedBarberId),
      });
      const res = await fetch(`/api/availability?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load slots');
      }
      setSlots(data.slots || []);
      setClosedMessage(data.isClosed ? data.closedReason || 'Salon closed on this date.' : '');
      setSelectedSlot((prev) =>
        prev ? (data.slots || []).find((s: SlotItem) => s.time === prev.time && s.status === 'available') || null : null,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch slots.');
      setSlots([]);
    } finally {
      setSlotsLoading(false);
    }
  };

  useEffect(() => {
    if (step >= 3) {
      void loadAvailability();
    }
  }, [selectedDate, selectedBarberId, selectedServiceIds.join(','), step]);

  // Countdown timer for active slot hold
  useEffect(() => {
    if (!heldBooking?.appointment.holdExpiresAt) {
      setHoldSecondsLeft(0);
      return;
    }
    const updateCountdown = () => {
      const expiresMs = new Date(heldBooking.appointment.holdExpiresAt!).getTime();
      const diff = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
      setHoldSecondsLeft(diff);
      if (diff === 0) {
        setHeldBooking(null);
        setErrorMsg('Your temporary checkout hold expired. Please select your slot again.');
        setStep(4);
        void loadAvailability();
      }
    };
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, [heldBooking]);

  const pricing = useMemo(
    () =>
      computePricingBreakdown({
        subtotalInr,
        discountInr: appliedCoupon?.discountInr || 0,
        taxRatePercent: settings.taxRatePercent,
        paymentMode,
        advanceType: settings.advanceType === 'percentage' ? 'percentage' : 'fixed',
        advanceValue: settings.advanceValue,
      }),
    [subtotalInr, appliedCoupon, settings.taxRatePercent, paymentMode, settings.advanceType, settings.advanceValue],
  );

  const toggleService = (id: number) => {
    setSelectedServiceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
    setAppliedCoupon(null);
    setCouponMessage('');
  };

  const handleApplyCoupon = async () => {
    if (!couponInput.trim()) return;
    setCouponLoading(true);
    setCouponMessage('');
    try {
      const res = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: couponInput.trim(), subtotalInr }),
      });
      const data = await res.json();
      if (data.valid) {
        setAppliedCoupon({ code: data.coupon.code, discountInr: data.discountInr });
        setCouponMessage(data.message);
      } else {
        setAppliedCoupon(null);
        setCouponMessage(data.message || 'Invalid coupon.');
      }
    } catch {
      setCouponMessage('Unable to validate coupon.');
    } finally {
      setCouponLoading(false);
    }
  };

  const validateCustomerDetails = (): boolean => {
    if (customerName.trim().length < 2) {
      setErrorMsg('Please enter your full name.');
      return false;
    }
    if (!/^[+\d\s()-]{8,18}$/.test(customerPhone.trim())) {
      setErrorMsg('Please enter a valid 10-digit mobile number.');
      return false;
    }
    if (customerEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      setErrorMsg('Please enter a valid email address.');
      return false;
    }
    setErrorMsg('');
    return true;
  };

  const getOptionalBearerHeaders = async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      await auth.authStateReady();
      const user = auth.currentUser;
      if (user) {
        const token = await user.getIdToken();
        headers['Authorization'] = `Bearer ${token}`;
      }
    } catch {
      // Guest booking continues smoothly
    }
    return headers;
  };

  const openRazorpayCheckout = async (bookingRef: string, receiptToken: string) => {
    const loaded = await loadRazorpayScript();
    if (!loaded || !window.Razorpay) {
      throw new Error('Unable to load Razorpay Checkout SDK. Check your internet connection.');
    }

    const orderRes = await fetch('/api/payments/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingRef, receiptToken }),
    });
    const orderData = await orderRes.json();
    if (!orderRes.ok) {
      throw new Error(orderData.error || 'Could not initiate Razorpay order.');
    }

    return new Promise<void>((resolve, reject) => {
      const rzp = new window.Razorpay!({
        key: orderData.keyId,
        amount: orderData.amountPaise,
        currency: orderData.currency,
        name: settings.shopName,
        description: `Appointment ${bookingRef}`,
        order_id: orderData.orderId,
        prefill: {
          name: customerName.trim(),
          email: customerEmail.trim() || undefined,
          contact: customerPhone.trim(),
        },
        theme: {
          color: '#D4A853',
        },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const verifyRes = await fetch('/api/payments/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                bookingRef,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            const verifyData = await verifyRes.json();
            if (!verifyRes.ok || !verifyData.verified) {
              reject(new Error(verifyData.error || 'Payment verification failed on server.'));
              return;
            }
            setHeldBooking(null);
            setConfirmedAppointment(verifyData.appointment);
            onBookingCompleted?.();
            resolve();
          } catch (err) {
            reject(err);
          }
        },
        modal: {
          ondismiss: () => {
            reject(new Error('Payment window closed. Your slot is still temporarily held—you can retry payment below.'));
          },
        },
      });

      rzp.on('payment.failed', async () => {
        await fetch('/api/payments/failed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ razorpay_order_id: orderData.orderId }),
        });
        reject(new Error('Payment failed at gateway. Please retry or choose another method.'));
      });

      rzp.open();
    });
  };

  const handleConfirmAndPay = async () => {
    if (!selectedSlot) {
      setErrorMsg('Please select an available time slot.');
      return;
    }
    if (!validateCustomerDetails()) return;

    setSubmitting(true);
    setErrorMsg('');

    try {
      // If we already have a held booking (e.g. retrying payment), reuse it
      if (heldBooking && paymentMode !== 'shop') {
        await openRazorpayCheckout(heldBooking.appointment.bookingRef, heldBooking.receiptToken);
        return;
      }

      const headers = await getOptionalBearerHeaders();
      const holdRes = await fetch('/api/bookings/hold', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          serviceIds: selectedServiceIds,
          barberId: selectedBarberId,
          appointmentDate: selectedDate,
          startTime: selectedSlot.time,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim(),
          notes: notes.trim(),
          couponCode: appliedCoupon?.code || '',
          paymentMode,
        }),
      });
      const holdData = await holdRes.json();
      if (!holdRes.ok) {
        if (holdRes.status === 400 && String(holdData.error || '').includes('reserved')) {
          void loadAvailability();
        }
        throw new Error(holdData.error || 'Could not reserve slot.');
      }

      if (paymentMode === 'shop') {
        setConfirmedAppointment(holdData.appointment);
        onBookingCompleted?.();
        return;
      }

      // Online Razorpay flow with active hold
      setHeldBooking({
        appointment: holdData.appointment,
        receiptToken: holdData.receiptToken,
        holdMinutes: holdData.holdMinutes,
      });

      await openRazorpayCheckout(holdData.appointment.bookingRef, holdData.receiptToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete booking.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReleaseHold = async () => {
    if (!heldBooking) return;
    await fetch(`/api/bookings/${heldBooking.appointment.bookingRef}/release`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receiptToken: heldBooking.receiptToken }),
    });
    setHeldBooking(null);
    setErrorMsg('');
    void loadAvailability();
  };

  const resetWizard = () => {
    setConfirmedAppointment(null);
    setHeldBooking(null);
    setSelectedSlot(null);
    setStep(1);
    setErrorMsg('');
    void loadAvailability();
  };

  if (confirmedAppointment) {
    const whatsappUrl = buildWhatsAppConfirmationUrl(settings, confirmedAppointment);
    const calendarUrl = buildGoogleCalendarUrl(settings, confirmedAppointment);

    return (
      <div className="rounded-2xl border border-[#D4A853]/35 bg-[#121216] p-6 sm:p-10">
        <div className="mx-auto max-w-2xl text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <p className="text-xs font-medium tracking-widest text-[#D4A853] uppercase">
            Booking Reference · <span className="font-mono">{confirmedAppointment.bookingRef}</span>
          </p>
          <h3 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-[#F5F2EB]">
            YOUR APPOINTMENT IS CONFIRMED!
          </h3>
          <p className="mt-2 text-sm text-[#B8B2A6]">
            Thank you, {confirmedAppointment.customerName}. Your chair is reserved at {settings.shopName}.
          </p>
        </div>

        <div className="mx-auto mt-8 max-w-2xl divide-y divide-white/10 rounded-xl border border-white/10 bg-[#0B0B0D] p-5 text-sm">
          <div className="flex justify-between py-2.5">
            <span className="text-[#9C968B]">Barber / Specialist</span>
            <span className="font-medium text-[#F5F2EB]">{confirmedAppointment.barberName}</span>
          </div>
          <div className="flex justify-between py-2.5">
            <span className="text-[#9C968B]">Services</span>
            <span className="text-right font-medium text-[#F5F2EB]">
              {confirmedAppointment.serviceSnapshot.map((s) => s.name).join(', ')}
            </span>
          </div>
          <div className="flex justify-between py-2.5">
            <span className="text-[#9C968B]">Date &amp; Time</span>
            <span className="font-mono tabular-nums font-medium text-[#F5F2EB]">
              {formatDateDisplay(confirmedAppointment.appointmentDate)} ·{' '}
              {formatTime12h(confirmedAppointment.startTime)}
            </span>
          </div>
          <div className="flex justify-between py-2.5">
            <span className="text-[#9C968B]">Total Amount</span>
            <span className="font-mono tabular-nums font-semibold text-[#F5F2EB]">
              ₹{confirmedAppointment.totalInr}
            </span>
          </div>
          <div className="flex justify-between py-2.5">
            <span className="text-[#9C968B]">Advance / Paid Online</span>
            <span className="font-mono tabular-nums text-emerald-400">
              ₹
              {confirmedAppointment.paymentStatus === 'Paid'
                ? confirmedAppointment.totalInr
                : confirmedAppointment.paymentStatus === 'Partially Paid'
                  ? confirmedAppointment.advanceInr
                  : 0}
            </span>
          </div>
          <div className="flex justify-between py-2.5">
            <span className="text-[#9C968B]">Remaining at Salon</span>
            <span className="font-mono tabular-nums font-medium text-[#D4A853]">
              ₹{confirmedAppointment.remainingInr}
            </span>
          </div>
          <div className="flex justify-between py-2.5">
            <span className="text-[#9C968B]">Payment Status</span>
            <span className="font-medium text-[#F5F2EB]">{confirmedAppointment.paymentStatus}</span>
          </div>
        </div>

        <div className="mx-auto mt-8 grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => downloadBookingReceipt(settings, confirmedAppointment)}
            className="flex min-h-[46px] items-center justify-center gap-2 rounded-lg bg-[#D4A853] px-4 py-2.5 text-sm font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] transition-colors cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Download Booking Receipt
          </button>
          <a
            href={calendarUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[46px] items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-medium text-[#F5F2EB] hover:bg-white/10 transition-colors"
          >
            <Calendar className="h-4 w-4 text-[#D4A853]" />
            Add to Google Calendar
          </a>
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[46px] items-center justify-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm font-medium text-emerald-300 hover:bg-emerald-500/20 transition-colors"
          >
            <MessageCircle className="h-4 w-4" />
            Send WhatsApp Confirmation
          </a>
          <button
            type="button"
            onClick={resetWizard}
            className="flex min-h-[46px] items-center justify-center gap-2 rounded-lg border border-white/15 px-4 py-2.5 text-sm font-medium text-[#B8B2A6] hover:text-[#F5F2EB] transition-colors cursor-pointer"
          >
            Back to Home / Book Another
          </button>
        </div>
      </div>
    );
  }

  const STEPS = [
    { num: 1, title: 'Services' },
    { num: 2, title: 'Barber' },
    { num: 3, title: 'Date' },
    { num: 4, title: 'Time Slot' },
    { num: 5, title: 'Details' },
    { num: 6, title: 'Confirm & Pay' },
  ];

  return (
    <div className="rounded-2xl border border-white/10 bg-[#121216] p-4 sm:p-8">
      {/* Step Progress Header */}
      <div className="mb-8 flex items-center gap-2 overflow-x-auto pb-2">
        {STEPS.map((s) => {
          const active = step === s.num;
          const completed = step > s.num;
          return (
            <button
              key={s.num}
              type="button"
              disabled={s.num > step}
              onClick={() => s.num < step && setStep(s.num)}
              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-[#D4A853] text-[#0B0B0D] font-semibold'
                  : completed
                    ? 'bg-white/10 text-[#F5F2EB] hover:bg-white/15 cursor-pointer'
                    : 'bg-white/[0.03] text-[#7D786E] cursor-not-allowed'
              }`}
            >
              <span className="font-mono tabular-nums">{String(s.num).padStart(2, '0')}</span>
              <span>{s.title}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mb-6 flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <div className="flex-1">{errorMsg}</div>
        </div>
      )}

      {/* Active Hold Banner */}
      {heldBooking && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D4A853]/40 bg-[#D4A853]/10 p-4 text-sm">
          <div>
            <p className="font-semibold text-[#F5F2EB]">
              Slot Held: {formatDateDisplay(heldBooking.appointment.appointmentDate)} at{' '}
              {formatTime12h(heldBooking.appointment.startTime)}
            </p>
            <p className="text-xs text-[#D4A853] font-mono tabular-nums">
              Ref {heldBooking.appointment.bookingRef} · Expires in{' '}
              {Math.floor(holdSecondsLeft / 60)}:{String(holdSecondsLeft % 60).padStart(2, '0')}
            </p>
          </div>
          <button
            type="button"
            onClick={handleReleaseHold}
            className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-medium text-[#F5F2EB] hover:bg-white/10 cursor-pointer"
          >
            Release Hold
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left Main Step Content */}
        <div className="lg:col-span-8">
          {/* STEP 1: Select Services */}
          {step === 1 && (
            <div>
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-2xl font-semibold text-[#F5F2EB]">
                    01. Select Your Services
                  </h3>
                  <p className="text-sm text-[#9C968B]">
                    Choose one or combine multiple grooming services. Duration and total adjust automatically.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {services.map((svc) => {
                  const checked = selectedServiceIds.includes(svc.id);
                  return (
                    <button
                      key={svc.id}
                      type="button"
                      onClick={() => toggleService(svc.id)}
                      className={`flex items-start justify-between gap-3 rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                        checked
                          ? 'border-[#D4A853] bg-[#D4A853]/10'
                          : 'border-white/10 bg-[#0B0B0D] hover:border-white/25'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#F5F2EB]">{svc.name}</span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs text-[#9C968B]">{svc.description}</p>
                        <div className="mt-2 flex items-center gap-2 text-xs text-[#B8B2A6] font-mono tabular-nums">
                          <span>₹{svc.priceInr}</span>
                          <span aria-hidden="true">·</span>
                          <span>{svc.durationMinutes} min</span>
                        </div>
                      </div>
                      <span
                        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                          checked
                            ? 'border-[#D4A853] bg-[#D4A853] text-[#0B0B0D]'
                            : 'border-white/20 text-transparent'
                        }`}
                      >
                        <Check className="h-4 w-4" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 2: Select Barber */}
          {step === 2 && (
            <div>
              <h3 className="font-display text-2xl font-semibold text-[#F5F2EB]">
                02. Choose Your Barber
              </h3>
              <p className="mt-1 mb-5 text-sm text-[#9C968B]">
                Only specialists available for your selected services are shown below.
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setSelectedBarberId('any')}
                  className={`flex items-center gap-4 rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                    selectedBarberId === 'any'
                      ? 'border-[#D4A853] bg-[#D4A853]/10'
                      : 'border-white/10 bg-[#0B0B0D] hover:border-white/25'
                  }`}
                >
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-white/10 text-[#D4A853]">
                    <Users className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="font-semibold text-[#F5F2EB]">Any Available Barber</div>
                    <p className="mt-0.5 text-xs text-[#9C968B]">
                      Automatically assigns the earliest open specialist for maximum slot flexibility.
                    </p>
                  </div>
                </button>

                {eligibleBarbers.map((barber) => {
                  const active = selectedBarberId === barber.id;
                  return (
                    <button
                      key={barber.id}
                      type="button"
                      onClick={() => setSelectedBarberId(barber.id)}
                      className={`flex items-center gap-4 rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-[#D4A853] bg-[#D4A853]/10'
                          : 'border-white/10 bg-[#0B0B0D] hover:border-white/25'
                      }`}
                    >
                      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-[#1C1C22]">
                        {barber.photoUrl ? (
                          <img
                            src={barber.photoUrl}
                            alt={barber.name}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[#D4A853]">
                            <User className="h-6 w-6" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-[#F5F2EB]">{barber.name}</div>
                        <div className="text-xs text-[#D4A853]">{barber.designation}</div>
                        <div className="mt-1 truncate text-xs text-[#9C968B]">
                          {barber.specialization}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 3: Select Date */}
          {step === 3 && (
            <div>
              <h3 className="font-display text-2xl font-semibold text-[#F5F2EB]">
                03. Pick an Appointment Date
              </h3>
              <p className="mt-1 mb-5 text-sm text-[#9C968B]">
                Past dates, weekly off days, and salon holidays are disabled automatically.
              </p>

              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-7">
                {quickDates.map((d) => {
                  const active = selectedDate === d.date;
                  return (
                    <button
                      key={d.date}
                      type="button"
                      disabled={d.disabled}
                      onClick={() => {
                        setSelectedDate(d.date);
                        setSelectedSlot(null);
                      }}
                      className={`flex flex-col items-center justify-center rounded-xl border py-3 px-2 text-center transition-colors ${
                        d.disabled
                          ? 'border-white/5 bg-white/[0.02] text-[#5B564E] cursor-not-allowed opacity-60'
                          : active
                            ? 'border-[#D4A853] bg-[#D4A853] text-[#0B0B0D] cursor-pointer'
                            : 'border-white/10 bg-[#0B0B0D] text-[#F5F2EB] hover:border-white/30 cursor-pointer'
                      }`}
                    >
                      <span className="text-[11px] font-medium">{d.dayShort}</span>
                      <span className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
                        {d.dateNum}
                      </span>
                      <span className="text-[11px] opacity-80">{d.monthShort}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-[#0B0B0D] p-4">
                <label htmlFor="booking-date-input" className="text-xs font-medium text-[#B8B2A6]">
                  Or choose a future date:
                </label>
                <input
                  id="booking-date-input"
                  type="date"
                  min={todayIst}
                  value={selectedDate}
                  onChange={(e) => {
                    if (e.target.value >= todayIst) {
                      setSelectedDate(e.target.value);
                      setSelectedSlot(null);
                    }
                  }}
                  className="rounded-lg border border-white/15 bg-[#16161B] px-3 py-2 text-sm text-[#F5F2EB] font-mono"
                />
              </div>
            </div>
          )}

          {/* STEP 4: Select Available Time Slot */}
          {step === 4 && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-2xl font-semibold text-[#F5F2EB]">
                    04. Select an Available Time Slot
                  </h3>
                  <p className="mt-1 text-sm text-[#9C968B]">
                    {formatDateDisplay(selectedDate)} · Total duration {totalDuration} min (IST)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadAvailability()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-[#B8B2A6] hover:text-[#F5F2EB] cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${slotsLoading ? 'animate-spin' : ''}`} />
                  Refresh Slots
                </button>
              </div>

              {/* Color + Text Legend */}
              <div className="mt-4 mb-5 flex flex-wrap items-center gap-4 text-xs text-[#B8B2A6]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-sm border border-emerald-500/60 bg-emerald-500/20" />
                  Available
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-sm border border-red-500/50 bg-red-500/15" />
                  Booked
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-sm border border-white/15 bg-white/5" />
                  Unavailable / Break
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-sm bg-[#D4A853]" />
                  Selected
                </span>
              </div>

              {slotsLoading ? (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {Array.from({ length: 8 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="h-14 animate-pulse rounded-xl border border-white/10 bg-white/5"
                    />
                  ))}
                </div>
              ) : closedMessage ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-center text-sm text-amber-200">
                  {closedMessage}
                </div>
              ) : slots.length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-[#0B0B0D] p-6 text-center text-sm text-[#9C968B]">
                  No slots generated for this date. Please select another date.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
                  {slots.map((slot) => {
                    const isSelected = selectedSlot?.time === slot.time;
                    const isAvail = slot.status === 'available';
                    const isBooked = slot.status === 'booked';

                    let styleClass =
                      'border-white/10 bg-white/[0.03] text-[#6E695F] cursor-not-allowed';
                    if (isSelected) {
                      styleClass =
                        'border-[#D4A853] bg-[#D4A853] text-[#0B0B0D] font-semibold cursor-pointer';
                    } else if (isAvail) {
                      styleClass =
                        'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 cursor-pointer';
                    } else if (isBooked) {
                      styleClass =
                        'border-red-500/30 bg-red-500/10 text-red-300/75 cursor-not-allowed line-through';
                    }

                    return (
                      <button
                        key={slot.time}
                        type="button"
                        disabled={!isAvail}
                        onClick={() => setSelectedSlot(slot)}
                        className={`flex min-h-[54px] flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-colors ${styleClass}`}
                      >
                        <span className="font-mono text-sm tabular-nums">{slot.label}</span>
                        <span className="mt-0.5 text-[10px] opacity-80">
                          {isSelected
                            ? 'Selected'
                            : isAvail
                              ? 'Available'
                              : isBooked
                                ? 'Booked'
                                : slot.reason || 'Unavailable'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* STEP 5: Customer Details */}
          {step === 5 && (
            <div>
              <h3 className="font-display text-2xl font-semibold text-[#F5F2EB]">
                05. Your Contact Details
              </h3>
              <p className="mt-1 mb-5 text-sm text-[#9C968B]">
                Used for your booking confirmation, receipt, and appointment updates.
              </p>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="cust-name" className="mb-1.5 block text-xs font-medium text-[#B8B2A6]">
                    Full Name *
                  </label>
                  <input
                    id="cust-name"
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g., Aarav Sharma"
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder:text-[#666159] focus:border-[#D4A853] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="cust-phone" className="mb-1.5 block text-xs font-medium text-[#B8B2A6]">
                    Mobile Number *
                  </label>
                  <input
                    id="cust-phone"
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="e.g., +91 9876543210"
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder:text-[#666159] focus:border-[#D4A853] focus:outline-none font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="cust-email" className="mb-1.5 block text-xs font-medium text-[#B8B2A6]">
                    Email Address (Optional, recommended for digital receipts)
                  </label>
                  <input
                    id="cust-email"
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder:text-[#666159] focus:border-[#D4A853] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="cust-notes" className="mb-1.5 block text-xs font-medium text-[#B8B2A6]">
                    Styling Notes or Preferences (Optional)
                  </label>
                  <textarea
                    id="cust-notes"
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Low fade, scissor trim on top, sensitive skin, etc."
                    className="w-full rounded-lg border border-white/15 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder:text-[#666159] focus:border-[#D4A853] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* STEP 6: Summary & Razorpay Payment */}
          {step === 6 && (
            <div>
              <h3 className="font-display text-2xl font-semibold text-[#F5F2EB]">
                06. Review &amp; Complete Payment
              </h3>
              <p className="mt-1 mb-5 text-sm text-[#9C968B]">
                Confirm your appointment details, apply any promo code, and choose your payment preference.
              </p>

              {/* Coupon Box */}
              <div className="mb-6 rounded-xl border border-white/10 bg-[#0B0B0D] p-4">
                <label htmlFor="coupon-input" className="mb-2 flex items-center gap-2 text-xs font-medium text-[#B8B2A6]">
                  <Tag className="h-3.5 w-3.5 text-[#D4A853]" />
                  Apply Promo / Offer Code
                </label>
                <div className="flex gap-2">
                  <input
                    id="coupon-input"
                    type="text"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder="FIRSTVISIT / WEEKEND15 / COMBO50"
                    className="flex-1 rounded-lg border border-white/15 bg-[#16161B] px-3 py-2 text-sm text-[#F5F2EB] font-mono uppercase focus:border-[#D4A853] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={couponLoading}
                    onClick={handleApplyCoupon}
                    className="rounded-lg border border-[#D4A853]/50 bg-[#D4A853]/15 px-4 py-2 text-xs font-semibold text-[#D4A853] hover:bg-[#D4A853]/25 cursor-pointer"
                  >
                    {couponLoading ? 'Checking...' : 'Apply'}
                  </button>
                </div>
                {couponMessage && (
                  <p className={`mt-2 text-xs ${appliedCoupon ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {couponMessage}
                  </p>
                )}
              </div>

              {/* Payment Mode Selection */}
              <div className="space-y-3">
                <div className="text-xs font-medium text-[#B8B2A6]">Select Payment Option</div>

                {!razorpayConfigured && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
                    Online Razorpay checkout requires <span className="font-mono">RAZORPAY_KEY_ID</span> and{' '}
                    <span className="font-mono">RAZORPAY_KEY_SECRET</span> in server Secrets. You can confirm immediately via{' '}
                    <strong>Pay at Salon</strong> if enabled below.
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {settings.allowAdvancePayment && (
                    <button
                      type="button"
                      disabled={!razorpayConfigured || Boolean(heldBooking)}
                      onClick={() => setPaymentMode('advance')}
                      className={`rounded-xl border p-4 text-left transition-colors ${
                        !razorpayConfigured || heldBooking
                          ? 'border-white/5 bg-white/[0.02] opacity-50 cursor-not-allowed'
                          : paymentMode === 'advance'
                            ? 'border-[#D4A853] bg-[#D4A853]/10 cursor-pointer'
                            : 'border-white/10 bg-[#0B0B0D] hover:border-white/25 cursor-pointer'
                      }`}
                    >
                      <div className="text-sm font-semibold text-[#F5F2EB]">Pay Advance Online</div>
                      <div className="mt-1 font-mono text-xs text-[#D4A853] tabular-nums">
                        {settings.advanceType === 'percentage'
                          ? `${settings.advanceValue}% upfront`
                          : `₹${Math.min(pricing.totalInr, settings.advanceValue)} upfront`}
                      </div>
                      <p className="mt-1 text-[11px] text-[#9C968B]">
                        UPI, Cards, Net Banking via Razorpay
                      </p>
                    </button>
                  )}

                  {settings.allowFullPayment && (
                    <button
                      type="button"
                      disabled={!razorpayConfigured || Boolean(heldBooking)}
                      onClick={() => setPaymentMode('full')}
                      className={`rounded-xl border p-4 text-left transition-colors ${
                        !razorpayConfigured || heldBooking
                          ? 'border-white/5 bg-white/[0.02] opacity-50 cursor-not-allowed'
                          : paymentMode === 'full'
                            ? 'border-[#D4A853] bg-[#D4A853]/10 cursor-pointer'
                            : 'border-white/10 bg-[#0B0B0D] hover:border-white/25 cursor-pointer'
                      }`}
                    >
                      <div className="text-sm font-semibold text-[#F5F2EB]">Pay Full Amount</div>
                      <div className="mt-1 font-mono text-xs text-[#D4A853] tabular-nums">
                        ₹{pricing.totalInr} now
                      </div>
                      <p className="mt-1 text-[11px] text-[#9C968B]">Zero balance due at salon</p>
                    </button>
                  )}

                  {settings.allowPayAtShop && (
                    <button
                      type="button"
                      disabled={Boolean(heldBooking)}
                      onClick={() => setPaymentMode('shop')}
                      className={`rounded-xl border p-4 text-left transition-colors ${
                        heldBooking
                          ? 'border-white/5 bg-white/[0.02] opacity-50 cursor-not-allowed'
                          : paymentMode === 'shop'
                            ? 'border-[#D4A853] bg-[#D4A853]/10 cursor-pointer'
                            : 'border-white/10 bg-[#0B0B0D] hover:border-white/25 cursor-pointer'
                      }`}
                    >
                      <div className="text-sm font-semibold text-[#F5F2EB]">Pay at Salon</div>
                      <div className="mt-1 font-mono text-xs text-[#D4A853] tabular-nums">
                        ₹{pricing.totalInr} at desk
                      </div>
                      <p className="mt-1 text-[11px] text-[#9C968B]">Cash or UPI after your service</p>
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-5 flex items-center gap-2 text-xs text-[#9C968B]">
                <ShieldCheck className="h-4 w-4 text-[#D4A853]" />
                <span>
                  Slots are reserved atomically in PostgreSQL. Cancellation policy: free changes up to{' '}
                  {settings.cancellationWindowHours}h before appointment.
                </span>
              </div>
            </div>
          )}

          {/* Step Navigation Controls */}
          <div className="mt-8 flex items-center justify-between border-t border-white/10 pt-5">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => {
                  setErrorMsg('');
                  setStep((s) => s - 1);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-[#E5E0D5] hover:bg-white/5 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
                Back
              </button>
            ) : (
              <div />
            )}

            {step < 6 ? (
              <button
                type="button"
                onClick={() => {
                  if (step === 1 && selectedServiceIds.length === 0) {
                    setErrorMsg('Please select at least one service to continue.');
                    return;
                  }
                  if (step === 4 && !selectedSlot) {
                    setErrorMsg('Please choose an available green time slot.');
                    return;
                  }
                  if (step === 5 && !validateCustomerDetails()) return;
                  setErrorMsg('');
                  setStep((s) => s + 1);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#D4A853] px-5 py-2.5 text-sm font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] transition-colors cursor-pointer"
              >
                Continue
                <ChevronRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting || (paymentMode !== 'shop' && !razorpayConfigured)}
                onClick={handleConfirmAndPay}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#D4A853] px-6 py-3 text-sm font-semibold text-[#0B0B0D] hover:bg-[#E2BA6B] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <CreditCard className="h-4 w-4" />
                {submitting
                  ? 'Processing...'
                  : heldBooking
                    ? `Retry Razorpay Payment (₹${pricing.advanceInr})`
                    : paymentMode === 'shop'
                      ? 'Confirm Appointment (Pay at Salon)'
                      : `Pay ₹${pricing.advanceInr} via Razorpay`}
              </button>
            )}
          </div>
        </div>

        {/* Right Live Booking Summary Panel */}
        <aside className="lg:col-span-4">
          <div className="rounded-xl border border-white/10 bg-[#0B0B0D] p-5">
            <h4 className="text-sm font-semibold text-[#F5F2EB]">Booking Summary</h4>

            <div className="mt-4 space-y-2 border-b border-white/10 pb-4 text-xs">
              {selectedServices.length === 0 ? (
                <p className="text-[#9C968B]">No services selected yet.</p>
              ) : (
                selectedServices.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-2">
                    <span className="text-[#E5E0D5]">
                      {s.name}{' '}
                      <span className="text-[#7D786E] font-mono">({s.durationMinutes}m)</span>
                    </span>
                    <span className="font-mono tabular-nums text-[#F5F2EB]">₹{s.priceInr}</span>
                  </div>
                ))
              )}
            </div>

            <div className="mt-4 space-y-2 border-b border-white/10 pb-4 text-xs text-[#B8B2A6]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5">
                  <Scissors className="h-3.5 w-3.5 text-[#D4A853]" />
                  Barber
                </span>
                <span className="font-medium text-[#F5F2EB]">
                  {selectedBarberId === 'any'
                    ? 'Any Available'
                    : barbers.find((b) => b.id === selectedBarberId)?.name || 'Selected'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-[#D4A853]" />
                  Date
                </span>
                <span className="font-mono tabular-nums text-[#F5F2EB]">
                  {formatDateDisplay(selectedDate)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-[#D4A853]" />
                  Time Slot
                </span>
                <span className="font-mono tabular-nums text-[#F5F2EB]">
                  {selectedSlot ? selectedSlot.label : 'Pending selection'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Total Duration</span>
                <span className="font-mono tabular-nums text-[#F5F2EB]">{totalDuration} min</span>
              </div>
            </div>

            <div className="mt-4 space-y-1.5 text-xs">
              <div className="flex justify-between text-[#9C968B]">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">₹{pricing.subtotalInr}</span>
              </div>
              {pricing.discountInr > 0 && (
                <div className="flex justify-between text-emerald-400">
                  <span>Discount ({appliedCoupon?.code})</span>
                  <span className="font-mono tabular-nums">-₹{pricing.discountInr}</span>
                </div>
              )}
              {pricing.taxInr > 0 && (
                <div className="flex justify-between text-[#9C968B]">
                  <span>Taxes ({settings.taxRatePercent}%)</span>
                  <span className="font-mono tabular-nums">₹{pricing.taxInr}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-white/10 pt-2 text-sm font-semibold text-[#F5F2EB]">
                <span>Final Total</span>
                <span className="font-mono tabular-nums">₹{pricing.totalInr}</span>
              </div>
              <div className="flex justify-between text-xs text-[#D4A853]">
                <span>{paymentMode === 'shop' ? 'Payable Online Now' : 'Advance Payable Now'}</span>
                <span className="font-mono tabular-nums font-semibold">₹{pricing.advanceInr}</span>
              </div>
              <div className="flex justify-between text-xs text-[#9C968B]">
                <span>Balance at Salon</span>
                <span className="font-mono tabular-nums">₹{pricing.remainingInr}</span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
