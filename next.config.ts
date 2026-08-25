import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  // Force Vercel's per-route bundle tracing to always include the prompt and
  // data files. Dynamic fs.readFile calls (like path.join(process.cwd(), ...))
  // can be missed by static analysis depending on the entry point, which
  // silently pushes triage into the fallback path on the deployed server.
  outputFileTracingIncludes: {
    "/**/*": ["./prompts/**/*", "./data/**/*"],
  },
};

export default config;
