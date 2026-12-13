import { count } from 'drizzle-orm';
import { db } from './index.ts';
import {
  barbers,
  businessSettings,
  coupons,
  reviews,
  services,
} from './schema.ts';

let seedPromise: Promise<void> | null = null;

export async function ensureSeededDatabase(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeed().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function runSeed(): Promise<void> {
  const [{ value: settingsCount }] = await db.select({ value: count() }).from(businessSettings);
  if (settingsCount === 0) {
    await db.insert(businessSettings).values({
      shopName: 'Cut Zone Unisex Salon',
      tagline: 'Precision Grooming, Modern Styling & Skin Care',
      founderName: 'Md. Shakeel',
      address: 'Shop No. D-105, First Floor, Behind-Looks Neo, Expo Plaza Mall, Greater Noida',
      phone: '+91 9759286747',
      secondaryPhone: '+91 9999286747',
      whatsappNumber: '+91 9759286747',
      email: 'shakeelrais.sr@gmail.com',
      openingTime: '10:00',
      closingTime: '21:00',
      weeklyClosedDay: null,
      bookingIntervalMinutes: 30,
      holdDurationMinutes: 10,
      paymentModeDefault: 'advance',
      allowFullPayment: true,
      allowAdvancePayment: true,
      allowPayAtShop: true,
      advanceType: 'fixed',
      advanceValue: 99,
      taxRatePercent: 0,
      cancellationWindowHours: 4,
      rescheduleWindowHours: 4,
      reminderHoursBefore: 2,
      instagramUrl: 'https://instagram.com/cutzonesalon',
      googleMapsUrl:
        'https://www.google.com/maps/search/?api=1&query=Expo+Plaza+Mall+Greater+Noida',
      aboutStory:
        'Founded by Md. Shakeel at Expo Plaza Mall, Greater Noida, Cut Zone Unisex Salon pairs classic barbering craft with contemporary hair styling, sharp beard architecture, and HydraFacial skin care.',
      aboutMission:
        'Every appointment is built around unhurried consultation, medical-grade hygiene, sanitized tools, and precision finishes tailored to your natural hair texture and facial structure.',
    });
  }

  const [{ value: serviceCount }] = await db.select({ value: count() }).from(services);
  let seededServiceIds: number[] = [];
  if (serviceCount === 0) {
    const insertedServices = await db
      .insert(services)
      .values([
        {
          name: 'Regular Haircut',
          category: 'Haircuts',
          description:
            'Tailored clipper and scissor cut with clean neckline taper, consultation, and natural dry finish.',
          priceInr: 149,
          durationMinutes: 30,
          iconName: 'Scissors',
          isActive: true,
          isPopular: false,
          sortOrder: 1,
        },
        {
          name: 'Premium Haircut',
          category: 'Haircuts',
          description:
            'Precision skin fade or textured scissor sculpting, invigorating hair wash, blow-dry styling, and hot towel finish.',
          priceInr: 249,
          durationMinutes: 45,
          iconName: 'Crown',
          isActive: true,
          isPopular: true,
          sortOrder: 2,
        },
        {
          name: 'Beard Trim',
          category: 'Beard & Shave',
          description:
            'Symmetrical beard shaping, crisp cheek and neck razor line-up, warm towel prep, and soothing cedarwood balm.',
          priceInr: 99,
          durationMinutes: 20,
          imageUrl: '/src/assets/images/service_beard_grooming_1797129793568.jpg',
          iconName: 'Sparkles',
          isActive: true,
          isPopular: false,
          sortOrder: 3,
        },
        {
          name: 'Haircut + Beard',
          category: 'Combos',
          description:
            'Complete signature haircut paired with sharp beard sculpting, straight-razor detailing, and conditioning finish.',
          priceInr: 299,
          durationMinutes: 50,
          imageUrl: '/src/assets/images/service_beard_grooming_1797129793568.jpg',
          iconName: 'Award',
          isActive: true,
          isPopular: true,
          sortOrder: 4,
        },
        {
          name: 'Hair Wash',
          category: 'Hair Care',
          description:
            'Deep scalp-cleansing shampoo wash, nourishing conditioner rinse, and relaxing temple pressure massage.',
          priceInr: 99,
          durationMinutes: 15,
          iconName: 'Droplets',
          isActive: true,
          isPopular: false,
          sortOrder: 5,
        },
        {
          name: 'Hair Styling',
          category: 'Styling',
          description:
            'Volume blow-dry, heat-protected wave or pompadour setting, and matte clay or serum finish for events.',
          priceInr: 149,
          durationMinutes: 25,
          iconName: 'Wind',
          isActive: true,
          isPopular: false,
          sortOrder: 6,
        },
        {
          name: 'Head Massage',
          category: 'Wellness',
          description:
            'Therapeutic warm oil scalp, neck, and shoulder massage to relieve tension and boost scalp circulation.',
          priceInr: 199,
          durationMinutes: 30,
          iconName: 'HeartHandshake',
          isActive: true,
          isPopular: false,
          sortOrder: 7,
        },
        {
          name: 'Facial',
          category: 'Skin Care',
          description:
            'Deep-pore cleansing, gentle exfoliation, LED light therapy mask, and hydrating serum infusion in our skin suite.',
          priceInr: 399,
          durationMinutes: 45,
          imageUrl: '/assets/aistudio/WhatsApp_Image_2026-09-12_at_1.49.58_PM_55edc0ae.jpeg',
          iconName: 'Sun',
          isActive: true,
          isPopular: true,
          sortOrder: 8,
        },
        {
          name: 'Hair Spa',
          category: 'Hair Care',
          description:
            'Restorative keratin cream mask, micro-mist steam hydration, and deep follicle nourishment for dry or frizzy hair.',
          priceInr: 499,
          durationMinutes: 60,
          iconName: 'Leaf',
          isActive: true,
          isPopular: false,
          sortOrder: 9,
        },
      ])
      .returning({ id: services.id });
    seededServiceIds = insertedServices.map((s) => s.id);
  } else {
    const existing = await db.select({ id: services.id }).from(services);
    seededServiceIds = existing.map((s) => s.id);
  }

  const [{ value: barberCount }] = await db.select({ value: count() }).from(barbers);
  if (barberCount === 0 && seededServiceIds.length > 0) {
    await db.insert(barbers).values([
      {
        name: 'Md. Shakeel',
        designation: 'Founder & Master Stylist',
        specialization: 'Bespoke Scissor Cuts, Executive Styling & Beard Architecture',
        experienceLabel: 'Lead Stylist',
        bio: 'Founder of Cut Zone Unisex Salon, known for sharp consultations, natural crown layering, and clean straight-razor detailing.',
        photoUrl: '/src/assets/images/barber_portrait_shakeel_1797129794332.jpg',
        rating: '',
        workingStart: '10:00',
        workingEnd: '21:00',
        breakStart: '14:00',
        breakEnd: '14:30',
        offDays: [],
        serviceIds: seededServiceIds,
        isActive: true,
        sortOrder: 1,
      },
    ]);
  }

  const [{ value: couponCount }] = await db.select({ value: count() }).from(coupons);
  if (couponCount === 0) {
    await db.insert(coupons).values([
      {
        code: 'FIRSTVISIT',
        title: 'First Visit Privilege',
        description: '20% off your first online salon booking above ₹199 (up to ₹100 off).',
        discountType: 'percentage',
        discountValue: 20,
        minBookingInr: 199,
        maxDiscountInr: 100,
        usageLimit: 500,
        expiresAt: '2027-12-31',
        isActive: true,
      },
      {
        code: 'WEEKEND15',
        title: 'Weekend Grooming Special',
        description: 'Flat 15% savings on grooming combos & skin care bookings above ₹299.',
        discountType: 'percentage',
        discountValue: 15,
        minBookingInr: 299,
        maxDiscountInr: 120,
        usageLimit: 500,
        expiresAt: '2027-12-31',
        isActive: true,
      },
      {
        code: 'COMBO50',
        title: 'Haircut + Beard Combo Offer',
        description: 'Instant ₹50 off on any combined service booking of ₹299 or more.',
        discountType: 'fixed',
        discountValue: 50,
        minBookingInr: 299,
        maxDiscountInr: 50,
        usageLimit: 500,
        expiresAt: '2027-12-31',
        isActive: true,
      },
    ]);
  }

  const [{ value: reviewCount }] = await db.select({ value: count() }).from(reviews);
  if (reviewCount === 0) {
    await db.insert(reviews).values([
      {
        customerName: 'Siddharth M.',
        barberName: 'Md. Shakeel',
        rating: 5,
        comment:
          'Clean workstation, sharp scissor work, and zero waiting time when booked online. Easily the best grooming spot in Expo Plaza Mall.',
        isSample: true,
        isApproved: true,
      },
      {
        customerName: 'Karan Chauhan',
        barberName: 'Md. Shakeel',
        rating: 5,
        comment:
          'Got the Haircut + Beard combo before a wedding. The fade blend and hot towel razor finish were spot on.',
        isSample: true,
        isApproved: true,
      },
      {
        customerName: 'Prashant R.',
        barberName: 'Md. Shakeel',
        rating: 5,
        comment:
          'Tried the facial and hair spa suite. Very hygienic setup, calm ambiance, and transparent ₹ pricing.',
        isSample: true,
        isApproved: true,
      },
    ]);
  }
}
