// Shapes shared between modules. The outside services are interfaces, so tests can fake them.
import type { Config } from "./config";

export type { Config };

export interface TripItem {
  id: string;
  time: string;
  name: string;
  notes: string;
  lat?: number;
  lng?: number;
}
export interface TripDay {
  title: string;
  items: TripItem[];
}

export interface Image {
  mimeType: string;
  data: string;
}
export interface Location {
  lat: number;
  lng: number;
}
export interface Turn {
  role: "user" | "assistant";
  content: string;
  image?: Image | null;
}

export interface PlanRequest {
  destination: string;
  days: number;
  startDate?: string;
  budget?: string;
  interests?: string;
  notes?: string;
}
export interface IdeasRequest {
  from?: string;
  days?: number;
  budget?: string;
  month?: string;
  interests?: string;
}
export interface ReviseRequest {
  destination?: string | null;
  startDate?: string | null;
  budget?: string;
  days: TripDay[];
  instruction: string;
}
export interface PackingRequest {
  destination: string;
  startDate?: string | null;
  days: number;
  activities?: string;
}

// Model output is never trusted to match a shape, so JSON answers are `unknown`
// until the cleaners in lib/trip.ts have checked them.
export interface Ai {
  streamReply(history: Turn[], options?: { signal?: AbortSignal; location?: Location }): AsyncIterable<string>;
  planTrip(request: PlanRequest): Promise<unknown>;
  reviseTrip(request: ReviseRequest): Promise<unknown>;
  recommend(request: IdeasRequest): Promise<unknown>;
  packingList(request: PackingRequest): Promise<unknown>;
  transcribe(audio: Buffer, mimeType: string): Promise<string>;
}

export interface Places {
  weather(query: string): Promise<object | null>;
  rates(base: string): Promise<object | null>;
  locate(query: string): Promise<object | null>;
}

export type VerifyGoogle = (credential: string) => Promise<{ sub: string; email: string; name?: string }>;

// An error from an outside service, which may carry an HTTP status.
export type UpstreamError = Error & { status?: number };
