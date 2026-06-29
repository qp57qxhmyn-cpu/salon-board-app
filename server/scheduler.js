import { postToSalon } from "./poster.js";

function getRandomDate() {
  const days = Math.floor(Math.random() * 14);
  const date = new Date();
  date.setDate(date.getDate() + days);

  const hours = Math.floor(Math.random() * 10) + 10; // 10〜19時
  date.setHours(hours);
  date.setMinutes(0);

  return date;
}

export async function schedulePosts({
  count = 5,
  theme = "髪質改善トリートメントおすすめ",
  dryRun = true,
  headless = false,
  debugDir = null,
  submitMode = "live",
  manualMode = null,
  keepBrowserOpen = false,
} = {}) {
  const scheduledDates = [];

  for (let i = 0; i < count; i++) {
    const date = getRandomDate();
    scheduledDates.push(date);
    await postToSalon(theme, date, {
      dryRun,
      headless,
      debugDir: debugDir ? `${debugDir}/post-${i + 1}` : null,
      submitMode,
      manualMode,
      keepBrowserOpen,
    });
  }

  return scheduledDates;
}
