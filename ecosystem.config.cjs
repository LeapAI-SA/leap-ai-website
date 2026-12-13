/** PM2 for local development (watch mode). Production: ecosystem.production.config.cjs */
const path = require("path")

const LOCAL_PORT = "3000"
const LOCAL_ORIGIN = `http://localhost:${LOCAL_PORT}`

module.exports = {
  apps: [
    {
      name: "leap-backend",
      cwd: path.join(__dirname, "backend"),
      script: path.join(__dirname, "backend/node_modules/tsx/dist/cli.mjs"),
      args: "watch src/index.ts",
      interpreter: "node",
      env: {
        NODE_ENV: "development",
        CORS_ORIGIN: LOCAL_ORIGIN,
      },
      max_restarts: 10,
      restart_delay: 3000,
    },
    {
      name: "leap-frontend",
      cwd: path.join(__dirname, "frontend"),
      script: path.join(__dirname, "frontend/node_modules/next/dist/bin/next"),
      args: `dev -p ${LOCAL_PORT}`,
      interpreter: "node",
      env: {
        NODE_ENV: "development",
        PORT: LOCAL_PORT,
        NEXT_PUBLIC_BASE_PATH: "",
        NEXT_PUBLIC_API_URL: "/backend",
        NEXT_PUBLIC_SITE_URL: LOCAL_ORIGIN,
        API_URL: "http://localhost:4000",
        INTERNAL_API_URL: "http://localhost:4000",
      },
      max_restarts: 10,
      restart_delay: 3000,
    },
  ],
}
