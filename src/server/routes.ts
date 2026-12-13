import crypto from 'crypto';
import express from 'express';
import Razorpay from 'razorpay';
import { and, asc, desc, eq, gte, ne, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  adminCredentials,
  appointments,
  barberBlocks,
  barbers,
  businessSettings,
  coupons,
  customers,
  enquiries,
  payments,
  reviews,
  services,
  users,
} from '../db/schema.ts';
import { ensureSeededDatabase } from '../db/seed.ts';
import {
  type AuthRequest,
  createSignedToken,
  hashPassword,
  optionalAuth,
  requireAdmin,
  requireAuth,
  verifyPassword,
  verifySignedToken,
} from '../middleware/auth.ts';
import {
  createAtomicBookingHold,
  getAppointmentWithDetails,
  getAvailabilityForDate,
  getShopSettings,
  validateCouponOnServer,
} from './bookingService.ts';
import {
  getTodayIstDate,
  intervalsOverlap,
  minutesToTime,
  timeToMinutes,
} from '../utils/scheduling.ts';

function getRazorpayClient(): { client: Razorpay; keyId: string; keySecret: string } | null {
  const keyId = process.env['RAZORPAY_KEY_ID']?.trim();
  const keySecret = process.env['RAZORPAY_KEY_SECRET']?.trim();
  if (!keyId || !keySecret) return null;
  return {
    client: new Razorpay({ key_id: keyId, key_secret: keySecret }),
    keyId,
    keySecret,
  };
}

// Simple in-memory rate limiter per IP + route bucket
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(bucket: string, maxRequests: number, windowMs: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = req.ip || 'unknown';
    const key = `${bucket}:${ip}`;
    const now = Date.now();
    const entry = rateBuckets.get(key);
    if (!entry || entry.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (entry.count >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    entry.count += 1;
    next();
  };
}

const PHONE_RE = /^[+\d\s()-]{8,18}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

export function createApiRouter() {
  const router = express.Router();

  // Lazy seed middleware on API requests (never runs at server boot)
  router.use(async (_req, _res, next) => {
    try {
      await ensureSeededDatabase();
      next();
    } catch (error) {
      next(error);
    }
  });

  // Public bootstrap data for storefront
  router.get('/bootstrap', async (_req, res) => {
    try {
      const settings = await getShopSettings();
      const activeServices = await db
        .select()
        .from(services)
        .where(eq(services.isActive, true))
        .orderBy(asc(services.sortOrder), asc(services.id));
      const activeBarbers = await db
        .select()
        .from(barbers)
        .where(eq(barbers.isActive, true))
        .orderBy(asc(barbers.sortOrder), asc(barbers.id));
      const activeCoupons = await db
        .select()
        .from(coupons)
        .where(eq(coupons.isActive, true))
        .orderBy(asc(coupons.id));
      const approvedReviews = await db
        .select()
        .from(reviews)
        .where(eq(reviews.isApproved, true))
        .orderBy(desc(reviews.createdAt))
        .limit(12);
      const todayIst = getTodayIstDate();
      const upcomingHolidays = await db
        .select()
        .from(barberBlocks)
        .where(gte(barberBlocks.blockDate, todayIst))
        .orderBy(asc(barberBlocks.blockDate));

      res.json({
        settings,
        services: activeServices,
        barbers: activeBarbers,
        coupons: activeCoupons.filter((c) => !c.expiresAt || c.expiresAt >= todayIst),
        reviews: approvedReviews,
        blocks: upcomingHolidays,
        razorpayConfigured: Boolean(getRazorpayClient()),
      });
    } catch (error) {
      console.error('Bootstrap fetch error:', error);
      res.status(500).json({ error: 'Unable to load salon configuration.' });
    }
  });

  // Dynamic slot availability
  router.get('/availability', rateLimit('availability', 90, 60_000), async (req, res) => {
    try {
      const date = String(req.query['date'] || '');
      const serviceIdsRaw = String(req.query['serviceIds'] || '');
      const barberIdRaw = String(req.query['barberId'] || 'any');

      if (!DATE_RE.test(date)) {
        res.status(400).json({ error: 'Invalid date parameter.' });
        return;
      }

      const serviceIds = serviceIdsRaw
        .split(',')
        .map((v) => Number(v.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);

      const barberId =
        barberIdRaw === 'any' || !barberIdRaw
          ? 'any'
          : Number.isInteger(Number(barberIdRaw))
            ? Number(barberIdRaw)
            : 'any';

      const result = await getAvailabilityForDate({ date, serviceIds, barberId });
      res.json(result);
    } catch (error) {
      console.error('Availability error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to check availability.',
      });
    }
  });

  // Coupon validation
  router.post('/coupons/validate', rateLimit('coupons', 40, 60_000), async (req, res) => {
    try {
      const code = String(req.body?.code || '');
      const subtotalInr = Number(req.body?.subtotalInr || 0);
      if (!Number.isFinite(subtotalInr) || subtotalInr < 0) {
        res.status(400).json({ error: 'Invalid subtotal amount.' });
        return;
      }
      const result = await validateCouponOnServer(code, subtotalInr);
      res.json(result);
    } catch (error) {
      console.error('Coupon check error:', error);
      res.status(500).json({ error: 'Unable to validate coupon right now.' });
    }
  });

  // Create atomic slot hold (and confirm immediately if Pay at Salon)
  router.post('/bookings/hold', rateLimit('hold', 20, 60_000), optionalAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const serviceIds = Array.isArray(body.serviceIds)
        ? body.serviceIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
        : [];
      const barberId =
        body.barberId === 'any' ? 'any' : Number.isInteger(Number(body.barberId)) ? Number(body.barberId) : null;
      const appointmentDate = String(body.appointmentDate || '');
      const startTime = String(body.startTime || '');
      const customerName = String(body.customerName || '').trim();
      const customerPhone = String(body.customerPhone || '').trim();
      const customerEmail = String(body.customerEmail || '').trim();
      const notes = String(body.notes || '').slice(0, 500);
      const couponCode = String(body.couponCode || '').slice(0, 40);
      const paymentMode = body.paymentMode === 'full' || body.paymentMode === 'shop' ? body.paymentMode : 'advance';

      if (serviceIds.length === 0) {
        res.status(400).json({ error: 'Select at least one service.' });
        return;
      }
      if (barberId === null) {
        res.status(400).json({ error: 'Choose a barber or select Any Available Barber.' });
        return;
      }
      if (!DATE_RE.test(appointmentDate) || !TIME_RE.test(startTime)) {
        res.status(400).json({ error: 'Invalid appointment date or time.' });
        return;
      }
      if (customerName.length < 2 || customerName.length > 80) {
        res.status(400).json({ error: 'Please enter your full name (2–80 characters).' });
        return;
      }
      if (!PHONE_RE.test(customerPhone)) {
        res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
        return;
      }
      if (customerEmail && !EMAIL_RE.test(customerEmail)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }

      if (paymentMode !== 'shop' && !getRazorpayClient()) {
        res.status(400).json({
          error:
            'Online payment requires RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in server secrets. You can choose Pay at Salon or configure Razorpay credentials.',
          code: 'RAZORPAY_NOT_CONFIGURED',
        });
        return;
      }

      const hold = await createAtomicBookingHold({
        serviceIds,
        barberId,
        appointmentDate,
        startTime,
        customerName,
        customerPhone,
        customerEmail,
        notes,
        couponCode,
        paymentMode,
        userId: req.dbUser?.id ?? null,
      });

      const receiptToken = createSignedToken({ bookingRef: hold.appointment.bookingRef }, 60 * 60 * 24);
      const details = await getAppointmentWithDetails(hold.appointment.bookingRef);

      res.status(201).json({
        appointment: details,
        holdMinutes: hold.holdMinutes,
        receiptToken,
      });
    } catch (error) {
      console.error('Booking hold error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to reserve appointment slot.',
      });
    }
  });

  // Release a held appointment slot if user cancels before payment
  router.post('/bookings/:bookingRef/release', async (req, res) => {
    try {
      const bookingRef = String(req.params['bookingRef'] || '');
      const token = String(req.body?.receiptToken || '');
      const verified = verifySignedToken<{ bookingRef?: string }>(token);
      if (!verified || verified.bookingRef !== bookingRef) {
        res.status(403).json({ error: 'Invalid booking session token.' });
        return;
      }

      await db
        .update(appointments)
        .set({
          status: 'Cancelled',
          cancelledReason: 'Released before payment',
          holdExpiresAt: null,
          updatedAt: new Date(),
        })
        .where(and(eq(appointments.bookingRef, bookingRef), eq(appointments.status, 'Held')));

      res.json({ released: true });
    } catch (error) {
      console.error('Release hold error:', error);
      res.status(500).json({ error: 'Unable to release held slot.' });
    }
  });

  // Create Razorpay Order for a held booking (or retry payment)
  router.post('/payments/create-order', rateLimit('razorpay_order', 20, 60_000), async (req, res) => {
    try {
      const bookingRef = String(req.body?.bookingRef || '');
      const receiptToken = String(req.body?.receiptToken || '');
      const verifiedToken = verifySignedToken<{ bookingRef?: string }>(receiptToken);
      if (!verifiedToken || verifiedToken.bookingRef !== bookingRef) {
        res.status(403).json({ error: 'Invalid booking authorization token.' });
        return;
      }

      const rzp = getRazorpayClient();
      if (!rzp) {
        res.status(503).json({
          error: 'Razorpay credentials are not configured on the server.',
          code: 'RAZORPAY_NOT_CONFIGURED',
        });
        return;
      }

      const [appt] = await db
        .select()
        .from(appointments)
        .where(eq(appointments.bookingRef, bookingRef))
        .limit(1);

      if (!appt) {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      if (appt.status === 'Confirmed' && (appt.paymentStatus === 'Paid' || appt.paymentStatus === 'Partially Paid')) {
        res.status(409).json({ error: 'This appointment has already been paid.' });
        return;
      }
      if (appt.status !== 'Held') {
        res.status(400).json({ error: 'This booking hold is no longer active.' });
        return;
      }
      if (appt.holdExpiresAt && appt.holdExpiresAt < new Date()) {
        await db
          .update(appointments)
          .set({ status: 'Cancelled', cancelledReason: 'Hold expired', updatedAt: new Date() })
          .where(eq(appointments.id, appt.id));
        res.status(410).json({ error: 'Your slot hold expired. Please select a slot again.' });
        return;
      }

      const amountInr = appt.paymentMode === 'full' ? appt.totalInr : appt.advanceInr;
      if (amountInr <= 0) {
        res.status(400).json({ error: 'Payable amount must be greater than ₹0.' });
        return;
      }

      const order = await rzp.client.orders.create({
        amount: amountInr * 100, // paise
        currency: 'INR',
        receipt: appt.bookingRef,
        notes: {
          bookingRef: appt.bookingRef,
          customerName: appt.customerName,
          customerPhone: appt.customerPhone,
        },
      });

      await db.insert(payments).values({
        appointmentId: appt.id,
        bookingRef: appt.bookingRef,
        gateway: 'razorpay',
        razorpayOrderId: order.id,
        amountInr,
        currency: 'INR',
        status: 'Pending',
      });

      res.json({
        orderId: order.id,
        amountPaise: order.amount,
        amountInr,
        currency: 'INR',
        keyId: rzp.keyId,
        bookingRef: appt.bookingRef,
      });
    } catch (error) {
      console.error('Razorpay order creation error:', error);
      res.status(500).json({ error: 'Failed to initiate Razorpay payment order.' });
    }
  });

  // Verify Razorpay payment signature + gateway status server-side
  router.post('/payments/verify', rateLimit('razorpay_verify', 30, 60_000), async (req, res) => {
    try {
      const bookingRef = String(req.body?.bookingRef || '');
      const razorpayOrderId = String(req.body?.razorpay_order_id || '');
      const razorpayPaymentId = String(req.body?.razorpay_payment_id || '');
      const razorpaySignature = String(req.body?.razorpay_signature || '');

      if (!bookingRef || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
        res.status(400).json({ error: 'Missing required payment verification fields.' });
        return;
      }

      const rzp = getRazorpayClient();
      if (!rzp) {
        res.status(503).json({ error: 'Razorpay is not configured on the server.' });
        return;
      }

      // 1. Verify HMAC SHA256 signature using timingSafeEqual
      const expectedSig = crypto
        .createHmac('sha256', rzp.keySecret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest('hex');

      const sigBuf = Buffer.from(razorpaySignature, 'utf8');
      const expBuf = Buffer.from(expectedSig, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        await db
          .update(payments)
          .set({ status: 'Failed', updatedAt: new Date() })
          .where(eq(payments.razorpayOrderId, razorpayOrderId));
        res.status(400).json({ error: 'Payment signature verification failed.' });
        return;
      }

      // 2. Fetch live payment status from Razorpay API
      const fetchedPayment = await rzp.client.payments.fetch(razorpayPaymentId);
      if (
        fetchedPayment.order_id !== razorpayOrderId ||
        (fetchedPayment.status !== 'captured' && fetchedPayment.status !== 'authorized')
      ) {
        await db
          .update(payments)
          .set({
            razorpayPaymentId,
            status: 'Failed',
            method: String(fetchedPayment.method || ''),
            updatedAt: new Date(),
          })
          .where(eq(payments.razorpayOrderId, razorpayOrderId));
        res.status(400).json({ error: 'Payment is not captured or authorized by Razorpay.' });
        return;
      }

      // 3. Atomic confirmation inside DB transaction (idempotent against duplicate calls)
      const confirmed = await db.transaction(async (tx) => {
        const apptResult = await tx.execute(
          sql`SELECT * FROM appointments WHERE booking_ref = ${bookingRef} FOR UPDATE`,
        );
        const apptRow = apptResult.rows[0] as
          | {
              id: number;
              booking_ref: string;
              payment_mode: string;
              payment_status: string;
              status: string;
              coupon_code: string;
              total_inr: number;
              advance_inr: number;
            }
          | undefined;

        if (!apptRow) {
          throw new Error('Appointment record not found.');
        }

        const expectedAmountPaise =
          (apptRow.payment_mode === 'full' ? apptRow.total_inr : apptRow.advance_inr) * 100;
        if (Number(fetchedPayment.amount) !== expectedAmountPaise) {
          throw new Error('Verified payment amount does not match booking total.');
        }

        if (
          apptRow.status === 'Confirmed' &&
          (apptRow.payment_status === 'Paid' || apptRow.payment_status === 'Partially Paid')
        ) {
          return { alreadyConfirmed: true };
        }

        const nextPaymentStatus = apptRow.payment_mode === 'full' ? 'Paid' : 'Partially Paid';
        const receiptNumber = `RCPT-${bookingRef.slice(3)}`;

        await tx
          .update(payments)
          .set({
            razorpayPaymentId,
            razorpaySignature,
            method: String(fetchedPayment.method || 'Razorpay'),
            status: nextPaymentStatus,
            receiptNumber,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(payments.appointmentId, apptRow.id),
              eq(payments.razorpayOrderId, razorpayOrderId),
            ),
          );

        await tx
          .update(appointments)
          .set({
            status: 'Confirmed',
            paymentStatus: nextPaymentStatus,
            holdExpiresAt: null,
            updatedAt: new Date(),
          })
          .where(eq(appointments.id, apptRow.id));

        if (apptRow.coupon_code) {
          await tx
            .update(coupons)
            .set({ usedCount: sql`${coupons.usedCount} + 1` })
            .where(eq(coupons.code, apptRow.coupon_code));
        }

        return { alreadyConfirmed: false };
      });

      const details = await getAppointmentWithDetails(bookingRef);
      const receiptToken = createSignedToken({ bookingRef }, 60 * 60 * 24);
      res.json({
        verified: true,
        alreadyConfirmed: confirmed.alreadyConfirmed,
        appointment: details,
        receiptToken,
      });
    } catch (error) {
      console.error('Payment verification error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to verify payment.',
      });
    }
  });

  // Record failed payment attempt so customer can retry while hold is active
  router.post('/payments/failed', async (req, res) => {
    try {
      const razorpayOrderId = String(req.body?.razorpay_order_id || '');
      if (razorpayOrderId) {
        await db
          .update(payments)
          .set({ status: 'Failed', updatedAt: new Date() })
          .where(and(eq(payments.razorpayOrderId, razorpayOrderId), eq(payments.status, 'Pending')));
      }
      res.json({ recorded: true });
    } catch (error) {
      console.error('Failed payment log error:', error);
      res.status(500).json({ error: 'Unable to update payment record.' });
    }
  });

  // Razorpay Webhook (optional production backup)
  router.post('/payments/webhook', async (req, res) => {
    try {
      const webhookSecret = process.env['RAZORPAY_WEBHOOK_SECRET']?.trim();
      if (!webhookSecret) {
        res.status(503).json({ error: 'Webhook secret not configured.' });
        return;
      }
      const sig = String(req.headers['x-razorpay-signature'] || '');
      const rawBody = JSON.stringify(req.body || {});
      const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(sig);
      const expBuf = Buffer.from(expected);
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        res.status(400).json({ error: 'Invalid webhook signature.' });
        return;
      }
      const event = req.body?.event;
      const paymentEntity = req.body?.payload?.payment?.entity;
      if (event === 'payment.captured' && paymentEntity?.order_id) {
        const [payRow] = await db
          .select()
          .from(payments)
          .where(eq(payments.razorpayOrderId, String(paymentEntity.order_id)))
          .limit(1);
        if (payRow && payRow.status === 'Pending') {
          const [appt] = await db
            .select()
            .from(appointments)
            .where(eq(appointments.id, payRow.appointmentId))
            .limit(1);
          if (appt) {
            const nextStatus = appt.paymentMode === 'full' ? 'Paid' : 'Partially Paid';
            await db
              .update(payments)
              .set({
                razorpayPaymentId: String(paymentEntity.id || ''),
                method: String(paymentEntity.method || ''),
                status: nextStatus,
                receiptNumber: `RCPT-${appt.bookingRef.slice(3)}`,
                updatedAt: new Date(),
              })
              .where(eq(payments.id, payRow.id));
            await db
              .update(appointments)
              .set({
                status: 'Confirmed',
                paymentStatus: nextStatus,
                holdExpiresAt: null,
                updatedAt: new Date(),
              })
              .where(eq(appointments.id, appt.id));
          }
        }
      }
      res.json({ received: true });
    } catch (error) {
      console.error('Webhook error:', error);
      res.status(500).json({ error: 'Webhook processing failed.' });
    }
  });

  // Public contact enquiry form
  router.post('/enquiries', rateLimit('enquiries', 10, 60_000), async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      const phone = String(req.body?.phone || '').trim();
      const email = String(req.body?.email || '').trim();
      const message = String(req.body?.message || '').trim();

      if (name.length < 2 || name.length > 80) {
        res.status(400).json({ error: 'Please enter your name.' });
        return;
      }
      if (!PHONE_RE.test(phone)) {
        res.status(400).json({ error: 'Please enter a valid contact number.' });
        return;
      }
      if (email && !EMAIL_RE.test(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (message.length < 5 || message.length > 1000) {
        res.status(400).json({ error: 'Please write a brief message (5–1000 characters).' });
        return;
      }

      const [saved] = await db
        .insert(enquiries)
        .values({ name, phone, email, message })
        .returning();
      res.status(201).json({ enquiry: saved });
    } catch (error) {
      console.error('Enquiry error:', error);
      res.status(500).json({ error: 'Unable to submit enquiry right now.' });
    }
  });

  // Authenticated User Profile & Customer Dashboard
  router.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
    res.json({
      user: req.dbUser,
      isAdmin: Boolean(req.isAdmin),
    });
  });

  router.get('/customer/dashboard', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser!;
      const conditions = [eq(appointments.userId, dbUser.id)];
      if (dbUser.email) {
        conditions.push(eq(appointments.customerEmail, dbUser.email.toLowerCase()));
      }
      if (dbUser.phone) {
        conditions.push(eq(appointments.customerPhone, dbUser.phone));
      }

      const userAppts = await db
        .select()
        .from(appointments)
        .where(or(...conditions))
        .orderBy(desc(appointments.appointmentDate), desc(appointments.startTime));

      const allBarbers = await db.select().from(barbers);
      const barberMap = new Map(allBarbers.map((b) => [b.id, b.name]));

      const apptIds = userAppts.map((a) => a.id);
      const paymentRows =
        apptIds.length > 0
          ? await db
              .select()
              .from(payments)
              .where(sql`${payments.appointmentId} = ANY(${apptIds})`)
              .orderBy(desc(payments.createdAt))
          : [];

      const existingReviewRows =
        apptIds.length > 0
          ? await db
              .select()
              .from(reviews)
              .where(sql`${reviews.appointmentId} = ANY(${apptIds})`)
          : [];
      const reviewedApptIds = new Set(existingReviewRows.map((r) => r.appointmentId));

      res.json({
        user: dbUser,
        appointments: userAppts.map((a) => ({
          ...a,
          barberName: barberMap.get(a.barberId) || 'Stylist',
          hasReviewed: reviewedApptIds.has(a.id),
        })),
        payments: paymentRows,
      });
    } catch (error) {
      console.error('Customer dashboard error:', error);
      res.status(500).json({ error: 'Unable to load customer dashboard.' });
    }
  });

  router.put('/customer/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      const phone = String(req.body?.phone || '').trim();
      if (name.length < 2 || name.length > 80) {
        res.status(400).json({ error: 'Name must be 2–80 characters.' });
        return;
      }
      if (phone && !PHONE_RE.test(phone)) {
        res.status(400).json({ error: 'Enter a valid mobile number.' });
        return;
      }
      const [updated] = await db
        .update(users)
        .set({ name, phone, updatedAt: new Date() })
        .where(eq(users.id, req.dbUser!.id))
        .returning();
      res.json({ user: updated });
    } catch (error) {
      console.error('Profile update error:', error);
      res.status(500).json({ error: 'Unable to update profile.' });
    }
  });

  // Customer appointment cancellation with policy enforcement
  router.post('/customer/appointments/:bookingRef/cancel', requireAuth, async (req: AuthRequest, res) => {
    try {
      const bookingRef = String(req.params['bookingRef'] || '');
      const reason = String(req.body?.reason || 'Cancelled by customer').slice(0, 300);
      const dbUser = req.dbUser!;
      const settings = await getShopSettings();

      const [appt] = await db
        .select()
        .from(appointments)
        .where(eq(appointments.bookingRef, bookingRef))
        .limit(1);

      if (!appt) {
        res.status(404).json({ error: 'Appointment not found.' });
        return;
      }

      const ownsAppt =
        appt.userId === dbUser.id ||
        (dbUser.email && appt.customerEmail.toLowerCase() === dbUser.email.toLowerCase()) ||
        (dbUser.phone && appt.customerPhone === dbUser.phone);

      if (!ownsAppt && !req.isAdmin) {
        res.status(403).json({ error: 'Forbidden: You do not own this booking.' });
        return;
      }

      if (appt.status === 'Cancelled' || appt.status === 'Completed') {
        res.status(400).json({ error: `Cannot cancel an appointment that is ${appt.status}.` });
        return;
      }

      const apptIso = `${appt.appointmentDate}T${appt.startTime}:00+05:30`;
      const hoursUntil = (new Date(apptIso).getTime() - Date.now()) / (1000 * 60 * 60);
      if (hoursUntil < settings.cancellationWindowHours && !req.isAdmin) {
        res.status(400).json({
          error: `Appointments can only be cancelled at least ${settings.cancellationWindowHours} hours before the scheduled time. Please call the salon directly.`,
        });
        return;
      }

      const nextPaymentStatus =
        appt.paymentStatus === 'Paid' || appt.paymentStatus === 'Partially Paid'
          ? 'Refunded'
          : appt.paymentStatus;

      const [updated] = await db
        .update(appointments)
        .set({
          status: 'Cancelled',
          paymentStatus: nextPaymentStatus,
          cancelledReason: reason,
          updatedAt: new Date(),
        })
        .where(eq(appointments.id, appt.id))
        .returning();

      if (nextPaymentStatus === 'Refunded') {
        await db
          .update(payments)
          .set({ status: 'Refunded', updatedAt: new Date() })
          .where(eq(payments.appointmentId, appt.id));
      }

      res.json({ appointment: updated });
    } catch (error) {
      console.error('Customer cancel error:', error);
      res.status(500).json({ error: 'Unable to cancel appointment.' });
    }
  });

  // Customer reschedule with policy enforcement & transactional overlap check
  router.post('/customer/appointments/:bookingRef/reschedule', requireAuth, async (req: AuthRequest, res) => {
    try {
      const bookingRef = String(req.params['bookingRef'] || '');
      const newDate = String(req.body?.appointmentDate || '');
      const newStartTime = String(req.body?.startTime || '');
      const dbUser = req.dbUser!;
      const settings = await getShopSettings();

      if (!DATE_RE.test(newDate) || !TIME_RE.test(newStartTime)) {
        res.status(400).json({ error: 'Invalid reschedule date or time.' });
        return;
      }

      const [appt] = await db
        .select()
        .from(appointments)
        .where(eq(appointments.bookingRef, bookingRef))
        .limit(1);

      if (!appt) {
        res.status(404).json({ error: 'Appointment not found.' });
        return;
      }

      const ownsAppt =
        appt.userId === dbUser.id ||
        (dbUser.email && appt.customerEmail.toLowerCase() === dbUser.email.toLowerCase()) ||
        (dbUser.phone && appt.customerPhone === dbUser.phone);

      if (!ownsAppt && !req.isAdmin) {
        res.status(403).json({ error: 'Forbidden: You do not own this booking.' });
        return;
      }

      if (appt.status !== 'Confirmed') {
        res.status(400).json({ error: 'Only confirmed appointments can be rescheduled.' });
        return;
      }

      const apptIso = `${appt.appointmentDate}T${appt.startTime}:00+05:30`;
      const hoursUntil = (new Date(apptIso).getTime() - Date.now()) / (1000 * 60 * 60);
      if (hoursUntil < settings.rescheduleWindowHours && !req.isAdmin) {
        res.status(400).json({
          error: `Rescheduling requires at least ${settings.rescheduleWindowHours} hours notice.`,
        });
        return;
      }

      const avail = await getAvailabilityForDate({
        date: newDate,
        serviceIds: appt.serviceIds,
        barberId: appt.barberId,
      });
      const chosenSlot = avail.slots.find((s) => s.time === newStartTime);
      if (!chosenSlot || chosenSlot.status !== 'available') {
        res.status(409).json({ error: 'Selected reschedule slot is not available.' });
        return;
      }

      const startMin = timeToMinutes(newStartTime);
      const newEndTime = minutesToTime(startMin + appt.durationMinutes);

      const updated = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM barbers WHERE id = ${appt.barberId} FOR UPDATE`);
        const overlapping = await tx
          .select()
          .from(appointments)
          .where(
            and(
              eq(appointments.barberId, appt.barberId),
              eq(appointments.appointmentDate, newDate),
              ne(appointments.id, appt.id),
              or(
                eq(appointments.status, 'Confirmed'),
                and(eq(appointments.status, 'Held'), gte(appointments.holdExpiresAt, new Date())),
              ),
            ),
          );

        const conflict = overlapping.some((other) =>
          intervalsOverlap(
            startMin,
            startMin + appt.durationMinutes,
            timeToMinutes(other.startTime),
            timeToMinutes(other.endTime),
          ),
        );
        if (conflict) {
          throw new Error('Slot is no longer available.');
        }

        const [row] = await tx
          .update(appointments)
          .set({
            appointmentDate: newDate,
            startTime: newStartTime,
            endTime: newEndTime,
            updatedAt: new Date(),
          })
          .where(eq(appointments.id, appt.id))
          .returning();
        return row;
      });

      res.json({ appointment: updated });
    } catch (error) {
      console.error('Reschedule error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to reschedule appointment.',
      });
    }
  });

  // Customer review submission (moderated before publishing)
  router.post('/reviews', requireAuth, async (req: AuthRequest, res) => {
    try {
      const bookingRef = String(req.body?.bookingRef || '');
      const rating = Number(req.body?.rating || 0);
      const comment = String(req.body?.comment || '').trim();

      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        res.status(400).json({ error: 'Rating must be between 1 and 5.' });
        return;
      }
      if (comment.length < 6 || comment.length > 600) {
        res.status(400).json({ error: 'Review comment must be 6–600 characters.' });
        return;
      }

      const [appt] = await db
        .select()
        .from(appointments)
        .where(eq(appointments.bookingRef, bookingRef))
        .limit(1);

      if (!appt || appt.status !== 'Completed') {
        res.status(400).json({ error: 'Reviews can be submitted after your appointment is marked Completed.' });
        return;
      }

      const [barber] = await db.select().from(barbers).where(eq(barbers.id, appt.barberId)).limit(1);
      const [created] = await db
        .insert(reviews)
        .values({
          appointmentId: appt.id,
          customerName: appt.customerName,
          barberName: barber?.name || '',
          rating,
          comment,
          isSample: false,
          isApproved: false,
        })
        .returning();

      res.status(201).json({ review: created });
    } catch (error) {
      console.error('Submit review error:', error);
      res.status(500).json({ error: 'Unable to submit review.' });
    }
  });

  // ---------------- ADMIN AUTH & CONSOLE ROUTES ----------------

  router.get('/admin/auth-status', async (_req, res) => {
    try {
      const existing = await db.select({ id: adminCredentials.id }).from(adminCredentials).limit(1);
      res.json({
        envPasscodeConfigured: Boolean(process.env['ADMIN_PASSCODE']?.trim()),
        claimedPasscodeExists: existing.length > 0,
      });
    } catch (error) {
      console.error('Admin auth-status error:', error);
      res.status(500).json({ error: 'Unable to verify admin setup status.' });
    }
  });

  router.post('/admin/claim-passcode', rateLimit('admin_auth', 10, 60_000), async (req, res) => {
    try {
      if (process.env['ADMIN_PASSCODE']?.trim()) {
        res.status(400).json({ error: 'Admin passcode is configured via server environment.' });
        return;
      }
      const email = String(req.body?.email || 'owner@cutzone').trim().toLowerCase();
      const passcode = String(req.body?.passcode || '');
      if (passcode.length < 6 || passcode.length > 64) {
        res.status(400).json({ error: 'Passcode must be 6–64 characters.' });
        return;
      }

      const existing = await db.select().from(adminCredentials).limit(1);
      if (existing.length > 0) {
        res.status(409).json({ error: 'Admin passcode has already been claimed. Please sign in.' });
        return;
      }

      const { hash, salt } = hashPassword(passcode);
      await db.insert(adminCredentials).values({ email, passwordHash: hash, salt });
      const token = createSignedToken({ type: 'admin_session', email });
      res.status(201).json({ token, email });
    } catch (error) {
      console.error('Claim passcode error:', error);
      res.status(500).json({ error: 'Unable to initialize admin passcode.' });
    }
  });

  router.post('/admin/login', rateLimit('admin_auth', 10, 60_000), async (req, res) => {
    try {
      const passcode = String(req.body?.passcode || '');
      const envPasscode = process.env['ADMIN_PASSCODE']?.trim();

      if (envPasscode) {
        const a = crypto.createHash('sha256').update(passcode).digest();
        const b = crypto.createHash('sha256').update(envPasscode).digest();
        if (!crypto.timingSafeEqual(a, b)) {
          res.status(401).json({ error: 'Invalid admin passcode.' });
          return;
        }
        const token = createSignedToken({ type: 'admin_session', email: 'admin@cutzone' });
        res.json({ token, email: 'admin@cutzone' });
        return;
      }

      const rows = await db.select().from(adminCredentials).limit(1);
      const cred = rows[0];
      if (!cred) {
        res.status(404).json({ error: 'No admin passcode configured yet. Claim your passcode first.' });
        return;
      }

      if (!verifyPassword(passcode, cred.passwordHash, cred.salt)) {
        res.status(401).json({ error: 'Invalid admin passcode.' });
        return;
      }

      const token = createSignedToken({ type: 'admin_session', email: cred.email });
      res.json({ token, email: cred.email });
    } catch (error) {
      console.error('Admin login error:', error);
      res.status(500).json({ error: 'Unable to authenticate admin.' });
    }
  });

  // Full Admin Dashboard Overview
  router.get('/admin/overview', requireAdmin, async (_req, res) => {
    try {
      const settings = await getShopSettings();
      const allAppointments = await db
        .select()
        .from(appointments)
        .orderBy(desc(appointments.appointmentDate), desc(appointments.startTime));
      const allServices = await db
        .select()
        .from(services)
        .orderBy(asc(services.sortOrder), asc(services.id));
      const allBarbers = await db
        .select()
        .from(barbers)
        .orderBy(asc(barbers.sortOrder), asc(barbers.id));
      const allBlocks = await db.select().from(barberBlocks).orderBy(desc(barberBlocks.blockDate));
      const allCoupons = await db.select().from(coupons).orderBy(desc(coupons.createdAt));
      const allReviews = await db.select().from(reviews).orderBy(desc(reviews.createdAt));
      const allCustomers = await db.select().from(customers).orderBy(desc(customers.createdAt));
      const allPayments = await db.select().from(payments).orderBy(desc(payments.createdAt));
      const allEnquiries = await db.select().from(enquiries).orderBy(desc(enquiries.createdAt));

      const todayIst = getTodayIstDate();
      const validBookings = allAppointments.filter((a) => a.status !== 'Held');
      const todayBookings = validBookings.filter((a) => a.appointmentDate === todayIst);
      const upcomingBookings = validBookings.filter(
        (a) => a.appointmentDate >= todayIst && a.status === 'Confirmed',
      );
      const completedBookings = validBookings.filter((a) => a.status === 'Completed');
      const cancelledBookings = validBookings.filter((a) => a.status === 'Cancelled');

      const totalRevenueInr = allPayments
        .filter((p) => p.status === 'Paid' || p.status === 'Partially Paid')
        .reduce((sum, p) => sum + p.amountInr, 0);

      const pendingPaymentsInr = validBookings
        .filter((a) => a.status !== 'Cancelled' && a.remainingInr > 0)
        .reduce((sum, a) => sum + a.remainingInr, 0);

      // Compute popular services & barber-wise stats
      const serviceStatsMap = new Map<string, { name: string; count: number; revenueInr: number }>();
      const barberStatsMap = new Map<number, { barberId: number; name: string; count: number; revenueInr: number }>();

      for (const b of allBarbers) {
        barberStatsMap.set(b.id, { barberId: b.id, name: b.name, count: 0, revenueInr: 0 });
      }

      for (const appt of validBookings) {
        if (appt.status === 'Cancelled') continue;
        for (const s of appt.serviceSnapshot) {
          const prev = serviceStatsMap.get(s.name) || { name: s.name, count: 0, revenueInr: 0 };
          prev.count += 1;
          prev.revenueInr += s.priceInr;
          serviceStatsMap.set(s.name, prev);
        }
        const bStat = barberStatsMap.get(appt.barberId);
        if (bStat) {
          bStat.count += 1;
          bStat.revenueInr += appt.totalInr;
        }
      }

      res.json({
        kpis: {
          totalBookings: validBookings.length,
          todayBookings: todayBookings.length,
          upcomingAppointments: upcomingBookings.length,
          completedAppointments: completedBookings.length,
          cancelledAppointments: cancelledBookings.length,
          totalRevenueInr,
          pendingPaymentsInr,
        },
        reports: {
          popularServices: Array.from(serviceStatsMap.values()).sort((a, b) => b.count - a.count),
          barberStats: Array.from(barberStatsMap.values()).sort((a, b) => b.count - a.count),
        },
        settings,
        appointments: allAppointments,
        services: allServices,
        barbers: allBarbers,
        blocks: allBlocks,
        coupons: allCoupons,
        reviews: allReviews,
        customers: allCustomers,
        payments: allPayments,
        enquiries: allEnquiries,
      });
    } catch (error) {
      console.error('Admin overview error:', error);
      res.status(500).json({ error: 'Unable to load admin dashboard.' });
    }
  });

  // Update Business Settings
  router.put('/admin/settings', requireAdmin, async (req, res) => {
    try {
      const b = req.body || {};
      const current = await getShopSettings();
      const [updated] = await db
        .update(businessSettings)
        .set({
          shopName: String(b.shopName ?? current.shopName).trim(),
          tagline: String(b.tagline ?? current.tagline).trim(),
          founderName: String(b.founderName ?? current.founderName).trim(),
          address: String(b.address ?? current.address).trim(),
          phone: String(b.phone ?? current.phone).trim(),
          secondaryPhone: String(b.secondaryPhone ?? current.secondaryPhone).trim(),
          whatsappNumber: String(b.whatsappNumber ?? current.whatsappNumber).trim(),
          email: String(b.email ?? current.email).trim(),
          openingTime: TIME_RE.test(String(b.openingTime)) ? String(b.openingTime) : current.openingTime,
          closingTime: TIME_RE.test(String(b.closingTime)) ? String(b.closingTime) : current.closingTime,
          weeklyClosedDay:
            b.weeklyClosedDay === null || b.weeklyClosedDay === ''
              ? null
              : Number(b.weeklyClosedDay),
          bookingIntervalMinutes: Math.max(15, Number(b.bookingIntervalMinutes ?? current.bookingIntervalMinutes)),
          holdDurationMinutes: Math.max(3, Number(b.holdDurationMinutes ?? current.holdDurationMinutes)),
          paymentModeDefault: String(b.paymentModeDefault ?? current.paymentModeDefault),
          allowFullPayment: Boolean(b.allowFullPayment ?? current.allowFullPayment),
          allowAdvancePayment: Boolean(b.allowAdvancePayment ?? current.allowAdvancePayment),
          allowPayAtShop: Boolean(b.allowPayAtShop ?? current.allowPayAtShop),
          advanceType: b.advanceType === 'percentage' ? 'percentage' : 'fixed',
          advanceValue: Math.max(1, Number(b.advanceValue ?? current.advanceValue)),
          taxRatePercent: Math.max(0, Math.min(30, Number(b.taxRatePercent ?? current.taxRatePercent))),
          cancellationWindowHours: Math.max(0, Number(b.cancellationWindowHours ?? current.cancellationWindowHours)),
          rescheduleWindowHours: Math.max(0, Number(b.rescheduleWindowHours ?? current.rescheduleWindowHours)),
          reminderHoursBefore: Math.max(1, Number(b.reminderHoursBefore ?? current.reminderHoursBefore)),
          instagramUrl: String(b.instagramUrl ?? current.instagramUrl).trim(),
          googleMapsUrl: String(b.googleMapsUrl ?? current.googleMapsUrl).trim(),
          aboutStory: String(b.aboutStory ?? current.aboutStory).trim(),
          aboutMission: String(b.aboutMission ?? current.aboutMission).trim(),
          updatedAt: new Date(),
        })
        .where(eq(businessSettings.id, current.id))
        .returning();

      res.json({ settings: updated });
    } catch (error) {
      console.error('Update settings error:', error);
      res.status(500).json({ error: 'Unable to save business settings.' });
    }
  });

  // Services CRUD
  router.post('/admin/services', requireAdmin, async (req, res) => {
    try {
      const b = req.body || {};
      const [created] = await db
        .insert(services)
        .values({
          name: String(b.name || '').trim(),
          category: String(b.category || 'Haircuts').trim(),
          description: String(b.description || '').trim(),
          priceInr: Math.max(1, Number(b.priceInr || 100)),
          durationMinutes: Math.max(10, Number(b.durationMinutes || 30)),
          imageUrl: String(b.imageUrl || '').trim(),
          iconName: String(b.iconName || 'Scissors').trim(),
          isActive: b.isActive !== false,
          isPopular: Boolean(b.isPopular),
          sortOrder: Number(b.sortOrder || 10),
        })
        .returning();
      res.status(201).json({ service: created });
    } catch (error) {
      console.error('Create service error:', error);
      res.status(500).json({ error: 'Unable to create service.' });
    }
  });

  router.put('/admin/services/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      const b = req.body || {};
      const [updated] = await db
        .update(services)
        .set({
          name: String(b.name || '').trim(),
          category: String(b.category || 'Haircuts').trim(),
          description: String(b.description || '').trim(),
          priceInr: Math.max(1, Number(b.priceInr || 100)),
          durationMinutes: Math.max(10, Number(b.durationMinutes || 30)),
          imageUrl: String(b.imageUrl || '').trim(),
          iconName: String(b.iconName || 'Scissors').trim(),
          isActive: Boolean(b.isActive),
          isPopular: Boolean(b.isPopular),
          sortOrder: Number(b.sortOrder || 0),
        })
        .where(eq(services.id, id))
        .returning();
      res.json({ service: updated });
    } catch (error) {
      console.error('Update service error:', error);
      res.status(500).json({ error: 'Unable to update service.' });
    }
  });

  router.delete('/admin/services/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      await db.delete(services).where(eq(services.id, id));
      res.json({ deleted: true });
    } catch (error) {
      console.error('Delete service error:', error);
      res.status(500).json({ error: 'Unable to delete service.' });
    }
  });

  // Barbers CRUD
  router.post('/admin/barbers', requireAdmin, async (req, res) => {
    try {
      const b = req.body || {};
      const [created] = await db
        .insert(barbers)
        .values({
          name: String(b.name || '').trim(),
          designation: String(b.designation || 'Barber Stylist').trim(),
          specialization: String(b.specialization || '').trim(),
          experienceLabel: String(b.experienceLabel || '').trim(),
          bio: String(b.bio || '').trim(),
          photoUrl: String(b.photoUrl || '').trim(),
          rating: String(b.rating || '').trim(),
          workingStart: TIME_RE.test(String(b.workingStart)) ? String(b.workingStart) : '10:00',
          workingEnd: TIME_RE.test(String(b.workingEnd)) ? String(b.workingEnd) : '21:00',
          breakStart: TIME_RE.test(String(b.breakStart)) ? String(b.breakStart) : '14:00',
          breakEnd: TIME_RE.test(String(b.breakEnd)) ? String(b.breakEnd) : '14:30',
          offDays: Array.isArray(b.offDays) ? b.offDays.map(Number) : [],
          serviceIds: Array.isArray(b.serviceIds) ? b.serviceIds.map(Number) : [],
          isActive: b.isActive !== false,
          sortOrder: Number(b.sortOrder || 10),
        })
        .returning();
      res.status(201).json({ barber: created });
    } catch (error) {
      console.error('Create barber error:', error);
      res.status(500).json({ error: 'Unable to create barber.' });
    }
  });

  router.put('/admin/barbers/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      const b = req.body || {};
      const [updated] = await db
        .update(barbers)
        .set({
          name: String(b.name || '').trim(),
          designation: String(b.designation || '').trim(),
          specialization: String(b.specialization || '').trim(),
          experienceLabel: String(b.experienceLabel || '').trim(),
          bio: String(b.bio || '').trim(),
          photoUrl: String(b.photoUrl || '').trim(),
          rating: String(b.rating || '').trim(),
          workingStart: TIME_RE.test(String(b.workingStart)) ? String(b.workingStart) : '10:00',
          workingEnd: TIME_RE.test(String(b.workingEnd)) ? String(b.workingEnd) : '21:00',
          breakStart: TIME_RE.test(String(b.breakStart)) ? String(b.breakStart) : '14:00',
          breakEnd: TIME_RE.test(String(b.breakEnd)) ? String(b.breakEnd) : '14:30',
          offDays: Array.isArray(b.offDays) ? b.offDays.map(Number) : [],
          serviceIds: Array.isArray(b.serviceIds) ? b.serviceIds.map(Number) : [],
          isActive: Boolean(b.isActive),
          sortOrder: Number(b.sortOrder || 0),
        })
        .where(eq(barbers.id, id))
        .returning();
      res.json({ barber: updated });
    } catch (error) {
      console.error('Update barber error:', error);
      res.status(500).json({ error: 'Unable to update barber.' });
    }
  });

  router.delete('/admin/barbers/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      await db.update(barbers).set({ isActive: false }).where(eq(barbers.id, id));
      res.json({ deactivated: true });
    } catch (error) {
      console.error('Delete barber error:', error);
      res.status(500).json({ error: 'Unable to deactivate barber.' });
    }
  });

  // Barber Holidays / Shop Closures
  router.post('/admin/blocks', requireAdmin, async (req, res) => {
    try {
      const b = req.body || {};
      if (!DATE_RE.test(String(b.blockDate || ''))) {
        res.status(400).json({ error: 'Invalid date.' });
        return;
      }
      const [created] = await db
        .insert(barberBlocks)
        .values({
          barberId: b.barberId ? Number(b.barberId) : null,
          blockDate: String(b.blockDate),
          startTime: TIME_RE.test(String(b.startTime)) ? String(b.startTime) : '00:00',
          endTime: TIME_RE.test(String(b.endTime)) ? String(b.endTime) : '23:59',
          reason: String(b.reason || 'Holiday / Break').trim(),
          isFullDay: b.isFullDay !== false,
        })
        .returning();
      res.status(201).json({ block: created });
    } catch (error) {
      console.error('Create block error:', error);
      res.status(500).json({ error: 'Unable to add availability block.' });
    }
  });

  router.delete('/admin/blocks/:id', requireAdmin, async (req, res) => {
    try {
      await db.delete(barberBlocks).where(eq(barberBlocks.id, Number(req.params['id'])));
      res.json({ deleted: true });
    } catch (error) {
      console.error('Delete block error:', error);
      res.status(500).json({ error: 'Unable to remove block.' });
    }
  });

  // Coupons CRUD
  router.post('/admin/coupons', requireAdmin, async (req, res) => {
    try {
      const b = req.body || {};
      const [created] = await db
        .insert(coupons)
        .values({
          code: String(b.code || '').trim().toUpperCase(),
          title: String(b.title || '').trim(),
          description: String(b.description || '').trim(),
          discountType: b.discountType === 'fixed' ? 'fixed' : 'percentage',
          discountValue: Math.max(1, Number(b.discountValue || 10)),
          minBookingInr: Math.max(0, Number(b.minBookingInr || 0)),
          maxDiscountInr: Math.max(1, Number(b.maxDiscountInr || 500)),
          usageLimit: Math.max(1, Number(b.usageLimit || 100)),
          expiresAt: DATE_RE.test(String(b.expiresAt)) ? String(b.expiresAt) : '2027-12-31',
          isActive: b.isActive !== false,
        })
        .returning();
      res.status(201).json({ coupon: created });
    } catch (error) {
      console.error('Create coupon error:', error);
      res.status(400).json({ error: 'Unable to create coupon (check unique code).' });
    }
  });

  router.put('/admin/coupons/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      const b = req.body || {};
      const [updated] = await db
        .update(coupons)
        .set({
          title: String(b.title || '').trim(),
          description: String(b.description || '').trim(),
          discountType: b.discountType === 'fixed' ? 'fixed' : 'percentage',
          discountValue: Math.max(1, Number(b.discountValue || 10)),
          minBookingInr: Math.max(0, Number(b.minBookingInr || 0)),
          maxDiscountInr: Math.max(1, Number(b.maxDiscountInr || 500)),
          usageLimit: Math.max(1, Number(b.usageLimit || 100)),
          expiresAt: DATE_RE.test(String(b.expiresAt)) ? String(b.expiresAt) : '2027-12-31',
          isActive: Boolean(b.isActive),
        })
        .where(eq(coupons.id, id))
        .returning();
      res.json({ coupon: updated });
    } catch (error) {
      console.error('Update coupon error:', error);
      res.status(500).json({ error: 'Unable to update coupon.' });
    }
  });

  router.delete('/admin/coupons/:id', requireAdmin, async (req, res) => {
    try {
      await db.delete(coupons).where(eq(coupons.id, Number(req.params['id'])));
      res.json({ deleted: true });
    } catch (error) {
      console.error('Delete coupon error:', error);
      res.status(500).json({ error: 'Unable to delete coupon.' });
    }
  });

  // Admin Appointment Management
  router.patch('/admin/appointments/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      const b = req.body || {};
      const [existing] = await db.select().from(appointments).where(eq(appointments.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Appointment not found.' });
        return;
      }

      const nextStatus = b.status ? String(b.status) : existing.status;
      const nextPaymentStatus = b.paymentStatus ? String(b.paymentStatus) : existing.paymentStatus;
      const nextDate = DATE_RE.test(String(b.appointmentDate)) ? String(b.appointmentDate) : existing.appointmentDate;
      const nextStartTime = TIME_RE.test(String(b.startTime)) ? String(b.startTime) : existing.startTime;
      const nextEndTime =
        nextStartTime !== existing.startTime
          ? minutesToTime(timeToMinutes(nextStartTime) + existing.durationMinutes)
          : existing.endTime;

      const [updated] = await db
        .update(appointments)
        .set({
          status: nextStatus,
          paymentStatus: nextPaymentStatus,
          remainingInr: nextPaymentStatus === 'Paid' ? 0 : existing.remainingInr,
          appointmentDate: nextDate,
          startTime: nextStartTime,
          endTime: nextEndTime,
          holdExpiresAt: nextStatus === 'Confirmed' ? null : existing.holdExpiresAt,
          cancelledReason: b.cancelledReason !== undefined ? String(b.cancelledReason) : existing.cancelledReason,
          updatedAt: new Date(),
        })
        .where(eq(appointments.id, id))
        .returning();

      if (nextPaymentStatus === 'Paid' && existing.paymentStatus !== 'Paid') {
        await db.insert(payments).values({
          appointmentId: existing.id,
          bookingRef: existing.bookingRef,
          gateway: 'pay_at_shop',
          amountInr: existing.remainingInr > 0 ? existing.remainingInr : existing.totalInr,
          currency: 'INR',
          method: 'Collected at Salon',
          status: 'Paid',
          receiptNumber: `RCPT-SHOP-${existing.bookingRef.slice(3)}`,
        });
      }

      res.json({ appointment: updated });
    } catch (error) {
      console.error('Update appointment error:', error);
      res.status(500).json({ error: 'Unable to update appointment.' });
    }
  });

  // Admin Review Moderation
  router.patch('/admin/reviews/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      const [updated] = await db
        .update(reviews)
        .set({ isApproved: Boolean(req.body?.isApproved) })
        .where(eq(reviews.id, id))
        .returning();
      res.json({ review: updated });
    } catch (error) {
      console.error('Moderate review error:', error);
      res.status(500).json({ error: 'Unable to update review.' });
    }
  });

  router.delete('/admin/reviews/:id', requireAdmin, async (req, res) => {
    try {
      await db.delete(reviews).where(eq(reviews.id, Number(req.params['id'])));
      res.json({ deleted: true });
    } catch (error) {
      console.error('Delete review error:', error);
      res.status(500).json({ error: 'Unable to delete review.' });
    }
  });

  router.patch('/admin/enquiries/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      const [updated] = await db
        .update(enquiries)
        .set({ status: String(req.body?.status || 'Resolved') })
        .where(eq(enquiries.id, id))
        .returning();
      res.json({ enquiry: updated });
    } catch (error) {
      console.error('Update enquiry error:', error);
      res.status(500).json({ error: 'Unable to update enquiry.' });
    }
  });

  return router;
}
