import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Classic dynamic rendering: every page is behind a login and reads live
  // data, so Cache Components would add complexity for no gain.
  cacheComponents: false,
  // PGlite (the embedded local Postgres) ships WASM files; keep it out of the bundle.
  serverExternalPackages: ["@electric-sql/pglite"],
  poweredByHeader: false,
  // Older page addresses that were moved or merged. Old links (Slack pings,
  // bookmarks, the morning brief) keep working.
  async redirects() {
    return [
      { source: "/clients", destination: "/leads", permanent: false },
      { source: "/clients/new", destination: "/leads", permanent: false },
      { source: "/clients/:id", destination: "/leads/:id", permanent: false },
      { source: "/freelancers", destination: "/leads", permanent: false },
      { source: "/freelancers/:path*", destination: "/leads", permanent: false },
      { source: "/signals", destination: "/leads?tab=posts", permanent: false },
      { source: "/outbox", destination: "/reach-out", permanent: false },
      { source: "/funnel", destination: "/outbound", permanent: false },
      { source: "/contacted", destination: "/leads", permanent: false },
      { source: "/network", destination: "/networking", permanent: false },
      { source: "/library", destination: "/brief", permanent: false },
      { source: "/playbook", destination: "/", permanent: false },
      { source: "/content/metrics", destination: "/inbound", permanent: false },
      { source: "/content/posts", destination: "/content", permanent: false },
      { source: "/content/posts/new", destination: "/content", permanent: false },
      { source: "/content/posts/:id", destination: "/content?post=:id", permanent: false },
    ];
  },
  experimental: {
    // Going back to a page seen in the last 30 seconds is instant. Any save
    // anywhere clears this, so edits always show.
    staleTimes: { dynamic: 30 },
    serverActions: {
      // Screenshots are resized in the browser first, but allow some headroom.
      // Weekly-review exports (Excel, CSV, PDF) go up one file per call, up to
      // 4 MB each: some hosts (Vercel) turn away request bodies over 4.5 MB
      // before they get here, so the upload checks that limit itself
      // (weekly-review.ts).
      bodySizeLimit: "6mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
