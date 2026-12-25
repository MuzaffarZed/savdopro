// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const base = process.env.VITE_BASE_PATH || "/";

export default defineConfig({
  vite: {
    base,
    environments: {
      client: {
        build: {
          chunkSizeWarningLimit: 900,
          rollupOptions: {
            output: {
              manualChunks(id) {
                if (!id.includes("node_modules")) return undefined;
                if (id.includes("recharts") || id.includes("d3-") || id.includes("victory-vendor")) {
                  return "vendor-charts";
                }
                if (id.includes("jspdf") || id.includes("html2canvas") || id.includes("canvg") || id.includes("dompurify")) {
                  return "vendor-pdf";
                }
                if (id.includes("@supabase")) {
                  return "vendor-supabase";
                }
                if (id.includes("leaflet")) {
                  return "vendor-map";
                }
                if (id.includes("@radix-ui")) {
                  return "vendor-radix";
                }
                if (id.includes("lucide-react")) {
                  return "vendor-icons";
                }
                return undefined;
              },
            },
          },
        },
      },
    },
  },
});
