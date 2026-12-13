export function getTodayIstDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getNowIstMinutes(): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

export function getDayOfWeekFromDateStr(dateStr: string): number {
  // dateStr = YYYY-MM-DD; compute weekday safely in UTC without local shift
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minutesToTime(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatTime12h(hhmm: string): string {
  const [hRaw, mRaw] = hhmm.split(':').map(Number);
  const h = hRaw ?? 0;
  const m = mRaw ?? 0;
  const period = h >= 12 ? 'PM' : 'AM';
  const displayH = h % 12 === 0 ? 12 : h % 12;
  return `${displayH}:${String(m).padStart(2, '0')} ${period}`;
}

export function intervalsOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function computePricingBreakdown(params: {
  subtotalInr: number;
  discountInr: number;
  taxRatePercent: number;
  paymentMode: 'full' | 'advance' | 'shop';
  advanceType: 'fixed' | 'percentage';
  advanceValue: number;
}) {
  const safeSubtotal = Math.max(0, Math.round(params.subtotalInr));
  const safeDiscount = Math.min(safeSubtotal, Math.max(0, Math.round(params.discountInr)));
  const taxableAmount = Math.max(0, safeSubtotal - safeDiscount);
  const taxInr = Math.round((taxableAmount * Math.max(0, params.taxRatePercent)) / 100);
  const totalInr = taxableAmount + taxInr;

  let advanceInr = 0;
  if (params.paymentMode === 'full') {
    advanceInr = totalInr;
  } else if (params.paymentMode === 'advance') {
    if (params.advanceType === 'percentage') {
      advanceInr = Math.round((totalInr * Math.min(100, Math.max(1, params.advanceValue))) / 100);
    } else {
      advanceInr = Math.min(totalInr, Math.max(1, params.advanceValue));
    }
  } else {
    advanceInr = 0;
  }

  const remainingInr = Math.max(0, totalInr - advanceInr);

  return {
    subtotalInr: safeSubtotal,
    discountInr: safeDiscount,
    taxInr,
    totalInr,
    advanceInr,
    remainingInr,
  };
}
