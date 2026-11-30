/** senior hub policy for the shared TrustHub Sentry module. No DSN values. */
export const SENTRY_HUB = {
  id: "senior",
  siteOrigin: "https://www.seniortrusthub.com",
  traceHost: /^https:\/\/(www\.)?seniortrusthub\.com/,
  privatePathPrefixes: ["/claim", "/auth", "/account", "/portal", "/api/auth", "/api/claim"],
  /** Senior and Insurance stay errors-only. Other hubs use the low Ask/Move trace rate. */
  errorsOnly: true,
} as const;
