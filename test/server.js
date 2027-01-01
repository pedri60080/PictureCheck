// Start de gebouwde server; test.sh bouwt hem in backend/publish.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const folder = fileURLToPath(new URL("../backend/publish", import.meta.url));
export const startServer = (settings) => spawn("dotnet", ["PictureCheck.Api.dll"],
  { cwd: folder, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, Logging__Console__LogToStandardErrorThreshold: "Warning", ...settings } });
