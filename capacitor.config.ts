import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "ai.nexus.app",
  appName: "NEXUS AI PRO",
  webDir: "dist",
  server: {
    androidScheme: "https"
  }
};

export default config;
