import type { AppointmentRecord, BusinessSettings } from '../types/salon.ts';
import { formatTime12h } from './scheduling.ts';

export function formatDateDisplay(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function buildWhatsAppConfirmationUrl(
  settings: BusinessSettings,
  appt: AppointmentRecord,
): string {
  const digits = settings.whatsappNumber.replace(/[^\d]/g, '');
  const phoneIntl = digits.length === 10 ? `91${digits}` : digits;
  const serviceNames = appt.serviceSnapshot.map((s) => s.name).join(', ');
  const amountPaid =
    appt.paymentStatus === 'Paid'
      ? `₹${appt.totalInr}`
      : appt.paymentStatus === 'Partially Paid'
        ? `₹${appt.advanceInr} (Balance ₹${appt.remainingInr} at salon)`
        : `₹0 (Pay ₹${appt.totalInr} at salon)`;

  const message = `Hello! My appointment at ${settings.shopName} has been booked.

Booking ID: ${appt.bookingRef}
Service: ${serviceNames}
Barber: ${appt.barberName || 'Assigned Stylist'}
Date: ${formatDateDisplay(appt.appointmentDate)}
Time: ${formatTime12h(appt.startTime)}
Amount Paid: ${amountPaid}`;

  return `https://wa.me/${phoneIntl}?text=${encodeURIComponent(message)}`;
}

export function buildGoogleCalendarUrl(
  settings: BusinessSettings,
  appt: AppointmentRecord,
): string {
  const dateCompact = appt.appointmentDate.replace(/-/g, '');
  const startCompact = `${appt.startTime.replace(':', '')}00`;
  const endCompact = `${appt.endTime.replace(':', '')}00`;
  const servicesList = appt.serviceSnapshot.map((s) => s.name).join(', ');

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `${settings.shopName} – ${servicesList}`,
    dates: `${dateCompact}T${startCompact}/${dateCompact}T${endCompact}`,
    ctz: 'Asia/Kolkata',
    location: `${settings.shopName}, ${settings.address}`,
    details: `Booking Ref: ${appt.bookingRef}\nStylist: ${appt.barberName || 'Assigned Barber'}\nTotal: ₹${appt.totalInr} (${appt.paymentStatus})`,
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function downloadBookingReceipt(
  settings: BusinessSettings,
  appt: AppointmentRecord,
): void {
  const servicesRows = appt.serviceSnapshot
    .map(
      (s) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #e5e7eb;">${escapeHtml(s.name)} (${s.durationMinutes} min)</td><td style="padding:8px 0;border-bottom:1px solid #e5e7eb;text-align:right;">₹${s.priceInr}</td></tr>`,
    )
    .join('');

  const receiptNo = appt.payments?.[0]?.receiptNumber || `RCPT-${appt.bookingRef.slice(3)}`;
  const txnId = appt.payments?.[0]?.razorpayPaymentId || 'Pay at Salon';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Receipt ${escapeHtml(appt.bookingRef)} - ${escapeHtml(settings.shopName)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f5f3ee; color: #111; margin: 0; padding: 32px; }
    .card { max-width: 640px; margin: 0 auto; background: #fff; border: 1px solid #ddd; border-radius: 12px; padding: 32px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 16px; margin-bottom: 20px; }
    .brand { font-size: 22px; font-weight: 700; letter-spacing: 0.02em; }
    .muted { color: #555; font-size: 13px; line-height: 1.5; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 20px; font-size: 14px; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; margin-bottom: 16px; }
    .totals { border-top: 2px solid #111; padding-top: 12px; font-size: 14px; }
    .row { display: flex; justify-content: space-between; padding: 4px 0; }
    .bold { font-weight: 700; font-size: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <div class="brand">${escapeHtml(settings.shopName)}</div>
        <div class="muted">${escapeHtml(settings.address)}<br/>Phone: ${escapeHtml(settings.phone)} · ${escapeHtml(settings.email)}</div>
      </div>
      <div style="text-align:right;">
        <div style="font-weight:700;">BOOKING RECEIPT</div>
        <div class="muted">${escapeHtml(receiptNo)}<br/>Ref: ${escapeHtml(appt.bookingRef)}</div>
      </div>
    </div>
    <div class="grid">
      <div><strong>Customer:</strong><br/>${escapeHtml(appt.customerName)}<br/>${escapeHtml(appt.customerPhone)}</div>
      <div><strong>Appointment:</strong><br/>${escapeHtml(formatDateDisplay(appt.appointmentDate))} at ${escapeHtml(formatTime12h(appt.startTime))}<br/>Stylist: ${escapeHtml(appt.barberName || 'Assigned Stylist')}</div>
      <div><strong>Status:</strong> ${escapeHtml(appt.status)}</div>
      <div><strong>Payment:</strong> ${escapeHtml(appt.paymentStatus)} (${escapeHtml(txnId)})</div>
    </div>
    <table>
      <thead><tr><th style="text-align:left;padding-bottom:8px;border-bottom:1px solid #111;">Service</th><th style="text-align:right;padding-bottom:8px;border-bottom:1px solid #111;">Amount</th></tr></thead>
      <tbody>${servicesRows}</tbody>
    </table>
    <div class="totals">
      <div class="row"><span>Subtotal</span><span>₹${appt.subtotalInr}</span></div>
      ${appt.discountInr > 0 ? `<div class="row"><span>Discount (${escapeHtml(appt.couponCode)})</span><span>-₹${appt.discountInr}</span></div>` : ''}
      ${appt.taxInr > 0 ? `<div class="row"><span>Taxes</span><span>₹${appt.taxInr}</span></div>` : ''}
      <div class="row bold"><span>Total Amount</span><span>₹${appt.totalInr}</span></div>
      <div class="row"><span>Advance / Paid</span><span>₹${appt.paymentStatus === 'Paid' ? appt.totalInr : appt.paymentStatus === 'Partially Paid' ? appt.advanceInr : 0}</span></div>
      <div class="row"><span>Remaining at Salon</span><span>₹${appt.remainingInr}</span></div>
    </div>
    <p class="muted" style="margin-top:24px;text-align:center;">Thank you for choosing ${escapeHtml(settings.shopName)}.</p>
  </div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `CutZone-Receipt-${appt.bookingRef}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
