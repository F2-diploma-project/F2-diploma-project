import { loadTestEnv } from './test-env';

loadTestEnv();

// Tests never reach Google: any fetch to *.googleapis.com fails loudly.
const realFetch = globalThis.fetch;
globalThis.fetch = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    // relative or malformed URLs are not Google hosts
  }
  if (host === 'googleapis.com' || host.endsWith('.googleapis.com')) {
    return Promise.reject(new Error(`Blocked network call to googleapis (${host}) in tests`));
  }
  return realFetch(input, init);
};
