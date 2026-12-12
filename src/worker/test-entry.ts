// Test-only entry: re-exports the worker message handler contract so Playwright can spin up
// the real parser worker from a Vite-transformed URL.
import './tape.worker.ts';
