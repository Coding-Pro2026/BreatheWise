# BreatheWise — Urban Air Quality Assistant

**BreatheWise** is a full-stack, GenAI-powered web application that helps families and urban communities navigate severe winter smog and air pollution. It combines live global atmospheric data, interactive multi-day air trend visualizations, persistent health-memory AI guidance, community clean-air challenges, direct fitness device integrations, and privacy-first user data isolation.

---

## Key Features

### 1. Live Air Overview & Global City Search
- Real-time air quality and weather telemetry powered by the Open-Meteo Air Quality, Weather, and Geocoding APIs (no external AQI key required).
- Displays **US AQI**, **European EAQI**, **PM2.5**, **PM10**, **NO₂**, **SO₂**, **Ozone (O₃)**, **CO**, temperature, humidity, and wind speed.
- Calculates the **cleanest 2-hour ventilation window** over the next 24 hours to guide safe indoor air exchange.
- Includes global city autocomplete search alongside quick-switch winter smog hotspots (New Delhi, Lahore, Krakow, Milan, Salt Lake City, Beijing).

### 2. Interactive Air Trends Visualizer
- **Multi-Pollutant Time-Series Explorer** across **24-hour forecast**, **48-hour timeline** (with interactive zoom brush), and **7-day daily trends** (5 past days + 2 forecast days).
- Toggleable pollutant layers (**PM2.5**, **PM10**, **NO₂**, **Ozone**, **AQI**) with a dashed **Wind Dispersion (km/h)** overlay to identify winter thermal inversions.
- **WHO 2021 Guideline Reference Lines** and real-time pollutant exposure ratio bars.
- **48-Hour Smog Intensity Matrix** (clickable hourly heatmap with per-hour atmospheric breakdown and ventilation guidance).
- **7-Day Peak vs. Average Bar Chart** with live side-by-side **City Comparison**.

### 3. Personalized Health Advisor & Persistent AI Memory
- Private **Health & Allergy Profile** for conditions (e.g., Asthma, Allergic Rhinitis, COPD), pollutant/weather triggers (PM2.5, PM10, NO₂, Ozone, cold dry air), and inhalers/medications/protective gear.
- **Automatic Chat Memory Extraction**: When you mention an allergy, respiratory condition, inhaler, or routine constraint in chat, the backend automatically extracts and stores it in your private health memory bank and applies it to future conversations and forecasts.
- **Day-by-Day Forecast Advisories**: Generates structured **Safe**, **Caution**, or **Avoid Outdoors** verdicts for today and upcoming forecast days, complete with carry checklists (e.g., rescue inhaler, sealed N95/FFP2 mask, antihistamine), highest-risk windows, and indoor alternatives.
- Full transparency and control: inspect, manually add, or delete any remembered health detail at any time.

### 4. GenAI Low-Emission Routines & Indoor Air Hacks
- Generates structured daily plans grounded in live local AQI, weather, household profile (children, seniors, heating type, cooking fuel, air purifier availability, commute mode), synced fitness load, and health memory:
  - **Low-Emission Daily Routines** with estimated PM2.5 exposure reduction and kg CO₂e saved.
  - **Indoor Air Quality Hacks** filterable by cost tier (**Free**, **Budget**, **Moderate**) with step-by-step instructions and scientific explanations.
  - **Sustainable Alternatives** with monthly CO₂e savings and neighborhood-level air impact.
  - One-click addition of AI-suggested challenges to your challenge board.

### 5. Community Challenges & Privacy-Safe Leaderboard
- Pre-seeded and custom neighborhood challenges across **Mobility**, **Indoor Air**, **Energy & Heating**, and **Community Action**.
- Daily per-challenge completion deduplication with atomic point awards, CO₂e tracking, and daily streaks.
- **Global** and **City-Scoped** leaderboards that strictly respect each user's **Leaderboard Opt-In** and **Anonymous Handle** settings (never exposing emails, addresses, health data, or workouts).

### 6. Direct Fitness App & Wearable Integration
- **Strava & Fitbit OAuth 2.0** popup integrations with AES-256-GCM encrypted token storage on the server and one-click activity sync.
- **GPX & CSV Workout Import** (supports exports from Apple Health, Garmin, Polar, Samsung Health, and Strava).
- **Web Bluetooth Heart-Rate Sensor Pairing** (`heart_rate` GATT service) for live BPM reading in supported Chromium browsers.
- **Air-Adjusted Respiratory Load Scoring** (`Low`, `Moderate`, `Elevated`, `High`) comparing workout duration, intensity, and outdoor/indoor setting against live local PM2.5.

### 7. Social Progress Card Studio
- High-DPI HTML5 Canvas visual card generator supporting **Landscape (1200×630)** and **Square (1080×1080)** formats with 3 curated themes.
- Respects privacy settings (anonymous handle and optional neighborhood hiding).
- Instant PNG download, Web Share API support, copyable caption, and direct share links for **X**, **LinkedIn**, and **WhatsApp**.

### 8. Customization, Accessibility & Security
- **Light / Dark Mode Toggle** (`@custom-variant dark` in Tailwind CSS v4).
- **4 Accent Palettes** (Glacier Teal, Nordic Blue, Pine Emerald, Winter Amber), **Layout Density** (Comfortable / Compact), **Unit Preferences** (US AQI / EU EAQI, °C / °F, km / mi), and **Reduced Motion** toggle.
- **Data Sovereignty**: Export all personal data as JSON, clear AI chat history, or permanently delete your account and all associated records (`ON DELETE CASCADE`).

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, Recharts, Motion (`motion/react`), Lucide Icons |
| **Backend** | Node.js, Express, TypeScript (`tsx`), Zod |
| **Database** | SQLite (`better-sqlite3` with WAL mode & foreign-key cascading) |
| **AI Integration** | `@google/genai` SDK (server-side only) |
| **Atmospheric Data** | Open-Meteo Air Quality, Weather & Geocoding APIs |

---

## Architecture & Project Structure

```text
├── server.ts                       # Express API server, OAuth flows, Vite middleware & static serving
├── server/
│   ├── db.ts                       # SQLite schema, WAL setup, indexes, and initial challenge/peer seeding
│   ├── security.ts                 # scrypt hashing, HMAC session tokens, AES-256-GCM encryption, rate limiting
│   ├── airQuality.ts               # Open-Meteo geocoding, live AQI, 48h & 7-day trend aggregation
│   └── gemini.ts                   # Server-side GenAI plans, contextual chat, health memory extraction & forecast advice
├── src/
│   ├── App.tsx                     # Workspace shell, sidebar navigation, theme/accent sync, ErrorBoundary
│   ├── types.ts                    # Shared TypeScript interfaces
│   ├── lib/api.ts                  # Typed API client with in-memory Bearer token management
│   └── components/
│       ├── AuthGate.tsx            # Split-screen auth (Test Sandbox, Google OAuth, Email/Password)
│       ├── OverviewView.tsx        # Live AQI dashboard, city search, ventilation window & 24h chart
│       ├── AirTrendsView.tsx       # Multi-pollutant explorer, wind overlay, 48h heatmap & 7-day comparison
│       ├── HealthAdviceView.tsx    # Private health profile, AI memory bank & forecast go/stay-indoors advisories
│       ├── AssistantView.tsx       # GenAI smog action planner & contextual advisor chat
│       ├── CommunityView.tsx       # Daily challenges, custom challenge modal & community leaderboard
│       ├── FitnessView.tsx         # Strava/Fitbit OAuth, GPX/CSV upload, Web Bluetooth HR & load ledger
│       ├── SocialShareView.tsx     # Canvas impact card generator & social platform sharing
│       ├── PrivacySettingsView.tsx # Workspace customization & GDPR privacy controls
│       └── ErrorBoundary.tsx       # Resilient React error boundary
├── .env.example                    # Environment variable template
├── LICENSE                         # MIT License
└── package.json                    # Scripts and dependencies
```

---

## Security & Privacy Architecture

- **Authentication & Session Isolation**:
  - Passwords are hashed server-side using `crypto.scrypt` with unique 16-byte random salts and verified with `crypto.timingSafeEqual`.
  - Revocable session tokens are hashed (HMAC-SHA256) before storage in SQLite and kept strictly in React memory on the client (never persisted in `localStorage` or `sessionStorage`).
  - **Instant Test Login** creates an isolated per-session sandbox user so testers never see each other's profiles, workouts, or chats.
- **Strict Row-Level Authorization**: Every private route (`/api/profile`, `/api/assistant/*`, `/api/health-advisor/*`, `/api/challenges/*`, `/api/fitness/*`, `/api/privacy/*`) enforces server-side Bearer authentication and scopes all SQL queries strictly with `WHERE user_id = ?`.
- **Encrypted Third-Party Tokens**: Strava and Fitbit OAuth tokens are encrypted at rest with AES-256-GCM and exchanged strictly on the server with CSRF `state` verification.
- **Input Validation & Parameterized Queries**: All request payloads are validated with `zod`, all SQLite statements are parameterized, and auth/AI endpoints are rate-limited.
- **Server-Side AI Keys**: `GEMINI_API_KEY` is accessed exclusively on the backend and never exposed to client bundles.

---

## Local Setup & Running

### Prerequisites
- Node.js 20+ (Node 22+ recommended)
- npm

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and populate your keys:

```bash
cp .env.example .env
```

| Variable | Required | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes (for AI features) | Server-side API key for `@google/genai` |
| `APP_URL` | Recommended | Public base URL of the app (used for OAuth callbacks) |
| `SESSION_SECRET` | Optional | 32+ char secret for HMAC token hashing & AES-256-GCM token encryption (auto-generates an ephemeral fallback if omitted) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional | Enables Sign in with Google OAuth 2.0 |
| `STRAVA_CLIENT_ID` / `STRAVA_CLIENT_SECRET` | Optional | Enables direct Strava activity sync |
| `FITBIT_CLIENT_ID` / `FITBIT_CLIENT_SECRET` | Optional | Enables direct Fitbit activity sync |

### 3. Run in Development
```bash
npm run dev
```
The full-stack server runs on `http://localhost:3000`.

### 4. Type-Check & Build for Production
```bash
npm run lint
npm run build
NODE_ENV=production npm start
```

---

## OAuth Callback URLs

If enabling optional OAuth providers, register these exact callback paths against your deployment `APP_URL`:
- **Google Sign-In**: `<APP_URL>/auth/google/callback`
- **Strava**: `<APP_URL>/auth/fitness/strava/callback`
- **Fitbit**: `<APP_URL>/auth/fitness/fitbit/callback`

---

## Deployment Notes

- **Recommended Hosting (Zero Changes Required)**: Deploy directly on any persistent Node.js host such as **Render**, **Railway**, **Fly.io**, or **Google Cloud Run** (mount a persistent disk for `./data/breathewise.sqlite` or migrate the data layer to a managed database for multi-instance scaling).
- **Netlify Note**: Because this application runs an Express backend (`server.ts`) with a local SQLite database file, it cannot be deployed directly as a static Netlify site without converting `/api/*` routes to Netlify Functions and replacing SQLite with a hosted database (e.g., Turso, PostgreSQL/Neon, or Firestore).

---

## License

This project is licensed under the **MIT License** — see the [LICENSE](./LICENSE) file for details.
