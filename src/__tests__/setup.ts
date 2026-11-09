// Never let a developer's real credentials or mode leak into the suite.
for (const key of ['MOOVILA_ACCESS_TOKEN', 'AUTH_MODE', 'MOOVILA_TOOL_TIERS', 'CONDUIT_S2S_SECRET']) delete process.env[key];
