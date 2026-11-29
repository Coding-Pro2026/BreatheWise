# BreatheWise — Urban Air Quality Assistant

**BreatheWise** helps families and urban communities navigate severe winter smog. It combines live air quality and weather data, interactive trend charts, a private health advisor, clean-air challenges, workout exposure scoring, and shareable progress cards.

It is a **local-first, static web app**:

- **No sign-up and no server.** Your profile and data are stored only in your browser.
- **No API key required.** Live air quality and weather come from [Open-Meteo](https://open-meteo.com), which is free for non-commercial use.
- **Bring your own AI key (optional).** Paste your own Google Gemini API key in the **API Keys** tab to get GenAI-written plans, chat answers and health forecasts. Without a key, a built-in rule-based advisor answers using the same live data.
- **Deploys anywhere static files can be hosted**, including Netlify (ready to go, see below).

---

## Chosen Vertical

**Urban Air Quality Assistant.** A GenAI-powered assistant that helps families and communities get through severe winter smog and urban air pollution. It suggests low-emission daily routines, indoor air quality hacks and sustainable alternatives tailored to the user's location and lifestyle, and explains the direct impact of each choice.

**Persona:** a city household (for example in Delhi, Lahore, Kraków or Beijing) with children, seniors or someone with asthma. They need to decide every day when to go out, when to open windows, how to commute and how to heat and cook with less pollution.

## Approach and Logic

1. **Live context first.** The app fetches real-time and forecast US AQI, PM2.5, PM10, NO₂, SO₂, O₃, temperature, humidity and wind for the user's city from Open-Meteo. No key is needed for this data.
2. **User context.** The user's profile covers:
   - household size, children and seniors,
   - respiratory sensitivity,
   - commute mode, heating and cooking fuel,
   - whether they own an air purifier,
   - their health conditions, allergies and triggers,
   - medications and inhalers,
   - health facts remembered from chat.
3. **Decision logic.** These rules drive both the AI prompts and the built-in advisor:
   - **Severity bands** follow the US AQI: 0–50 clean, 51–100 moderate, 101–150 unhealthy for sensitive groups, and above 150 unhealthy. At 101 and above, the plan switches to keeping indoor air filtered and moving exercise indoors.
   - **Personal thresholds.** "Avoid outdoors" starts at AQI 151 for most people, 126 for sensitive households (children, seniors, any condition or trigger) and 101 for asthma or COPD. "Caution" starts 50 points lower in each case.
   - **Dispersion.** Wind below 8 km/h means pollution builds up, so exposure advice tightens around the forecast peak hour.
   - **Ventilation window.** The cleanest 2-hour window in the next 24 hours tells the user when to open windows.
   - **Lifestyle swaps** depend on the profile. A petrol car leads to transit, car-pool or electric-vehicle swaps; a wood stove to electric heating; and gas or biomass cooking to induction cooking plus ventilation. Without a purifier, the app suggests a DIY Corsi-Rosenthal box fan filter.
4. **Explain the impact.** Every routine shows the % reduction in exposure and the kg of CO₂e saved, also converted into **km of driving avoided** and **tree-days of absorption**.
5. **GenAI with a safe fallback.** When the user adds their own Gemini key, all of this context goes to Gemini, which returns structured JSON that the app validates and sanitizes. Without a key, or if the call fails, the deterministic rule-based advisor produces the same kinds of output. The interface always shows which engine answered.

## How the Solution Works

1. **Onboarding:** enter your name and city (city search with suggestions), or explore sample data.
2. **Overview:** current AQI, the main pollutant, what to do now, a 24-hour forecast and the best ventilation window. Refresh refetches live data.
3. **Trends:** multi-pollutant charts, an hourly heatmap, a 7-day view and comparison with another city.
4. **Health Advisor:** save your conditions, triggers and medications. You get day-by-day Safe / Caution / Avoid verdicts with carry checklists, and a chat that remembers health facts.
5. **Action Planner:** low-emission routines, indoor hacks by cost tier, sustainable swaps with monthly CO₂ savings, and a suggested challenge.
6. **Challenges:** log clean-air actions to earn points, build streaks and save CO₂, plus a leaderboard.
7. **Workouts:** log workouts or import CSV/GPX files to see a respiratory load score based on the air at the time.
8. **Share Progress:** a downloadable progress card.
9. **API Keys and Privacy:** add your own keys, change the theme and accent, back up or restore, and delete all data.

## Assumptions

- Open-Meteo modelled data is accurate enough for daily planning. It is not a medical-grade sensor network.
- US AQI bands and the WHO 24-hour PM2.5 guideline (15 µg/m³) are suitable reference points for any city.
- CO₂e factors are average estimates: about 0.17 kg per km for a petrol car and about 22 kg of CO₂ absorbed per tree per year. Actual savings vary.
- Users who want GenAI answers bring their own Gemini key. The app is fully usable without one.
- Data stays in one browser (local-first). There is no shared server, so the leaderboard compares the user with a built-in reference community.
- The advice is general guidance, not medical advice. Users with asthma or COPD should follow their clinician's action plan.

---

## Key Features

### 1. Live Air Overview & Global City Search
- Real-time **US AQI**, **European EAQI**, **PM2.5**, **PM10**, **NO₂**, **SO₂**, **Ozone**, **CO**, temperature, humidity and wind from Open-Meteo.
- The **cleanest 2-hour ventilation window** in the next 24 hours.
- Worldwide city autocomplete plus quick-switch winter smog hotspots.

### 2. Interactive Air Trends
- **24-hour**, **48-hour** (with zoom brush) and **7-day** views with toggleable PM2.5, PM10, NO₂, Ozone and AQI layers and a wind overlay.
- WHO 2021 guideline reference lines, a clickable 48-hour smog heatmap, and a 7-day comparison against another city.

### 3. Personalized Health Advisor with Memory
- A private health and allergy profile (conditions, pollutant/weather triggers, inhalers and gear).
- Health details you mention in chat are remembered automatically and applied to future advice. You can review, add or delete them at any time.
- Day-by-day **Safe / Caution / Avoid Outdoors** verdicts with carry checklists.

### 4. AI Action Planner & Advisor Chat
- Low-emission daily routines, indoor air hacks by cost tier, and sustainable swaps tailored to your household.
- **Direct impact, in everyday units:** every routine and challenge shows its CO₂e saving as kilometres of petrol-car driving avoided and tree-days of absorption (`src/lib/impact.ts`, cited factors), next to the % personal exposure reduction.
- Uses **your Gemini key** when added. Otherwise it uses the built-in advisor, and the UI always says which one answered and why.

### 5. Community Challenges & Leaderboard
- Starter challenges plus up to 30 custom ones. Points, CO₂e and streaks are awarded once per challenge per day, and streaks reset after a missed day.
- Rank against the built-in reference community, globally or within your city, with optional anonymous mode.

### 6. Workout Log & Exposure Scoring
- **GPX import** (including heart-rate extensions), **header-aware CSV import** (Strava, Garmin, Polar, Apple Health or Fitbit exports: quoted fields, `h:mm:ss` or seconds, km/mi/m, dates, up to 25 rows), manual logging, and **Web Bluetooth heart-rate straps**.
- Each workout gets an air-adjusted respiratory load score based on live PM2.5.

### 7. Social Progress Cards
- Landscape or square PNG cards in 3 themes that respect your privacy settings, with share links for X, LinkedIn and WhatsApp.

### 8. Privacy, Portability & Customization
- Light/dark mode, 4 accent palettes, density, units (US/EU AQI, °C/°F, km/mi) and reduced motion.
- **Export / restore backups** (JSON) to move data between devices. Backups never include API keys.
- Delete everything at any time, optionally including your saved keys.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **App** | React 19, TypeScript, Vite, Tailwind CSS v4, Recharts, Motion, Lucide Icons |
| **Storage** | Browser `localStorage`, validated with Zod (falls back to in-memory storage if storage is blocked) |
| **Live data** | Open-Meteo Air Quality, Weather & Geocoding APIs (called directly from the browser) |
| **AI (optional)** | `@google/genai`, called directly from the browser with the user's own key and loaded only when needed |
| **Hosting** | Any static host. Netlify config included |

---

## Project Structure

```text
├── src/
│   ├── App.tsx                     # Shell, navigation, theme sync, cross-tab sync
│   ├── types.ts                    # Shared TypeScript interfaces
│   ├── lib/
│   │   ├── api.ts                  # Local data layer (validated reads/writes, backups)
│   │   ├── schemas.ts              # Zod schemas + defaults for everything stored
│   │   ├── impact.ts               # CO₂e → km-not-driven / tree-day equivalents
│   │   ├── storage.ts              # localStorage wrapper + bring-your-own-key settings
│   │   ├── airQuality.ts           # Open-Meteo fetching, gap filling, trend aggregation
│   │   ├── ai.ts                   # Gemini BYOK: model discovery, prompts, output sanitizing
│   │   ├── offlineAdvisor.ts       # Built-in rule-based guidance (no key needed)
│   │   ├── community.ts            # Starter challenges, reference community, load scoring
│   │   └── workoutCsv.ts           # Header-aware CSV workout parser
│   └── components/
│       ├── Onboarding.tsx          # Create profile, sample data, or restore a backup
│       ├── OverviewView.tsx        # Live AQI dashboard & city search
│       ├── AirTrendsView.tsx       # Multi-pollutant explorer, heatmap, 7-day comparison
│       ├── HealthAdviceView.tsx    # Health profile, memory bank, forecast advice, chat
│       ├── AssistantView.tsx       # Action planner & advisor chat
│       ├── CommunityView.tsx       # Challenges & leaderboard
│       ├── FitnessView.tsx         # Workout import, Bluetooth HR, exposure ledger
│       ├── SocialShareView.tsx     # Canvas share-card studio
│       ├── ApiKeysView.tsx         # Gemini & Open-Meteo keys (BYOK)
│       ├── PrivacySettingsView.tsx # Customization, backups, data deletion
│       └── ErrorBoundary.tsx
├── public/
│   ├── _headers                    # Netlify security headers (CSP etc.)
│   ├── _redirects                  # Netlify SPA routing
│   └── favicon.svg
├── tests/                          # node:test suites (mocked Open-Meteo & Gemini, no network needed)
│   └── e2e/                        # Playwright user journeys + axe-core audit on a Netlify-like server
├── .github/workflows/ci.yml        # Lint, unit, build, audit, e2e on every push
├── netlify.toml                    # Netlify build settings
└── package.json
```

---

## Local Development

Requires **Node.js 22.18+** and npm.

```bash
npm install
npm run dev        # http://localhost:3000
```

No `.env` file or keys are needed.

```bash
npm run lint       # strict TypeScript + Biome lint (correctness, a11y, security rules)
npm test           # unit & integration tests (offline, mocked APIs)
npm run build      # production build to dist/
npm run test:e2e   # after build: 15 browser journeys + axe WCAG 2.2 AA audit, light & dark
npm run preview    # serve the production build locally
```

The e2e suite serves `dist/` with the real `_headers` CSP and SPA fallback, mocks Open-Meteo and Gemini, fails on any console error, CSP violation, native dialog, failed request, horizontal overflow on a 375 px screen, or axe violation. Set `CHROMIUM_PATH` to use a preinstalled Chromium.

---

## Deploying to Netlify

The repository is ready to deploy as-is.

**Option A: connect the Git repository**
1. In Netlify, choose **Add new site → Import an existing project** and pick this repository.
2. Netlify reads `netlify.toml`: build command `npm run build`, publish directory `dist`, Node 22.
3. Click **Deploy**. No environment variables are required.

**Option B: drag and drop**
1. Run `npm run build`.
2. Drag the `dist/` folder onto the Netlify dashboard. The `_headers` and `_redirects` files are already inside it.

Included automatically:
- SPA routing (`/* → /index.html`), so deep links and refreshes work.
- A strict Content Security Policy that only allows connections to Open-Meteo and the Gemini API, plus other security headers.
- Long-term caching for fingerprinted assets.

Other static hosts (Vercel, Cloudflare Pages, GitHub Pages, S3) work too. Serve `dist/`, route unknown paths to `index.html`, and apply the headers from `public/_headers`.

---

## API Keys (Bring Your Own Key)

All keys are optional and entered by each user in the **API Keys** tab.

| Key | Needed? | What it does |
| :--- | :--- | :--- |
| **Gemini API key** | Optional | GenAI plans, chat and health forecasts. Get a free key at [Google AI Studio](https://aistudio.google.com/apikey). "Test & Save" verifies the key and lists the models it can use. |
| **Open-Meteo API key** | Optional | Only for commercial use or higher limits. Without it, the free tier is used. |

- Keys are stored only in the user's browser (or only for the current tab if **Remember keys** is off) and are sent only to Google or Open-Meteo.
- Keys are never included in exports.
- Recommended: restrict your Gemini key to the Generative Language API in Google Cloud, and don't save keys on shared computers.

---

## Privacy & Security

- **No backend, no accounts, no tracking.** Data lives in the user's browser. Clearing site data, or using another browser or device, starts fresh unless a backup is restored.
- **Validated storage:** stored data and imported backups are schema-checked, and corrupt entries are dropped instead of crashing the app.
- **Prompt-injection hardening:** chat history and the user's message are fenced in delimited sections that user text cannot close, and the system instruction treats them as data.
- **HSTS** and a strict CSP, `nosniff`, frame and referrer policies are sent by Netlify (`public/_headers`).
- **Untrusted AI output** is sanitized and clamped before display or storage.
- **CSP** blocks scripts from other origins and limits network access to Open-Meteo and Gemini, which reduces the impact of any injected script on stored keys.
- **Trade-off:** because there are no shared accounts, the leaderboard ranks you against a built-in reference community rather than other real users.

## Reliability & Accessibility

- **Works in embedded previews:** confirmations use an in-app dialog, never `window.confirm`, which sandboxed iframes block silently.
- **Errors are always visible:** every screen has loading, empty, error-with-retry and stale-data states. Each screen has its own error boundary, and unexpected async failures surface as a notification instead of failing silently.
- **Safe storage:** data that can't be read is kept as a recovery copy (included in exports) instead of being overwritten.
- **Deploy-safe:** after a new Netlify deploy, an open tab that requests an outdated code chunk reloads once to pick up the new version.
- **Older browsers:** avoids APIs and syntax that break older Safari (`AbortSignal.timeout`, regex lookbehind), and a test guards against regressions.
- **Accessibility:** keyboard-operable comboboxes, radio groups, switches and dialogs (focus trap and focus return), labelled form fields with inline errors, a skip link, live regions for status updates, and WCAG AA color contrast for every theme and accent (verified by the automated axe audit on all nine screens).
- **Efficiency:** the heavy Gemini SDK and every screen are lazy-loaded; stored data is parsed and validated only when its content changes (cached on the raw string); charts skip animation work.

---

## License

This project is licensed under the **MIT License**. See the [LICENSE](./LICENSE) file for details.
