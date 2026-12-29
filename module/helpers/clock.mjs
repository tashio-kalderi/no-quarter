/**
 * The game clock in the party overview. It's Foundry's own world time, which
 * also counts down spells and moves on in combat (see helpers/turns.mjs) and
 * after a breather, shown as a day and a time. Day 1 is world time 0.
 */

/** The steps the GM can move the clock on by. */
export const CLOCK_STEPS = [
  { seconds: 60, label: 'NOQUARTER.Clock.Minute' },
  { seconds: 600, label: 'NOQUARTER.Clock.TenMinutes' },
  { seconds: 3600, label: 'NOQUARTER.Clock.Hour' },
  { seconds: 28800, label: 'NOQUARTER.Clock.EightHours' },
];

/**
 * @param {number} [worldTime]
 * @returns {{day: number, hour: number, minute: number, time: string}}   `time` is written as 08:05:30
 */
export function clockTime(worldTime = game.time.worldTime) {
  const calendar = game.time.calendar;
  const dayLength = calendar.componentsToTime({ day: 1 });
  const day = Math.floor(worldTime / dayLength);
  const { hour, minute, second } = calendar.timeToComponents(worldTime - day * dayLength);
  const time = [hour, minute, second].map((n) => String(n).padStart(2, '0')).join(':');
  return { day: day + 1, hour, minute, time };
}

// One change at a time: each starts from the time the last one left, so that
// quick clicks all count.
let pending = Promise.resolve();

/**
 * GM only: move the clock on.
 * @param {number} seconds
 * @returns {Promise<void>}
 */
export function advanceClock(seconds) {
  if (!game.user.isGM || !(seconds > 0)) return pending;
  const next = pending.then(() => game.time.advance(seconds));
  pending = next.then(() => {}, () => {});
  return next;
}

/**
 * GM only: ask for a day and time, and set the clock to it.
 * @returns {Promise<void>}
 */
export async function setClock() {
  if (!game.user.isGM) return;
  const now = clockTime();
  const value = now.time.slice(0, 5);
  const target = await foundry.applications.api.DialogV2.prompt({
    window: { title: 'NOQUARTER.Clock.Set', icon: 'fa-solid fa-clock' },
    content: `<div class="form-group">
        <label for="no-quarter-clock-day">${game.i18n.localize('NOQUARTER.Clock.DayLabel')}</label>
        <div class="form-fields"><input type="number" id="no-quarter-clock-day" name="day" value="${now.day}" min="1" step="1" required></div>
      </div>
      <div class="form-group">
        <label for="no-quarter-clock-time">${game.i18n.localize('NOQUARTER.Clock.TimeLabel')}</label>
        <div class="form-fields"><input type="time" id="no-quarter-clock-time" name="time" value="${value}" required></div>
      </div>
      <p class="hint">${game.i18n.localize('NOQUARTER.Clock.SetHint')}</p>`,
    ok: {
      label: 'NOQUARTER.Clock.Set',
      callback: (event, button) => {
        const { day, time } = button.form.elements;
        const [hour, minute] = time.value.split(':').map(Number);
        return { day: day.valueAsNumber, hour, minute };
      },
    },
    rejectClose: false,
  });
  if (!target || ![target.day, target.hour, target.minute].every(Number.isInteger)) return;
  const worldTime = game.time.calendar.componentsToTime({ day: target.day - 1, hour: target.hour, minute: target.minute });
  // In step with any clicks on the buttons that are still going through.
  const next = pending.then(() => game.time.advance(worldTime - game.time.worldTime));
  pending = next.then(() => {}, () => {});
  await next;
}
