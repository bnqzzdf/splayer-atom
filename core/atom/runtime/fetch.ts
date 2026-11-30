export type RuntimeFetch = typeof globalThis.fetch;

export const runtimeFetch: RuntimeFetch = globalThis.fetch.bind(globalThis);
