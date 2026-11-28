import { defineConfig } from "vite";
import fs from "fs";
import path from "path";

export default defineConfig({
  root: path.resolve(__dirname),
  base: "/",
  plugins: [
    {
      name: "clean-splats-from-dist",
      closeBundle() {
        const distScene = path.resolve(__dirname, "dist/scene");
        if (fs.existsSync(distScene)) {
          // Remove heavy uncompressed splat files (.ply and .splat) from dist
          // Keep scene.v1.spz (8.64 MB), which is well below the 25 MiB Pages per-file limit
          const files = fs.readdirSync(distScene);
          for (const file of files) {
            if (file.endsWith(".ply") || file.endsWith(".splat")) {
              fs.unlinkSync(path.join(distScene, file));
              console.log(`[clean-splats-from-dist] Excluded ${file} from Pages build.`);
            }
          }
        }
      },
    },
    {
      name: "route-test-screenshot-endpoint",
      configureServer(server) {
        server.middlewares.use("/api/save-screenshot", (req, res) => {
          if (req.method === "POST") {
            let body = "";
            req.on("data", (chunk) => {
              body += chunk;
            });
            req.on("end", () => {
              try {
                const { name, data, json } = JSON.parse(body);
                const outDir = path.resolve(__dirname, "../docs/reference/route-tests");
                if (!fs.existsSync(outDir)) {
                  fs.mkdirSync(outDir, { recursive: true });
                }
                if (json) {
                  fs.writeFileSync(path.join(outDir, name), JSON.stringify(json, null, 2), "utf-8");
                } else if (data) {
                  const base64Data = data.replace(/^data:image\/\w+;base64,/, "");
                  fs.writeFileSync(path.join(outDir, name), Buffer.from(base64Data, "base64"));
                }
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ ok: true, name }));
              } catch (e: any) {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: e.message }));
              }
            });
          } else {
            res.statusCode = 404;
            res.end();
          }
        });
      },
    },
  ],
});
