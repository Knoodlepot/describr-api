/**
 * Verifies a Play Integrity token with Google.
 * Returns true if the token is valid and from a genuine, unmodified install.
 */
export async function verifyIntegrityToken(token) {
  try {
    // Get a Google OAuth2 access token using service account credentials
    const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
    const jwt = await makeServiceAccountJwt(credentials);
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth2:grant-type:jwt-bearer",
        assertion: jwt,
      }),
    });
    const { access_token } = await tokenRes.json();

    // Decode the integrity token
    const packageName = "com.describr.app";
    const decodeRes = await fetch(
      `https://playintegrity.googleapis.com/v1/${packageName}:decodeIntegrityToken`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${access_token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ integrity_token: token }),
      }
    );

    const verdict = await decodeRes.json();
    const deviceVerdict = verdict?.tokenPayloadExternal?.deviceIntegrity?.deviceRecognitionVerdict ?? [];
    const appVerdict = verdict?.tokenPayloadExternal?.appIntegrity?.appRecognitionVerdict;

    // Require the app to be recognised and device to meet basic integrity
    return appVerdict === "PLAY_RECOGNIZED" && deviceVerdict.includes("MEETS_BASIC_INTEGRITY");
  } catch {
    return false;
  }
}

async function makeServiceAccountJwt(credentials) {
  const now = Math.floor(Date.now() / 1000);
  const header = btoa(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = btoa(JSON.stringify({
    iss: credentials.client_email,
    scope: "https://www.googleapis.com/auth/playintegrity",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  }));
  const unsignedToken = `${header}.${payload}`;

  // Sign with the private key using Web Crypto
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(credentials.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(unsignedToken));
  return `${unsignedToken}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`;
}

function pemToArrayBuffer(pem) {
  const base64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  const binary = atob(base64);
  const buf = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) buf[i] = binary.charCodeAt(i);
  return buf.buffer;
}
