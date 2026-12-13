export interface BusinessSettings {
  id: number;
  shopName: string;
  tagline: string;
  founderName: string;
  address: string;
  phone: string;
  secondaryPhone: string;
  whatsappNumber: string;
  email: string;
  openingTime: string;
  closingTime: string;
  weeklyClosedDay: number | null;
  bookingIntervalMinutes: number;
  holdDurationMinutes: number;
  paymentModeDefault: 'full' | 'advance' | 'shop' | string;
  allowFullPayment: boolean;
  allowAdvancePayment: boolean;
  allowPayAtShop: boolean;
  advanceType: 'fixed' | 'percentage' | string;
  advanceValue: number;
  taxRatePercent: number;
  cancellationWindowHours: number;
  rescheduleWindowHours: number;
  reminderHoursBefore: number;
  instagramUrl: string;
  googleMapsUrl: string;
  aboutStory: string;
  aboutMission: string;
}

export interface SalonService {
  id: number;
  name: string;
  category: string;
  description: string;
  priceInr: number;
  durationMinutes: number;
  imageUrl: string;
  iconName: string;
  isActive: boolean;
  isPopular: boolean;
  sortOrder: number;
}

export interface BarberProfile {
  id: number;
  name: string;
  designation: string;
  specialization: string;
  experienceLabel: string;
  bio: string;
  photoUrl: string;
  rating: string;
  workingStart: string;
  workingEnd: string;
  breakStart: string;
  breakEnd: string;
  offDays: number[];
  serviceIds: number[];
  isActive: boolean;
  sortOrder: number;
}

export interface CouponItem {
  id: number;
  code: string;
  title: string;
  description: string;
  discountType: 'percentage' | 'fixed' | string;
  discountValue: number;
  minBookingInr: number;
  maxDiscountInr: number;
  usageLimit: number;
  usedCount: number;
  expiresAt: string;
  isActive: boolean;
}

export interface ReviewItem {
  id: number;
  appointmentId: number | null;
  customerName: string;
  barberName: string;
  rating: number;
  comment: string;
  isSample: boolean;
  isApproved: boolean;
  createdAt: string;
}

export interface BarberBlock {
  id: number;
  barberId: number | null;
  blockDate: string;
  startTime: string;
  endTime: string;
  reason: string;
  isFullDay: boolean;
}

export interface SlotItem {
  time: string;
  label: string;
  endTime: string;
  endLabel: string;
  status: 'available' | 'booked' | 'unavailable';
  reason?: string;
  availableBarberIds: number[];
}

export interface PaymentRecord {
  id: number;
  appointmentId: number;
  bookingRef: string;
  gateway: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  amountInr: number;
  currency: string;
  method: string;
  status: string;
  receiptNumber: string;
  createdAt: string;
}

export interface AppointmentRecord {
  id: number;
  bookingRef: string;
  customerId: number;
  barberId: number;
  barberName?: string;
  barberDesignation?: string;
  serviceIds: number[];
  serviceSnapshot: Array<{
    id: number;
    name: string;
    priceInr: number;
    durationMinutes: number;
  }>;
  appointmentDate: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  notes: string;
  subtotalInr: number;
  discountInr: number;
  taxInr: number;
  totalInr: number;
  advanceInr: number;
  remainingInr: number;
  couponCode: string;
  paymentMode: string;
  paymentStatus: string;
  status: string;
  holdExpiresAt: string | null;
  cancelledReason: string;
  createdAt: string;
  payments?: PaymentRecord[];
  hasReviewed?: boolean;
}

export interface BootstrapPayload {
  settings: BusinessSettings;
  services: SalonService[];
  barbers: BarberProfile[];
  coupons: CouponItem[];
  reviews: ReviewItem[];
  blocks: BarberBlock[];
  razorpayConfigured: boolean;
}
