// Runs before every frontend test file: a clean browser state for each test.
import { afterEach, beforeEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

/** jsdom has no EventSource; the app only needs one that never sends anything. */
class SilentEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }
  close() {}
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = "";
  vi.stubGlobal("EventSource", SilentEventSource);
  window.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
