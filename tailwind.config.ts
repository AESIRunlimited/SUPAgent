import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        void: "#000000",
        panel: "#060911",
        panel2: "#0B0F19",
        hairline: "#1E293B",
        royal: {
          DEFAULT: "#2563EB",
          soft: "#3B82F6"
        },
        silver: {
          DEFAULT: "#CBD5E1",
          muted: "#94A3B8"
        },
        neon: {
          cyan: "#00F0FF",
          cyan2: "#22D3EE"
        },
        crimson: "#FF2A55"
      },
      boxShadow: {
        royal: "0 0 24px rgba(37,99,235,0.28)",
        cyan: "0 0 24px rgba(0,240,255,0.22)"
      },
      fontFamily: {
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"]
      }
    }
  },
  plugins: []
};

export default config;
