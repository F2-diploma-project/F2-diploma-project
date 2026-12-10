import { violations } from './contract';

/** Fails the test whose HTTP responses did not match docs/api/openapi.yaml or contracts/b2c-contract.yaml. */
afterEach(() => {
  const found = violations.splice(0);
  if (found.length > 0) {
    throw new Error(`API contract violations:\n${found.map((v) => `- [${v.spec}] ${v.request} → ${String(v.status)}: ${v.problem}`).join('\n')}`);
  }
});
