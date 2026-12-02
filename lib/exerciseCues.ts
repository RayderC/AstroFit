// One-line form cues, keyed by exercise name (all equipment versions share one).
// Safe to import on both sides: no database here.

const CUES: Record<string, string> = {
  // Shoulders
  "Lateral Raise": "Lead with your elbows and stop at shoulder height. Light weight, slow on the way down.",
  "Reverse Fly": "Arms long, spread the weight wide, not back. You should feel it in the back of the shoulder.",
  "Face Pull": "Pull toward your eyebrows and turn your thumbs back, like a double-biceps pose.",
  "Overhead Press": "Squeeze your glutes and press up and slightly back so it finishes over your mid-foot.",
  "Shoulder Press": "Ribs down. Don't arch your back to finish the rep.",
  "Arnold Press": "Turn your palms from facing you to facing forward as you press.",
  "Pike Push Up": "Hips high, lower the top of your head toward the floor in front of your hands.",
  "Upright Row": "Wide grip, and stop when your elbows reach shoulder height.",
  "Front Raise": "Raise to eye level without leaning back.",
  "Shrug": "Straight up toward your ears, pause, no rolling.",

  // Chest
  "Bench Press": "Shoulder blades pinched and down, touch the lower chest, feet planted.",
  "Incline Bench Press": "Bench at 30–45°. Touch the upper chest.",
  "Decline Bench Press": "Touch low on the chest, elbows about 45° from your body.",
  "Chest Press": "Handles at mid-chest height. Push, then let them come all the way back for the stretch.",
  "Push Up": "Body in one straight line, chest to the floor, elbows about 45°.",
  "Chest Dip": "Lean forward and go down until your shoulders are just below your elbows.",
  "Chest Fly": "Soft elbows, open until you feel the stretch, then hug a big tree.",
  "Cable Crossover": "Step forward, lean slightly, bring your hands together in front of your hips.",

  // Back
  "Pull Up": "Start from a dead hang, drive your elbows down to your ribs, chin over the bar.",
  "Pull Up (Assisted)": "Use as little help as lets you get full reps. Drop it as you get stronger.",
  "Chin Up": "Palms facing you, chest to the bar, all the way down each rep.",
  "Lat Pulldown": "Pull to the top of your chest, elbows down and back, no swinging.",
  "Straight Arm Pulldown": "Arms nearly straight, sweep the bar down to your thighs with your lats.",
  "Seated Row": "Sit tall, pull to your belly button, pause with your shoulder blades squeezed.",
  "Bent Over Row": "Hinge to about 45° with a flat back and row to your lower ribs.",
  "Bent Over One Arm Row": "Pull your elbow toward your hip, not straight up.",
  "Chest Supported Row": "Let the bench hold you up so it's all back.",
  "T Bar Row": "Chest up, flat back, pull the handles to your stomach.",
  "Inverted Row": "Body straight like a plank, pull your chest to the bar.",
  "Back Extension": "Round down, then lift until your body is straight. Don't hyperextend.",
  "Deadlift": "Bar over mid-foot, brace hard, push the floor away and keep the bar against your legs.",
  "Romanian Deadlift": "Push your hips back, slide the weight down your thighs, stop at a big hamstring stretch.",
  "Good Morning": "Soft knees, push your hips back until your back is nearly level, flat spine.",

  // Arms
  "Bicep Curl": "Elbows pinned at your sides. Take 2–3 seconds on the way down.",
  "Hammer Curl": "Thumbs up the whole way. Hits the forearm and outer arm too.",
  "Preacher Curl": "Don't let it drop at the bottom. Control the last few inches.",
  "Incline Curl": "Let your arms hang behind you for a big stretch.",
  "Concentration Curl": "Elbow against your inner thigh, squeeze hard at the top.",
  "Triceps Pushdown": "Elbows tucked, only your forearms move. Lock out hard.",
  "Triceps Extension": "Overhead versions stretch the long head, so go deep.",
  "Skullcrusher": "Lower to your forehead or just behind it, elbows pointing up.",
  "Close Grip Bench Press": "Hands shoulder-width apart, elbows close to your sides.",
  "Triceps Dip": "Stay upright, go down to about 90° at the elbow.",
  "Bench Dip": "Keep your back close to the bench. Bend your knees to make it easier.",
  "Wrist Curl": "Forearms on your thighs, let the weight roll to your fingertips, then curl.",

  // Legs
  "Squat": "Brace, sit down between your hips, knees track over your toes.",
  "Front Squat": "Elbows high, stay upright, sit straight down.",
  "Hack Squat": "Feet lower on the platform for more quads. Full depth.",
  "Leg Press": "Go deep, but stop before your lower back peels off the pad.",
  "Goblet Squat": "Hold the weight at your chest and sit straight down between your knees.",
  "Bulgarian Split Squat": "Most of your weight on the front foot. Drop until the back knee nearly touches.",
  "Lunge": "Long step, back knee toward the floor, push through the front heel.",
  "Walking Lunge": "Long steps, stay tall, drive through the front heel.",
  "Step Up": "Push only through the top leg. Don't spring off the bottom one.",
  "Leg Extension": "Pause and squeeze at the top for a second.",
  "Lying Leg Curl": "Keep your hips down and control the way back.",
  "Seated Leg Curl": "Lean forward slightly for a bigger stretch.",
  "Nordic Hamstring Curl": "Lower as slowly as you can, then push yourself back up with your hands.",
  "Hip Thrust": "Chin tucked, ribs down, squeeze your glutes hard at the top.",
  "Glute Bridge": "Drive through your heels and squeeze at the top for 2 seconds.",
  "Cable Pull Through": "Hinge back, then snap your hips forward and squeeze.",
  "Hip Adduction": "Control the opening, don't let the weight yank your legs apart.",
  "Hip Abduction": "Lean forward a little to hit more glute.",
  "Standing Calf Raise": "Full stretch at the bottom, pause, then rise as high as you can.",
  "Seated Calf Raise": "Slow and full range. Pause in the stretch.",
  "Kettlebell Swing": "It's a hinge, not a squat. Snap your hips and let the bell float.",

  // Core
  "Plank": "Squeeze your glutes and pull your elbows toward your toes.",
  "Side Plank": "Hips high, body in one line from head to feet.",
  "Crunch": "Curl your ribs toward your hips. Don't pull on your neck.",
  "Cable Crunch": "Curl your ribs toward your hips. Your arms just hold the rope.",
  "Hanging Leg Raise": "Curl your pelvis up at the top. No swinging.",
  "Lying Leg Raise": "Lower back pressed into the floor the whole time.",
  "Ab Wheel": "Only roll out as far as you can keep your lower back from sagging.",
  "Russian Twist": "Turn your ribs, not just your arms.",
  "Dead Bug": "Lower back stays glued to the floor. Breathe out as you reach.",
  "Pallof Press": "Press straight out and hold. Don't let the cable turn you.",
  "Farmers Walk": "Stand tall, shoulders back, short quick steps.",
};

export function exerciseCue(name: string): string | null {
  return CUES[name] ?? CUES[name.replace(/\s*\(.*\)$/, "")] ?? null;
}
