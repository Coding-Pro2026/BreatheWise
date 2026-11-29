/**
 * Deterministic, rule-based guidance used when the GenAI service is not configured or unavailable.
 * Everything here is derived from live Open-Meteo readings plus the user's private profile, so the
 * app keeps giving grounded, useful advice instead of failing.
 */
import type {
  AiActionPlan,
  AirQualityData,
  DailyAirTrend,
  FitnessActivity,
  HealthConditionProfile,
  HealthDayAdvisory,
  HealthMemoryFact,
  HouseholdProfile,
  PersonalizedHealthAdvice,
} from '../types';

type Severity = 0 | 1 | 2 | 3; // 0 = clean, 1 = moderate, 2 = unhealthy for sensitive groups, 3 = unhealthy+

function severityFromAqi(aqi: number): Severity {
  if (aqi <= 50) return 0;
  if (aqi <= 100) return 1;
  if (aqi <= 150) return 2;
  return 3;
}

function isSensitive(profile: HouseholdProfile, health: HealthConditionProfile | undefined, memories: HealthMemoryFact[]): boolean {
  if (profile.respiratorySensitivity !== 'none' || profile.hasChildren || profile.hasSeniors) return true;
  if (health && (health.conditions.length > 0 || health.pollutantTriggers.length > 0)) return true;
  return memories.some((m) => m.category === 'condition' || m.category === 'allergy_trigger');
}

function hasHighSensitivity(profile: HouseholdProfile, health: HealthConditionProfile | undefined): boolean {
  if (profile.respiratorySensitivity === 'asthma_copd') return true;
  return Boolean(health?.conditions.some((c) => /asthma|copd|bronch/i.test(c)));
}

function findMedication(health: HealthConditionProfile | undefined, memories: HealthMemoryFact[], pattern: RegExp): string | null {
  const fromProfile = health?.medications.find((m) => pattern.test(m));
  if (fromProfile) return fromProfile;
  const fromMemory = memories.find((m) => m.category === 'medication' && pattern.test(m.fact));
  return fromMemory ? fromMemory.fact : null;
}

function fmtWindow(aq: AirQualityData): string {
  return `${aq.bestVentilationWindow.startHour}–${aq.bestVentilationWindow.endHour}`;
}

export function buildOfflinePlan(
  profile: HouseholdProfile,
  aq: AirQualityData,
  activities: FitnessActivity[],
  health?: HealthConditionProfile,
  memories: HealthMemoryFact[] = []
): Omit<AiActionPlan, 'id' | 'generatedAt'> {
  const sev = severityFromAqi(aq.current.usAqi);
  const sensitive = isSensitive(profile, health, memories);
  const lowWind = aq.current.windSpeedKmh < 8;
  const window = fmtWindow(aq);
  const peak = aq.trendSummary.peakHourLabel;

  const dynamics = lowWind
    ? `Light winds (${aq.current.windSpeedKmh} km/h) are limiting dispersion, so PM2.5 (${aq.current.pm25} µg/m³, ${aq.trendSummary.whoPm25Ratio}× the WHO 24h guideline) is likely to build up around ${peak}.`
    : `Wind of ${aq.current.windSpeedKmh} km/h is helping dilute pollution; PM2.5 is ${aq.current.pm25} µg/m³ (${aq.trendSummary.whoPm25Ratio}× the WHO 24h guideline) with a forecast peak near ${peak}.`;
  const priority =
    sev >= 2
      ? `Your household's #1 priority today is keeping indoor air filtered and moving exertion indoors${sensitive ? ', especially for its more sensitive members' : ''}.`
      : sev === 1
      ? `Your #1 priority is timing outdoor activity and ventilation around the cleanest window (${window}).`
      : `Air is relatively clean, so today is a good day to ventilate during ${window} and build low-emission habits.`;

  const commuteSwap: Record<HouseholdProfile['commuteMode'], { swap: string; co2: number }> = {
    car_petrol: { swap: 'Swap one solo car trip for transit or a carpool, and switch off the engine instead of idling.', co2: 2.4 },
    car_ev: { swap: 'Keep cabin air on recirculate with a clean cabin filter and combine errands into one trip.', co2: 0.4 },
    public_transit: { swap: 'Choose less crowded carriages and wait away from bus exhaust at stops.', co2: 0.2 },
    bicycle_walk: { swap: 'Route along side streets or parks rather than arterial roads to cut exhaust exposure.', co2: 0.1 },
    remote: { swap: 'Batch deliveries and errands so fewer vehicle trips reach your street.', co2: 0.6 },
  };
  const commute = commuteSwap[profile.commuteMode];

  const dailyRoutines: AiActionPlan['dailyRoutines'] = [
    {
      timeWindow: 'Morning',
      title: sev >= 2 ? 'Sealed-Home Morning Start' : 'Low-Exposure Morning Commute',
      action:
        sev >= 2
          ? 'Keep windows closed during the morning inversion, run filtration on high, and do school or work drop-offs as quickly as possible.'
          : 'Head out after the early rush where you can, and keep car windows closed on busy roads.',
      lowEmissionSwap: commute.swap,
      exposureReductionPct: sev >= 2 ? 35 : 20,
      co2SavedKg: commute.co2,
      directImpactExplanation: 'Morning inversions trap traffic and heating emissions close to the ground, so cutting time on roads lowers the dose you breathe.',
    },
    {
      timeWindow: 'Midday',
      title: `Timed Ventilation Flush (${window})`,
      action:
        aq.bestVentilationWindow.avgPm25 <= 35
          ? `Cross-ventilate for 10–15 minutes during ${window}, then close up again.`
          : `Outdoor air stays dirty even at its cleanest (${aq.bestVentilationWindow.avgPm25} µg/m³); limit fresh-air exchange to 5 minutes during ${window} and keep filtration running.`,
      lowEmissionSwap: 'Use extractor fans briefly instead of leaving windows open for long periods.',
      exposureReductionPct: 15,
      co2SavedKg: 0.2,
      directImpactExplanation: 'Ventilating only at the lowest-PM2.5 hours clears indoor CO₂ and cooking fumes without letting peak smog in.',
    },
    {
      timeWindow: 'Late Afternoon',
      title: sev >= 2 ? 'Indoor Exercise Swap' : 'Off-Road Activity Window',
      action:
        sev >= 2
          ? 'Move workouts and children’s play indoors or to a filtered space; keep them light if you must be outside.'
          : 'Exercise in parks or green streets away from traffic, keeping the intensity moderate.',
      lowEmissionSwap: 'Walk or cycle for short trips instead of driving where it is safe to do so.',
      exposureReductionPct: sev >= 2 ? 60 : 25,
      co2SavedKg: 0.5,
      directImpactExplanation: 'Hard breathing during exercise can increase how many particles you inhale several times over, so cleaner settings matter most here.',
    },
    {
      timeWindow: 'Evening',
      title: 'Clean Cooking & Heating',
      action:
        profile.cookingFuel === 'gas' || profile.cookingFuel === 'biomass'
          ? 'Cook on back burners with the extractor on high, use lids, and keep the kitchen door closed.'
          : 'Run the extractor while cooking and keep the bedroom door closed with a purifier running before sleep.',
      lowEmissionSwap:
        profile.homeHeating === 'wood_stove'
          ? 'Burn only dry, seasoned wood (or skip the stove tonight) and lower the thermostat by 1°C.'
          : 'Lower heating by 1°C overnight and shift appliance use to off-peak hours.',
      exposureReductionPct: 30,
      co2SavedKg: profile.homeHeating === 'wood_stove' ? 2.1 : 1.2,
      directImpactExplanation: 'Indoor cooking and solid-fuel heating are major evening PM2.5 sources that add to the outdoor smog your household already breathes.',
    },
  ];

  const indoorHacks: AiActionPlan['indoorHacks'] = [
    {
      title: 'Seal Drafts & Damp-Dust',
      costTier: 'Free',
      difficulty: 'Easy',
      steps: [
        'Roll a towel along gaps under exterior doors.',
        'Wipe surfaces with a damp microfiber cloth instead of dry dusting.',
        'Leave shoes at the door to avoid tracking in road dust.',
      ],
      scienceExplanation: 'Stopping infiltration paths and settled dust being kicked back up lowers indoor fine-particle levels.',
      estimatedPm25Drop: '10–20% indoors',
    },
    profile.hasAirPurifier
      ? {
          title: 'Purifier Placement & Clean-Room Strategy',
          costTier: 'Free',
          difficulty: 'Easy',
          steps: [
            'Place the purifier in the bedroom with clear space around it.',
            'Run it on high for an hour before sleep, then keep it on auto.',
            'Check and replace the pre-filter or HEPA filter on schedule.',
          ],
          scienceExplanation: 'Concentrating clean air delivery in one closed room gives the most protection where you spend the longest.',
          estimatedPm25Drop: '50–80% in the clean room',
        }
      : {
          title: 'DIY Corsi-Rosenthal Box',
          costTier: 'Budget',
          difficulty: 'Medium',
          steps: [
            'Tape four MERV-13 furnace filters into a cube, airflow arrows pointing inward.',
            'Mount a 20-inch box fan on top, blowing outward.',
            'Run it in the bedroom with the door closed.',
          ],
          scienceExplanation: 'High-airflow MERV-13 filtration removes most fine particles at a fraction of the cost of a commercial HEPA unit.',
          estimatedPm25Drop: '50–70% in one room',
        },
    {
      title: 'Kitchen Capture Upgrade',
      costTier: 'Budget',
      difficulty: 'Easy',
      steps: [
        'Clean or replace the extractor hood grease filter.',
        'Use lids and back burners, and keep the hood running for 10 minutes after cooking.',
        profile.cookingFuel === 'gas' ? 'Consider a portable induction hob for everyday cooking.' : 'Use a kettle or rice cooker in place of open pans where you can.',
      ],
      scienceExplanation: 'Most cooking particles and NO₂ can be captured at the source before they spread through the home.',
      estimatedPm25Drop: '40–70% during cooking',
    },
    {
      title: 'Indoor Air Monitor & Filter Refresh',
      costTier: 'Moderate',
      difficulty: 'Easy',
      steps: [
        'Get a low-cost PM2.5 monitor to see when indoor levels rise.',
        'Upgrade the HVAC or central filter to MERV-13 if your system supports it.',
        'Recheck filters monthly during smog season.',
      ],
      scienceExplanation: 'Measuring indoor PM2.5 tells you which habits work, and better central filtration cleans air throughout the whole home.',
      estimatedPm25Drop: '20–40% whole-home',
    },
  ];

  const sustainableAlternatives: AiActionPlan['sustainableAlternatives'] = [
    {
      currentHabit: profile.commuteMode === 'car_petrol' ? 'Daily solo petrol/diesel commute' : 'Multiple short errand drives',
      sustainableAlternative: 'Transit, carpool, or e-bike two days a week',
      monthlyCo2SavedKg: profile.commuteMode === 'car_petrol' ? 38 : 12,
      communityImpact: 'Fewer cold-start engines on local streets means less curbside NO₂ and fine particles near schools.',
    },
    {
      currentHabit: profile.homeHeating === 'wood_stove' ? 'Evening wood-stove heating' : 'Heating set high around the clock',
      sustainableAlternative: profile.homeHeating === 'wood_stove' ? 'Electric heating or a certified low-emission stove' : 'Lower the thermostat by 1–2°C with a night setback',
      monthlyCo2SavedKg: profile.homeHeating === 'wood_stove' ? 45 : 22,
      communityImpact: 'Residential heating is one of the biggest winter PM2.5 sources at neighborhood level.',
    },
    {
      currentHabit: profile.cookingFuel === 'induction_electric' ? 'Long oven sessions' : 'Gas or solid-fuel cooking',
      sustainableAlternative: profile.cookingFuel === 'induction_electric' ? 'Batch cooking and lid-on simmering' : 'Induction hob or electric pressure cooker',
      monthlyCo2SavedKg: profile.cookingFuel === 'biomass' ? 30 : 9,
      communityImpact: 'Cleaner cooking cuts indoor exposure for your family and the smoke that drifts to neighbors.',
    },
  ];

  const recentOutdoorHard = activities.filter((a) => a.outdoor && (a.respiratoryLoadIndex === 'Elevated' || a.respiratoryLoadIndex === 'High')).length;
  const executiveSummary = `${dynamics} ${priority}${recentOutdoorHard > 0 ? ` ${recentOutdoorHard} of your recent outdoor workouts carried an elevated respiratory load, so consider indoor sessions on similar days.` : ''}`;

  return {
    city: aq.city,
    aqiSnapshot: aq.current.usAqi,
    executiveSummary,
    dailyRoutines,
    indoorHacks,
    sustainableAlternatives,
    suggestedChallenge: {
      title: sev >= 2 ? 'Filtered-Air Family Evening' : 'Car-Free Errand Day',
      description:
        sev >= 2
          ? 'Keep the household in one filtered room for the evening peak, cook with the extractor on, and skip solid-fuel heating tonight.'
          : 'Run every errand today on foot, by bike, or by transit, and encourage one neighbor to join you.',
      points: sev >= 2 ? 55 : 70,
      co2SavedKg: sev >= 2 ? 1.2 : 2.8,
    },
    engine: 'offline',
  };
}

function verdictForDay(day: DailyAirTrend, sensitive: boolean, high: boolean): HealthDayAdvisory['verdict'] {
  const aqi = Math.max(day.avgUsAqi, Math.round(day.maxUsAqi * 0.85));
  const avoidAt = high ? 101 : sensitive ? 126 : 151;
  const cautionAt = high ? 51 : sensitive ? 76 : 101;
  if (aqi >= avoidAt) return 'Avoid Outdoors';
  if (aqi >= cautionAt) return 'Caution';
  return 'Safe';
}

export function buildOfflineHealthAdvice(
  profile: HouseholdProfile,
  health: HealthConditionProfile,
  memories: HealthMemoryFact[],
  aq: AirQualityData
): Omit<PersonalizedHealthAdvice, 'id' | 'generatedAt'> {
  const sensitive = isSensitive(profile, health, memories);
  const high = hasHighSensitivity(profile, health);
  const rescue = findMedication(health, memories, /rescue|albuterol|salbutamol|ventolin|inhaler/i);
  const antihistamine = findMedication(health, memories, /antihistamine|cetirizine|loratadine|fexofenadine/i);
  const mask = findMedication(health, memories, /n95|ffp2|kn95|mask|respirator/i);

  const forecastDays = aq.dailyTrends.filter((d) => d.dayLabel === 'Today' || d.isForecast);
  const days = (forecastDays.length > 0 ? forecastDays : aq.dailyTrends.slice(-3)).slice(0, 5);

  const triggerList = health.pollutantTriggers.length > 0 ? health.pollutantTriggers : ['PM2.5 Fine Smoke', 'NO₂ Traffic Exhaust', 'Cold Dry Winter Air'];
  const statusFor = (trigger: string): { status: 'Low' | 'Elevated' | 'High'; note: string } => {
    const c = aq.current;
    if (/pm2|smoke|fine/i.test(trigger)) {
      const r = c.pm25 / 15;
      return { status: r > 3 ? 'High' : r > 1 ? 'Elevated' : 'Low', note: `PM2.5 is ${c.pm25} µg/m³ (${r.toFixed(1)}× WHO guideline), peaking near ${aq.trendSummary.peakHourLabel}.` };
    }
    if (/pm10|dust|grit/i.test(trigger)) {
      const r = c.pm10 / 45;
      return { status: r > 2 ? 'High' : r > 1 ? 'Elevated' : 'Low', note: `PM10 coarse dust is ${c.pm10} µg/m³ against a 45 µg/m³ guideline.` };
    }
    if (/no2|no₂|exhaust|traffic/i.test(trigger)) {
      const r = c.no2 / 25;
      return { status: r > 2 ? 'High' : r > 1 ? 'Elevated' : 'Low', note: `NO₂ is ${c.no2} µg/m³; it is highest along busy roads at rush hour.` };
    }
    if (/ozone|o3|o₃/i.test(trigger)) {
      const r = c.ozone / 100;
      return { status: r > 1.6 ? 'High' : r > 1 ? 'Elevated' : 'Low', note: `Ozone is ${c.ozone} µg/m³ and usually peaks on sunny afternoons.` };
    }
    if (/cold|dry/i.test(trigger)) {
      const t = c.temperatureC;
      return { status: t < 0 ? 'High' : t < 8 ? 'Elevated' : 'Low', note: `It is ${t}°C with ${c.humidityPct}% humidity; cover your nose and mouth with a scarf in cold air.` };
    }
    if (/wood|biomass/i.test(trigger)) {
      const evening = c.windSpeedKmh < 8 && c.temperatureC < 10;
      return { status: evening ? 'High' : 'Elevated', note: 'Residential wood smoke builds up on calm, cold evenings; keep windows closed after sunset.' };
    }
    return { status: aq.current.usAqi > 100 ? 'Elevated' : 'Low', note: `Overall US AQI is ${aq.current.usAqi} (${aq.riskLevel}).` };
  };

  const dayByDayForecast: HealthDayAdvisory[] = days.map((d) => {
    const verdict = verdictForDay(d, sensitive, high);
    const checklist: string[] = [];
    if (rescue && verdict !== 'Safe') checklist.push(rescue);
    if (verdict !== 'Safe') checklist.push(mask || 'Well-sealed N95 / FFP2 mask');
    if (antihistamine && verdict !== 'Safe') checklist.push(antihistamine);
    checklist.push('Water bottle');
    if (d.avgPm25 > 35) checklist.push('Lubricating eye drops');
    return {
      date: d.date,
      dayLabel: d.dayLabel,
      verdict,
      summary:
        verdict === 'Avoid Outdoors'
          ? `Average US AQI ${d.avgUsAqi} (peak ${d.maxUsAqi}) is too high for your sensitivity profile. Keep outdoor time short and essential.`
          : verdict === 'Caution'
          ? `Moderate-to-elevated smog (avg AQI ${d.avgUsAqi}). Short outdoor trips are fine; avoid hard exercise and busy roads.`
          : `Air is acceptable (avg AQI ${d.avgUsAqi}). Normal outdoor activity is fine; stay alert to symptoms.`,
      carryChecklist: checklist.slice(0, 5),
      avoidWindow: d.dayLabel === 'Today' ? `Around ${aq.trendSummary.peakHourLabel}` : '07:00–10:00 and after 18:00 (typical inversion hours)',
      triggerAlerts: [`${d.dominantPollutant} dominant`, ...(d.maxPm25 > 55 ? ['PM2.5 spikes above 55 µg/m³'] : [])].slice(0, 4),
      indoorAlternative: profile.hasAirPurifier
        ? 'Exercise or play in a closed room with the purifier on high.'
        : 'Use a closed interior room for indoor activity; a DIY box-fan filter helps.',
    };
  });

  const conditionsText = health.conditions.length > 0 ? health.conditions.join(', ') : 'your household';
  const worst = dayByDayForecast.find((d) => d.verdict === 'Avoid Outdoors') || dayByDayForecast.find((d) => d.verdict === 'Caution');

  const medicationReminders: string[] = [];
  if (rescue) medicationReminders.push(`Keep your ${rescue} with you whenever you leave home, and follow your clinician's action plan.`);
  if (antihistamine) medicationReminders.push(`Have ${antihistamine} on hand before dusty or high-traffic commutes.`);
  medicationReminders.push(mask ? `Check the seal on your ${mask} before going out.` : 'Keep a well-fitted N95/FFP2 mask by the door for high-smog trips.');
  medicationReminders.push(profile.hasAirPurifier ? 'Run the bedroom purifier on high for an hour before sleep.' : 'Close bedroom doors and windows early in the evening to keep smog out.');
  if (high) medicationReminders.push('Watch for early warning signs (tight chest, wheeze, cough) and act on them early.');

  return {
    city: aq.city,
    headline: worst
      ? `${worst.dayLabel} needs the most care for ${conditionsText}: ${worst.verdict.toLowerCase()} while AQI runs high.`
      : `Air in ${aq.city} looks manageable for ${conditionsText} over the coming days.`,
    overallRiskNote: `It is ${aq.current.temperatureC}°C with ${aq.current.humidityPct}% humidity and ${aq.current.windSpeedKmh} km/h wind, and PM2.5 is ${aq.current.pm25} µg/m³. ${aq.current.windSpeedKmh < 8 ? 'Calm, cold air traps particles near the ground, which can irritate sensitive airways.' : 'Moderate wind is helping disperse pollutants, but peaks can still happen around rush hour.'}`,
    medicationReminders: medicationReminders.slice(0, 5),
    triggerExposureBreakdown: triggerList.slice(0, 6).map((trigger) => {
      const s = statusFor(trigger);
      return { trigger, status: s.status, forecastNote: s.note };
    }),
    dayByDayForecast,
    clinicalDisclaimer: 'This forecast-based guidance supports daily exposure planning and does not replace your physician’s medical action plan.',
    engine: 'offline',
  };
}

export function buildOfflineChatReply(
  message: string,
  profile: HouseholdProfile,
  aq: AirQualityData,
  health: HealthConditionProfile,
  memories: HealthMemoryFact[]
): string {
  const sev = severityFromAqi(aq.current.usAqi);
  const sensitive = isSensitive(profile, health, memories);
  const lines: string[] = [];
  const lower = message.toLowerCase();

  lines.push(
    `Right now in ${aq.city}, US AQI is ${aq.current.usAqi} (${aq.riskLevel}) with PM2.5 at ${aq.current.pm25} µg/m³. The cleanest window over the next 24 hours is ${fmtWindow(aq)}, and the expected peak is around ${aq.trendSummary.peakHourLabel}.`
  );

  if (/run|jog|exercis|workout|cycl|walk|outdoor|outside|school|play/.test(lower)) {
    lines.push(
      sev >= 2
        ? `For exercise, ${sensitive ? 'given your household’s sensitivity, ' : ''}move hard sessions indoors today. If you go out, keep the intensity low, stay off main roads, and aim for ${fmtWindow(aq)}.`
        : sev === 1
        ? `Light outdoor activity is fine. Plan it for ${fmtWindow(aq)}, use parks or side streets, and avoid going hard near traffic.`
        : 'Conditions suit normal outdoor activity. Quieter streets still cut your exhaust exposure.'
    );
  }
  if (/window|ventilat|fresh air|open/.test(lower)) {
    lines.push(
      aq.bestVentilationWindow.avgPm25 <= 35
        ? `Open windows for 10–15 minutes during ${fmtWindow(aq)}, then close them.`
        : `Even the cleanest window is around ${aq.bestVentilationWindow.avgPm25} µg/m³, so limit airing to about 5 minutes and keep filtration running.`
    );
  }
  if (/purif|filter|corsi|hepa|box fan/.test(lower)) {
    lines.push('A Corsi-Rosenthal box (four MERV-13 filters taped into a cube with a box fan on top) is an effective low-cost purifier. Run it in a closed bedroom.');
  }
  if (/cook|stove|gas|kitchen/.test(lower)) {
    lines.push('Gas cooking adds PM2.5 and NO₂ indoors. Use back burners, keep the extractor on high, put lids on pans, and keep it running for 10 minutes after you finish.');
  }
  if (/mask|n95|ffp2/.test(lower)) {
    lines.push('A well-sealed N95/FFP2 respirator filters most fine particles. Fit matters more than brand: press the nose clip and check for leaks.');
  }
  if (/inhaler|asthma|copd|wheez|allerg/.test(lower) || health.conditions.length > 0) {
    const rescue = findMedication(health, memories, /rescue|albuterol|salbutamol|ventolin|inhaler/i);
    lines.push(
      `${rescue ? `Keep your ${rescue} with you. ` : ''}If you have asthma or COPD, follow your clinician’s action plan and don’t change any doses on your own.`
    );
  }
  if (lines.length === 1) {
    lines.push(
      sev >= 2
        ? 'Today’s priorities are keeping windows closed, running filtration, wearing a sealed mask outdoors, and shortening outdoor exertion.'
        : 'Time outdoor plans and ventilation around the clean window, and keep busy-road exposure short.'
    );
  }
  lines.push('(Built-in guidance from live air data. Add your own Gemini API key in the API Keys tab for GenAI answers.)');
  return lines.join('\n\n');
}

const MEMORY_PATTERNS: Array<{ category: HealthMemoryFact['category']; pattern: RegExp }> = [
  { category: 'medication', pattern: /\b(inhaler|albuterol|salbutamol|ventolin|antihistamine|cetirizine|loratadine|nasal spray|eye drops|n95|ffp2|medication|medicine)\b/i },
  { category: 'allergy_trigger', pattern: /\b(allergic|allergy|allergies|triggered by|trigger|sensitive to)\b/i },
  { category: 'condition', pattern: /\b(asthma|copd|bronchitis|rhinitis|sinus|wheez\w*|cough\w*|migraine)\b/i },
  { category: 'lifestyle_constraint', pattern: /\b(commute|i walk|walk to|must|every day|daily|school run|night shift)\b/i },
];

/** Lightweight keyword-based memory extraction used when the AI extractor is unavailable. */
export function extractHealthMemoriesHeuristic(
  message: string
): Array<{ category: HealthMemoryFact['category']; fact: string }> {
  const sentences = message
    // Sentence split without regex lookbehind (unsupported in Safari < 16.4, where it breaks parsing of this whole module)
    .replace(/([.!?])\s+/g, '$1\n')
    .split(/\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8 && s.length <= 220);

  const facts: Array<{ category: HealthMemoryFact['category']; fact: string }> = [];
  for (const sentence of sentences) {
    // Only first-person declarative statements ("I have...", "my son...") are durable facts
    if (!/\b(i|i'm|i am|my|we|our|me)\b/i.test(sentence)) continue;
    if (/\?\s*$/.test(sentence)) continue;
    const match = MEMORY_PATTERNS.find((p) => p.pattern.test(sentence));
    if (match) {
      facts.push({ category: match.category, fact: sentence.replace(/^(remember that|please remember|note that)\s+/i, '').slice(0, 180) });
    }
    if (facts.length >= 3) break;
  }
  return facts;
}
