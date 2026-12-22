/** The few chrome.* calls that modules under test make while loading or counting usage. */
Object.assign(globalThis, {
  chrome: {
    runtime: { id: 'test' },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    declarativeNetRequest: { getSessionRules: async () => [], updateSessionRules: async () => {} },
  },
});
