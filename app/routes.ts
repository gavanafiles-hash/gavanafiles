import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("api/admin/login", "routes/api.admin.login.ts"),
  route("api/admin/session", "routes/api.admin.session.ts"),
  route("admin/dashboard", "routes/admin.dashboard.tsx"),
  route("api/admin/upload", "routes/api.admin.upload.ts"),
  route("admin/movies", "routes/admin.movies.tsx"),
  route("admin/series", "routes/admin.series.tsx"),
] satisfies RouteConfig;