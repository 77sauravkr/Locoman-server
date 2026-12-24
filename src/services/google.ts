import type { VerifyGoogle } from "../types";
import { OAuth2Client } from "google-auth-library";

// Returns the verified identity behind a "Sign in with Google" credential.
function createGoogleVerifier(clientId: string): VerifyGoogle | null {
  if (!clientId) return null;
  const client = new OAuth2Client(clientId);
  return async (credential) => {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
    const { sub, email, email_verified: verified, given_name: name } = ticket.getPayload() ?? {};
    if (!sub || !email || !verified) throw new Error("Unverified Google account");
    return { sub, email, name };
  };
}

export { createGoogleVerifier };
