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
        // Dev-only route to load local .ply / .splat assets (e.g. 99 MB scene.ply) without copying to public/
        server.middlewares.use("/dev-assets", (req, res, next) => {
          const cleanPath = (req.url || "").split("?")[0].replace(/^\/+/, "");
          if (!cleanPath || cleanPath.includes("..")) {
            next();
            return;
          }
          const baseHomeDir = path.resolve(__dirname, "../outputs/home");
          const srcDir = path.resolve(baseHomeDir, "web_assets_deploy_src");
          let filePath = path.resolve(srcDir, cleanPath);
          if (!filePath.startsWith(srcDir) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
            const altPath = path.resolve(baseHomeDir, cleanPath);
            if (altPath.startsWith(baseHomeDir) && fs.existsSync(altPath) && fs.statSync(altPath).isFile()) {
              filePath = altPath;
            } else {
              res.statusCode = 404;
              res.end("Not found");
              return;
            }
          }
          res.setHeader("Content-Type", "application/octet-stream");
          res.setHeader("Content-Length", String(fs.statSync(filePath).size));
          fs.createReadStream(filePath).pipe(res);
        });

        server.middlewares.use("/api/save-screenshot", (req, res) => {
          if (req.method === "POST") {
            let body = "";
            req.on("data", (chunk) => {
              body += chunk;
            });
            req.on("end", () => {
              try {
                const { name, data, json, dir } = JSON.parse(body);
                const subDir = dir === "quality-tests" ? "quality-tests" : "route-tests";
                const outDir = path.resolve(__dirname, `../docs/reference/${subDir}`);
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
                res.end(JSON.stringify({ ok: true, name, dir: subDir }));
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
