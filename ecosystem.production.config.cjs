/**
 * PM2 for production. Build first: npm run build (project root), then
 * pm2 start ecosystem.production.config.cjs
 */
const path = require("path")

const PRODUCTION_SITE = "https://leapai.ai"

module.exports = {
  apps: [
    {
      name: "leap-backend",
      cwd: path.join(__dirname, "backend"),
      script: "dist/index.js",
      interpreter: "node",
      env: {
        NODE_ENV: "production",
        CORS_ORIGIN: `${PRODUCTION_SITE},https://leapai-webhook.bab.solutions`,
        ENFORCE_PROD_SECRETS: "true",
      },
      max_restarts: 10,
      restart_delay: 3000,
    },
    {
      name: "leap-frontend-prod",
      cwd: path.join(__dirname, "frontend"),
      script: path.join(__dirname, "frontend/node_modules/next/dist/bin/next"),
      args: "start -p 3000",
      interpreter: "node",
      env: {
        NODE_ENV: "production",
        PORT: "3000",
        NEXT_PUBLIC_BASE_PATH: "",
        NEXT_PUBLIC_API_URL: "/backend",
        NEXT_PUBLIC_SITE_URL: PRODUCTION_SITE,
        API_URL: "http://localhost:4000",
        INTERNAL_API_URL: "http://localhost:4000",
      },
      max_restarts: 10,
      restart_delay: 3000,
    },
  ],
}
