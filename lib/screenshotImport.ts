// Reads one activity off a screenshot (usually Strava's) with Gemini. The model only copies what it sees;
// the parsing, unit conversion and sanity checks happen here. Nothing is saved until the user has checked it.
import { HttpError } from "./api";
import { activityNameFor } from "./cardioImport";
import { askGemini } from "./coachAi";
import { M_PER_MI } from "./units";
import type { ScreenshotRun } from "./types";

const text = { type: "STRING", nullable: true };
const number = { type: "NUMBER", nullable: true };
const SCHEMA = {
  type: "OBJECT",
  properties: {
    isActivity: { type: "BOOLEAN" },
    name: text, kind: text, date: text, time: text,
    distance: number, distanceUnit: { type: "STRING", enum: ["mi", "km", "m", "yd"], nullable: true },
    movingTime: text, elapsedTime: text, pace: text,
    elevation: number, elevationUnit: { type: "STRING", enum: ["ft", "m"], nullable: true },
    avgHr: number, calories: number,
  },
  required: ["isActivity"],
};

const prompt = (today: string) => {
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return `This should be a screenshot of one workout from Strava or a similar app. Copy its details into the JSON fields.
Use null for anything the picture doesn't show. Never guess, estimate or work a value out from the others.

- isActivity: false if the picture doesn't show one recorded workout with its stats.
- name: the workout's title, such as "Morning Run". Not the athlete's name.
- kind: the sport, such as "Run", "Treadmill Run", "Trail Run", "Ride", "Walk", "Hike", "Swim". Judge from the title, icon and stats.
- date: when the workout happened, as YYYY-MM-DD. Today is ${weekday}, ${today}; use that for "Today", "Yesterday", or a date with no year (take the most recent one that isn't in the future). Ignore the clock in the phone's status bar.
- time: the workout's start time, as 24-hour HH:MM. Not the phone's clock.
- distance and distanceUnit: exactly as shown. A period or a comma can be the decimal mark.
- movingTime: exactly as shown, such as "32:10", "1:02:45" or "1h 2m". A stat only called "Time" or "Duration" goes here.
- elapsedTime: only if it's labelled as elapsed time.
- pace: average pace exactly as shown, such as "8:15 /mi".
- elevation and elevationUnit: elevation gain.
- avgHr: average heart rate, not the maximum.
- calories: calories burned.`;
};

/** "32:10", "1:02:45", "1h 2m", "32m 10s" → seconds. */
export function parseShownTime(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const colon = v.match(/(\d+):(\d{2})(?::(\d{2}))?/);
  if (colon) {
    const [a, b, c] = [Number(colon[1]), Number(colon[2]), colon[3]];
    return (c != null ? a * 3600 + b * 60 + Number(c) : a * 60 + b) || null;
  }
  const part = (re: RegExp) => Number(v.match(re)?.[1] ?? 0);
  return part(/(\d+)\s*h/i) * 3600 + part(/(\d+)\s*m/i) * 60 + part(/(\d+)\s*s/i) || null;
}

const within = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);

function realDate(v: unknown, today: string): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v > today) return null;
  const t = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(t.getTime()) && t.toISOString().slice(0, 10) === v ? v : null;
}

const METERS: Record<string, number> = { mi: M_PER_MI, km: 1000, m: 1, yd: 0.9144 };

/** Turns the model's answer into stored units, dropping anything that can't be right. */
export function toRun(r: Record<string, unknown>, today: string): ScreenshotRun {
  const unit = METERS[String(r.distanceUnit)];
  const shown = within(r.distance, 0.01, 100_000);
  const distanceM = shown != null && unit ? shown * unit : null;
  const elapsed = parseShownTime(r.elapsedTime);
  const movingS = parseShownTime(r.movingTime) ?? elapsed;
  const pace = parseShownTime(r.pace);
  const climb = within(r.elevation, 0, 100_000);
  const climbUnit = r.elevationUnit === "ft" ? 0.3048 : r.elevationUnit === "m" ? 1 : null;
  const kind = typeof r.kind === "string" && r.kind.trim() ? r.kind.trim().slice(0, 60) : "Run";
  // Pace is shown for the same unit as distance (per mi or km), so the three numbers have to agree.
  const paced = shown != null && movingS && pace && (r.distanceUnit === "mi" || r.distanceUnit === "km");
  return {
    name: typeof r.name === "string" ? r.name.trim().slice(0, 100) : "",
    activity: activityNameFor(kind),
    date: realDate(r.date, today),
    time: typeof r.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : null,
    distanceM, movingS,
    elapsedS: elapsed && movingS && elapsed >= movingS ? elapsed : null,
    elevationM: climb != null && climbUnit ? climb * climbUnit : null,
    avgHr: within(r.avgHr, 30, 250),
    calories: within(r.calories, 1, 20_000),
    mismatch: !!paced && Math.abs(movingS / shown - pace) / pace > 0.04,
  };
}

export async function readScreenshot(mimeType: string, image: Buffer, today: string): Promise<ScreenshotRun> {
  const answer = await askGemini(
    [{ inlineData: { mimeType, data: image.toString("base64") } }, { text: prompt(today) }],
    { temperature: 0, maxOutputTokens: 4096, responseMimeType: "application/json", responseSchema: SCHEMA },
    "Reading screenshots isn't set up. An admin can add a free Gemini key on the Admin page.",
  );
  let r: Record<string, unknown> | null = null;
  try { r = JSON.parse(answer); } catch { /* handled below */ }
  if (!r || typeof r !== "object") throw new HttpError(502, "Gemini couldn't read that screenshot. Try again.");
  const run = toRun(r, today);
  if (r.isActivity === false || (!run.movingS && !run.distanceM)) {
    throw new HttpError(422, "Couldn't find a run in that picture. Use a screenshot that shows the distance and time.");
  }
  return run;
}
