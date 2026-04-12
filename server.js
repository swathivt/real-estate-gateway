import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

if (typeof fetch !== "function") {
  console.error("Node 18+ is required (global fetch). Current:", process.version);
  process.exit(1);
}

/** Walk AggregateError / cause chains for errno codes (Node fetch on Windows). */
function getDeepErrorCode(err, depth = 0) {
  if (!err || depth > 6) return undefined;
  if (err.code && typeof err.code === "string") return err.code;
  if (typeof err.message === "string" && err.message.includes("ECONNREFUSED")) {
    return "ECONNREFUSED";
  }
  if (err.cause) return getDeepErrorCode(err.cause, depth + 1);
  if (Array.isArray(err.errors)) {
    for (const e of err.errors) {
      const c = getDeepErrorCode(e, depth + 1);
      if (c) return c;
    }
  }
  return undefined;
}

const app = express();
app.use(cors());
app.use(express.json());

const LEAD_SERVICE_URL = process.env.LEAD_SERVICE_URL?.trim();
const PORT = Number(process.env.PORT?.trim()) || 5000;
const HOST = process.env.HOST?.trim() || "localhost";

if (LEAD_SERVICE_URL) {
  console.log("Lead GraphQL proxy →", LEAD_SERVICE_URL);
} else {
  console.warn("LEAD_SERVICE_URL is missing; POST /api/leads will fail.");
}

app.post("/api/leads", async (req, res) => {
  try {
    if (!LEAD_SERVICE_URL) {
      console.error("LEAD_SERVICE_URL is not set");
      return res.status(500).json({ errors: [{ message: "Gateway misconfiguration" }] });
    }

    const upstreamRes = await fetch(LEAD_SERVICE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req.body),
    });

    const text = await upstreamRes.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return res.status(502).json({
        errors: [{ message: "Lead service returned invalid JSON" }],
      });
    }

    res.status(upstreamRes.status).json(data);
  } catch (error) {
    console.error("Gateway error:", error);

    const networkCode = getDeepErrorCode(error);
    let message;
    if (networkCode === "ECONNREFUSED") {
      message =
        "Cannot reach the lead service. Run: cd services/lead-service && node src/server.js (must listen on port 5001).";
    } else if (networkCode === "ENOTFOUND") {
      message = "Invalid LEAD_SERVICE_URL host. Check real-estate-gateway/.env";
    } else if (error instanceof Error && error.message) {
      message = error.message;
    } else {
      message = "Gateway error";
    }

    res.status(500).json({ errors: [{ message }] });
  }
});

const server = app.listen(PORT, () => {
  console.log(`🚀 API Gateway running on http://${HOST}:${PORT}`);
});
server.on("error", (err) => {
  console.error("Failed to listen:", err.message);
  process.exit(1);
});