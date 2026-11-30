import { defineRailway, github, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "rupchain-backend";
export default defineRailway(() => {
  const P2PMarketPlace = service("P2P Market Place", {
    source: github("ItsRayz121/p2p-marketplace", { branch: "main", checkSuites: false, rootDirectory: "/backend" }),
    build: { buildCommand: "npm install && npm run db:generate && npm run build", buildEnvironment: "V3", builder: "NIXPACKS" },
    start: "npm run db:migrate && exec node --max-old-space-size=512 dist/server.js",
    healthcheck: "/health",
    healthcheckTimeout: 90,
    replicas: { "asia-southeast1-eqsg3a": 1 },
    domains: ["api.rupchain.com"],
    networking: { privateNetworkEndpoint: "p2p-market-place" },
  });

  return project("reasonable-reflection", {
    variables: { managed: false },
    resources: [P2PMarketPlace],
  });
});
