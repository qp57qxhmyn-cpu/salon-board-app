import path from "path";
import dotenv from "dotenv";
import { schedulePosts } from "./scheduler.js";

dotenv.config({ path: new URL("./.env", import.meta.url), quiet: true });

async function runDemo() {
  const debugDir = path.resolve("debug", `demo-${Date.now()}`);
  const mode = process.argv[2] ?? "dry-run";
  const isManualDemo = mode === "editor" || mode === "image-upload";
  const scheduledDates = await schedulePosts({
    count: mode === "dry-run" ? 2 : 1,
    theme: "春のおすすめヘアケア",
    dryRun: mode === "dry-run",
    submitMode: mode === "review" ? "review" : "live",
    headless: isManualDemo ? false : process.env.SALON_HEADLESS === "true",
    debugDir,
    manualMode: isManualDemo ? mode : null,
    keepBrowserOpen: isManualDemo,
  });

  console.log("Demo completed.");
  console.log("Mode:", mode);
  console.log("Debug dir:", debugDir);
  console.log(
    "Dates:",
    scheduledDates.map((date) => date.toISOString()),
  );
}

runDemo().catch((error) => {
  console.error("Demo failed:", error);
  process.exit(1);
});
