import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("r2-drive", "routes/r2-drive.tsx"),
  route("api/r2-drive", "routes/api.r2-drive.ts"),
  route("api/r2-upload", "routes/api.r2-upload.ts"),
  route("watch", "routes/watch.tsx"),
  route("api/download", "routes/api.download.ts"),
] satisfies RouteConfig;
