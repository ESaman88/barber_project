# Cut Zone Unisex Salon – Appointment Booking & Payment Platform

A full-stack barber shop and unisex salon appointment booking web application built with **React + Vite + Tailwind CSS**, **Express.js + TypeScript**, **Cloud SQL (PostgreSQL + Drizzle ORM)**, **Firebase Authentication**, and **Razorpay** online payment verification.

---

## Key Features

- **Editable Salon Branding & Settings**: Shop name, address, phones, WhatsApp, email, opening/closing hours, weekly closed day, holidays, slot interval, advance payment rules, tax percentage, and cancellation/rescheduling notice windows.
- **Multi-Step Appointment Booking System**:
  1. Multi-service selection with automatic duration & ₹ total calculation.
  2. Barber selection (specific barber filtered by capability or *Any Available Barber*).
  3. Date picker disabling past dates, weekly closed days, and configured holidays.
  4. Real-time time slot availability (`Asia/Kolkata`) with Green (Available), Red (Booked), and Grey (Unavailable/Break) indicators.
  5. Customer contact capture with validation.
  6. Checkout summary with server-validated promo codes, advance/full/pay-at-salon options, atomic PostgreSQL slot hold (`FOR UPDATE` transactions), and Razorpay Checkout.
- **Razorpay Online Payment Integration**:
  - Server-side order creation (`POST /api/payments/create-order`).
  - Server-side HMAC-SHA256 signature verification (`crypto.timingSafeEqual`) + live `razorpay.payments.fetch` confirmation before confirming any booking.
  - Supports Full Payment, Partial Advance Payment, Pay at Salon, retry payment on failed orders, and downloadable HTML receipts.
- **Customer Bookings Portal**: Google Sign-In, Upcoming & Past Appointments, Payment History, Mobile Profile linking, Downloadable Receipts, Policy-enforced Rescheduling & Cancellation, and Verified Review submission.
- **Protected Admin Console**: Google Sign-In allowlist or scrypt-hashed Passcode login, KPI & revenue/barber reports, Appointment search/filter/status actions, Services CRUD, Barbers & Holiday Blocks CRUD, Coupons CRUD, Review Moderation, Enquiries, and Business Settings.

---

## Local Setup & Environment Variables

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables** (copy `.env.example` or add via AI Studio Secrets):
   - `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` (automatically injected when Cloud SQL is provisioned).
   - `RAZORPAY_KEY_ID` — Your Razorpay Key ID (`rzp_test_...` for testing, `rzp_live_...` for production).
   - `RAZORPAY_KEY_SECRET` — Your Razorpay Key Secret (kept strictly on the server).
   - `RAZORPAY_WEBHOOK_SECRET` — Optional webhook secret for `POST /api/payments/webhook`.
   - `ADMIN_EMAILS` — Comma-separated Google account emails authorized for the Admin Console.
   - `ADMIN_PASSCODE` — Optional passcode override for Admin Console login (if omitted, you can claim your first-run hashed passcode directly in the Admin login screen).

3. **Push PostgreSQL schema**:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts --force
   ```

4. **Start the development server**:
   ```bash
   npm run dev
   ```

5. **Build for production**:
   ```bash
   npm run build
   npm start
   ```

---

## Configuring & Testing Razorpay

### Test Mode
1. Log in to your [Razorpay Dashboard](https://dashboard.razorpay.com/) and toggle **Test Mode** on.
2. Go to **Account & Settings → API Keys → Generate Test Key**.
3. Add `RAZORPAY_KEY_ID` (`rzp_test_...`) and `RAZORPAY_KEY_SECRET` to your server environment / Secrets panel.
4. Restart the server and complete a booking using Step 6 (**Pay Advance Online** or **Pay Full Amount**).
5. In the Razorpay Checkout modal, test UPI (`success@razorpay`), cards, or net banking, and verify that the server confirms the booking and generates a receipt.

### Switching to Live Mode
1. Complete KYC in the Razorpay Dashboard and switch to **Live Mode**.
2. Generate Live API Keys (`rzp_live_...`) and replace `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
3. Optionally configure a Razorpay Webhook pointing to `https://<your-domain>/api/payments/webhook` for `payment.captured` events and set `RAZORPAY_WEBHOOK_SECRET`.

---

## WhatsApp & Automated Messaging Setup

- Direct **WhatsApp Confirmation** buttons pre-fill the booking summary message using `https://wa.me/<number>?text=...` without needing external API keys.
- To enable automated background WhatsApp/SMS/email reminders, connect an approved WhatsApp Business API provider (e.g., Meta Cloud API, Gupshup, or Interakt) or SMTP/Resend credentials on the backend.

---

## Testing the Complete Customer Journey

1. **Select Services**: Click **Add Service** or **Book Now** on services such as *Haircut + Beard* (₹299).
2. **Choose Barber**: Select *Md. Shakeel* or *Any Available Barber*.
3. **Select Date & Time**: Pick today or an upcoming date and click a green **Available** slot.
4. **Enter Details**: Fill in your name and 10-digit mobile number.
5. **Apply Offer & Checkout**: Try promo code `FIRSTVISIT` or `COMBO50`, pick **Pay Advance Online** (when Razorpay keys are set) or **Pay at Salon**, and confirm.
6. **Confirmation**: Download your booking receipt, add the event to Google Calendar, or send the confirmation message on WhatsApp.
