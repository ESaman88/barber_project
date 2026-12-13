import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull().default(''),
  phone: text('phone').notNull().default(''),
  role: text('role').notNull().default('customer'), // 'customer' | 'admin'
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const adminCredentials = pgTable('admin_credentials', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  salt: text('salt').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const customers = pgTable('customers', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull().unique(),
  email: text('email').notNull().default(''),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const services = pgTable('services', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull().default('Hair & Beard'),
  description: text('description').notNull(),
  priceInr: integer('price_inr').notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  imageUrl: text('image_url').notNull().default(''),
  iconName: text('icon_name').notNull().default('Scissors'),
  isActive: boolean('is_active').notNull().default(true),
  isPopular: boolean('is_popular').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const barbers = pgTable('barbers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  designation: text('designation').notNull(),
  specialization: text('specialization').notNull(),
  experienceLabel: text('experience_label').notNull().default(''),
  bio: text('bio').notNull().default(''),
  photoUrl: text('photo_url').notNull().default(''),
  rating: text('rating').notNull().default(''), // Shown only when verified reviews exist or set by admin
  workingStart: text('working_start').notNull().default('10:00'),
  workingEnd: text('working_end').notNull().default('21:00'),
  breakStart: text('break_start').notNull().default('14:00'),
  breakEnd: text('break_end').notNull().default('14:30'),
  offDays: jsonb('off_days').$type<number[]>().notNull().default([]), // 0=Sun..6=Sat
  serviceIds: jsonb('service_ids').$type<number[]>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const barberBlocks = pgTable('barber_blocks', {
  id: serial('id').primaryKey(),
  barberId: integer('barber_id').references(() => barbers.id), // null = shop-wide holiday
  blockDate: text('block_date').notNull(), // YYYY-MM-DD
  startTime: text('start_time').notNull().default('00:00'),
  endTime: text('end_time').notNull().default('23:59'),
  reason: text('reason').notNull().default('Unavailable'),
  isFullDay: boolean('is_full_day').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const appointments = pgTable('appointments', {
  id: serial('id').primaryKey(),
  bookingRef: text('booking_ref').notNull().unique(),
  customerId: integer('customer_id')
    .references(() => customers.id)
    .notNull(),
  userId: integer('user_id').references(() => users.id),
  barberId: integer('barber_id')
    .references(() => barbers.id)
    .notNull(),
  serviceIds: jsonb('service_ids').$type<number[]>().notNull(),
  serviceSnapshot: jsonb('service_snapshot')
    .$type<Array<{ id: number; name: string; priceInr: number; durationMinutes: number }>>()
    .notNull(),
  appointmentDate: text('appointment_date').notNull(), // YYYY-MM-DD
  startTime: text('start_time').notNull(), // HH:mm
  endTime: text('end_time').notNull(), // HH:mm
  durationMinutes: integer('duration_minutes').notNull(),
  customerName: text('customer_name').notNull(),
  customerPhone: text('customer_phone').notNull(),
  customerEmail: text('customer_email').notNull().default(''),
  notes: text('notes').notNull().default(''),
  subtotalInr: integer('subtotal_inr').notNull(),
  discountInr: integer('discount_inr').notNull().default(0),
  taxInr: integer('tax_inr').notNull().default(0),
  totalInr: integer('total_inr').notNull(),
  advanceInr: integer('advance_inr').notNull().default(0),
  remainingInr: integer('remaining_inr').notNull().default(0),
  couponCode: text('coupon_code').notNull().default(''),
  paymentMode: text('payment_mode').notNull().default('advance'), // 'full' | 'advance' | 'shop'
  paymentStatus: text('payment_status').notNull().default('Pending'), // 'Pending' | 'Paid' | 'Partially Paid' | 'Failed' | 'Refunded'
  status: text('status').notNull().default('Held'), // 'Held' | 'Confirmed' | 'Completed' | 'Cancelled'
  holdExpiresAt: timestamp('hold_expires_at'),
  cancelledReason: text('cancelled_reason').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const payments = pgTable('payments', {
  id: serial('id').primaryKey(),
  appointmentId: integer('appointment_id')
    .references(() => appointments.id)
    .notNull(),
  bookingRef: text('booking_ref').notNull(),
  gateway: text('gateway').notNull().default('razorpay'), // 'razorpay' | 'pay_at_shop'
  razorpayOrderId: text('razorpay_order_id').notNull().default(''),
  razorpayPaymentId: text('razorpay_payment_id').notNull().default(''),
  razorpaySignature: text('razorpay_signature').notNull().default(''),
  amountInr: integer('amount_inr').notNull(),
  currency: text('currency').notNull().default('INR'),
  method: text('method').notNull().default(''),
  status: text('status').notNull().default('Pending'), // 'Pending' | 'Paid' | 'Partially Paid' | 'Failed' | 'Refunded'
  receiptNumber: text('receipt_number').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const coupons = pgTable('coupons', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  discountType: text('discount_type').notNull().default('percentage'), // 'percentage' | 'fixed'
  discountValue: integer('discount_value').notNull(),
  minBookingInr: integer('min_booking_inr').notNull().default(0),
  maxDiscountInr: integer('max_discount_inr').notNull().default(500),
  usageLimit: integer('usage_limit').notNull().default(100),
  usedCount: integer('used_count').notNull().default(0),
  expiresAt: text('expires_at').notNull().default('2027-12-31'), // YYYY-MM-DD
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const reviews = pgTable('reviews', {
  id: serial('id').primaryKey(),
  appointmentId: integer('appointment_id').references(() => appointments.id),
  customerName: text('customer_name').notNull(),
  barberName: text('barber_name').notNull().default(''),
  rating: integer('rating').notNull(),
  comment: text('comment').notNull(),
  isSample: boolean('is_sample').notNull().default(false),
  isApproved: boolean('is_approved').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const businessSettings = pgTable('business_settings', {
  id: serial('id').primaryKey(),
  shopName: text('shop_name').notNull().default('Cut Zone Unisex Salon'),
  tagline: text('tagline')
    .notNull()
    .default('Precision Grooming, Modern Styling & Skin Care'),
  founderName: text('founder_name').notNull().default('Md. Shakeel'),
  address: text('address')
    .notNull()
    .default('Shop No. D-105, First Floor, Behind-Looks Neo, Expo Plaza Mall, Greater Noida'),
  phone: text('phone').notNull().default('+91 9759286747'),
  secondaryPhone: text('secondary_phone').notNull().default('+91 9999286747'),
  whatsappNumber: text('whatsapp_number').notNull().default('+91 9759286747'),
  email: text('email').notNull().default('shakeelrais.sr@gmail.com'),
  openingTime: text('opening_time').notNull().default('10:00'),
  closingTime: text('closing_time').notNull().default('21:00'),
  weeklyClosedDay: integer('weekly_closed_day'), // null = open all week, or 0..6
  bookingIntervalMinutes: integer('booking_interval_minutes').notNull().default(30),
  holdDurationMinutes: integer('hold_duration_minutes').notNull().default(10),
  paymentModeDefault: text('payment_mode_default').notNull().default('advance'),
  allowFullPayment: boolean('allow_full_payment').notNull().default(true),
  allowAdvancePayment: boolean('allow_advance_payment').notNull().default(true),
  allowPayAtShop: boolean('allow_pay_at_shop').notNull().default(true),
  advanceType: text('advance_type').notNull().default('fixed'), // 'fixed' | 'percentage'
  advanceValue: integer('advance_value').notNull().default(99),
  taxRatePercent: integer('tax_rate_percent').notNull().default(0),
  cancellationWindowHours: integer('cancellation_window_hours').notNull().default(4),
  rescheduleWindowHours: integer('reschedule_window_hours').notNull().default(4),
  reminderHoursBefore: integer('reminder_hours_before').notNull().default(2),
  instagramUrl: text('instagram_url').notNull().default('https://instagram.com/cutzonesalon'),
  googleMapsUrl: text('google_maps_url')
    .notNull()
    .default('https://www.google.com/maps/search/?api=1&query=Expo+Plaza+Mall+Greater+Noida'),
  aboutStory: text('about_story')
    .notNull()
    .default(
      'Founded by Md. Shakeel at Expo Plaza Mall, Greater Noida, Cut Zone Unisex Salon pairs classic barbering discipline with contemporary hair styling, beard sculpting, and HydraFacial skin care.',
    ),
  aboutMission: text('about_mission')
    .notNull()
    .default(
      'Every appointment is built around unhurried consultation, sanitized stainless tools, and clean finishes tailored to your natural hair texture and facial structure.',
    ),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const enquiries = pgTable('enquiries', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  email: text('email').notNull().default(''),
  message: text('message').notNull(),
  status: text('status').notNull().default('New'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
