import crypto from 'crypto';
import { and, asc, desc, eq, gte, inArray, lt, ne, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  appointments,
  barberBlocks,
  barbers,
  businessSettings,
  coupons,
  customers,
  payments,
  services,
} from '../db/schema.ts';
import {
  computePricingBreakdown,
  formatTime12h,
  getDayOfWeekFromDateStr,
  getNowIstMinutes,
  getTodayIstDate,
  intervalsOverlap,
  minutesToTime,
  timeToMinutes,
} from '../utils/scheduling.ts';

export async function getShopSettings() {
  const rows = await db.select().from(businessSettings).limit(1);
  if (!rows[0]) {
    throw new Error('Shop settings not initialized');
  }
  return rows[0];
}

export async function expireStaleHoldsForDate(dateStr: string) {
  await db
    .update(appointments)
    .set({
      status: 'Cancelled',
      cancelledReason: 'Checkout hold expired',
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(appointments.appointmentDate, dateStr),
        eq(appointments.status, 'Held'),
        lt(appointments.holdExpiresAt, new Date()),
      ),
    );
}

export interface SlotAvailabilityItem {
  time: string;
  label: string;
  endTime: string;
  endLabel: string;
  status: 'available' | 'booked' | 'unavailable';
  reason?: string;
  availableBarberIds: number[];
}

export async function getAvailabilityForDate(params: {
  date: string;
  serviceIds: number[];
  barberId?: number | 'any';
}) {
  const settings = await getShopSettings();
  const todayIst = getTodayIstDate();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
    throw new Error('Invalid date format. Expected YYYY-MM-DD.');
  }

  // Expire any stale holds first
  await expireStaleHoldsForDate(params.date);

  const selectedServices =
    params.serviceIds.length > 0
      ? await db
          .select()
          .from(services)
          .where(and(inArray(services.id, params.serviceIds), eq(services.isActive, true)))
      : [];

  const totalDuration =
    selectedServices.reduce((sum, s) => sum + s.durationMinutes, 0) || 30;

  if (params.date < todayIst) {
    return {
      date: params.date,
      isClosed: true,
      closedReason: 'Past dates cannot be booked.',
      durationMinutes: totalDuration,
      slots: [] as SlotAvailabilityItem[],
    };
  }

  const weekday = getDayOfWeekFromDateStr(params.date);
  if (settings.weeklyClosedDay !== null && settings.weeklyClosedDay === weekday) {
    return {
      date: params.date,
      isClosed: true,
      closedReason: 'The salon is closed on its weekly off day.',
      durationMinutes: totalDuration,
      slots: [] as SlotAvailabilityItem[],
    };
  }

  const blocks = await db
    .select()
    .from(barberBlocks)
    .where(eq(barberBlocks.blockDate, params.date));

  const shopHoliday = blocks.find((b) => b.barberId === null && b.isFullDay);
  if (shopHoliday) {
    return {
      date: params.date,
      isClosed: true,
      closedReason: shopHoliday.reason || 'Closed for holiday.',
      durationMinutes: totalDuration,
      slots: [] as SlotAvailabilityItem[],
    };
  }

  const allBarbers = await db
    .select()
    .from(barbers)
    .where(eq(barbers.isActive, true))
    .orderBy(asc(barbers.sortOrder), asc(barbers.id));

  const eligibleBarbers = allBarbers.filter((b) => {
    if (params.barberId && params.barberId !== 'any' && b.id !== params.barberId) {
      return false;
    }
    if (params.serviceIds.length > 0) {
      const canPerformAll = params.serviceIds.every((sid) => b.serviceIds.includes(sid));
      if (!canPerformAll) return false;
    }
    return true;
  });

  if (eligibleBarbers.length === 0) {
    return {
      date: params.date,
      isClosed: true,
      closedReason: 'No active barber is configured for all selected services.',
      durationMinutes: totalDuration,
      slots: [] as SlotAvailabilityItem[],
    };
  }

  const existingBookings = await db
    .select()
    .from(appointments)
    .where(
      and(
        eq(appointments.appointmentDate, params.date),
        or(
          eq(appointments.status, 'Confirmed'),
          and(eq(appointments.status, 'Held'), gte(appointments.holdExpiresAt, new Date())),
        ),
      ),
    );

  const openMin = timeToMinutes(settings.openingTime);
  const closeMin = timeToMinutes(settings.closingTime);
  const interval = Math.max(15, settings.bookingIntervalMinutes || 30);
  const nowIstMin = params.date === todayIst ? getNowIstMinutes() : -1;

  const slots: SlotAvailabilityItem[] = [];

  for (let start = openMin; start + totalDuration <= closeMin; start += interval) {
    const end = start + totalDuration;
    const startStr = minutesToTime(start);
    const endStr = minutesToTime(end);

    if (params.date === todayIst && start <= nowIstMin + 10) {
      slots.push({
        time: startStr,
        label: formatTime12h(startStr),
        endTime: endStr,
        endLabel: formatTime12h(endStr),
        status: 'unavailable',
        reason: 'Past time',
        availableBarberIds: [],
      });
      continue;
    }

    // Check shop partial blocks
    const shopPartialBlocked = blocks.some(
      (bl) =>
        bl.barberId === null &&
        !bl.isFullDay &&
        intervalsOverlap(start, end, timeToMinutes(bl.startTime), timeToMinutes(bl.endTime)),
    );
    if (shopPartialBlocked) {
      slots.push({
        time: startStr,
        label: formatTime12h(startStr),
        endTime: endStr,
        endLabel: formatTime12h(endStr),
        status: 'unavailable',
        reason: 'Shop break',
        availableBarberIds: [],
      });
      continue;
    }

    const availableBarberIds: number[] = [];
    let anyBooked = false;

    for (const barber of eligibleBarbers) {
      if (barber.offDays.includes(weekday)) {
        continue;
      }

      const bOpen = timeToMinutes(barber.workingStart);
      const bClose = timeToMinutes(barber.workingEnd);
      if (start < bOpen || end > bClose) {
        continue;
      }

      if (barber.breakStart && barber.breakEnd) {
        const brStart = timeToMinutes(barber.breakStart);
        const brEnd = timeToMinutes(barber.breakEnd);
        if (brEnd > brStart && intervalsOverlap(start, end, brStart, brEnd)) {
          continue;
        }
      }

      const barberBlocked = blocks.some(
        (bl) =>
          bl.barberId === barber.id &&
          (bl.isFullDay ||
            intervalsOverlap(start, end, timeToMinutes(bl.startTime), timeToMinutes(bl.endTime))),
      );
      if (barberBlocked) {
        continue;
      }

      const hasOverlap = existingBookings.some(
        (appt) =>
          appt.barberId === barber.id &&
          intervalsOverlap(start, end, timeToMinutes(appt.startTime), timeToMinutes(appt.endTime)),
      );

      if (hasOverlap) {
        anyBooked = true;
      } else {
        availableBarberIds.push(barber.id);
      }
    }

    let status: 'available' | 'booked' | 'unavailable' = 'unavailable';
    let reason: string | undefined;
    if (availableBarberIds.length > 0) {
      status = 'available';
    } else if (anyBooked) {
      status = 'booked';
      reason = 'Booked';
    } else {
      status = 'unavailable';
      reason = 'Barber off / break';
    }

    slots.push({
      time: startStr,
      label: formatTime12h(startStr),
      endTime: endStr,
      endLabel: formatTime12h(endStr),
      status,
      reason,
      availableBarberIds,
    });
  }

  return {
    date: params.date,
    isClosed: false,
    closedReason: '',
    durationMinutes: totalDuration,
    slots,
  };
}

export async function validateCouponOnServer(codeRaw: string, subtotalInr: number) {
  const code = codeRaw.trim().toUpperCase();
  if (!code) {
    return { valid: false, discountInr: 0, message: 'Enter a coupon code.' };
  }

  const rows = await db.select().from(coupons).where(eq(coupons.code, code)).limit(1);
  const coupon = rows[0];
  if (!coupon || !coupon.isActive) {
    return { valid: false, discountInr: 0, message: 'Invalid or inactive coupon code.' };
  }

  const todayIst = getTodayIstDate();
  if (coupon.expiresAt && coupon.expiresAt < todayIst) {
    return { valid: false, discountInr: 0, message: 'This coupon has expired.' };
  }

  if (coupon.usedCount >= coupon.usageLimit) {
    return { valid: false, discountInr: 0, message: 'Coupon usage limit has been reached.' };
  }

  if (subtotalInr < coupon.minBookingInr) {
    return {
      valid: false,
      discountInr: 0,
      message: `Minimum booking amount of ₹${coupon.minBookingInr} required for ${coupon.code}.`,
    };
  }

  let discountInr = 0;
  if (coupon.discountType === 'percentage') {
    discountInr = Math.round((subtotalInr * coupon.discountValue) / 100);
    discountInr = Math.min(discountInr, coupon.maxDiscountInr);
  } else {
    discountInr = Math.min(subtotalInr, coupon.discountValue, coupon.maxDiscountInr);
  }

  return {
    valid: true,
    discountInr,
    coupon,
    message: `${coupon.code} applied — ₹${discountInr} saved.`,
  };
}

function generateBookingRef(): string {
  const dateCompact = getTodayIstDate().replace(/-/g, '');
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `CZ-${dateCompact}-${suffix}`;
}

export async function createAtomicBookingHold(input: {
  serviceIds: number[];
  barberId: number | 'any';
  appointmentDate: string;
  startTime: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  notes: string;
  couponCode: string;
  paymentMode: 'full' | 'advance' | 'shop';
  userId?: number | null;
}) {
  const settings = await getShopSettings();
  const todayIst = getTodayIstDate();

  if (input.appointmentDate < todayIst) {
    throw new Error('Cannot book an appointment in the past.');
  }

  const weekday = getDayOfWeekFromDateStr(input.appointmentDate);
  if (settings.weeklyClosedDay !== null && settings.weeklyClosedDay === weekday) {
    throw new Error('The salon is closed on the selected weekly off day.');
  }

  // Validate allowed payment mode
  if (input.paymentMode === 'full' && !settings.allowFullPayment) {
    throw new Error('Full online payment is currently disabled.');
  }
  if (input.paymentMode === 'advance' && !settings.allowAdvancePayment) {
    throw new Error('Partial advance payment is currently disabled.');
  }
  if (input.paymentMode === 'shop' && !settings.allowPayAtShop) {
    throw new Error('Pay at salon option is currently disabled.');
  }

  const selectedServices = await db
    .select()
    .from(services)
    .where(and(inArray(services.id, input.serviceIds), eq(services.isActive, true)));

  if (selectedServices.length !== input.serviceIds.length || selectedServices.length === 0) {
    throw new Error('One or more selected services are unavailable.');
  }

  const durationMinutes = selectedServices.reduce((s, item) => s + item.durationMinutes, 0);
  const subtotalInr = selectedServices.reduce((s, item) => s + item.priceInr, 0);

  let discountInr = 0;
  let appliedCouponCode = '';
  if (input.couponCode.trim()) {
    const couponCheck = await validateCouponOnServer(input.couponCode, subtotalInr);
    if (!couponCheck.valid) {
      throw new Error(couponCheck.message);
    }
    discountInr = couponCheck.discountInr;
    appliedCouponCode = couponCheck.coupon!.code;
  }

  const pricing = computePricingBreakdown({
    subtotalInr,
    discountInr,
    taxRatePercent: settings.taxRatePercent,
    paymentMode: input.paymentMode,
    advanceType: settings.advanceType === 'percentage' ? 'percentage' : 'fixed',
    advanceValue: settings.advanceValue,
  });

  const startMin = timeToMinutes(input.startTime);
  const endMin = startMin + durationMinutes;
  const endTime = minutesToTime(endMin);

  if (
    startMin < timeToMinutes(settings.openingTime) ||
    endMin > timeToMinutes(settings.closingTime)
  ) {
    throw new Error('Selected slot falls outside configured salon working hours.');
  }

  if (input.appointmentDate === todayIst && startMin <= getNowIstMinutes() + 5) {
    throw new Error('Selected time slot has already passed.');
  }

  return await db.transaction(async (tx) => {
    // Load active candidate barbers sorted deterministically and lock rows FOR UPDATE
    const candidateQuery =
      input.barberId === 'any'
        ? sql`SELECT * FROM barbers WHERE is_active = true ORDER BY sort_order ASC, id ASC FOR UPDATE`
        : sql`SELECT * FROM barbers WHERE id = ${input.barberId} AND is_active = true FOR UPDATE`;

    const lockedResult = await tx.execute(candidateQuery);
    const lockedRows = lockedResult.rows as Array<{
      id: number;
      name: string;
      working_start: string;
      working_end: string;
      break_start: string;
      break_end: string;
      off_days: number[];
      service_ids: number[];
    }>;

    const eligible = lockedRows.filter((b) =>
      input.serviceIds.every((sid) => Array.isArray(b.service_ids) && b.service_ids.includes(sid)),
    );

    if (eligible.length === 0) {
      throw new Error('Selected barber cannot perform all chosen services.');
    }

    // Expire stale holds on this date atomically inside the transaction
    await tx
      .update(appointments)
      .set({
        status: 'Cancelled',
        cancelledReason: 'Checkout hold expired',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(appointments.appointmentDate, input.appointmentDate),
          eq(appointments.status, 'Held'),
          lt(appointments.holdExpiresAt, new Date()),
        ),
      );

    const blocks = await tx
      .select()
      .from(barberBlocks)
      .where(eq(barberBlocks.blockDate, input.appointmentDate));

    if (
      blocks.some(
        (bl) =>
          bl.barberId === null &&
          (bl.isFullDay ||
            intervalsOverlap(startMin, endMin, timeToMinutes(bl.startTime), timeToMinutes(bl.endTime))),
      )
    ) {
      throw new Error('The salon is unavailable during the selected time.');
    }

    const activeAppts = await tx
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.appointmentDate, input.appointmentDate),
          or(
            eq(appointments.status, 'Confirmed'),
            and(eq(appointments.status, 'Held'), gte(appointments.holdExpiresAt, new Date())),
          ),
        ),
      );

    let chosenBarber: (typeof eligible)[0] | null = null;

    for (const b of eligible) {
      const offDays = Array.isArray(b.off_days) ? b.off_days : [];
      if (offDays.includes(weekday)) continue;

      if (startMin < timeToMinutes(b.working_start) || endMin > timeToMinutes(b.working_end)) {
        continue;
      }

      if (b.break_start && b.break_end) {
        const brS = timeToMinutes(b.break_start);
        const brE = timeToMinutes(b.break_end);
        if (brE > brS && intervalsOverlap(startMin, endMin, brS, brE)) continue;
      }

      const blocked = blocks.some(
        (bl) =>
          bl.barberId === b.id &&
          (bl.isFullDay ||
            intervalsOverlap(startMin, endMin, timeToMinutes(bl.startTime), timeToMinutes(bl.endTime))),
      );
      if (blocked) continue;

      const overlapping = activeAppts.some(
        (appt) =>
          appt.barberId === b.id &&
          intervalsOverlap(startMin, endMin, timeToMinutes(appt.startTime), timeToMinutes(appt.endTime)),
      );
      if (!overlapping) {
        chosenBarber = b;
        break;
      }
    }

    if (!chosenBarber) {
      throw new Error('This time slot was just reserved. Please pick another available slot.');
    }

    // Upsert customer record
    const [customer] = await tx
      .insert(customers)
      .values({
        userId: input.userId ?? null,
        fullName: input.customerName.trim(),
        phone: input.customerPhone.trim(),
        email: input.customerEmail.trim().toLowerCase(),
        notes: input.notes.trim(),
      })
      .onConflictDoUpdate({
        target: customers.phone,
        set: {
          fullName: input.customerName.trim(),
          email: input.customerEmail.trim().toLowerCase(),
          userId: input.userId ?? undefined,
          updatedAt: new Date(),
        },
      })
      .returning();

    const isShopPay = input.paymentMode === 'shop';
    const holdMinutes = Math.max(3, settings.holdDurationMinutes || 10);
    const holdExpiresAt = isShopPay ? null : new Date(Date.now() + holdMinutes * 60 * 1000);
    const bookingRef = generateBookingRef();

    const [createdAppt] = await tx
      .insert(appointments)
      .values({
        bookingRef,
        customerId: customer.id,
        userId: input.userId ?? null,
        barberId: chosenBarber.id,
        serviceIds: selectedServices.map((s) => s.id),
        serviceSnapshot: selectedServices.map((s) => ({
          id: s.id,
          name: s.name,
          priceInr: s.priceInr,
          durationMinutes: s.durationMinutes,
        })),
        appointmentDate: input.appointmentDate,
        startTime: input.startTime,
        endTime,
        durationMinutes,
        customerName: input.customerName.trim(),
        customerPhone: input.customerPhone.trim(),
        customerEmail: input.customerEmail.trim().toLowerCase(),
        notes: input.notes.trim(),
        subtotalInr: pricing.subtotalInr,
        discountInr: pricing.discountInr,
        taxInr: pricing.taxInr,
        totalInr: pricing.totalInr,
        advanceInr: pricing.advanceInr,
        remainingInr: pricing.remainingInr,
        couponCode: appliedCouponCode,
        paymentMode: input.paymentMode,
        paymentStatus: 'Pending',
        status: isShopPay ? 'Confirmed' : 'Held',
        holdExpiresAt,
      })
      .returning();

    if (isShopPay) {
      const receiptNumber = `RCPT-${bookingRef.slice(3)}`;
      await tx.insert(payments).values({
        appointmentId: createdAppt.id,
        bookingRef,
        gateway: 'pay_at_shop',
        amountInr: pricing.totalInr,
        currency: 'INR',
        method: 'Pay at Salon',
        status: 'Pending',
        receiptNumber,
      });

      if (appliedCouponCode) {
        await tx
          .update(coupons)
          .set({ usedCount: sql`${coupons.usedCount} + 1` })
          .where(eq(coupons.code, appliedCouponCode));
      }
    }

    return {
      appointment: createdAppt,
      barberName: chosenBarber.name,
      holdMinutes,
    };
  });
}

export async function getAppointmentWithDetails(bookingRef: string) {
  const [appt] = await db
    .select()
    .from(appointments)
    .where(eq(appointments.bookingRef, bookingRef))
    .limit(1);
  if (!appt) return null;

  const [barber] = await db.select().from(barbers).where(eq(barbers.id, appt.barberId)).limit(1);
  const paymentRows = await db
    .select()
    .from(payments)
    .where(eq(payments.appointmentId, appt.id))
    .orderBy(desc(payments.createdAt));

  return {
    ...appt,
    barberName: barber?.name || 'Assigned Barber',
    barberDesignation: barber?.designation || '',
    payments: paymentRows,
  };
}
