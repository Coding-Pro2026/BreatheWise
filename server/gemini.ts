import { GoogleGenAI, Type } from '@google/genai';
import type {
  AirQualityData,
  AiActionPlan,
  ChatMessage,
  FitnessActivity,
  HealthConditionProfile,
  HealthMemoryFact,
  HouseholdProfile,
  PersonalizedHealthAdvice,
} from '../src/types.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('Gemini API key is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('403') || msg.includes('400') || msg.includes('API_KEY')) {
        throw err;
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
      }
    }
  }
  throw lastError;
}

export async function generateTailoredAirPlan(
  profile: HouseholdProfile,
  airQuality: AirQualityData,
  recentActivities: FitnessActivity[],
  healthProfile?: HealthConditionProfile,
  healthMemories: HealthMemoryFact[] = []
): Promise<Omit<AiActionPlan, 'id' | 'generatedAt'>> {
  const ai = getGeminiClient();

  const activitySummary =
    recentActivities.length > 0
      ? recentActivities
          .slice(0, 4)
          .map((a) => `${a.activityType} (${a.durationMin}m, ${a.outdoor ? 'outdoor' : 'indoor'})`)
          .join('; ')
      : 'No synced workouts yet';

  const healthContext = healthProfile
    ? `
PERSONAL HEALTH & ALLERGY CONTEXT:
- Conditions: ${healthProfile.conditions.join(', ') || 'None specified'}
- Pollutant/Weather Triggers: ${healthProfile.pollutantTriggers.join(', ') || 'None specified'}
- Medications / Inhalers / Gear: ${healthProfile.medications.join(', ') || 'None specified'}
- Remembered health facts from past chats: ${healthMemories.map((m) => `[${m.category}] ${m.fact}`).join('; ') || 'None yet'}
`
    : '';

  const prompt = `
Create a practical, scientifically grounded urban winter smog action plan tailored to this specific household and live local air reading.

LOCATION & LIVE ATMOSPHERE:
- City: ${airQuality.city}, Neighborhood: ${profile.neighborhood}
- US AQI: ${airQuality.current.usAqi} (${airQuality.riskLevel}) | EU AQI: ${airQuality.current.euAqi}
- PM2.5: ${airQuality.current.pm25} µg/m³ | PM10: ${airQuality.current.pm10} µg/m³ | NO2: ${airQuality.current.no2} µg/m³ | Ozone: ${airQuality.current.ozone} µg/m³
- Weather: ${airQuality.current.temperatureC}°C, ${airQuality.current.humidityPct}% humidity, wind ${airQuality.current.windSpeedKmh} km/h
- Cleanest Ventilation Window Today: ${airQuality.bestVentilationWindow.startHour}–${airQuality.bestVentilationWindow.endHour} (avg ${airQuality.bestVentilationWindow.avgPm25} µg/m³ PM2.5)

HOUSEHOLD PROFILE:
- Household size: ${profile.householdSize}
- Children at home: ${profile.hasChildren ? 'Yes' : 'No'}
- Older adults/seniors at home: ${profile.hasSeniors ? 'Yes' : 'No'}
- Respiratory sensitivity: ${profile.respiratorySensitivity}
- Primary commute: ${profile.commuteMode}
- Home heating: ${profile.homeHeating}
- Air purifier available: ${profile.hasAirPurifier ? 'Yes' : 'No'}
- Cooking fuel: ${profile.cookingFuel}
- Recent fitness habits: ${activitySummary}
${healthContext}

REQUIREMENTS:
1. Executive summary: 2 concise sentences explaining today's specific smog dynamics (temperature inversion, wind dispersion, pollutant mix) and the household's #1 priority.
2. Daily routines: Exactly 4 time-windowed low-emission daily routines (Morning, Midday, Late Afternoon, Evening) tailored to their commute, heating, cooking, health needs, and fitness profile, each explaining the direct impact on personal PM2.5 exposure and neighborhood emissions.
3. Indoor air quality hacks: Exactly 4 practical indoor hacks spanning Free, Budget, and Moderate tiers (if they lack a purifier, include a DIY Corsi-Rosenthal box or room-zone strategy; address their cooking fuel and heating).
4. Sustainable alternatives: Exactly 3 realistic lifestyle swaps with quantified monthly kg CO2e saved and clear neighborhood air impact.
5. Suggested challenge: 1 engaging community challenge they can add to their neighborhood board today.
Keep all prose crisp, empathetic, evidence-based, and free of alarmism.
`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'You are an environmental health scientist and urban sustainability advisor helping families navigate severe winter smog. Always quantify impacts realistically and explain cause-and-effect clearly.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executiveSummary: { type: Type.STRING },
            dailyRoutines: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  timeWindow: { type: Type.STRING },
                  title: { type: Type.STRING },
                  action: { type: Type.STRING },
                  lowEmissionSwap: { type: Type.STRING },
                  exposureReductionPct: { type: Type.NUMBER },
                  co2SavedKg: { type: Type.NUMBER },
                  directImpactExplanation: { type: Type.STRING },
                },
                required: [
                  'timeWindow',
                  'title',
                  'action',
                  'lowEmissionSwap',
                  'exposureReductionPct',
                  'co2SavedKg',
                  'directImpactExplanation',
                ],
              },
            },
            indoorHacks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  costTier: { type: Type.STRING },
                  difficulty: { type: Type.STRING },
                  steps: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  scienceExplanation: { type: Type.STRING },
                  estimatedPm25Drop: { type: Type.STRING },
                },
                required: [
                  'title',
                  'costTier',
                  'difficulty',
                  'steps',
                  'scienceExplanation',
                  'estimatedPm25Drop',
                ],
              },
            },
            sustainableAlternatives: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  currentHabit: { type: Type.STRING },
                  sustainableAlternative: { type: Type.STRING },
                  monthlyCo2SavedKg: { type: Type.NUMBER },
                  communityImpact: { type: Type.STRING },
                },
                required: [
                  'currentHabit',
                  'sustainableAlternative',
                  'monthlyCo2SavedKg',
                  'communityImpact',
                ],
              },
            },
            suggestedChallenge: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                points: { type: Type.INTEGER },
                co2SavedKg: { type: Type.NUMBER },
              },
              required: ['title', 'description', 'points', 'co2SavedKg'],
            },
          },
          required: [
            'executiveSummary',
            'dailyRoutines',
            'indoorHacks',
            'sustainableAlternatives',
            'suggestedChallenge',
          ],
        },
      },
    })
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Assistant returned an empty response. Please try again.');
  }

  const parsed = JSON.parse(rawText) as Omit<AiActionPlan, 'id' | 'generatedAt' | 'city' | 'aqiSnapshot'>;
  return {
    city: airQuality.city,
    aqiSnapshot: airQuality.current.usAqi,
    executiveSummary: parsed.executiveSummary,
    dailyRoutines: parsed.dailyRoutines.slice(0, 6),
    indoorHacks: parsed.indoorHacks.slice(0, 6).map((hack) => ({
      ...hack,
      costTier:
        hack.costTier === 'Free' || hack.costTier === 'Budget' || hack.costTier === 'Moderate'
          ? hack.costTier
          : 'Budget',
      difficulty: hack.difficulty === 'Medium' ? 'Medium' : 'Easy',
    })),
    sustainableAlternatives: parsed.sustainableAlternatives.slice(0, 5),
    suggestedChallenge: {
      title: parsed.suggestedChallenge.title,
      description: parsed.suggestedChallenge.description,
      points: Math.min(150, Math.max(25, Math.round(parsed.suggestedChallenge.points || 60))),
      co2SavedKg: Number(Math.max(0.2, parsed.suggestedChallenge.co2SavedKg || 1.5).toFixed(1)),
    },
  };
}

export async function generateAdvisorChatReply(
  userMessage: string,
  history: ChatMessage[],
  profile: HouseholdProfile,
  airQuality: AirQualityData,
  recentActivities: FitnessActivity[],
  healthProfile: HealthConditionProfile,
  healthMemories: HealthMemoryFact[]
): Promise<string> {
  const ai = getGeminiClient();

  const upcomingDays = (airQuality.dailyTrends || [])
    .filter((d) => d.dayLabel === 'Today' || d.isForecast)
    .map(
      (d) =>
        `${d.dayLabel} (${d.date}): avg PM2.5 ${d.avgPm25} µg/m³ (peak ${d.maxPm25}), avg US AQI ${d.avgUsAqi}, NO2 ${d.avgNo2}, Ozone ${d.avgOzone}, dominant ${d.dominantPollutant} (${d.riskLevel})`
    )
    .join('\n  - ');

  const contextBlock = `
LIVE ATMOSPHERIC & FORECAST CONTEXT:
- Location: ${airQuality.city} (${profile.neighborhood})
- Current: US AQI ${airQuality.current.usAqi} (${airQuality.riskLevel}), PM2.5 ${airQuality.current.pm25} µg/m³, PM10 ${airQuality.current.pm10} µg/m³, NO2 ${airQuality.current.no2} µg/m³, SO2 ${airQuality.current.so2} µg/m³, Ozone ${airQuality.current.ozone} µg/m³
- Weather: ${airQuality.current.temperatureC}°C, ${airQuality.current.humidityPct}% humidity, Wind ${airQuality.current.windSpeedKmh} km/h
- Cleanest ventilation window today: ${airQuality.bestVentilationWindow.startHour}–${airQuality.bestVentilationWindow.endHour} (peak smog hour: ${airQuality.trendSummary.peakHourLabel} at ${airQuality.trendSummary.peakPm25} µg/m³)
- Upcoming forecast days:
  - ${upcomingDays || 'Use current day telemetry'}

HOUSEHOLD SETUP:
- Household: ${profile.householdSize} people, children: ${profile.hasChildren}, seniors: ${profile.hasSeniors}, baseline sensitivity: ${profile.respiratorySensitivity}
- Setup: commute=${profile.commuteMode}, heating=${profile.homeHeating}, purifier=${profile.hasAirPurifier}, cooking=${profile.cookingFuel}
- Synced fitness logs: ${recentActivities.slice(0, 3).map((a) => `${a.title} (${a.durationMin}m, ${a.outdoor ? 'outdoor' : 'indoor'}, load=${a.respiratoryLoadIndex})`).join(', ') || 'none'}

PERSISTENT PRIVATE HEALTH MEMORY FOR THIS USER (REMEMBER AND APPLY AUTOMATICALLY):
- Declared conditions: ${healthProfile.conditions.join(', ') || 'None specified'}
- Pollutant/weather allergies & triggers: ${healthProfile.pollutantTriggers.join(', ') || 'None specified'}
- Medications / inhalers / rescue gear: ${healthProfile.medications.join(', ') || 'None specified'}
- User notes: ${healthProfile.additionalNotes || 'None'}
- Specific health facts remembered from previous conversations:
  ${healthMemories.length > 0 ? healthMemories.map((m) => `- [${m.category}] ${m.fact}`).join('\n  ') : '- None saved yet'}
`;

  const recentHistory = history
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'User' : 'Advisor'}: ${m.content}`)
    .join('\n');

  const fullPrompt = `${contextBlock}\n\nRECENT CONVERSATION:\n${recentHistory || 'None'}\n\nUSER MESSAGE:\n${userMessage}`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: fullPrompt,
      config: {
        systemInstruction:
          'You are BreatheWise, a calm, empathetic, scientifically grounded urban air quality and personal health preparedness assistant. ALWAYS actively remember and reference the user’s saved health conditions, pollutant allergies, inhalers/medications, and past chat memories when advising whether to go outdoors on specific forecast days, when to carry an inhaler/mask, or how to protect themselves. If the user shares a new allergy, symptom, medication, or weather trigger in this message, briefly acknowledge that you have noted it for future forecasts. Keep responses clear and practical (2–4 concise paragraphs or crisp bullet points). Never prescribe medication dosages; remind users with asthma/COPD to follow their clinician’s action plan.',
      },
    })
  );

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('No response generated by the AI assistant.');
  }
  return text;
}

export async function extractHealthMemoriesFromMessage(
  userMessage: string,
  existingMemories: HealthMemoryFact[]
): Promise<Array<{ category: HealthMemoryFact['category']; fact: string }>> {
  // Fast skip if message is very short and unlikely to contain personal health statements
  if (userMessage.trim().length < 10) return [];

  const ai = getGeminiClient();
  const existingList = existingMemories.map((m) => m.fact).join(' | ') || 'None';

  const prompt = `
Analyze the user's message below and extract ONLY explicit, durable personal or family health details, pollutant allergies, weather triggers, medications/inhalers, or mobility/outdoor constraints that the air quality assistant should remember for future days.

Examples of facts TO extract:
- "User has asthma triggered by winter cold air and PM2.5" (category: condition)
- "Allergic to nitrogen dioxide (NO2) traffic exhaust and dust" (category: allergy_trigger)
- "Carries an albuterol rescue inhaler for high-smog days" (category: medication)
- "Toddler develops wheezing when outdoor AQI exceeds 120" (category: condition)
- "Must walk 20 minutes to the metro at 08:00 daily" (category: lifestyle_constraint)

Do NOT extract general questions (e.g., "What is the AQI today?") or facts already covered by: ${existingList}.
If there are no new durable personal health facts, return an empty array [].

USER MESSAGE:
"${userMessage}"
`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              category: { type: Type.STRING },
              fact: { type: Type.STRING },
            },
            required: ['category', 'fact'],
          },
        },
      },
    });

    const raw = (response.text ?? '[]').trim();
    const parsed = JSON.parse(raw) as Array<{ category?: string; fact?: string }>;
    if (!Array.isArray(parsed)) return [];

    const validCategories = new Set(['condition', 'allergy_trigger', 'medication', 'lifestyle_constraint']);
    return parsed
      .filter((item) => typeof item.fact === 'string' && item.fact.trim().length >= 5)
      .slice(0, 4)
      .map((item) => ({
        category: (validCategories.has(String(item.category))
          ? item.category
          : 'condition') as HealthMemoryFact['category'],
        fact: String(item.fact).trim().slice(0, 180),
      }));
  } catch (err) {
    console.warn('Health memory extraction skipped due to upstream error:', err);
    return [];
  }
}

export async function generatePersonalizedHealthAdvice(
  profile: HouseholdProfile,
  healthProfile: HealthConditionProfile,
  healthMemories: HealthMemoryFact[],
  airQuality: AirQualityData
): Promise<Omit<PersonalizedHealthAdvice, 'id' | 'generatedAt'>> {
  const ai = getGeminiClient();

  const forecastDays = (airQuality.dailyTrends || []).filter(
    (d) => d.dayLabel === 'Today' || d.isForecast
  );
  const daysForPrompt =
    forecastDays.length > 0
      ? forecastDays
      : (airQuality.dailyTrends || []).slice(-3);

  const daysText = daysForPrompt
    .map(
      (d) =>
        `- ${d.dayLabel} (${d.date}): Avg PM2.5 ${d.avgPm25} µg/m³ (Min ${d.minPm25}, Peak ${d.maxPm25}), Avg US AQI ${d.avgUsAqi} (Peak ${d.maxUsAqi}), NO2 ${d.avgNo2} µg/m³, Ozone ${d.avgOzone} µg/m³, Dominant: ${d.dominantPollutant}, Risk: ${d.riskLevel}`
    )
    .join('\n');

  const prompt = `
Generate personalized health, allergy, medication-preparedness, and go/stay-indoors forecast recommendations for this user based on their private health profile, remembered chat facts, and live weather/air-quality forecast.

LOCATION & CURRENT WEATHER:
- City: ${airQuality.city} (${profile.neighborhood})
- Live US AQI: ${airQuality.current.usAqi} (${airQuality.riskLevel}) | PM2.5: ${airQuality.current.pm25} µg/m³ | PM10: ${airQuality.current.pm10} µg/m³ | NO2: ${airQuality.current.no2} µg/m³ | SO2: ${airQuality.current.so2} µg/m³ | Ozone: ${airQuality.current.ozone} µg/m³
- Weather: ${airQuality.current.temperatureC}°C, ${airQuality.current.humidityPct}% humidity, Wind ${airQuality.current.windSpeedKmh} km/h
- Peak smog hour next 24h: ${airQuality.trendSummary.peakHourLabel} (${airQuality.trendSummary.peakPm25} µg/m³)
- Cleanest hour next 24h: ${airQuality.trendSummary.cleanestHourLabel} (${airQuality.trendSummary.cleanestPm25} µg/m³)

FORECAST DAYS TO ADVISE ON:
${daysText}

USER HEALTH PROFILE & AI MEMORY:
- Household baseline sensitivity: ${profile.respiratorySensitivity} (children: ${profile.hasChildren}, seniors: ${profile.hasSeniors}, purifier: ${profile.hasAirPurifier})
- Declared health conditions: ${healthProfile.conditions.join(', ') || 'General respiratory protection'}
- Pollutant & weather triggers/allergies: ${healthProfile.pollutantTriggers.join(', ') || 'PM2.5 winter smog'}
- Medications / inhalers / protective gear: ${healthProfile.medications.join(', ') || 'None specified (suggest protective gear like N95/saline rinse if warranted)'}
- Additional personal notes: ${healthProfile.additionalNotes || 'None'}
- Remembered facts from previous GenAI chats:
${healthMemories.length > 0 ? healthMemories.map((m) => `  * [${m.category}] ${m.fact}`).join('\n') : '  * None recorded yet'}

REQUIREMENTS:
1. headline: Crisp 1-sentence personalized health outlook referencing their specific conditions/triggers and today's forecast.
2. overallRiskNote: 2 concise sentences explaining how today's temperature, humidity, wind, and pollutant mix specifically interact with their health profile/allergies.
3. medicationReminders: 3–4 concrete preparedness actions (e.g., remind them to pack their specific rescue inhaler or antihistamine if listed, pre-check mask seal, run bedroom HEPA before sleep—never change or prescribe dosages!).
4. triggerExposureBreakdown: For each of their key pollutant/weather triggers (or top 3 active urban triggers if none listed), rate status strictly as "Low", "Elevated", or "High" with a 1-sentence forecastNote.
5. dayByDayForecast: One advisory entry for EACH forecast day listed above (same date & dayLabel). Set verdict strictly to "Safe", "Caution", or "Avoid Outdoors" tailored to their health vulnerability (be stricter if they have asthma/COPD/allergies!). Include concrete carryChecklist items (like inhaler, N95 mask, eye drops, water), exact avoidWindow, specific triggerAlerts, and a practical indoorAlternative if staying in.
6. clinicalDisclaimer: 1 calm sentence reminding them this guidance complements, and does not replace, their physician's medical action plan.
`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction:
          'You are an environmental health preparedness advisor translating atmospheric forecasts into tailored daily guidance for people with allergies, asthma, and respiratory sensitivities. Never diagnose or prescribe dosages; focus on exposure avoidance, preparedness reminders for user-listed medications/inhalers, and clear go/stay-indoors decisions.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING },
            overallRiskNote: { type: Type.STRING },
            medicationReminders: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            triggerExposureBreakdown: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  trigger: { type: Type.STRING },
                  status: { type: Type.STRING },
                  forecastNote: { type: Type.STRING },
                },
                required: ['trigger', 'status', 'forecastNote'],
              },
            },
            dayByDayForecast: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING },
                  dayLabel: { type: Type.STRING },
                  verdict: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  carryChecklist: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  avoidWindow: { type: Type.STRING },
                  triggerAlerts: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  indoorAlternative: { type: Type.STRING },
                },
                required: [
                  'date',
                  'dayLabel',
                  'verdict',
                  'summary',
                  'carryChecklist',
                  'avoidWindow',
                  'triggerAlerts',
                  'indoorAlternative',
                ],
              },
            },
            clinicalDisclaimer: { type: Type.STRING },
          },
          required: [
            'headline',
            'overallRiskNote',
            'medicationReminders',
            'triggerExposureBreakdown',
            'dayByDayForecast',
            'clinicalDisclaimer',
          ],
        },
      },
    })
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Health advisor returned an empty response. Please retry.');
  }

  const parsed = JSON.parse(rawText) as Omit<
    PersonalizedHealthAdvice,
    'id' | 'generatedAt' | 'city'
  >;

  return {
    city: airQuality.city,
    headline: parsed.headline,
    overallRiskNote: parsed.overallRiskNote,
    medicationReminders: (parsed.medicationReminders || []).slice(0, 6),
    triggerExposureBreakdown: (parsed.triggerExposureBreakdown || []).slice(0, 6).map((t) => ({
      trigger: t.trigger,
      status: t.status === 'High' || t.status === 'Elevated' ? t.status : 'Low',
      forecastNote: t.forecastNote,
    })),
    dayByDayForecast: (parsed.dayByDayForecast || []).slice(0, 5).map((d) => ({
      ...d,
      verdict:
        d.verdict === 'Avoid Outdoors' || d.verdict === 'Caution' ? d.verdict : 'Safe',
      carryChecklist: (d.carryChecklist || []).slice(0, 5),
      triggerAlerts: (d.triggerAlerts || []).slice(0, 4),
    })),
    clinicalDisclaimer:
      parsed.clinicalDisclaimer ||
      'This forecast-based guidance supports daily exposure planning and does not replace your physician’s medical action plan.',
  };
}
