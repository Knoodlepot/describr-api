import { kv } from "@vercel/kv";
import { verifyIntegrityToken } from "./verify-integrity.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Validate shared secret (fast check, first line of defence)
  const clientSecret = req.headers["x-describr-key"];
  if (!clientSecret || clientSecret !== process.env.DESCRIBR_SECRET) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { image, deviceId, tier, integrityToken } = req.body;

  // Validate Play Integrity token (confirms genuine, unmodified app)
  if (!integrityToken || !(await verifyIntegrityToken(integrityToken))) {
    return res.status(403).json({ error: "Request could not be verified." });
  }
  if (!image || !deviceId || !tier) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  // Enforce 30/day cap for Pro tier
  if (tier === "PRO") {
    const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const key = `usage:${deviceId}:${today}`;
    const count = (await kv.get(key)) ?? 0;
    if (count >= 30) {
      return res.status(429).json({ error: "Daily limit reached. Upgrade to Pro+ for unlimited descriptions." });
    }
    await kv.set(key, count + 1, { ex: 86400 }); // expires after 24h
  }

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 1024,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: "image/jpeg",
                  data: image,
                },
              },
              {
                type: "text",
                text: "Describe exactly what you see in this image. Focus on what is visible — do not assume lighting conditions, time of day, or anything not clearly visible. Be accurate and concise.",
              },
            ],
          },
        ],
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      console.error("Anthropic error:", err);
      return res.status(502).json({ error: "Upstream API error" });
    }

    const data = await response.json();
    const text = data.content?.[0]?.text ?? "No description returned.";
    return res.status(200).json({ description: text });
  } catch (err) {
    console.error("Handler error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
}
