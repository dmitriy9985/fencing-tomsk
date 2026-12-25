// Integrated branch compatibility entry; one combined fixture prevents divergent migration paths.
process.env.PORT ||= "8887";
await import("./t2-preview-server.mjs");
